import { describe, it } from "node:test";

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

import { countSystemGaps, filterSystemGaps, resizeBoxInLayout, setShowGapsInLayout, type SystemArchitectureLayout } from "./system-layout";
import { labelRectsOverlap, placeSystemLabels, type LabelRect } from "./label-placement";
import { connectionLabelWidth } from "./diagram-shapes";
import type { LayoutFlowInput } from "./flow-routing";

describe("hidden gaps and label placement", () => {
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

  const build = (layout?: SystemArchitectureLayout) =>
    mergeSystemDiagramWithLayout({
      selectedId: "crm", depth: 1, objects, relationships: rels, savedLayout: layout,
      entityStoreLinks: [{ entityId: "cust", storeId: "store" }],
    })!;

  it("defaults gaps to hidden and persists the per-system toggle across other layout edits", () => {
    const initial = build();
    assert.equal(countSystemGaps(initial.spec.layers), 3);
    assert.equal(initial.effectiveLayout.showGaps, undefined);
    assert.equal(countSystemGaps(filterSystemGaps(initial.spec.layers, false)), 0);
    assert.deepEqual(filterSystemGaps(initial.spec.layers, true), initial.spec.layers);

    const roundTrip = (layout: SystemArchitectureLayout) =>
      parseSystemArchitectureLayout(makeObj("layout", "Layout", "reference_architecture", buildSystemLayoutProperties(layout)))!;
    const shown = roundTrip(setShowGapsInLayout(initial.effectiveLayout, true));
    assert.equal(shown.showGaps, true);
    const merged = build(shown);
    assert.equal(merged.effectiveLayout.showGaps, true);
    const resized = roundTrip(resizeBoxInLayout(merged.effectiveLayout, "crm", { width_px: 240 }));
    assert.equal(resized.showGaps, true);
    const hidden = roundTrip(setShowGapsInLayout(resized, false));
    assert.equal(hidden.showGaps, false);
    assert.equal(build(hidden).effectiveLayout.showGaps, false);

    const other = mergeSystemDiagramWithLayout({ selectedId: "erp", depth: 1, objects, relationships: rels })!;
    assert.notEqual(other.effectiveLayout.showGaps, true);
  });

  it("never exports system architecture gaps, including pillar and layer counts", () => {
    const initial = build();
    for (const showGaps of [false, true]) {
      const merged = build(setShowGapsInLayout(initial.effectiveLayout, showGaps));
      const options = { name: "CRM", spec: merged.spec, objectById: byId, showFlows: true, alignedCount: 0 };
      const { svg } = buildPatternExportSvg({ ...options, systemArchitecture: true });
      assert.equal(svg.includes("Not mapped yet"), false);
      assert.doesNotMatch(svg, /\d+ missing/);
      assert.equal(svg.includes("No data store linked"), false);
      assert.ok(svg.includes("Snowflake"));
      assert.equal(countSystemGaps(merged.spec.layers), 3);
      // Reference architecture exports keep their existing unfilled slots.
      assert.ok(buildPatternExportSvg(options).svg.includes("Not mapped yet"));
    }
  });

  it("places crowded connection and edge labels without overlapping labels, cards or layer headers", () => {
    const cards = [
      { x: 0, y: 250, w: 300, h: 110, isPillar: false },
      { x: 380, y: 250, w: 300, h: 110, isPillar: false },
      { x: 0, y: 60, w: 300, h: 100, isPillar: false },
      { x: 380, y: 60, w: 300, h: 100, isPillar: false },
    ];
    const headers = [
      { x: 0, y: 30, w: 700, h: 28 },
      { x: 0, y: 220, w: 700, h: 28 },
    ];
    const flows: LayoutFlowInput[] = Array.from({ length: 12 }, (_, i) => {
      const connection = i % 3 !== 0;
      const label = connection ? "Connection " + i + " · Flow" : "Sends data " + i;
      return {
        id: "f" + i,
        from: cards[i % 2]!,
        to: cards[i % 2 === 0 ? 1 : 0]!,
        label,
        labelWidth: connection ? connectionLabelWidth(label) : Math.max(44, label.length * 6.6 + 16),
      };
    });
    const routed = layoutFlows(flows, { obstacles: cards });
    const input = flows.map((f, i) => ({
      d: routed[i]!.d,
      labelX: routed[i]!.labelX,
      labelY: routed[i]!.labelY,
      label: { w: f.labelWidth!, h: i % 3 !== 0 ? 24 : 18 },
    }));
    const bounds = { x: 0, y: 0, w: 720, h: 620 };
    const placed = placeSystemLabels(input, { cards, headers, bounds });
    assert.deepEqual(placeSystemLabels(input, { cards, headers, bounds }), placed);
    const rects = input.map((f, i) => ({
      x: placed[i]!.labelX - f.label.w / 2,
      y: placed[i]!.labelY - f.label.h / 2,
      w: f.label.w,
      h: f.label.h,
    }));
    rects.forEach((r, i) => {
      for (const o of [...cards, ...headers]) assert.equal(labelRectsOverlap(r, o), false, "label " + i + " overlaps obstacle");
      for (let j = i + 1; j < rects.length; j++) assert.equal(labelRectsOverlap(r, rects[j]!), false, "labels " + i + " and " + j);
    });
  });

  it("exports a crowded system diagram with separate edge labels away from cards and headers", () => {
    const initial = build();
    let layout = initial.effectiveLayout;
    const extra = Array.from({ length: 5 }, (_, i) =>
      makeObj("extra" + i, "Sync " + i, "integration_flow", {
        from: { endpoint_id: "crm" },
        to: { endpoint_id: "erp" },
        via_id: "mule",
        via_name: "MuleSoft",
      })
    );
    const all = [...objects, ...extra];
    for (const id of ["flow", "direct", "api", "event", ...extra.map((o) => o.id)]) layout = showItemInLayout(layout, "connection", id);
    const merged = mergeSystemDiagramWithLayout({ selectedId: "crm", depth: 1, objects: all, relationships: rels, savedLayout: layout })!;
    const { svg } = buildPatternExportSvg({
      name: "CRM", spec: merged.spec, objectById: new Map(all.map((o) => [o.id, o])),
      showFlows: true, alignedCount: 0, systemArchitecture: true,
    });
    const labels = readExportLabels(svg);
    const obstacles: LabelRect[] = Array.from(svg.matchAll(/data-export-(?:card|header)="([^"]+)"/g)).map((m) => {
      const [x, y, w, h] = m[1]!.split(",").map(Number);
      return { x: x!, y: y!, w: w!, h: h! };
    });
    assert.ok(obstacles.length > 0);
    for (const label of labels) {
      for (const obstacle of obstacles) assert.equal(labelRectsOverlap(label, obstacle), false);
    }
    assert.ok(labels.length >= 12, "labels: " + labels.length);
    labels.forEach((r, i) => {
      for (let j = i + 1; j < labels.length; j++) {
        assert.equal(labelRectsOverlap(r, labels[j]!), false, "export labels " + i + " and " + j);
      }
    });
  });
});

function readExportLabels(svg: string): LabelRect[] {
  return Array.from(svg.matchAll(/<g data-export-edge-label="true">(.*?)<\/g>/g)).map((m) => {
    const content = m[1]!;
    const poly = content.match(/<polygon points="([^"]+)"/);
    if (poly) {
      const pts = poly[1]!.split(" ").map((p) => p.split(",").map(Number));
      const xs = pts.map((p) => p[0]!);
      const ys = pts.map((p) => p[1]!);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    const rect = content.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/)!;
    return { x: Number(rect[1]), y: Number(rect[2]), w: Number(rect[3]), h: Number(rect[4]) };
  });
}
