import assert from "node:assert/strict";
import { test } from "node:test";
import { detailSorIds, entitySorApps } from "./entity-sor";
import type { Relationship } from "@minea/types";

const apps = new Map([
  ["jde", { id: "jde", name: "JD Edwards" }],
  ["ns", { id: "ns", name: "NetSuite" }],
  ["sf", { id: "sf", name: "Salesforce" }],
]);

test("owner_system_ids wins and keeps order", () => {
  const got = entitySorApps({ id: "e", properties: { owner_system_ids: ["ns", "jde"], owner_system_id: "jde" } }, apps);
  assert.deepEqual(got.map((a) => a.name), ["NetSuite", "JD Edwards"]);
});

test("empty owner_system_ids means cleared, even if a legacy relationship exists", () => {
  const rels = [
    { type: "owns", from_type: "application", from_object_id: "sf", to_type: "data_object", to_object_id: "e" },
  ] as unknown as Relationship[];
  assert.deepEqual(entitySorApps({ id: "e", properties: { owner_system_ids: [] } }, apps, rels), []);
});

test("legacy single owner_system_id and relationship fallback", () => {
  assert.deepEqual(entitySorApps({ id: "e", properties: { owner_system_id: "sf" } }, apps).map((a) => a.id), ["sf"]);
  const rels = [
    { type: "owns", from_type: "application", from_object_id: "jde", to_type: "data_object", to_object_id: "e" },
  ] as unknown as Relationship[];
  assert.deepEqual(entitySorApps({ id: "e", properties: {} }, apps, rels).map((a) => a.id), ["jde"]);
  assert.deepEqual(entitySorApps({ id: "e", properties: {} }, apps, []), []);
});

test("detail ids fall back to the legacy single field", () => {
  assert.deepEqual(detailSorIds({ owner_system_ids: ["a", "b", "a"] }), ["a", "b"]);
  assert.deepEqual(detailSorIds({ owner_system_id: "a" }), ["a"]);
  assert.deepEqual(detailSorIds({ owner_system_ids: [], owner_system_id: "a" }), []);
});
