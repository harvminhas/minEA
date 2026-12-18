import test from "node:test";
import assert from "node:assert/strict";
import { hostingSplit } from "./hosting-split.ts";
import { viewsHub } from "./hub.ts";
import { rowFromObject, type CatalogRow } from "../model-catalog.ts";

type Obj = { id: string; name: string; type: string; properties?: Record<string, unknown> };
const rowsOf = (objects: Obj[]) => objects.map((o) => rowFromObject({ status: "active", properties: {}, ...o } as never)).filter(Boolean) as CatalogRow[];
const app = (id: string, hosting?: string): Obj => ({ id, name: id, type: "application", properties: hosting ? { hosting_model: hosting } : {} });
const edge = (fromId: string, toId: string, type = "runs_on") => ({ type, fromId, toId });

const objects: Obj[] = [
  app("salesforce", "saas"),
  app("legacy-cloud", "cloud"),
  app("portal", "own_cloud"),
  app("warehouse", "own_cloud"), // Our cloud chosen, tenant not picked yet: still known
  app("orders", "on_premise"),
  app("labels", "on_premise"), // Our server chosen, no server picked: Don't know
  app("autocad", "desktop"),
  app("mystery"),
  app("linked-mystery"),
  { id: "sql01", name: "SQL-01", type: "model" },
  { id: "azure", name: "Azure prod", type: "cloud_service", properties: { platform_kind: "cloud_account" } },
];
const edges = [
  edge("portal", "azure"),
  edge("orders", "sql01"),
  edge("linked-mystery", "sql01", "built_on"),
];

test("on_premise is Our servers, linked or not; no choice and no link is Don't know", () => {
  const split = hostingSplit(rowsOf(objects), edges);
  const bucket = (id: string) => split.apps.find((a) => a.id === id)!.bucket;
  assert.equal(bucket("labels"), "servers");
  assert.deepEqual(split.groups.servers.find((a) => a.id === "labels")!.hosts, []);
  assert.equal(bucket("orders"), "servers");
  assert.equal(bucket("mystery"), "unknown");
  assert.equal(bucket("linked-mystery"), "servers");
  assert.deepEqual(split.groups.servers.find((a) => a.id === "orders")!.hosts.map((h) => h.name), ["SQL-01"]);
});

test("own_cloud is Our cloud, linked or not, never Our servers or Don't know", () => {
  const split = hostingSplit(rowsOf(objects), edges);
  const bucket = (id: string) => split.apps.find((a) => a.id === id)!.bucket;
  assert.equal(bucket("portal"), "ownCloud");
  assert.equal(bucket("warehouse"), "ownCloud");
  assert.equal(bucket("salesforce"), "cloud");
  assert.equal(bucket("legacy-cloud"), "cloud");
  assert.equal(bucket("autocad"), "desktop");
  assert.deepEqual(split.counts, { cloud: 2, ownCloud: 2, servers: 3, desktop: 1, unknown: 1 });
});

test("buckets add up to the total and known + unknown = total", () => {
  const split = hostingSplit(rowsOf(objects), edges);
  const sum = Object.values(split.counts).reduce((a, b) => a + b, 0);
  assert.equal(sum, split.total);
  assert.equal(split.total, 9);
  assert.equal(split.known + split.unknown, split.total);
  assert.equal(split.unknown, 1);
  assert.equal(split.known, 8);
  assert.equal(split.hosts, 2);
});

test("the Where things run card headline, badge and breakdown come from the same split", () => {
  const rows = rowsOf(objects);
  const cards = viewsHub({ rows, edges, objects: objects as never, relationships: [] });
  const card = cards.find((c) => c.id === "hosting")!;
  assert.equal(card.big, "8");
  assert.equal(card.unit, "of 9 known");
  assert.equal(card.pill, "1 unknown");
  assert.equal(card.id === "hosting" && card.preview.unknown, 1);
  assert.equal(card.id === "hosting" && card.preview.servers, 3);
  const p = card.id === "hosting" ? card.preview : null;
  assert.ok(p);
  assert.equal(p!.cloud + p!.ownCloud + p!.servers + p!.desktop, Number(card.big));
  assert.equal(Number(card.big) + p!.unknown, 9);
});
