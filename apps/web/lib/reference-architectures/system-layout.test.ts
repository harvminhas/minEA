import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { MinEAObject, Relationship } from "@minea/types";
import {
  addLayerToLayout,
  buildSystemLayoutProperties,
  deleteLayerFromLayout,
  groupSystemArchitectureLayouts,
  hideSystemInLayout,
  insertLayerInLayout,
  moveHorizontalLayerStep,
  isSystemArchitectureObject,
  isSystemArchitectureProperties,
  layoutFromLiveResult,
  mergeSystemDiagramWithLayout,
  moveSystemInLayout,
  parseSystemArchitectureLayout,
  placeAddedRoleSystemInLayout,
  renameLayerInLayout,
  resizeBoxInLayout,
  resizeLayerInLayout,
  restoreHiddenSystemInLayout,
} from "./system-layout";
import {
  approvedBlueprintChoices,
  countBlueprintFamilies,
  groupBlueprintFamilies,
} from "./versioning";
import { workspaceHasApprovedBlueprint } from "../ai/agents-page";
import { buildSystemDiagramSpec, classifySystemLayer } from "./system-diagram";

function makeObj(
  id: string,
  name: string,
  type: MinEAObject["type"],
  properties: Record<string, unknown> = {},
  updatedAt = "2026-10-01T12:00:00Z"
): MinEAObject {
  return {
    id,
    org_id: "org-1",
    type,
    name,
    description: null,
    properties,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: updatedAt,
  } as MinEAObject;
}

function makeRel(
  id: string,
  from: string,
  to: string,
  type: Relationship["type"] = "integrates_with"
): Relationship {
  return {
    id,
    org_id: "org-1",
    from_object_id: from,
    to_object_id: to,
    type,
    properties: {},
    created_at: "2026-10-01T10:00:00Z",
  } as Relationship;
}

describe("system-layout: live merge, editing, legacy copies & reference filtering", () => {
  const sf = makeObj("sf", "Salesforce", "application", { category: "CRM" });
  const portal = makeObj("portal", "Customer Portal", "application", { category: "Portal" });
  const snowflake = makeObj("snow", "Snowflake", "data_store", { category: "Data warehouse" });
  const okta = makeObj("okta", "Okta", "technology", { category: "Identity" });
  const aws = makeObj("aws", "AWS", "hosting_environment", { category: "Cloud" });
  const stripe = makeObj("stripe", "Stripe", "application", { category: "Payments" });
  const erp = makeObj("erp", "NetSuite ERP", "application", { category: "ERP" });

  const baseObjects = [sf, portal, snowflake, okta, aws, stripe, erp];
  const baseRels = [
    makeRel("r1", "portal", "sf", "integrates_with"),
    makeRel("r2", "sf", "snow", "stores_data_in"),
    makeRel("r3", "sf", "okta", "depends_on"),
    makeRel("r4", "sf", "aws", "hosted_on"),
  ];

  it("merges live map data with a saved layout (custom layers, placements, role labels, live flows)", () => {
    const initial = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: null,
    });
    assert.ok(initial);
    assert.equal(initial.newSystemIds.size, 0);

    let layout = layoutFromLiveResult(initial);
    layout = addLayerToLayout(layout, "layer", "custom-billing", "Billing & revenue");
    layout = renameLayerInLayout(layout, "custom-billing", "Commercial apps");
    layout = moveSystemInLayout(layout, "portal", "custom-billing", null);

    const merged = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: layout,
    });
    assert.ok(merged);
    const customLayer = merged.spec.layers.find((l) => l.id === "custom-billing");
    assert.ok(customLayer);
    assert.equal(customLayer.name, "Commercial apps");
    assert.deepEqual(
      customLayer.roles.map((r) => r.object_ids[0]),
      ["portal"]
    );
    assert.ok(merged.customLayerIds.has("custom-billing"));
    // Flows are still recomputed live between portal and sf across the new layer
    assert.ok(
      merged.flowLinks.some((fl) => fl.fromObjectId === "portal" && fl.toObjectId === "sf")
    );
  });

  it("auto-places newly connected systems into their default layer and marks them with New", () => {
    const initial = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: null,
    })!;
    const saved = layoutFromLiveResult(initial);

    // Add a relationship to Stripe elsewhere in the map
    const withStripeRels = [...baseRels, makeRel("r-stripe", "sf", "stripe", "integrates_with")];
    const merged = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: withStripeRels,
      depth: 1,
      savedLayout: saved,
    })!;

    assert.ok(merged.newSystemIds.has("stripe"), "Stripe should be marked New");
    assert.ok(!merged.newSystemIds.has("portal"), "Existing systems should not be marked New");
    const stripeLayer = merged.spec.layers.find((l) =>
      l.roles.some((r) => r.object_ids[0] === "stripe")
    );
    assert.ok(stripeLayer, "Stripe should be auto-placed into a layer");
  });

  it("hides and restores systems cleanly", () => {
    const initial = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: null,
    })!;
    const hiddenLayout = hideSystemInLayout(layoutFromLiveResult(initial), "snow");

    const hiddenMerged = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: hiddenLayout,
    })!;
    assert.ok(!hiddenMerged.nodes.some((n) => n.id === "snow"));
    assert.deepEqual(
      hiddenMerged.hiddenNodes.map((n) => n.id),
      ["snow"]
    );
    assert.ok(!hiddenMerged.spec.flows.some((f) => f.to_role_id === "sys-role-snow"));

    const restoredLayout = restoreHiddenSystemInLayout(hiddenLayout, "snow");
    const restoredMerged = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: restoredLayout,
    })!;
    assert.ok(restoredMerged.nodes.some((n) => n.id === "snow"));
    assert.equal(restoredMerged.hiddenNodes.length, 0);
  });

  it("deleting a layer moves its systems back to their automatic layers without deleting anything", () => {
    const initial = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: null,
    })!;
    let layout = layoutFromLiveResult(initial);
    layout = addLayerToLayout(layout, "layer", "custom-1", "Temp layer");
    layout = moveSystemInLayout(layout, "snow", "custom-1", null);
    layout = moveSystemInLayout(layout, "portal", "custom-1", null);

    const afterDelete = deleteLayerFromLayout(layout, "custom-1", initial.autoLayerByObjId);
    assert.ok(!afterDelete.layers.some((l) => l.id === "custom-1"));

    const merged = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: afterDelete,
    })!;
    // Both systems are still present in their automatic layers
    const snowLayer = merged.spec.layers.find((l) => l.roles.some((r) => r.object_ids[0] === "snow"));
    const portalLayer = merged.spec.layers.find((l) => l.roles.some((r) => r.object_ids[0] === "portal"));
    assert.equal(snowLayer?.id, "sys-layer-data");
    assert.equal(portalLayer?.id, "sys-layer-applications");
  });

  it("add-role places and pins a system beyond depth while its relationship exists, and drops it once removed", () => {
    // ERP is 2 hops away (portal -> erp), so at depth=1 it is outside default scope
    const relsWithErp = [...baseRels, makeRel("r-erp", "portal", "erp", "integrates_with")];
    const initial = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: relsWithErp,
      depth: 1,
      savedLayout: null,
    })!;
    assert.ok(!initial.nodes.some((n) => n.id === "erp"));

    let layout = layoutFromLiveResult(initial);
    layout = addLayerToLayout(layout, "layer", "custom-fin", "Finance");
    layout = placeAddedRoleSystemInLayout(layout, "custom-fin", "erp", "General ledger");

    const pinned = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: relsWithErp,
      depth: 1,
      savedLayout: layout,
    })!;
    assert.ok(pinned.nodes.some((n) => n.id === "erp"), "Pinned beyond-depth system stays visible");
    assert.equal(pinned.roleLabels["erp"], "General ledger");
    const finLayer = pinned.spec.layers.find((l) => l.id === "custom-fin");
    assert.deepEqual(
      finLayer?.roles.map((r) => r.object_ids[0]),
      ["erp"]
    );

    // Once its relationship is removed from the map, it drops cleanly
    const afterRelRemoved = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: layout,
    })!;
    assert.ok(!afterRelRemoved.nodes.some((n) => n.id === "erp"));
  });

  it("classifies legacy status:current copies, picks most-recent updated as primary, and preserves older copies as backups", () => {
    const legacyOlder = makeObj(
      "copy-old",
      "Salesforce architecture",
      "reference_architecture",
      {
        status: "current",
        selected_system_id: "sf",
        layers: [
          {
            id: "sys-layer-apps",
            name: "Old layer name",
            kind: "layer",
            roles: [{ id: "r1", name: "Salesforce", object_ids: ["sf"] }],
          },
        ],
      },
      "2026-10-01T10:00:00Z"
    );
    const legacyNewer = makeObj(
      "copy-new",
      "Salesforce architecture (v2)",
      "reference_architecture",
      {
        status: "current",
        selected_system_id: "sf",
        layers: [
          {
            id: "custom-saved",
            name: "Newer saved layer",
            kind: "layer",
            roles: [{ id: "r1", name: "Salesforce", object_ids: ["sf"] }],
          },
        ],
      },
      "2026-10-05T15:00:00Z"
    );
    const normalDraft = makeObj(
      "bp-1",
      "Cloud Target",
      "reference_architecture",
      { status: "draft", layers: [] },
      "2026-10-06T12:00:00Z"
    );
    const normalApproved = makeObj(
      "bp-2",
      "AI Standard",
      "reference_architecture",
      { status: "approved", layers: [] },
      "2026-10-06T12:00:00Z"
    );
    const newStyleLayout = makeObj(
      "layout-portal",
      "Customer Portal architecture",
      "reference_architecture",
      buildSystemLayoutProperties("portal", {
        version: 1,
        layers: [{ id: "sys-layer-apps", name: "Applications", kind: "layer", systemIds: ["portal"] }],
        hiddenSystemIds: [],
        pinnedSystemIds: [],
        seenSystemIds: ["portal"],
        roleLabels: {},
        customLayerIds: [],
      }),
      "2026-10-07T12:00:00Z"
    );

    assert.equal(isSystemArchitectureObject(legacyOlder), true);
    assert.equal(isSystemArchitectureObject(legacyNewer), true);
    assert.equal(isSystemArchitectureObject(newStyleLayout), true);
    assert.equal(isSystemArchitectureObject(normalDraft), false);
    assert.equal(isSystemArchitectureObject(normalApproved), false);
    assert.equal(isSystemArchitectureProperties({ architecture_kind: "system_architecture" }), true);
    assert.equal(isSystemArchitectureProperties({ status: "current" }), true);
    assert.equal(isSystemArchitectureProperties({ status: "approved" }), false);

    const grouped = groupSystemArchitectureLayouts([
      legacyOlder,
      legacyNewer,
      normalDraft,
      normalApproved,
      newStyleLayout,
    ]);
    const sfGroup = grouped.find((g) => g.systemId === "sf");
    assert.ok(sfGroup);
    assert.equal(sfGroup.primary.id, "copy-new", "Most recently updated copy wins");
    assert.deepEqual(
      sfGroup.backups.map((b) => b.id),
      ["copy-old"],
      "Older copies stay untouched as backups"
    );

    const parsedLegacy = parseSystemArchitectureLayout(legacyNewer);
    assert.ok(parsedLegacy);
    assert.equal(parsedLegacy.layers[0]?.name, "Newer saved layer");
    assert.deepEqual(parsedLegacy.layers[0]?.systemIds, ["sf"]);
  });

  it("excludes system layouts and legacy current copies from Reference architectures lists, counts, and AI Agents checks", () => {
    const legacyCurrent = makeObj("copy-1", "Salesforce architecture", "reference_architecture", {
      status: "current",
      selected_system_id: "sf",
    });
    const newSystemLayout = makeObj("layout-1", "Portal architecture", "reference_architecture", {
      architecture_kind: "system_architecture",
      selected_system_id: "portal",
      lifecycle_status: "approved", // even if someone set approved, architecture_kind excludes it
    });
    const realApproved = makeObj("bp-approved", "Enterprise AI Blueprint", "reference_architecture", {
      lifecycle_status: "approved",
      layers: [],
    });
    const realDraft = makeObj("bp-draft", "Data Lakehouse", "reference_architecture", {
      status: "draft",
      layers: [],
    });

    const all = [legacyCurrent, newSystemLayout, realApproved, realDraft];
    assert.equal(countBlueprintFamilies(all), 2);
    assert.deepEqual(
      groupBlueprintFamilies(all).map((f) => f.primary.id).sort(),
      ["bp-approved", "bp-draft"]
    );
    assert.deepEqual(
      approvedBlueprintChoices(all).map((o) => o.blueprint.id),
      ["bp-approved"]
    );
    assert.equal(workspaceHasApprovedBlueprint([legacyCurrent, newSystemLayout]), false);
    assert.equal(workspaceHasApprovedBlueprint(all), true);
  });

  it("inserts a custom layer at any horizontal position and moves layers up/down", () => {
    const initial = mergeSystemDiagramWithLayout({
      selectedId: "sf",
      objects: baseObjects,
      relationships: baseRels,
      depth: 1,
      savedLayout: null,
    })!;
    let layout = layoutFromLiveResult(initial);
    const beforeH = layout.layers.filter((l) => l.kind !== "pillar").map((l) => l.id);
    layout = insertLayerInLayout(layout, 1, "custom-mid", "Middle tier");
    const afterInsert = layout.layers.filter((l) => l.kind !== "pillar").map((l) => l.id);
    assert.equal(afterInsert[1], "custom-mid");
    assert.equal(afterInsert.length, beforeH.length + 1);

    layout = moveHorizontalLayerStep(layout, "custom-mid", "up");
    assert.equal(layout.layers.filter((l) => l.kind !== "pillar")[0]?.id, "custom-mid");
    layout = moveHorizontalLayerStep(layout, "custom-mid", "down");
    assert.equal(layout.layers.filter((l) => l.kind !== "pillar")[1]?.id, "custom-mid");
  });

  it("merges two-way relationships into one bidirectional edge with combined label and both relationship IDs", () => {
    const jde = makeObj("jde", "JD Edwards", "application", { category: "ERP" });
    const mule = makeObj("mule", "MuleSoft", "tool", { category: "Integration" });
    const twoWayRels = [
      makeRel("r-fwd", "jde", "mule", "sends_data_to"),
      makeRel("r-rev", "mule", "jde", "sends_data_to"),
    ];
    const spec = buildSystemDiagramSpec({
      selectedId: "jde",
      depth: 1,
      objects: [jde, mule],
      relationships: twoWayRels,
    })!;
    assert.equal(spec.spec.flows.length, 1);
    assert.equal(spec.spec.flows[0]?.bidirectional, true);
    assert.equal(spec.spec.flows[0]?.label, "Sends & receives data");
    assert.deepEqual(spec.flowLinks[0]?.relationshipIds.sort(), ["r-fwd", "r-rev"]);
    assert.equal(classifySystemLayer(mule, twoWayRels, "jde"), "integration");
    const intPlat = makeObj("boomi", "Boomi", "cloud_service", { platform_kind: "integration" });
    assert.equal(classifySystemLayer(intPlat, [], "jde"), "integration");
  });

  it("does not emit false identity gap when an app signs in via identity provider or SSO relationship", () => {
    const entra = makeObj("entra", "Entra ID", "cloud_service", { category: "Identity" });
    const appA = makeObj("app-a", "App A", "application");
    const appB = makeObj("app-b", "App B", "application", { sso_provider: "Entra ID" });
    const rels = [
      makeRel("auth-1", "app-a", "entra", "authenticates_via"),
      makeRel("link-ab", "app-a", "app-b", "sends_data_to"),
    ];
    const spec = buildSystemDiagramSpec({
      selectedId: "app-a",
      depth: 1,
      objects: [appA, appB, entra],
      relationships: rels,
    })!;
    const idGaps = spec.gaps.filter((g) => g.kind === "identity");
    assert.equal(idGaps.length, 0);
  });

  it("persists resized box and layer sizes in system_layout and reads them back", () => {
    const base = layoutFromLiveResult(
      buildSystemDiagramSpec({
        selectedId: "jde",
        depth: 1,
        objects: [makeObj("jde", "JD Edwards", "application")],
        relationships: [],
      })!
    );
    const sized = resizeLayerInLayout(
      resizeBoxInLayout(base, "jde", { width_px: 260.4, min_height: 120 }),
      base.layers[0]!.id,
      { min_height: 220 }
    );
    const props = buildSystemLayoutProperties(sized);
    const obj = makeObj("layout", "JD Edwards architecture", "reference_architecture", props);
    const parsed = parseSystemArchitectureLayout(obj)!;
    assert.deepEqual(parsed.boxSizes?.jde, { width_px: 260, min_height: 120 });
    assert.equal(parsed.layers.find((l) => l.id === base.layers[0]!.id)?.min_height, 220);
    const reset = resizeBoxInLayout(parsed, "jde", { width_px: null, min_height: null });
    assert.equal(reset.boxSizes?.jde, undefined);
  });
});
