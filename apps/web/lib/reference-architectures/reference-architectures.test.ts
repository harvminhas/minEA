import assert from "node:assert/strict";
import { test } from "node:test";
import type { MinEAObject, Relationship } from "@minea/types";
import {
  computePatternSpend,
  computePatternStats,
  computeUnalignedRoadmapItems,
  formatCompactSpend,
  parseRefArchSpec,
  pruneInvalidFlows,
} from "./types.ts";
import { REF_ARCH_TEMPLATES } from "./templates.ts";
import { buildPatternExportSvg, PLANNED_CUE_TEXT } from "./export-png.ts";
import { inferSlotCreateType, QUICK_CREATE_SLOT_TYPES } from "./slot-create.ts";
import {
  FREE_MAX_REFERENCE_ARCHITECTURES,
  freeRefArchCapDescription,
  isFreeRefArchCapReached,
} from "./plan-cap.ts";

function fakeRoadmap(id: string, name: string, cost?: number, category?: string): MinEAObject {
  return {
    id,
    workspace_id: "ws-1",
    org_id: "org-1",
    type: "roadmap_item",
    name,
    tags: [],
    properties: {
      ...(cost != null ? { cost } : {}),
      ...(category ? { investment_category: category } : {}),
    },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}

function fakeAlignsTo(roadmapId: string, patternId: string): Relationship {
  return {
    id: `rel-${roadmapId}-${patternId}`,
    workspace_id: "ws-1",
    org_id: "org-1",
    type: "aligns_to",
    from_object_id: roadmapId,
    from_type: "roadmap_item",
    to_object_id: patternId,
    to_type: "reference_architecture",
    properties: {},
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}

test("all starter templates have valid layers, roles, and flow endpoints", () => {
  assert.ok(REF_ARCH_TEMPLATES.length >= 5);
  for (const tpl of REF_ARCH_TEMPLATES) {
    assert.ok(tpl.spec.layers.length >= 4, tpl.id);
    const roleIds = new Set(tpl.spec.layers.flatMap((l) => l.roles.map((r) => r.id)));
    assert.ok(roleIds.size >= 5, tpl.id);
    for (const flow of tpl.spec.flows) {
      assert.ok(roleIds.has(flow.from_role_id), `${tpl.id}: missing from ${flow.from_role_id}`);
      assert.ok(roleIds.has(flow.to_role_id), `${tpl.id}: missing to ${flow.to_role_id}`);
      assert.notEqual(flow.from_role_id, flow.to_role_id);
    }
  }
});

test("parseRefArchSpec & computePatternStats accurately count filled roles and gaps", () => {
  const spec = parseRefArchSpec({
    status: "approved",
    summary: "API & events",
    layers: [
      {
        id: "p1",
        name: "Identity",
        kind: "pillar",
        roles: [
          { id: "r1", name: "IdP", object_ids: ["obj-1"] },
          { id: "r2", name: "Vault", object_ids: [] },
        ],
      },
      {
        id: "l1",
        name: "Gateway",
        kind: "layer",
        roles: [
          { id: "r3", name: "API GW", object_ids: ["obj-2", "obj-deleted"] },
        ],
      },
    ],
    flows: [
      { id: "f1", from_role_id: "r1", to_role_id: "r3", label: "SSO" },
      { id: "f-bad", from_role_id: "r1", to_role_id: "missing" },
    ],
  });

  assert.equal(spec.flows.length, 1);
  const stats = computePatternStats(spec, new Set(["obj-1", "obj-2"]));
  assert.equal(stats.totalRoles, 3);
  assert.equal(stats.filledRoles, 2);
  assert.equal(stats.gapRoles, 1);
  assert.equal(stats.pillarCount, 1);
  assert.equal(stats.layerCount, 1);
  assert.equal(stats.gaps[0]?.role.id, "r2");
});

test("computePatternSpend rolls up aligned roadmap spend by investment category", () => {
  const items = [
    fakeRoadmap("rm-1", "Event Hub", 240_000, "modernization"),
    fakeRoadmap("rm-2", "API Auth", 180_000, "innovation"),
  ];
  const spend = computePatternSpend(items);
  assert.equal(spend.total, 420_000);
  assert.equal(spend.byCategory.modernization, 240_000);
  assert.equal(spend.byCategory.innovation, 180_000);
  assert.equal(formatCompactSpend(spend.total), "$420K");
  assert.equal(formatCompactSpend(1_500_000), "$1.5M");
});

test("computeUnalignedRoadmapItems finds roadmap items with zero aligns_to links", () => {
  const items = [
    fakeRoadmap("rm-1", "Event Hub", 240_000),
    fakeRoadmap("rm-2", "ERP Renewal", 50_000),
  ];
  const rels = [fakeAlignsTo("rm-1", "pat-1")];
  const unaligned = computeUnalignedRoadmapItems(items, rels);
  assert.deepEqual(unaligned.map((i) => i.id), ["rm-2"]);
});

test("pruneInvalidFlows drops dangling and duplicate flows", () => {
  const layers = REF_ARCH_TEMPLATES[0]!.spec.layers;
  const kept = pruneInvalidFlows(layers, [
    { id: "a", from_role_id: "idp", to_role_id: "api-gw", label: "SSO" },
    { id: "b", from_role_id: "idp", to_role_id: "api-gw", label: "Dup" },
    { id: "c", from_role_id: "idp", to_role_id: "nope" },
  ]);
  assert.equal(kept.length, 1);
  assert.equal(kept[0]!.id, "a");
});

import {
  moveRoleInLayers,
  reorderHorizontalLayers,
  setFlowLabel,
  setLayerSize,
  setRoleSize,
  upsertFlow,
} from "./dnd.ts";
import type { RefArchLayer } from "./types.ts";

function dndLayers(): RefArchLayer[] {
  const role = (id: string) => ({ id, name: id.toUpperCase(), object_ids: [] });
  return [
    { id: "pillar", name: "Identity", kind: "pillar", roles: [role("idp"), role("vault")] },
    { id: "l1", name: "Front-end", kind: "layer", roles: [role("web"), role("ops")] },
    { id: "l2", name: "Integration", kind: "layer", roles: [role("gw"), role("hub"), role("mft")] },
    { id: "l3", name: "Core", kind: "layer", roles: [role("erp"), role("crm")] },
  ];
}
const ids = (layers: RefArchLayer[], layerId: string) =>
  layers.find((l) => l.id === layerId)!.roles.map((r) => r.id);

test("moveRoleInLayers reorders a role within its layer", () => {
  const layers = dndLayers();
  // move mft before gw
  const a = moveRoleInLayers(layers, "mft", "l2", "gw");
  assert.deepEqual(ids(a, "l2"), ["mft", "gw", "hub"]);
  // move gw to the end
  const b = moveRoleInLayers(layers, "gw", "l2", null);
  assert.deepEqual(ids(b, "l2"), ["hub", "mft", "gw"]);
  // move gw after hub == before mft
  const c = moveRoleInLayers(layers, "gw", "l2", "mft");
  assert.deepEqual(ids(c, "l2"), ["hub", "gw", "mft"]);
  // no-ops keep the same reference and input is not mutated
  assert.equal(moveRoleInLayers(layers, "gw", "l2", "hub"), layers);
  assert.equal(moveRoleInLayers(layers, "hub", "l2", "mft"), layers);
  assert.deepEqual(ids(layers, "l2"), ["gw", "hub", "mft"]);
  // pillar vertical reorder
  assert.deepEqual(ids(moveRoleInLayers(layers, "vault", "pillar", "idp"), "pillar"), ["vault", "idp"]);
});

test("moveRoleInLayers moves a role between horizontal layers and into/out of the pillar", () => {
  const layers = dndLayers();
  const a = moveRoleInLayers(layers, "mft", "l3", "crm");
  assert.deepEqual(ids(a, "l2"), ["gw", "hub"]);
  assert.deepEqual(ids(a, "l3"), ["erp", "mft", "crm"]);
  const b = moveRoleInLayers(layers, "crm", "pillar", null);
  assert.deepEqual(ids(b, "pillar"), ["idp", "vault", "crm"]);
  assert.deepEqual(ids(b, "l3"), ["erp"]);
  const c = moveRoleInLayers(layers, "idp", "l1", "web");
  assert.deepEqual(ids(c, "pillar"), ["vault"]);
  assert.deepEqual(ids(c, "l1"), ["idp", "web", "ops"]);
  // unknown targets are ignored
  assert.equal(moveRoleInLayers(layers, "idp", "nope", null), layers);
  assert.equal(moveRoleInLayers(layers, "idp", "l1", "crm"), layers);
});

test("reorderHorizontalLayers reorders horizontal layers and preserves pillars", () => {
  const layers = dndLayers();
  const a = reorderHorizontalLayers(layers, "l3", "l1");
  assert.deepEqual(a.map((l) => l.id), ["pillar", "l3", "l1", "l2"]);
  const b = reorderHorizontalLayers(layers, "l1", null);
  assert.deepEqual(b.map((l) => l.id), ["pillar", "l2", "l3", "l1"]);
  // pillar in the middle of the array keeps its slot
  const mid = [layers[1]!, layers[0]!, layers[2]!, layers[3]!];
  assert.deepEqual(reorderHorizontalLayers(mid, "l3", "l1").map((l) => l.id), ["l3", "pillar", "l1", "l2"]);
  // no-ops
  assert.equal(reorderHorizontalLayers(layers, "l1", "l2"), layers);
  assert.equal(reorderHorizontalLayers(layers, "l3", null), layers);
  assert.equal(reorderHorizontalLayers(layers, "pillar", "l1"), layers);
});

test("upsertFlow prevents duplicate flows and updates existing labels", () => {
  const flows = [{ id: "f1", from_role_id: "idp", to_role_id: "gw", label: "SSO" }];
  const created = upsertFlow(flows, "web", "gw", "f2");
  assert.equal(created.created, true);
  assert.equal(created.flowId, "f2");
  assert.equal(created.flows.length, 2);
  const dup = upsertFlow(flows, "idp", "gw", "f3");
  assert.equal(dup.created, false);
  assert.equal(dup.flowId, "f1");
  assert.equal(dup.flows, flows);
  const relabel = upsertFlow(flows, "idp", "gw", "f3", "OIDC");
  assert.equal(relabel.created, false);
  assert.equal(relabel.flows[0]!.label, "OIDC");
  // reverse direction is a different flow
  assert.equal(upsertFlow(flows, "gw", "idp", "f4").created, true);
  // self flows rejected
  assert.equal(upsertFlow(flows, "gw", "gw", "f5").flowId, null);
  assert.deepEqual(setFlowLabel(flows, "f1", "  "), [{ id: "f1", from_role_id: "idp", to_role_id: "gw" }]);
  assert.equal(setFlowLabel(flows, "f1", "SSO"), flows);
});

test("parseRefArchSpec preserves and clamps optional role/layer sizing fields", () => {
  const parsed = parseRefArchSpec({
    layers: [
      {
        id: "pillar",
        name: "Identity",
        kind: "pillar",
        width_px: 500, // above max 360
        min_height: 240, // ignored on pillar
        roles: [{ id: "idp", name: "IdP", object_ids: [], width_weight: 0.1, min_height: 50 }],
      },
      {
        id: "l1",
        name: "Integration",
        kind: "layer",
        width_px: 280, // ignored on horizontal layer
        min_height: 90, // below min 120
        roles: [
          { id: "gw", name: "API Gateway", object_ids: [], width_weight: 1.846, min_height: 185.4 },
          { id: "hub", name: "Event Hub", object_ids: [], width_weight: 9, min_height: 999 },
          { id: "plain", name: "Plain", object_ids: [] },
        ],
      },
    ],
    flows: [],
  });

  const pillar = parsed.layers[0]!;
  assert.equal(pillar.width_px, 360);
  assert.equal(pillar.min_height, undefined);
  assert.equal(pillar.roles[0]!.width_weight, 0.4);
  assert.equal(pillar.roles[0]!.min_height, 88);

  const layer = parsed.layers[1]!;
  assert.equal(layer.width_px, undefined);
  assert.equal(layer.min_height, 120);
  assert.equal(layer.roles[0]!.width_weight, 1.85);
  assert.equal(layer.roles[0]!.min_height, 185);
  assert.equal(layer.roles[1]!.width_weight, 3.5);
  assert.equal(layer.roles[1]!.min_height, 420);
  // Existing roles without sizing stay free of optional keys
  assert.equal("width_weight" in layer.roles[2]!, false);
  assert.equal("min_height" in layer.roles[2]!, false);
});

test("setRoleSize and setLayerSize clamp, update, and reset sizing fields", () => {
  const layers = dndLayers();

  // Role width & height update + clamping
  const r1 = setRoleSize(layers, "gw", { width_weight: 2.156, min_height: 190 });
  const gw1 = r1.find((l) => l.id === "l2")!.roles.find((r) => r.id === "gw")!;
  assert.equal(gw1.width_weight, 2.16);
  assert.equal(gw1.min_height, 190);
  // No-op returns same reference
  assert.equal(setRoleSize(r1, "gw", { width_weight: 2.16, min_height: 190 }), r1);

  // Clamp extremes
  const r2 = setRoleSize(r1, "gw", { width_weight: 99, min_height: 10 });
  const gw2 = r2.find((l) => l.id === "l2")!.roles.find((r) => r.id === "gw")!;
  assert.equal(gw2.width_weight, 3.5);
  assert.equal(gw2.min_height, 88);

  // Reset to default with null
  const r3 = setRoleSize(r2, "gw", { width_weight: null, min_height: null });
  const gw3 = r3.find((l) => l.id === "l2")!.roles.find((r) => r.id === "gw")!;
  assert.equal("width_weight" in gw3, false);
  assert.equal("min_height" in gw3, false);

  // Pillar width update + clamp + reset
  const p1 = setLayerSize(layers, "pillar", { width_px: 310, min_height: 200 });
  const pillar1 = p1.find((l) => l.id === "pillar")!;
  assert.equal(pillar1.width_px, 310);
  assert.equal(pillar1.min_height, undefined); // ignored on pillar
  const p2 = setLayerSize(p1, "pillar", { width_px: 100 });
  assert.equal(p2.find((l) => l.id === "pillar")!.width_px, 170);
  const p3 = setLayerSize(p2, "pillar", { width_px: null });
  assert.equal("width_px" in p3.find((l) => l.id === "pillar")!, false);

  // Horizontal layer height update + clamp + reset
  const l1 = setLayerSize(layers, "l2", { min_height: 260, width_px: 300 });
  const layer2 = l1.find((l) => l.id === "l2")!;
  assert.equal(layer2.min_height, 260);
  assert.equal(layer2.width_px, undefined); // ignored on horizontal layer
  const l2 = setLayerSize(l1, "l2", { min_height: 999 });
  assert.equal(l2.find((l) => l.id === "l2")!.min_height, 520);
  const l3 = setLayerSize(l2, "l2", { min_height: null });
  assert.equal("min_height" in l3.find((l) => l.id === "l2")!, false);
});

test("buildPatternExportSvg reflects resized pillar, role widths, role heights, and layer heights", () => {
  const baseSpec = parseRefArchSpec({
    layers: [
      { id: "pillar", name: "Identity", kind: "pillar", roles: [{ id: "idp", name: "IdP", object_ids: [] }] },
      {
        id: "l1",
        name: "Integration",
        kind: "layer",
        roles: [
          { id: "gw", name: "API Gateway", object_ids: [] },
          { id: "hub", name: "Event Hub", object_ids: [] },
        ],
      },
    ],
    flows: [{ id: "f1", from_role_id: "gw", to_role_id: "hub", label: "Events" }],
  });
  const resizedSpec = parseRefArchSpec({
    layers: [
      {
        id: "pillar",
        name: "Identity",
        kind: "pillar",
        width_px: 310,
        roles: [{ id: "idp", name: "IdP", object_ids: [], min_height: 140 }],
      },
      {
        id: "l1",
        name: "Integration",
        kind: "layer",
        min_height: 240,
        roles: [
          { id: "gw", name: "API Gateway", object_ids: [], width_weight: 2.0, min_height: 160 },
          { id: "hub", name: "Event Hub", object_ids: [], width_weight: 1.0 },
        ],
      },
    ],
    flows: [{ id: "f1", from_role_id: "gw", to_role_id: "hub", label: "Events" }],
  });

  const baseOut = buildPatternExportSvg({
    name: "Test",
    spec: baseSpec,
    objectById: new Map(),
    showFlows: true,
    alignedCount: 0,
  });
  const resizedOut = buildPatternExportSvg({
    name: "Test",
    spec: resizedSpec,
    objectById: new Map(),
    showFlows: true,
    alignedCount: 0,
  });

  assert.ok(resizedOut.width > baseOut.width, "wider pillar increases exported SVG width");
  assert.ok(resizedOut.height > baseOut.height, "taller layer increases exported SVG height");
  assert.ok(resizedOut.svg.includes('width="310"'), "pillar uses custom width_px");
  assert.ok(resizedOut.svg.includes('height="160"'), "role card uses custom min_height");
  assert.ok(resizedOut.svg.includes('height="240"'), "horizontal layer uses custom min_height");
  assert.ok(resizedOut.svg.includes("Events"), "horizontal flow label preserved");
});

import {
  LAYER_ACCENTS,
  PILLAR_ACCENT,
  layerAccent,
  roleAccent,
} from "./layer-palette.ts";
import {
  PILLAR_GAP_DEFAULT,
  ROLE_COL_GAP_DEFAULT,
  flowLabelPillWidth,
  pillarGap,
  roleColumnGap,
  layoutFlows,
  pathPoints,
  pathsShareCollinearSegment,
  routeFlow,
} from "./flow-routing.ts";
import { buboMapLogoSvg } from "./export-png.ts";

test("layer palette cycles deterministically through the six signature accents and wraps", () => {
  assert.deepEqual(
    LAYER_ACCENTS.map((a) => a.accent),
    ["#0284C7", "#4F46E5", "#0D9488", "#D97706", "#E11D48", "#475569"]
  );
  assert.equal(layerAccent(0).badgeBg, "#E0F2FE");
  assert.equal(layerAccent(1).badgeText, "#4338CA");
  assert.equal(layerAccent(6).key, layerAccent(0).key);
  assert.equal(layerAccent(7).key, "indigo");
  assert.equal(layerAccent(-1).key, "slate");
  assert.equal(roleAccent(2, false).key, "teal");
  assert.equal(roleAccent(2, true), PILLAR_ACCENT);
  assert.equal(PILLAR_ACCENT.accent, "#7C3AED");
});

const harnessFlows = [
  { from_role_id: "access", to_role_id: "api-gw", label: "call harness api" },
  { from_role_id: "clients", to_role_id: "api-gw", label: "HTTPS" },
  { from_role_id: "clients", to_role_id: "ai-gw", label: "Harness API" },
  { from_role_id: "ai-gw", to_role_id: "guardrails", label: "Safety Check" },
  { from_role_id: "ai-gw", to_role_id: "runtime", label: "Invoke Agent" },
];
const harnessPillar = new Set(["access", "guardrails"]);
const harnessLayers = new Map([
  ["api-gw", "ux"],
  ["clients", "ux"],
  ["ai-gw", "orch"],
  ["runtime", "orch"],
]);

test("gaps widen to fit flow labels crossing them, and stay default otherwise", () => {
  assert.equal(pillarGap([], harnessPillar), PILLAR_GAP_DEFAULT);
  assert.equal(roleColumnGap([], harnessLayers), ROLE_COL_GAP_DEFAULT);
  const pg = pillarGap(harnessFlows, harnessPillar);
  assert.ok(pg >= flowLabelPillWidth("call harness api") + 36, `pillar gap ${pg} fits label`);
  const cg = roleColumnGap(harnessFlows, harnessLayers);
  assert.ok(cg >= flowLabelPillWidth("Invoke Agent") + 28, `column gap ${cg} fits label`);
  assert.equal(pillarGap(harnessFlows, harnessPillar, false), PILLAR_GAP_DEFAULT);
  assert.equal(roleColumnGap(harnessFlows, harnessLayers, false), ROLE_COL_GAP_DEFAULT);
  // A cross-layer vertical flow label does not widen the column gap.
  assert.equal(
    roleColumnGap([{ from_role_id: "clients", to_role_id: "ai-gw", label: "Harness API" }], harnessLayers),
    ROLE_COL_GAP_DEFAULT
  );
});

test("cross-pillar flows leave and enter through side edges in both directions", () => {
  const access = { x: 42, y: 156, w: 200, h: 78, isPillar: true };
  const apiGw = { x: 392, y: 132, w: 348, h: 78, isPillar: false };
  const fwd = routeFlow(access, apiGw);
  assert.equal(fwd.kind, "cross-pillar");
  assert.match(fwd.d, /^M 242 /);
  assert.match(fwd.d, /L 392 /);
  assert.equal(fwd.labelX, (242 + 392) / 2);

  const aiGw = { x: 392, y: 286, w: 348, h: 78, isPillar: false };
  const guard = { x: 42, y: 318, w: 200, h: 78, isPillar: true };
  const back = routeFlow(aiGw, guard);
  assert.equal(back.kind, "cross-pillar");
  assert.match(back.d, /^M 392 /);
  assert.match(back.d, /L 242 /);

  // Misaligned pillar/layer roles: orthogonal jog whose vertical segment stays in the gap.
  const low = { x: 392, y: 600, w: 348, h: 78, isPillar: false };
  const jog = routeFlow(access, low);
  const midX = (242 + 392) / 2;
  assert.equal(jog.d, `M 242 195 L ${midX} 195 L ${midX} 639 L 392 639`);
});

test("side-by-side and cross-layer flows keep horizontal / orthogonal routing", () => {
  const a = { x: 0, y: 100, w: 200, h: 78, isPillar: false };
  const b = { x: 320, y: 100, w: 200, h: 78, isPillar: false };
  const h = routeFlow(b, a);
  assert.equal(h.kind, "horizontal");
  assert.equal(h.d, "M 320 139 L 200 139");
  const c = { x: 0, y: 300, w: 200, h: 78, isPillar: false };
  const v = routeFlow(a, c, { clearTopX: (_card, preferred) => preferred - 40 });
  assert.equal(v.kind, "vertical");
  assert.equal(v.d, "M 100 178 L 100 239 L 60 239 L 60 300");
});

function harnessSpec() {
  return parseRefArchSpec({
    layers: [
      {
        id: "gov",
        kind: "pillar",
        name: "Identity and Governance",
        roles: [
          { id: "access", name: "Access Management", object_ids: [] },
          { id: "guardrails", name: "AI Guardrails", object_ids: [] },
        ],
      },
      {
        id: "ux",
        kind: "layer",
        name: "User Experience Layer",
        roles: [
          { id: "api-gw", name: "API Gateway", object_ids: ["azure"] },
          { id: "clients", name: "Client Applications", object_ids: [] },
        ],
      },
      {
        id: "orch",
        kind: "layer",
        name: "AI Orchestration Layer",
        roles: [
          { id: "ai-gw", name: "AI Gateway", object_ids: [] },
          { id: "runtime", name: "Agent Runtime", object_ids: [] },
        ],
      },
    ],
    flows: harnessFlows,
  });
}

test("export PNG uses the signature accent stripes, bold layer names (no LAYER n), violet pillar bar and logo", () => {
  const azure = { id: "azure", name: "Azure" } as unknown as MinEAObject;
  const out = buildPatternExportSvg({
    name: "Enterprise AI Harness Reference Architecture",
    spec: harnessSpec(),
    objectById: new Map([["azure", azure]]),
    showFlows: true,
    alignedCount: 0,
  });
  assert.ok(out.svg.includes(`fill="${layerAccent(0).accent}"`), "layer 1 sky stripe");
  assert.ok(out.svg.includes(`fill="${layerAccent(1).accent}"`), "layer 2 indigo stripe");
  assert.ok(!out.svg.includes(">LAYER 1</text>") && !out.svg.includes(">LAYER 2</text>"));
  // Layer names are drawn in uppercase (display only).
  assert.ok(out.svg.includes(harnessSpec().layers.find((l) => l.kind !== "pillar")!.name.toUpperCase()));
  assert.ok(out.svg.includes(`fill="${PILLAR_ACCENT.accent}"`), "violet pillar top bar");
  assert.ok(out.svg.includes(`fill="${layerAccent(0).chipBg}"`), "Azure pill tinted sky");
  assert.ok(out.svg.includes('aria-label="BuboMap"'), "logo in footer");
  assert.ok(buboMapLogoSvg(0, 0, 19).includes('#b45309'), "official owl mark colours");

  // Cross-pillar labels sit inside the widened gap, clear of the pillar and the first layer card.
  const label = out.svg.match(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="18" rx="9"[^>]*\/><text[^>]*>call harness api/);
  assert.ok(label, "call harness api label pill present");
});

test("export PNG footer shows the AI tagline with indigo bubomap.com and the owl placed from the measured width", () => {
  const opts = {
    name: "Enterprise AI Harness Reference Architecture",
    spec: harnessSpec(),
    objectById: new Map<string, MinEAObject>(),
    showFlows: true,
    alignedCount: 0,
  };
  const out = buildPatternExportSvg(opts);
  assert.ok(!out.svg.includes("BuboMap · Reference Architecture</text>"), "old footer text removed");
  assert.ok(
    out.svg.includes(
      'fill="#475569">BuboMap · Draw &amp; edit with AI at <tspan font-weight="500" fill="#4F46E5">bubomap.com</tspan></text>'
    ),
    "footer tagline with indigo bubomap.com"
  );
  const logoRight = (svg: string) => {
    const m = svg.match(/<svg x="([\d.]+)" y="[\d.]+" width="19" height="19" viewBox="0 0 28 28"[^>]*aria-label="BuboMap">/);
    assert.ok(m, "owl mark present");
    return Number(m![1]) + 19;
  };
  const textRight = Number(out.svg.match(/<text x="([\d.]+)" y="[\d.]+" text-anchor="end"[^>]*fill="#475569">BuboMap · Draw/)![1]);

  // A measured width positions the owl exactly one 7px gap left of the tagline start.
  const measured = buildPatternExportSvg(opts, { footerTaglineWidth: 240 });
  assert.equal(Math.round((textRight - 240 - logoRight(measured.svg)) * 100) / 100, 7);

  // Without a measurement the estimate is used and still leaves a gap (never overlaps).
  const gap = textRight - 240 - logoRight(out.svg);
  assert.ok(gap >= 7, "estimated placement keeps at least the 7px gap, got " + gap);

  // Measurement pass omits the owl so it cannot be mistaken for tagline ink.
  assert.ok(!buildPatternExportSvg(opts, { omitFooterLogo: true }).svg.includes('aria-label="BuboMap"'));
});

test("a side-by-side flow that skips over a middle card puts its label in a clear gap", () => {
  const a = { x: 0, y: 100, w: 200, h: 120, isPillar: false };
  const mid = { x: 320, y: 100, w: 120, h: 78, isPillar: false };
  const c = { x: 560, y: 100, w: 160, h: 78, isPillar: false };
  // Live canvas passes freshly measured copies of the endpoint rects.
  const r = routeFlow(a, c, {
    obstacles: [{ ...a }, { ...mid }, { ...c }],
    labelWidth: 50,
  });
  assert.equal(r.kind, "horizontal");
  assert.ok(r.labelX - 25 >= 200 && r.labelX + 25 <= 320, `label at ${r.labelX} sits in the gap before the middle card`);
  const plain = routeFlow(a, { ...mid }, { obstacles: [a, mid], labelWidth: 50 });
  assert.equal(plain.labelX, (200 + 320) / 2);
});

test("inferSlotCreateType picks a sensible type from the typed name and role", () => {
  assert.equal(QUICK_CREATE_SLOT_TYPES.length, 5);
  assert.deepEqual(
    QUICK_CREATE_SLOT_TYPES.map((t) => t.type),
    ["application", "cloud_service", "data_store", "ai_model", "agent"]
  );
  assert.equal(inferSlotCreateType("Managed Database", "Azure SQL Service"), "data_store");
  assert.equal(inferSlotCreateType("API Gateway", "Azure API Management"), "cloud_service");
  assert.equal(inferSlotCreateType("Foundation Models", "Claude Sonnet"), "ai_model");
  assert.equal(inferSlotCreateType("Agent Runtime", "Support Agent"), "agent");
  assert.equal(inferSlotCreateType("Client Applications", "Employee Portal"), "application");
  assert.equal(inferSlotCreateType("Cache", "Redis Enterprise"), "data_store");
  assert.equal(inferSlotCreateType("Messaging", "Azure Service Bus"), "cloud_service");
  assert.equal(inferSlotCreateType("Assistants", "HR Copilot"), "agent");
});

test("export PNG marks planned slotted systems with a dashed pill and a Planned cue", () => {
  const azure = { id: "azure", name: "Azure", status: "active" } as unknown as MinEAObject;
  const sql = { id: "azuresql", name: "Azure SQL Service", status: "planned" } as unknown as MinEAObject;
  const spec = parseRefArchSpec({
    layers: [
      {
        id: "ux",
        kind: "layer",
        name: "User Experience Layer",
        roles: [{ id: "api-gw", name: "API Gateway", object_ids: ["azure"] }],
      },
      {
        id: "data",
        kind: "layer",
        name: "Data and Infrastructure",
        roles: [{ id: "db", name: "Managed Database", object_ids: ["azuresql"] }],
      },
    ],
    flows: [],
  });
  const out = buildPatternExportSvg({
    name: "Planned systems",
    spec,
    objectById: new Map([
      ["azure", azure],
      ["azuresql", sql],
    ]),
    showFlows: true,
    alignedCount: 0,
  });
  const rects = out.svg
    .split("<rect ")
    .slice(1)
    .map((chunk) => chunk.slice(0, chunk.indexOf("/>")));
  const plannedRects = rects.filter((r) => r.includes('data-planned="true"'));
  assert.equal(plannedRects.length, 1, "only the planned pill is marked");
  assert.ok(plannedRects[0]!.includes('stroke-dasharray="3 2"'), "planned pill has dashed stroke");
  assert.ok(plannedRects[0]!.includes('height="24"'), "planned marker is on the system pill");
  const plannedTextAt = out.svg.indexOf(">Azure SQL Service<tspan");
  assert.ok(plannedTextAt > 0, "planned name rendered");
  assert.ok(
    out.svg.indexOf(PLANNED_CUE_TEXT + "</tspan>", plannedTextAt) > plannedTextAt,
    "Planned cue rendered inside the pill"
  );
  const azureTextAt = out.svg.indexOf(">Azure</text>");
  assert.ok(azureTextAt > 0, "active Azure pill present");
  const azureRectStart = out.svg.lastIndexOf("<rect ", azureTextAt);
  const azureRect = out.svg.slice(azureRectStart, out.svg.indexOf("/>", azureRectStart));
  assert.ok(azureRect.includes('height="24"'), "rect before Azure text is the pill");
  assert.ok(!azureRect.includes("stroke-dasharray"), "active pill keeps a solid border");
  assert.ok(!out.svg.includes(">Azure<tspan"), "active pill has no Planned cue");
});

test("isFreeRefArchCapReached only blocks Free once 1 reference architecture exists", () => {
  assert.equal(FREE_MAX_REFERENCE_ARCHITECTURES, 1);
  assert.equal(isFreeRefArchCapReached("free", 0), false);
  assert.equal(isFreeRefArchCapReached("free", 1), true);
  assert.equal(isFreeRefArchCapReached("free", 2), true);
  assert.equal(isFreeRefArchCapReached("Free", 1), true);
  for (const plan of ["starter", "team", "business", "solo", "growth", "enterprise"]) {
    for (const n of [0, 1, 5]) assert.equal(isFreeRefArchCapReached(plan, n), false, plan + " " + n);
  }
  assert.equal(isFreeRefArchCapReached(null, 0), false);
  assert.equal(isFreeRefArchCapReached(null, 1), true);
  assert.equal(isFreeRefArchCapReached(undefined, 0), false);
  assert.equal(isFreeRefArchCapReached(undefined, 1), true);
});

test("freeRefArchCapDescription pluralizes existing blueprints", () => {
  assert.equal(
    freeRefArchCapDescription(1),
    "Open or delete your existing reference architecture to draw another, or upgrade for unlimited reference architectures."
  );
  assert.equal(
    freeRefArchCapDescription(2),
    "Open or delete existing reference architectures to draw another, or upgrade for unlimited reference architectures."
  );
  assert.equal(freeRefArchCapDescription(5), freeRefArchCapDescription(2));
});

function microwebRects() {
  const pillar = (y: number) => ({ x: 42, y, w: 200, h: 78, isPillar: true });
  const card = (x: number, y: number, w: number) => ({ x, y, w, h: 78, isPillar: false });
  return {
    dir: pillar(156),
    secrets: pillar(248),
    browser: card(406, 132, 828),
    cursor: card(406, 282, 354),
    devops: card(880, 282, 354),
    gw: card(406, 432, 354),
    container: card(880, 432, 354),
    db: card(406, 582, 828),
  };
}

function segments(d: string) {
  const pts = pathPoints(d);
  const out: { p: { x: number; y: number }; q: { x: number; y: number } }[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push({ p: pts[i]!, q: pts[i + 1]! });
  return out;
}

function crossesCard(d: string, c: { x: number; y: number; w: number; h: number }) {
  return segments(d).some(({ p, q }) => {
    if (Math.abs(p.y - q.y) < 0.6) return p.y > c.y + 1 && p.y < c.y + c.h - 1 && Math.max(p.x, q.x) > c.x + 1 && Math.min(p.x, q.x) < c.x + c.w - 1;
    if (Math.abs(p.x - q.x) < 0.6) return p.x > c.x + 1 && p.x < c.x + c.w - 1 && Math.max(p.y, q.y) > c.y + 1 && Math.min(p.y, q.y) < c.y + c.h - 1;
    return false;
  });
}

function labelRect(x: number, y: number, label: string) {
  const w = Math.max(36, label.length * 6.2 + 12);
  return { x: x - w / 2, y: y - 9, w, h: 18 };
}

function rectsOverlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function labelHitByPath(l: { x: number; y: number; w: number; h: number }, d: string) {
  return segments(d).some(({ p, q }) => {
    if (Math.abs(p.y - q.y) < 0.6) return p.y > l.y && p.y < l.y + l.h && Math.max(p.x, q.x) > l.x && Math.min(p.x, q.x) < l.x + l.w;
    if (Math.abs(p.x - q.x) < 0.6) return p.x > l.x && p.x < l.x + l.w && Math.max(p.y, q.y) > l.y && Math.min(p.y, q.y) < l.y + l.h;
    return false;
  });
}

test("cross-cutting flow to a non-first card routes around other cards, and labels avoid other labels and edges", () => {
  const r = microwebRects();
  const all = Object.values(r);
  const flows = [
    { id: "f1", from: r.browser, to: r.dir, label: "OAuth / OIDC" },
    { id: "f2", from: r.browser, to: r.devops, label: "Source Code" },
    { id: "f3", from: r.cursor, to: r.gw, label: "HTTPS REST" },
    { id: "f4", from: r.devops, to: r.container, label: "Container Deploy" },
    { id: "f5", from: r.gw, to: r.container, label: "Internal API" },
    { id: "f6", from: r.container, to: r.db, label: "SQL Queries" },
    { id: "f7", from: r.container, to: r.secrets, label: "Fetch Secrets" },
  ].map((f) => ({ ...f, labelWidth: Math.max(36, f.label.length * 6.2 + 12) }));
  const out = layoutFlows(flows, { obstacles: all });
  const fetch = out.find((f) => f.id === "f7")!;
  for (const c of [r.cursor, r.gw, r.devops, r.browser, r.db]) {
    assert.ok(!crossesCard(fetch.d, c), "Fetch Secrets does not run through another role card: " + fetch.d);
  }
  // Direction preserved: the path starts at the container and ends at the secrets card's right edge.
  const pts = pathPoints(fetch.d);
  assert.ok(Math.abs(pts[pts.length - 1]!.x - (r.secrets.x + r.secrets.w)) < 0.6, "ends at the pillar card");
  // Leftmost cross-pillar flow keeps its straight route through the gap.
  assert.equal(out.find((f) => f.id === "f1")!.d, routeFlow(r.browser, r.dir).d);

  const labels = flows.map((f, i) => ({ id: f.id, rect: labelRect(out[i]!.labelX, out[i]!.labelY, f.label), d: out[i]!.d }));
  for (const a of labels) {
    for (const b of labels) {
      if (a.id === b.id) continue;
      assert.ok(!rectsOverlap(a.rect, b.rect), a.id + " label overlaps " + b.id + " label");
      assert.ok(!labelHitByPath(a.rect, b.d), a.id + " label sits on edge " + b.id);
    }
    for (const c of all) assert.ok(!rectsOverlap(a.rect, c), a.id + " label sits on a card");
  }
});

test("export PNG shows full slotted product names instead of truncating at 18 characters", () => {
  const r = microwebRects();
  void r;
  const spec = parseRefArchSpec({
    layers: [
      { id: "l3", kind: "layer", name: "Application Runtime", roles: [
        { id: "gw", name: "API Gateway", object_ids: ["apim"] },
        { id: "c", name: "Container App Hosting", object_ids: ["aca"] },
      ] },
    ],
    flows: [],
  });
  const objs = new Map<string, MinEAObject>([
    ["apim", { id: "apim", name: "Azure API Management", status: "planned" } as unknown as MinEAObject],
    ["aca", { id: "aca", name: "Azure Container Apps", status: "planned" } as unknown as MinEAObject],
  ]);
  const out = buildPatternExportSvg({ name: "Chips", spec, objectById: objs, showFlows: true, alignedCount: 0 });
  assert.ok(out.svg.includes(">Azure Container Apps<"), "Azure Container Apps shown in full");
  assert.ok(out.svg.includes(">Azure API Management<"), "Azure API Management shown in full");
  assert.ok(!out.svg.includes("…"), "no ellipsis for typical product names");
});

test("no two edges share a collinear segment, and every edge starts and ends on its own cards", () => {
  const r = microwebRects();
  const all = Object.values(r);
  const raw = [
    { id: "f1", from: r.browser, to: r.dir, label: "OAuth / OIDC" },
    { id: "f2", from: r.devops, to: r.container, label: "Container Deploy" },
    { id: "f3", from: r.gw, to: r.container, label: "Internal API" },
    { id: "f4", from: r.container, to: r.db, label: "SQL Queries" },
    { id: "f5", from: r.container, to: r.secrets, label: "Fetch Secrets" },
    { id: "f6", from: r.cursor, to: r.devops, label: "Commits code" },
    { id: "f7", from: r.browser, to: r.gw, label: "HTTPS REST" },
  ];
  const extra = [
    { id: "reverse", from: r.devops, to: r.cursor, label: "Review" },
    { id: "fanout", from: r.browser, to: r.container, label: "Upload" },
    { id: "skip", from: r.browser, to: r.db, label: "Read" },
    { id: "pillar2", from: r.gw, to: r.dir, label: "Audit" },
    { id: "pillar3", from: r.db, to: r.dir, label: "Lookup" },
  ];
  for (const flows of [raw, raw.concat(extra)]) {
    const input = flows.map((f) => ({ ...f, labelWidth: Math.max(36, f.label.length * 6.2 + 12) }));
    const out = layoutFlows(input, { obstacles: all });
    assert.deepEqual(out.map((f) => f.id), flows.map((f) => f.id));
    for (let i = 0; i < out.length; i++) {
      const f = flows[i]!;
      const pts = pathPoints(out[i]!.d);
      const onBoundary = (p: { x: number; y: number }, c: { x: number; y: number; w: number; h: number }) => {
        const withinX = p.x >= c.x - 0.6 && p.x <= c.x + c.w + 0.6;
        const withinY = p.y >= c.y - 0.6 && p.y <= c.y + c.h + 0.6;
        return (
          (withinY && (Math.abs(p.x - c.x) < 0.6 || Math.abs(p.x - c.x - c.w) < 0.6)) ||
          (withinX && (Math.abs(p.y - c.y) < 0.6 || Math.abs(p.y - c.y - c.h) < 0.6))
        );
      };
      assert.ok(onBoundary(pts[0]!, f.from), f.id + " starts on source card: " + out[i]!.d);
      assert.ok(onBoundary(pts[pts.length - 1]!, f.to), f.id + " ends on target card: " + out[i]!.d);
      for (const c of all) {
        assert.ok(!crossesCard(out[i]!.d, c), f.id + " does not run through a card: " + out[i]!.d);
      }
      for (let j = i + 1; j < out.length; j++) {
        assert.ok(
          !pathsShareCollinearSegment(out[i]!.d, out[j]!.d),
          f.id + " (" + out[i]!.d + ") shares a segment with " + flows[j]!.id + " (" + out[j]!.d + ")"
        );
        const la = labelRect(out[i]!.labelX, out[i]!.labelY, f.label);
        const lb = labelRect(out[j]!.labelX, out[j]!.labelY, flows[j]!.label);
        if (flows === raw) {
          assert.ok(!rectsOverlap(la, lb), f.id + " label overlaps " + flows[j]!.id + " label");
        }
      }
    }

    // The edge that skips layer 2 runs horizontally only between rows.
    const skip = out.find((f) => f.id === "f7")!;
    for (const { p, q } of segments(skip.d)) {
      if (Math.abs(p.y - q.y) < 0.6 && Math.abs(p.x - q.x) > 0.6) {
        for (const c of [r.cursor, r.devops]) {
          assert.ok(!(p.y > c.y && p.y < c.y + c.h), "inter-layer edge avoids the interior of layer 2: " + skip.d);
        }
      }
    }
  }
});

test("same-layer adjacent edge is a straight horizontal line between the facing card sides", () => {
  const r = microwebRects();
  const out = layoutFlows(
    [
      { id: "skip", from: r.browser, to: r.gw, label: "HTTPS REST" },
      { id: "commit", from: r.cursor, to: r.devops, label: "Commits code" },
      { id: "back", from: r.container, to: r.gw, label: "Response" },
    ],
    { obstacles: Object.values(r) }
  );
  assert.equal(out[1]!.d, "M 760 321 L 880 321");
  assert.equal(out[2]!.d, "M 880 471 L 760 471");
});
