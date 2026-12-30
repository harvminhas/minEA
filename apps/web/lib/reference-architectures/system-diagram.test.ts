import test from "node:test";
import assert from "node:assert/strict";
import type { MinEAObject, Relationship } from "@minea/types";
import { buildPatternExportSvg } from "./export-png";
import {
  buildSystemDiagramSpec,
  classifySystemLayer,
  expandSystemGraph,
  formatLifecycleLabel,
} from "./system-diagram";

function obj(
  id: string,
  name: string,
  type: MinEAObject["type"],
  opts: { status?: MinEAObject["status"]; properties?: Record<string, unknown> } = {}
): MinEAObject {
  return {
    id,
    name,
    type,
    workspace_id: "ws-1",
    org_id: "org-1",
    status: opts.status ?? "active",
    tags: [],
    properties: opts.properties ?? {},
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}

function rel(
  id: string,
  type: Relationship["type"],
  from: string,
  to: string,
  fromType: MinEAObject["type"] = "application",
  toType: MinEAObject["type"] = "application"
): Relationship {
  return {
    id,
    org_id: "org-1",
    workspace_id: "ws-1",
    type,
    from_object_id: from,
    from_type: fromType,
    to_object_id: to,
    to_type: toType,
    attributes: {},
    created_at: "2026-01-01T00:00:00Z",
  };
}

test("classifySystemLayer assigns layers deterministically from types, properties, and relationships", () => {
  const entra = obj("entra", "Entra ID", "cloud_service");
  const sf = obj("sf", "Salesforce CRM", "application", { properties: { category: "CRM" } });
  const portal = obj("portal", "Customer portal", "application", { properties: { category: "CX" } });
  const mule = obj("mule", "MuleSoft", "tool", { properties: { kind: "ipaas" } });
  const snow = obj("snow", "Snowflake warehouse", "data_store");
  const azure = obj("azure", "Azure (Canada Central)", "cloud_service");
  const server = obj("srv", "App Server 01", "model");
  const rels = [rel("r1", "authenticates_via", "sf", "entra"), rel("r2", "runs_on", "mule", "azure")];

  assert.equal(classifySystemLayer(entra, rels, "sf"), "identity");
  assert.equal(classifySystemLayer(sf, rels, "sf"), "applications");
  assert.equal(classifySystemLayer(portal, rels, "sf"), "channels");
  assert.equal(classifySystemLayer(mule, rels, "sf"), "integration");
  assert.equal(classifySystemLayer(snow, rels, "sf"), "data");
  assert.equal(classifySystemLayer(azure, rels, "sf"), "hosting");
  assert.equal(classifySystemLayer(server, rels, "sf"), "hosting");
});

test("expandSystemGraph depth 1 vs depth 2 stops at shared hubs (hosting & identity)", () => {
  const objects = [
    obj("sf", "Salesforce CRM", "application"),
    obj("mule", "MuleSoft", "tool", { properties: { kind: "ipaas" } }),
    obj("netsuite", "NetSuite ERP", "application"),
    obj("entra", "Entra ID", "cloud_service"),
    obj("azure", "Azure (Canada Central)", "cloud_service"),
    // Unrelated estate apps sharing Entra ID and Azure: must NOT be pulled in!
    obj("payroll", "Workday Payroll", "application"),
    obj("hr", "BambooHR", "application"),
    obj("vendor", "Salesforce Inc.", "external_party"),
  ];
  const relationships = [
    rel("r1", "sends_data_to", "mule", "sf"),
    rel("r2", "sends_data_to", "mule", "netsuite"),
    rel("r3", "authenticates_via", "sf", "entra"),
    rel("r4", "runs_on", "sf", "azure"),
    // Unrelated apps on shared hubs
    rel("r5", "authenticates_via", "payroll", "entra"),
    rel("r6", "runs_on", "hr", "azure"),
    // Vendor link must be ignored
    rel("r7", "supplied_by", "sf", "vendor"),
  ];

  const d1 = expandSystemGraph("sf", 1, objects, relationships)!;
  const d1Ids = new Set(d1.nodes.map((n) => n.id));
  assert.deepEqual(
    [...d1Ids].sort(),
    ["azure", "entra", "mule", "sf"],
    "depth 1 includes only direct architectural neighbors (no vendor)"
  );

  const d2 = expandSystemGraph("sf", 2, objects, relationships)!;
  const d2Ids = new Set(d2.nodes.map((n) => n.id));
  assert.ok(d2Ids.has("netsuite"), "depth 2 expands through integration (MuleSoft -> NetSuite)");
  assert.ok(!d2Ids.has("payroll"), "depth 2 stops at Entra ID (identity hub)");
  assert.ok(!d2Ids.has("hr"), "depth 2 stops at Azure (hosting hub)");
  assert.ok(!d2Ids.has("vendor"), "vendor supplied_by edge is excluded");
  assert.deepEqual(d2.stoppedHubIds.sort(), ["azure", "entra"]);
});

test("buildSystemDiagramSpec detects missing hosting, data, and identity gaps and merges reads+writes", () => {
  const objects = [
    obj("sf", "Salesforce CRM", "application", { status: "active" }),
    obj("sql", "Portal DB", "data_store", { status: "active" }),
    obj("hubspot", "HubSpot", "application", { status: "retiring" }),
  ];
  const relationships = [
    rel("r1", "reads", "sf", "sql"),
    rel("r2", "writes", "sf", "sql"),
    rel("r3", "sends_data_to", "sf", "hubspot"),
  ];

  const result = buildSystemDiagramSpec({
    selectedId: "sf",
    depth: 1,
    objects,
    relationships,
  })!;

  assert.equal(result.spec.status, "current");
  assert.equal(result.spec.selected_system_id, "sf");

  // Reads + writes merged into one flow labelled "Reads/writes"
  const sqlFlow = result.spec.flows.find(
    (f) => f.from_role_id === "sys-sf" && f.to_role_id === "sys-sql"
  );
  assert.equal(sqlFlow?.label, "Reads/writes");

  // Salesforce has data (sql), so data gap falls back to HubSpot;
  // Salesforce itself lacks identity and hosting so those two gaps target Salesforce.
  const gapKinds = new Map(result.gaps.map((g) => [g.kind, g]));
  assert.equal(gapKinds.get("identity")?.for_object_id, "sf");
  assert.equal(gapKinds.get("hosting")?.for_object_id, "sf");
  assert.equal(gapKinds.get("data")?.for_object_id, "hubspot");

  // Lifecycle labels
  assert.equal(formatLifecycleLabel(objects[0]!), "Active");
  assert.equal(formatLifecycleLabel(objects[2]!), "Retiring");
});

test("buildPatternExportSvg renders Current state footer, selected indigo ring, lifecycle chip, and gap card", () => {
  const sf = obj("sf", "Salesforce CRM", "application", { status: "active", properties: { category: "CRM" } });
  const hubspot = obj("hubspot", "HubSpot", "application", { status: "retiring", properties: { category: "Marketing" } });
  const entra = obj("entra", "Entra ID", "cloud_service", { status: "active" });
  const objects = [sf, hubspot, entra];
  const relationships = [
    rel("r1", "sends_data_to", "sf", "hubspot"),
    rel("r2", "authenticates_via", "sf", "entra", "application", "cloud_service"),
  ];
  const built = buildSystemDiagramSpec({ selectedId: "sf", depth: 1, objects, relationships })!;
  const objectById = new Map(objects.map((o) => [o.id, o]));
  const { svg } = buildPatternExportSvg({
    name: "Salesforce CRM architecture",
    orgName: "XYZ Org",
    spec: built.spec,
    objectById,
    showFlows: true,
    alignedCount: 0,
  });

  assert.ok(svg.includes("XYZ Org · Current state"), "footer shows Current state");
  assert.ok(!svg.includes("Target state"), "footer does not say Target state");
  assert.ok(svg.includes("#5b4ce6"), "selected system card has indigo highlight");
  assert.ok(svg.includes("Retiring"), "retiring lifecycle shown on chip");
  assert.ok(svg.includes("Not mapped yet"), "gap card rendered in export");
});
