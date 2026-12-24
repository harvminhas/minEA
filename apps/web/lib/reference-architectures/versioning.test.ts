import assert from "node:assert/strict";
import { test } from "node:test";
import type { MinEAObject } from "@minea/types";
import {
  approvedBlueprintChoices,
  buildApproveProperties,
  buildNewVersionProperties,
  buildSupersedeProperties,
  countBlueprintFamilies,
  formatBlueprintVersionBadge,
  groupBlueprintFamilies,
  isBlueprintLocked,
  readBlueprintVersionMeta,
} from "./versioning.ts";
import { isFreeRefArchCapReached } from "./plan-cap.ts";

function makeBp(id: string, name: string, properties: Record<string, unknown> = {}): MinEAObject {
  return {
    id,
    workspace_id: "ws-1",
    org_id: "org-1",
    type: "reference_architecture",
    name,
    status: "active",
    properties,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  } as MinEAObject;
}

test("legacy blueprints without version fields default to v1 Draft with familyId === id", () => {
  const legacy = makeBp("bp-legacy", "Legacy Pattern", { layers: [], flows: [] });
  const meta = readBlueprintVersionMeta(legacy);
  assert.deepEqual(meta, {
    familyId: "bp-legacy",
    version: 1,
    lifecycleStatus: "draft",
    approvedAt: undefined,
    parentVersionId: undefined,
  });
  assert.equal(isBlueprintLocked(legacy), false);
  assert.equal(formatBlueprintVersionBadge(legacy), "v1 · Draft");
});

test("supports draft -> approved -> v2 draft -> superseded lifecycle preserving block IDs and family cap", () => {
  const v1Draft = makeBp("bp-1", "Reference AI Harness", {
    layers: [
      {
        id: "l-1",
        name: "Models",
        kind: "layer",
        roles: [
          { id: "model-gateway", name: "Model Gateway", object_ids: [] },
          { id: "foundation-model", name: "Foundation Model", object_ids: [] },
        ],
      },
    ],
    flows: [],
  });

  const v1Approved = makeBp("bp-1", "Reference AI Harness", buildApproveProperties(v1Draft, "2026-12-10T12:00:00Z"));
  assert.equal(readBlueprintVersionMeta(v1Approved).lifecycleStatus, "approved");
  assert.equal(isBlueprintLocked(v1Approved), true);

  const v2Draft = makeBp("bp-2", "Reference AI Harness", buildNewVersionProperties(v1Approved, [v1Approved]));
  const v2Meta = readBlueprintVersionMeta(v2Draft);
  assert.equal(v2Meta.familyId, "bp-1");
  assert.equal(v2Meta.version, 2);
  assert.equal(v2Meta.lifecycleStatus, "draft");
  assert.equal(v2Meta.parentVersionId, "bp-1");
  assert.equal(isBlueprintLocked(v2Draft), false);

  const v2Layers = v2Draft.properties?.layers as { roles: { id: string }[] }[];
  assert.deepEqual(v2Layers[0].roles.map((r) => r.id), ["model-gateway", "foundation-model"]);

  const v2Approved = makeBp("bp-2", "Reference AI Harness", buildApproveProperties(v2Draft, "2026-12-20T12:00:00Z"));
  const v1Superseded = makeBp("bp-1", "Reference AI Harness", buildSupersedeProperties(v1Approved));
  assert.equal(readBlueprintVersionMeta(v1Superseded).lifecycleStatus, "superseded");
  assert.equal(isBlueprintLocked(v1Superseded), true);

  const families = groupBlueprintFamilies([v1Superseded, v2Approved]);
  assert.equal(families.length, 1);
  assert.equal(families[0].primary.id, "bp-2");
  assert.equal(families[0].latestApproved?.id, "bp-2");
  assert.deepEqual(families[0].versions.map((v) => v.id), ["bp-2", "bp-1"]);

  const choices = approvedBlueprintChoices([v1Superseded, v2Approved]);
  assert.equal(choices.length, 1);
  assert.equal(choices[0].blueprint.id, "bp-2");
  assert.equal(choices[0].version, 2);

  assert.equal(countBlueprintFamilies([v1Superseded, v2Approved]), 1);
  assert.equal(isFreeRefArchCapReached("free", countBlueprintFamilies([v1Superseded, v2Approved])), true);
  assert.equal(isFreeRefArchCapReached("pro", countBlueprintFamilies([v1Superseded, v2Approved])), false);
});
