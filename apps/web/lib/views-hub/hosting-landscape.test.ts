import test from "node:test";
import assert from "node:assert/strict";
import { compactMoney, hostingLandscape } from "./hosting-landscape.ts";
import { rowFromObject, type CatalogRow } from "../model-catalog.ts";

type Obj = { id: string; name: string; type: string; properties?: Record<string, unknown> };
const rowsOf = (objects: Obj[]) => objects.map((o) => rowFromObject({ status: "active", properties: {}, ...o } as never)).filter(Boolean) as CatalogRow[];
const app = (id: string, hosting?: string, extra: Record<string, unknown> = {}): Obj => ({ id, name: id, type: "application", properties: { ...(hosting ? { hosting_model: hosting } : {}), ...extra } });
const edge = (fromId: string, toId: string, type = "runs_on") => ({ type, fromId, toId });
const today = new Date("2026-12-18T12:00:00Z");

const objects: Obj[] = [
  app("salesforce", "saas", { annual_cost: 17900 }),
  app("zoom", "saas"),
  app("portal", "own_cloud", { annual_cost: 6000 }),
  app("sandbox", "own_cloud"),
  app("orders", "on_premise", { annual_cost: 4000 }),
  app("billing", "on_premise"),
  app("inventory", "on_premise"),
  app("labels", "on_premise"), // Our server chosen, no server linked: Unassigned server
  app("autocad", "desktop"),
  app("mystery"),
  { id: "as400", name: "AS400", type: "model", properties: { runtime_kind: "physical_server", support_ends: "2024-09-30" } },
  { id: "azure", name: "Azure Production", type: "cloud_service", properties: { platform_kind: "cloud_account", cloud_provider: "azure" } },
];
const edges = [edge("portal", "azure"), edge("orders", "as400"), edge("billing", "as400"), edge("inventory", "as400")];

test("landscape groups hosts and tenants from the shared split, and keeps unlinked apps in Unassigned cards", () => {
  const map = hostingLandscape(rowsOf(objects), edges, today);
  assert.deepEqual(map.split.counts, { cloud: 2, ownCloud: 2, servers: 4, desktop: 1, unknown: 1 });
  assert.deepEqual(map.servers.map((host) => host.name), ["AS400", "Unassigned server"]);
  assert.deepEqual(map.servers[0]!.apps.map((a) => a.name), ["billing", "inventory", "orders"]);
  assert.equal(map.servers[0]!.dependents, 3);
  assert.equal(map.servers[0]!.spof, true);
  assert.equal(map.servers[0]!.outOfSupport, true);
  assert.equal(map.servers[1]!.unassigned, true);
  assert.deepEqual(map.servers[1]!.apps.map((a) => a.name), ["labels"]);
  assert.equal(map.serverHosts, 1);
  assert.equal(map.serverApps, 4);
  assert.deepEqual(map.tenants.map((host) => host.name), ["Azure Production", "Unassigned cloud tenant"]);
  assert.equal(map.tenants[0]!.provider, "Azure");
  assert.equal(map.tenants[0]!.spend, 6000);
  assert.deepEqual(map.unknown.map((a) => a.name), ["mystery"]);
});

test("spend and out-of-support totals come from real records", () => {
  const map = hostingLandscape(rowsOf(objects), edges, today);
  assert.equal(map.saasSpend, 17900);
  assert.equal(map.serverSpend, 4000);
  assert.equal(map.mappedSpend, 27900);
  assert.equal(map.outOfSupport, 1);
  assert.equal(map.serverOutOfSupport, 1);
  assert.equal(compactMoney(24600), "$24.6k");
  assert.equal(compactMoney(4000), "$4k");
  assert.equal(compactMoney(980), "$980");
});

test("every app in a zone is shown exactly once per host card, and none is dropped", () => {
  const map = hostingLandscape(rowsOf(objects), edges, today);
  const shown = new Set([...map.servers, ...map.tenants].flatMap((host) => host.apps.map((a) => a.id)).concat(map.saas.map((a) => a.id), map.desktop.map((a) => a.id), map.unknown.map((a) => a.id)));
  assert.equal(shown.size, map.split.total);
});
