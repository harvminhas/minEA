import { describe, it } from "node:test";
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

describe("integration and data layers", () => {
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

  it("persists shown and hidden connection and entity ids in system_layout", () => {
    const spec = buildSystemDiagramSpec({ selectedId: "crm", depth: 1, objects, relationships: rels });
    assert.ok(spec);
    let layout = layoutFromLiveResult(spec!);
    layout = showItemInLayout(layout, "connection", "flow");
    layout = showItemInLayout(layout, "entity", "cust");
    layout = hideItemInLayout(layout, "connection", "flow");
    const props = buildSystemLayoutProperties(layout);
    const parsed = parseSystemArchitectureLayout({ properties: props, description: null });
    assert.deepEqual(parsed?.shownConnectionIds, ["flow"]);
    assert.deepEqual(parsed?.hiddenConnectionIds, ["flow"]);
    assert.deepEqual(parsed?.shownEntityIds, ["cust"]);
    const restored = restoreItemInLayout(parsed!, "connection", "flow");
    assert.deepEqual(restored.hiddenConnectionIds, []);
    assert.deepEqual(restored.shownConnectionIds, ["flow"]);
  });

  it("resolves endpoints and via for flows, APIs and events", () => {
    const f = resolveConnection(flow, rels, byId)!;
    assert.deepEqual(f.fromIds, ["crm"]);
    assert.deepEqual(f.toIds, ["erp"]);
    assert.equal(f.viaId, "mule");
    const a = resolveConnection(api, [], byId)!;
    assert.deepEqual(a.fromIds, ["erp"]);
    assert.deepEqual(a.toIds, ["crm"]);
    assert.equal(a.viaId, "mule");
    const e = resolveConnection(event, [], byId)!;
    assert.deepEqual(e.fromIds, ["erp"]);
    assert.deepEqual(e.toIds, ["crm"]);
    assert.equal(e.viaId, "mule");
    const legacy = makeObj("legacy", "Legacy flow", "integration_flow", {
      sources: { systems: [{ system_id: "crm" }] },
      destinations: { systems: [{ system_id: "erp" }] },
      carrier: { carrier_id: "mule" },
    });
    const l = resolveConnection(legacy, [], byId)!;
    assert.deepEqual(l.fromIds, ["crm"]);
    assert.deepEqual(l.toIds, ["erp"]);
    assert.equal(l.viaId, "mule");
  });

  it("draws a connection through its platform, or directly when there is no via", () => {
    const on = new Set(["crm", "erp", "mule"]);
    const through = connectionHops(resolveConnection(flow, rels, byId)!, on);
    assert.equal(through.length, 2);
    assert.deepEqual(through.map((h) => [h.fromObjectId, h.toObjectId]), [["crm", "mule"], ["mule", "erp"]]);
    assert.equal(through[0]!.label, "Customer sync · Flow");
    const straight = connectionHops(resolveConnection(direct, [], byId)!, on);
    assert.deepEqual(straight.map((h) => [h.fromObjectId, h.toObjectId]), [["crm", "erp"]]);
    const missingEnd = connectionHops(resolveConnection(flow, rels, byId)!, new Set(["crm", "mule"]));
    assert.deepEqual(missingEnd.map((h) => [h.fromObjectId, h.toObjectId]), [["crm", "mule"]]);
    const viaOff = connectionHops(resolveConnection(flow, rels, byId)!, new Set(["crm", "erp"]));
    assert.deepEqual(viaOff.map((h) => [h.fromObjectId, h.toObjectId]), [["crm", "erp"]]);
  });

  it("does not auto-show connection records, and shows picked ones", () => {
    const auto = mergeSystemDiagramWithLayout({
      selectedId: "crm",
      depth: 2,
      objects,
      relationships: rels,
      savedLayout: null,
    });
    assert.ok(auto);
    const autoIds = auto!.spec.layers.flatMap((l) => l.roles.flatMap((r) => r.object_ids));
    assert.equal(autoIds.includes("flow"), false);

    const spec = buildSystemDiagramSpec({ selectedId: "crm", depth: 1, objects, relationships: rels })!;
    let layout = layoutFromLiveResult(spec);
    const before = mergeSystemDiagramWithLayout({
      selectedId: "crm",
      depth: 1,
      objects,
      relationships: rels,
      savedLayout: layout,
    })!;
    const beforeIds = before.spec.layers.flatMap((l) => l.roles.flatMap((r) => r.object_ids));
    assert.equal(beforeIds.includes("flow"), false);
    assert.equal(before.spec.flows.some((f) => f.id.startsWith("conn-")), false);

    layout = showItemInLayout(layout, "connection", "flow");
    layout = showItemInLayout(layout, "connection", "direct");
    const shown = mergeSystemDiagramWithLayout({
      selectedId: "crm",
      depth: 1,
      objects,
      relationships: rels,
      savedLayout: layout,
    })!;
    const hops = shown.spec.flows.filter((f) => f.id.startsWith("conn-"));
    assert.equal(hops.filter((f) => f.id.includes("flow")).length, 2);
    assert.equal(hops.filter((f) => f.id.includes("direct")).length, 1);
    const muleRole = shown.spec.layers.flatMap((l) => l.roles).find((r) => r.object_ids[0] === "mule");
    assert.ok(muleRole?.interfaces?.some((i) => i.id === "flow" && i.name === "Customer sync" && i.kind === "Flow"));
    assert.equal(shown.flowLinks.filter((l) => l.connectionId === "flow").length, 2);

    const hidden = mergeSystemDiagramWithLayout({
      selectedId: "crm",
      depth: 1,
      objects,
      relationships: rels,
      savedLayout: hideItemInLayout(layout, "connection", "flow"),
    })!;
    assert.equal(hidden.spec.flows.some((f) => f.id.includes("conn-flow")), false);
  });

  it("places shown entities as chips in every linked store, otherwise as their own box", () => {
    const links = entityStoreLinksFrom(
      [
        { subjectType: "data_entity", subjectId: "cust", entityKind: "data_store", entityId: "store", linkKind: "stored_in" },
        { subjectType: "data_store", subjectId: "store2", entityKind: "data_object", entityId: "cust", linkKind: "stores" },
      ],
      [makeRel("c1", "store", "inv", "contains", "data_store", "data_object")]
    );
    const placed = placeShownEntities(["cust", "inv"], byId, new Set(["store", "store2"]), links);
    assert.deepEqual(placed.chipsByStore.get("store")?.map((e) => e.id).sort(), ["cust", "inv"]);
    assert.deepEqual(placed.chipsByStore.get("store2")?.map((e) => e.id), ["cust"]);
    assert.equal(placed.loose.length, 0);

    const loose = placeShownEntities(["inv"], byId, new Set(), links);
    assert.deepEqual(loose.loose.map((e) => e.id), ["inv"]);

    const spec = buildSystemDiagramSpec({ selectedId: "crm", depth: 1, objects, relationships: rels })!;
    let layout = showItemInLayout(layoutFromLiveResult(spec), "entity", "cust");
    layout = showItemInLayout(layout, "entity", "inv");
    const merged = mergeSystemDiagramWithLayout({
      selectedId: "crm",
      depth: 1,
      objects,
      relationships: rels,
      savedLayout: layout,
      entityStoreLinks: links.filter((l) => l.entityId === "cust"),
    })!;
    const roles = merged.spec.layers.flatMap((l) => l.roles);
    const storeRole = roles.find((r) => r.object_ids[0] === "store");
    assert.ok(storeRole?.entity_chips?.some((c) => c.id === "cust"));
    assert.ok(roles.some((r) => r.object_ids[0] === "inv"));
    assert.equal(roles.some((r) => r.object_ids[0] === "cust"), false);
  });
});
