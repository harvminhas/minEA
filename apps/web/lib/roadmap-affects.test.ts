import assert from "node:assert/strict";
import { test } from "node:test";
import {
  affectsFromRelationships,
  diffAffectsRelationships,
  filterAndGroupAffectsCandidates,
  isRoadmapAffectsTargetType,
  roadmapAffectsTypeBadge,
  type RoadmapAffectsRef,
} from "./roadmap-affects.ts";

const SAMPLE: RoadmapAffectsRef[] = [
  { object_id: "c1", object_name: "Order Management", object_type: "capability" },
  { object_id: "a2", object_name: "Salesforce", object_type: "application" },
  { object_id: "a1", object_name: "ERP Core", object_type: "solution" },
  { object_id: "p1", object_name: "Azure", object_type: "cloud_service" },
  { object_id: "s1", object_name: "DC-SQL-01", object_type: "model" },
];

test("filterAndGroupAffectsCandidates groups and sorts by type without Products", () => {
  const groups = filterAndGroupAffectsCandidates(SAMPLE, "");
  assert.deepEqual(
    groups.map((g) => [g.key, g.label, g.items.map((i) => i.object_name)]),
    [
      ["systems", "Applications", ["ERP Core", "Salesforce"]],
      ["platforms", "Platforms", ["Azure"]],
      ["servers", "Servers", ["DC-SQL-01"]],
      ["capabilities", "Capabilities", ["Order Management"]],
    ]
  );
  assert.equal(isRoadmapAffectsTargetType("product"), false);
  assert.equal(roadmapAffectsTypeBadge("cloud_service"), "Platform");
  assert.equal(roadmapAffectsTypeBadge("model"), "Server");
  assert.equal(roadmapAffectsTypeBadge("capability"), "Capability");
  assert.equal(roadmapAffectsTypeBadge("application"), "Application");
});

test("filterAndGroupAffectsCandidates matches name and group aliases", () => {
  assert.deepEqual(
    filterAndGroupAffectsCandidates(SAMPLE, "azur").flatMap((g) => g.items.map((i) => i.object_id)),
    ["p1"]
  );
  assert.deepEqual(
    filterAndGroupAffectsCandidates(SAMPLE, "platform").flatMap((g) => g.items.map((i) => i.object_id)),
    ["p1"]
  );
  assert.deepEqual(
    filterAndGroupAffectsCandidates(SAMPLE, "server").flatMap((g) => g.items.map((i) => i.object_id)),
    ["s1"]
  );
  assert.deepEqual(
    filterAndGroupAffectsCandidates(SAMPLE, "system").flatMap((g) => g.items.map((i) => i.object_id)),
    ["a1", "a2"]
  );
});

test("diffAffectsRelationships keeps unchanged links, deletes removed ones, and creates new ones", () => {
  const existing = [
    { id: "r1", type: "affects", from_type: "roadmap_item" as const, to_object_id: "a2" },
    { id: "r2", type: "affects", from_type: "roadmap_item" as const, to_object_id: "p1" },
    { id: "r3", type: "resolves", from_type: "roadmap_item" as const, to_object_id: "d1" },
  ];
  const desired: RoadmapAffectsRef[] = [
    { object_id: "a2", object_name: "Salesforce", object_type: "application" },
    { object_id: "c1", object_name: "Order Management", object_type: "capability" },
  ];
  const diff = diffAffectsRelationships(existing, desired);
  assert.deepEqual(diff.toDelete, ["r2"]);
  assert.deepEqual(diff.toCreate.map((d) => d.object_id), ["c1"]);
});

test("affectsFromRelationships extracts only affects links from the roadmap item", () => {
  const rels = [
    { id: "r1", type: "affects", from_object_id: "rm1", from_type: "roadmap_item" as const, to_object_id: "p1", to_type: "cloud_service" as const },
    { id: "r2", type: "resolves", from_object_id: "rm1", from_type: "roadmap_item" as const, to_object_id: "d1", to_type: "tech_debt" as const },
    { id: "r3", type: "affects", from_object_id: "rm2", from_type: "roadmap_item" as const, to_object_id: "a2", to_type: "application" as const },
  ];
  const names = new Map([
    ["p1", { name: "Azure", type: "cloud_service" }],
    ["a2", { name: "Salesforce", type: "application" }],
  ]);
  const res = affectsFromRelationships(rels, "rm1", names);
  assert.deepEqual(res, [{ object_id: "p1", object_name: "Azure", object_type: "cloud_service" }]);
});
