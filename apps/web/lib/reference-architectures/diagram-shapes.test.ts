import { describe, it } from "node:test";
import { attachToCylinder, cylinderCurveOffset, cylinderHit } from "./diagram-shapes";
import { layoutFlows, pathPoints } from "./flow-routing";
import { buildPatternExportSvg } from "./export-png";
import assert from "node:assert/strict";
import type { MinEAObject, Relationship } from "@minea/types";
import {
  buildSystemLayoutProperties,
  hideItemInLayout,
  layoutFromLiveResult,
  mergeSystemDiagramWithLayout,
  parseSystemArchitectureLayout,
  restoreItemInLayout,
  showItemInLayout,
} from "./system-layout";
import {
  connectionHops,
  entityStoreLinksFrom,
  placeShownEntities,
  resolveConnection,
} from "./system-connections";
import { buildSystemDiagramSpec } from "./system-diagram";

function makeObj(
  id: string,
  name: string,
  type: MinEAObject["type"],
  properties: Record<string, unknown> = {}
): MinEAObject {
  return {
    id,
    org_id: "org-1",
    type,
    name,
    description: null,
    properties,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T12:00:00Z",
  } as MinEAObject;
}

function makeRel(id: string, from: string, to: string, type: Relationship["type"], fromType?: string, toType?: string): Relationship {
  return {
    id,
    org_id: "org-1",
    from_object_id: from,
    to_object_id: to,
    from_type: fromType,
    to_type: toType,
    type,
    properties: {},
    created_at: "2026-10-01T10:00:00Z",
  } as Relationship;
}

describe("distinct diagram shapes", () => {
  const crm = makeObj("crm", "Salesforce", "application");
  const erp = makeObj("erp", "JD Edwards", "application");
  const mule = makeObj("mule", "MuleSoft", "tool", { platform_kind: "integration" });
  const flow = makeObj("flow", "Customer sync", "integration_flow", {
    from: { endpoint_id: "crm" },
    to: { endpoint_id: "erp" },
    via_id: "mule",
    via_name: "MuleSoft",
  });
  const direct = makeObj("direct", "Order file", "integration_flow", {
    from: { endpoint_id: "crm" },
    to: { endpoint_id: "erp" },
  });
  const api = makeObj("api", "Orders API", "api", {
    provider: { provider_id: "erp" },
    consumers: [{ consumer_id: "crm" }],
    gateway: { gateway_id: "mule", gateway_name: "MuleSoft" },
  });
  const event = makeObj("event", "Order placed", "event", {
    producer: { producer_id: "erp" },
    subscribers: [{ subscriber_id: "crm" }],
    broker: { broker_name: "MuleSoft" },
  });
  const store = makeObj("store", "Snowflake", "data_store");
  const store2 = makeObj("store2", "Lake", "data_store");
  const customer = makeObj("cust", "Customer", "data_object");
  const invoice = makeObj("inv", "Invoice", "data_object");
  const objects = [crm, erp, mule, flow, direct, api, event, store, store2, customer, invoice];
  const byId = new Map(objects.map((o) => [o.id, o]));
  const rels = [
    makeRel("r1", "crm", "erp", "integrates_with"),
    makeRel("r2", "crm", "mule", "sends_data_to"),
    makeRel("r3", "crm", "store", "stores_data_in"),
    makeRel("r4", "crm", "flow", "uses"),
  ];

  it("exports distinct shapes for system architecture only", () => {
    const spec = buildSystemDiagramSpec({ selectedId: "crm", depth: 1, objects, relationships: rels })!;
    let layout = layoutFromLiveResult(spec);
    for (const id of ["flow", "direct", "api", "event"]) layout = showItemInLayout(layout, "connection", id);
    for (const id of ["cust", "inv"]) layout = showItemInLayout(layout, "entity", id);
    const merged = mergeSystemDiagramWithLayout({
      selectedId: "crm", depth: 1, objects, relationships: rels, savedLayout: layout,
      entityStoreLinks: [{ entityId: "cust", storeId: "store" }],
    })!;
    assert.equal(merged.spec.flows.find((f) => linkKind(f.id, "conn-api"))?.connection_kind, "API");

    const options = { name: "CRM", spec: merged.spec, objectById: byId, showFlows: true, alignedCount: 0 };
    const { svg } = buildPatternExportSvg({ ...options, systemArchitecture: true });
    assert.match(svg, /data-shape="cylinder"/);
    assert.match(svg, /data-shape="entity-in-store"/);
    assert.match(svg, /data-shape="entity"/);
    for (const kind of ["Flow", "API", "Event"]) assert.ok(svg.includes('data-connection-tag="' + kind + '"'), kind);
    assert.ok(svg.includes("Data store"));

    const reference = buildPatternExportSvg(options).svg;
    assert.equal(reference.includes('data-shape="cylinder"'), false);
    assert.equal(reference.includes("data-connection-tag="), false);
  });

  it("attaches lines to the curved top and bottom of a cylinder", () => {
    const storeRect = { x: 0, y: 100, w: 200, h: 120 };
    const top = attachToCylinder({ x: 20, y: 100 }, { x: 20, y: 50 }, storeRect);
    assert.ok(top.y > 100 && top.y < 119);
    assert.equal(top.y, Math.round((100 + cylinderCurveOffset(20, storeRect)) * 100) / 100);
    const bottom = attachToCylinder({ x: 180, y: 220 }, { x: 180, y: 280 }, storeRect);
    assert.ok(bottom.y < 220 && bottom.y > 201);
    assert.deepEqual(attachToCylinder({ x: 100, y: 100 }, { x: 100, y: 50 }, storeRect), { x: 100, y: 100 });

    const above = { x: -60, y: 0, w: 160, h: 50, isPillar: false };
    const below = { ...storeRect, isPillar: false, cylinder: true };
    const [flow] = layoutFlows([{ id: "f", from: above, to: below }], { obstacles: [above, below] });
    const pts = pathPoints(flow!.d);
    const end = pts[pts.length - 1]!;
    assert.equal(end.x, pts[pts.length - 2]!.x);
    assert.ok(Math.abs(end.y - (below.y + cylinderCurveOffset(end.x, below))) < 0.2);
  });

  it("excludes the transparent corners from the cylinder hit area", () => {
    assert.equal(cylinderHit(1, 1, 200, 120), false);
    assert.equal(cylinderHit(199, 119, 200, 120), false);
    assert.equal(cylinderHit(100, 1, 200, 120), true);
    assert.equal(cylinderHit(100, 60, 200, 120), true);
    assert.equal(cylinderHit(1, 60, 200, 120), true);
  });
});

function linkKind(id: string, prefix: string): boolean {
  return id.startsWith(prefix);
}
