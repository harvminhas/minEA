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
