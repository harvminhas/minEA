import assert from "node:assert/strict";
import { test } from "node:test";
import type { MinEAObject, Relationship } from "@minea/types";
import {
  computeAlignedInstances,
  computeSlotMappingSummary,
  planVersionUpgrade,
  suggestPrefillSlots,
  withUpdatedBlueprintSlot,
} from "./slot-mapping.ts";

function obj(id: string, type: MinEAObject["type"], name: string, properties: Record<string, unknown> = {}): MinEAObject {
  return {
    id,
    workspace_id: "ws-1",
    org_id: "org-1",
    type,
    name,
    status: "active",
    properties,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  } as MinEAObject;
}

function rel(
  id: string,
  type: string,
  fromId: string,
  fromType: string,
  toId: string,
  toType: string,
  attributes?: Record<string, unknown>
): Relationship {
  return {
    id,
    workspace_id: "ws-1",
    org_id: "org-1",
    type,
    from_object_id: fromId,
    from_type: fromType,
    to_object_id: toId,
    to_type: toType,
    attributes: attributes ?? {},
    created_at: "2026-12-01T00:00:00Z",
  } as unknown as Relationship;
}

const bpV1 = obj("bp-v1", "reference_architecture", "Reference AI Harness", {
  blueprint_family_id: "bp-v1",
  version: 1,
  lifecycle_status: "superseded",
  layers: [
    {
      id: "l1",
      name: "Control Plane",
      kind: "layer",
      roles: [
        { id: "agent-orchestrator", name: "Agent Orchestrator", object_ids: [] },
        { id: "model-gateway", name: "Model Gateway", object_ids: [] },
        { id: "foundation-model", name: "Foundation Model", object_ids: [] },
        { id: "policy-pii-guardrails", name: "Policy & PII Guardrails", object_ids: [] },
      ],
    },
  ],
  flows: [],
});

const bpV2 = obj("bp-v2", "reference_architecture", "Reference AI Harness", {
  blueprint_family_id: "bp-v1",
  version: 2,
  lifecycle_status: "approved",
  layers: [
    {
      id: "l1",
      name: "Control Plane",
      kind: "layer",
      roles: [
        { id: "agent-orchestrator", name: "Agent Orchestrator", object_ids: [] },
        { id: "model-gateway", name: "Model Gateway", object_ids: [] },
        { id: "foundation-model", name: "Foundation Model", object_ids: [] },
        { id: "policy-pii-guardrails", name: "Policy & PII Guardrails", object_ids: [] },
        { id: "ai-eval-audit-log", name: "AI Eval & Audit Log", object_ids: [] },
      ],
    },
  ],
  flows: [],
});

const n8n = obj("plat-n8n", "tool", "n8n");
const claude = obj("mod-claude", "ai_model", "Claude 3.5 Sonnet");
const agent = obj(
  "ag-1",
  "agent",
  "AP Exception Triage",
  withUpdatedBlueprintSlot({}, "bp-v1", "model-gateway", { status: "bypassed" })
);
const app = obj("app-1", "application", "Invoice Portal");

const rels: Relationship[] = [
  rel("r-align", "aligns_to", "ag-1", "agent", "bp-v1", "reference_architecture"),
  rel("r-align-app", "aligns_to", "app-1", "application", "bp-v2", "reference_architecture"),
  rel("r-built", "built_on", "ag-1", "agent", "plat-n8n", "tool"),
  rel("r-model", "uses_model", "ag-1", "agent", "mod-claude", "ai_model"),
  rel("r-slot-1", "uses", "ag-1", "agent", "plat-n8n", "tool", {
    blueprint_id: "bp-v1",
    blueprint_block_id: "agent-orchestrator",
    blueprint_block_name: "Agent Orchestrator",
  }),
  rel("r-slot-2", "uses", "ag-1", "agent", "mod-claude", "ai_model", {
    blueprint_id: "bp-v1",
    blueprint_block_id: "foundation-model",
    blueprint_block_name: "Foundation Model",
  }),
];

const allObjects = [bpV1, bpV2, n8n, claude, agent, app];

test("computes instance drift (mapped, bypassed, unmapped) and version drift (v2 available)", () => {
  const summary = computeSlotMappingSummary(agent, allObjects, rels);
  assert.ok(summary);
  assert.equal(summary.blueprintVersion, 1);
  assert.equal(summary.mappedCount, 2);
  assert.equal(summary.bypassedCount, 1);
  assert.equal(summary.unmappedCount, 1);
  assert.equal(summary.requiredCount, 4);
  assert.equal(summary.driftStatus, "partial");
  assert.deepEqual(summary.gaps, ["Model Gateway bypassed", "Policy & PII Guardrails unmapped"]);
  assert.equal(summary.newerApprovedVersion?.id, "bp-v2");
  assert.equal(summary.newerApprovedVersionNumber, 2);
});

test("suggests smart prefill slots from existing built_on and uses_model links", () => {
  const freshAgent = obj("ag-fresh", "agent", "Fresh Bot");
  const freshRels = [
    rel("r-b", "built_on", "ag-fresh", "agent", "plat-n8n", "tool"),
    rel("r-m", "uses_model", "ag-fresh", "agent", "mod-claude", "ai_model"),
  ];
  const suggestions = suggestPrefillSlots(freshAgent, bpV1, [bpV1, n8n, claude, freshAgent], freshRels);
  assert.deepEqual(
    suggestions.map((s) => [s.blockId, s.target.id]),
    [
      ["agent-orchestrator", "plat-n8n"],
      ["foundation-model", "mod-claude"],
    ]
  );
});

test("plans v1 -> v2 upgrade carrying over matching block IDs and highlighting new v2 slots", () => {
  const plan = planVersionUpgrade(agent, bpV1, bpV2, rels);
  assert.deepEqual(plan.carriedSlots.map((c) => c.blockId), ["agent-orchestrator", "foundation-model"]);
  assert.deepEqual(plan.carriedOverrides, { "model-gateway": { status: "bypassed" } });
  assert.deepEqual(plan.newBlockIds, ["ai-eval-audit-log"]);
  assert.deepEqual(plan.droppedBlockIds, []);
});

test("computes aligned instances for both agents and applications on a blueprint version", () => {
  const onV1 = computeAlignedInstances(bpV1, allObjects, rels);
  assert.deepEqual(onV1.map((x) => x.object.id), ["ag-1"]);
  const onV2 = computeAlignedInstances(bpV2, allObjects, rels);
  assert.deepEqual(onV2.map((x) => x.object.id), ["app-1"]);
});

test("unslotting a mapped slot (delete tagged uses rel) and a bypassed slot (clear override) returns them to unmapped and updates counts", () => {
  const before = computeSlotMappingSummary(agent, allObjects, rels);
  assert.ok(before);
  assert.equal(before.mappedCount, 2);

  // Unslot the mapped Foundation Model slot: its slot-tagged `uses` relationship is deleted.
  const foundation = before.slots.find((s) => s.blockId === "foundation-model");
  assert.equal(foundation?.status, "mapped");
  assert.equal(foundation?.relationship?.id, "r-slot-2");
  const afterMappedUnslot = rels.filter((r) => r.id !== foundation!.relationship!.id);
  const s1 = computeSlotMappingSummary(agent, allObjects, afterMappedUnslot);
  assert.ok(s1);
  const f1 = s1.slots.find((s) => s.blockId === "foundation-model");
  assert.equal(f1?.status, "unmapped");
  assert.equal(f1?.targetObject, null);
  assert.equal(s1.mappedCount, 1);
  // The agent's plain uses_model link to Claude is not a slot link and stays untouched.
  assert.ok(afterMappedUnslot.some((r) => r.id === "r-model"));

  // Unslot the bypassed Model Gateway slot: the block entry is removed from blueprint_slots.
  const clearedProps = withUpdatedBlueprintSlot(agent.properties, "bp-v1", "model-gateway", null);
  assert.deepEqual(clearedProps.blueprint_slots, {});
  const clearedAgent = { ...agent, properties: clearedProps } as MinEAObject;
  const s2 = computeSlotMappingSummary(clearedAgent, [bpV1, bpV2, n8n, claude, clearedAgent, app], rels);
  assert.ok(s2);
  assert.equal(s2.slots.find((s) => s.blockId === "model-gateway")?.status, "unmapped");
  assert.equal(s2.bypassedCount, 0);
  assert.equal(s2.unmappedCount, 2);

  // Other blueprints' overrides are preserved when clearing one block.
  const multi = withUpdatedBlueprintSlot(
    withUpdatedBlueprintSlot({}, "bp-other", "x", { status: "na" }),
    "bp-v1",
    "model-gateway",
    { status: "bypassed" }
  );
  assert.deepEqual(withUpdatedBlueprintSlot(multi, "bp-v1", "model-gateway", null).blueprint_slots, {
    "bp-other": { x: { status: "na" } },
  });
});
