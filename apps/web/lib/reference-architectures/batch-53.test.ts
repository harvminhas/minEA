import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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


describe("batch 53: entity links, sizing inputs and measured export", () => {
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


  const mergedWith = (extra: Partial<Parameters<typeof mergeSystemDiagramWithLayout>[0]> = {}) => {
    let layout = layoutFromLiveResult(buildSystemDiagramSpec({ selectedId: "crm", depth: 1, objects, relationships: rels })!);
    layout = showItemInLayout(layout, "entity", "cust");
    layout = showItemInLayout(layout, "entity", "inv");
    return mergeSystemDiagramWithLayout({
      selectedId: "crm", depth: 1, objects, relationships: rels, savedLayout: layout,
      entityStoreLinks: [{ entityId: "cust", storeId: "store" }],
      ...extra,
    })!;
  };
  const rolesOf = (m: ReturnType<typeof mergedWith>) => m.spec.layers.flatMap((l) => l.roles);

  it("holds shown entities back until the batched store links resolve", () => {
    const held = mergedWith({ holdShownEntities: true });
    assert.equal(rolesOf(held).some((r) => r.object_ids.includes("cust") || r.object_ids.includes("inv")), false);
    assert.equal(rolesOf(held).some((r) => r.entity_chips?.length), false);
    assert.deepEqual(held.effectiveLayout.shownEntityIds, ["cust", "inv"]);

    const ready = mergedWith();
    const store = rolesOf(ready).find((r) => r.object_ids.includes("store"));
    assert.ok(store?.entity_chips?.some((c) => c.id === "cust"));
    assert.ok(rolesOf(ready).some((r) => r.object_ids.includes("inv")));
  });

  it("uses measured live geometry for system architecture export only", () => {
    const merged = mergedWith();
    const base = { name: "CRM", spec: merged.spec, objectById: byId, showFlows: true, alignedCount: 0 };
    const plain = buildPatternExportSvg({ ...base, systemArchitecture: true });
    const measuredLayout = {
      width: 1500,
      height: 1200,
      layers: Object.fromEntries(merged.spec.layers.map((l, i) => [l.id, { x: 10 + i * 3, y: 20 + i * 150, w: 900 + i, h: 130 }])),
      roles: Object.fromEntries(rolesOf(merged).map((r, i) => [r.id, { x: 40 + i * 11, y: 60 + i * 17, w: 150 + i, h: 70 + i }])),
    };
    const out = buildPatternExportSvg({ ...base, systemArchitecture: true, measuredLayout });
    assert.equal(out.width, 28 * 2 + 1500);
    const cards = Array.from(out.svg.matchAll(/data-export-card="([^"]+)"/g)).map((m) => m[1]!.split(",").map(Number));
    for (const role of rolesOf(merged).filter((r) => !r.gap && r.object_ids.length > 0)) {
      const m = measuredLayout.roles[role.id]!;
      assert.ok(cards.some((c) => Math.abs(c[0]! - (m.x + 28)) < 0.01 && Math.abs(c[1]! - (m.y + 28 + 74)) < 0.01 && Math.abs(c[2]! - m.w) < 0.01 && Math.abs(c[3]! - m.h) < 0.01), role.id);
    }
    const layerRects = Array.from(out.svg.matchAll(/data-export-header="([^"]+)"/g)).map((m) => m[1]!.split(",").map(Number));
    for (const layer of merged.spec.layers) {
      const m = measuredLayout.layers[layer.id]!;
      assert.ok(layerRects.some((c) => Math.abs(c[0]! - (m.x + 28)) < 0.01 && Math.abs(c[2]! - m.w) < 0.01), layer.id);
    }
    // Reference architecture export ignores measured geometry.
    const ref = buildPatternExportSvg({ ...base, measuredLayout });
    const refPlain = buildPatternExportSvg(base);
    assert.equal(ref.width, refPlain.width);
    assert.notEqual(plain.width, out.width);
  });

  it("exports full normal-length layer names and wraps long pillar names onto two lines", () => {
    const merged = mergedWith();
    const original = merged.spec.layers.find((l) => l.kind !== "pillar")!;
    const longNormal = "Customer experience and digital service delivery channels everywhere";
    const horizontal = { ...original, name: longNormal };
    const pillar = { ...original, id: "pillar-test", kind: "pillar" as const, name: "Identity and Governance" };
    const spec = { ...merged.spec, layers: [pillar, horizontal, ...merged.spec.layers.filter((l) => l.id !== original.id && l.kind !== "pillar")] };
    for (const systemArchitecture of [false, true]) {
      const { svg } = buildPatternExportSvg({ name: "CRM", spec, objectById: byId, showFlows: false, alignedCount: 0, systemArchitecture });
      assert.ok(svg.includes(">" + longNormal.toUpperCase() + "</text>"));
      assert.ok(svg.includes(">IDENTITY AND</text>"));
      assert.ok(svg.includes(">GOVERNANCE</text>"));
      const huge = { ...horizontal, name: "Very long layer name ".repeat(12) };
      const cut = buildPatternExportSvg({ name: "CRM", spec: { ...spec, layers: [huge] }, objectById: byId, showFlows: false, alignedCount: 0, systemArchitecture });
      assert.ok(!cut.svg.includes(">" + huge.name.toUpperCase() + "</text>"));
      assert.match(cut.svg, /VERY LONG LAYER NAME[^<]*…<\/text>/);
    }
  });

  it("draws layer names in uppercase with letter spacing in the export", () => {
    const merged = mergedWith();
    const { svg } = buildPatternExportSvg({ name: "CRM", spec: merged.spec, objectById: byId, showFlows: true, alignedCount: 0, systemArchitecture: true });
    assert.match(svg, /letter-spacing="0.06em"[^>]*>APPLICATIONS</);
    assert.equal(merged.spec.layers.find((l) => l.name === "Applications")?.name, "Applications");
  });
});

describe("batch 53: batched link loading and entity sizing wiring", () => {
  const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
  it("loads entity-to-store links with one batched read keyed by the shown entities", () => {
    const live = readFileSync(join(root, "components/reference-architectures/LiveSystemDiagram.tsx"), "utf8");
    assert.ok(live.includes("dataApi.entityStoreLinks("), "uses the batched endpoint");
    assert.ok(!live.includes("dataApi.getEntity(") && !live.includes("dataApi.getStore("), "no per-record detail reads");
    assert.ok(live.includes("staleTime: Infinity"), "cached for the diagram session");
    assert.ok(live.includes("holdShownEntities: !entityLinksReady"), "holds shown entities until links resolve");
    const client = readFileSync(join(root, "lib/api-client.ts"), "utf8");
    assert.ok(client.includes("/data/entity-store-links?entity_ids="));
    const api = readFileSync(join(root, "../api/app/routers/data_layer.py"), "utf8");
    assert.ok(api.includes('@router.get("/entity-store-links"'));
  });
  it("standalone entity cards size to content unless resized", () => {
    const preview = readFileSync(join(root, "components/reference-architectures/SystemDiagramPreview.tsx"), "utf8");
    assert.ok(preview.includes('isEntity && !boxSizeOf(obj.id)?.min_height && "self-start"'));
  });
  it("export receives the live measured layout and observes cards for resize", () => {
    const preview = readFileSync(join(root, "components/reference-architectures/SystemDiagramPreview.tsx"), "utf8");
    assert.ok(preview.includes("measuredLayout: measureDiagramLayout()"));
    const effect = preview.slice(preview.indexOf("const ro = new ResizeObserver("));
    const ret = effect.indexOf("return () => {");
    assert.ok(effect.indexOf("roleRefs.current.values()") < ret && effect.indexOf("layerBoxRefs.current.values()") < ret, "observe loops run before return");
  });
});
