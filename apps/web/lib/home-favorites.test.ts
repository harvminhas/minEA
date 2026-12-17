import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  DEFAULT_HOME_FAVORITES,
  HOME_FAVORITE_REGISTRY,
  HOME_FAVORITE_VIEWS,
  MAX_HOME_FAVORITES,
  filterHomeFavoriteEntries,
  hasCustomHomeFavorites,
  homeFavoriteEntry,
  homeFavoriteKey,
  homeFavoritesScope,
  homeFavoritesStorageKey,
  isHomeFavorite,
  loadHomeFavorites,
  parseHomeFavoriteKey,
  resetHomeFavorites,
  sanitizeHomeFavorites,
  toggleHomeFavorite,
} from "./home-favorites.ts";
import { homeFavoriteCard, homeFavoriteHref, homeFavoritesContext, homePulse } from "./home-favorites-data.ts";
import { REPORT_REGISTRY } from "./reports/home.ts";
import { rowFromObject, type CatalogRow } from "./model-catalog.ts";

function memoryStorage() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
}

const src = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const SCOPE = homeFavoritesScope("acme", "main", "user-1");

test("keys are stable and round-trip", () => {
  assert.equal(homeFavoriteKey({ kind: "view", id: "capmap" }), "view:capmap");
  assert.equal(homeFavoriteKey({ kind: "report", id: "spend" }), "report:spend");
  assert.deepEqual(parseHomeFavoriteKey("report:ai-landscape"), { kind: "report", id: "ai-landscape" });
  assert.equal(parseHomeFavoriteKey("nope"), null);
  assert.equal(homeFavoritesStorageKey(SCOPE), "bubomap-home-favorites:v1:user-1:acme:main");
});

test("registry: every Views hub card and all 13 reports; the 4 defaults are real entries", () => {
  assert.equal(REPORT_REGISTRY.length, 13);
  assert.equal(HOME_FAVORITE_REGISTRY.filter((entry) => entry.kind === "report").length, 13);
  for (const report of REPORT_REGISTRY) assert.ok(homeFavoriteEntry({ kind: "report", id: report.id }), report.id);
  const hubIds = [...src("lib/views-hub/hub.ts").matchAll(/^\s+id: "([a-z]+)",$/gm)].map((match) => match[1]);
  assert.deepEqual([...HOME_FAVORITE_VIEWS.map((view) => view.id)].sort(), [...new Set(hubIds)].sort());
  assert.deepEqual(DEFAULT_HOME_FAVORITES.map(homeFavoriteKey), ["view:capmap", "report:spend", "view:spof", "report:ai-landscape"]);
  for (const ref of DEFAULT_HOME_FAVORITES) assert.ok(homeFavoriteEntry(ref));
  assert.equal(new Set(HOME_FAVORITE_REGISTRY.map((entry) => entry.key)).size, HOME_FAVORITE_REGISTRY.length);
});

test("defaults until customised; broken or missing storage falls back safely", () => {
  const storage = memoryStorage();
  assert.deepEqual(loadHomeFavorites(SCOPE, storage), [...DEFAULT_HOME_FAVORITES]);
  assert.deepEqual(loadHomeFavorites(SCOPE, null), [...DEFAULT_HOME_FAVORITES]);
  storage.setItem(homeFavoritesStorageKey(SCOPE), "{not json");
  assert.deepEqual(loadHomeFavorites(SCOPE, storage), [...DEFAULT_HOME_FAVORITES]);
  storage.setItem(homeFavoritesStorageKey(SCOPE), JSON.stringify({ a: 1 }));
  assert.deepEqual(loadHomeFavorites(SCOPE, storage), [...DEFAULT_HOME_FAVORITES]);
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => {} };
  assert.deepEqual(loadHomeFavorites(SCOPE, throwing), [...DEFAULT_HOME_FAVORITES]);
  assert.deepEqual(toggleHomeFavorite(SCOPE, { kind: "report", id: "renewals" }, throwing).length, 5);
});

test("toggle pins (appended) and unpins, persists, ignores unknown ids", () => {
  const storage = memoryStorage();
  let list = toggleHomeFavorite(SCOPE, { kind: "report", id: "renewals" }, storage);
  assert.deepEqual(list.map(homeFavoriteKey), ["view:capmap", "report:spend", "view:spof", "report:ai-landscape", "report:renewals"]);
  assert.deepEqual(JSON.parse(storage.store.get(homeFavoritesStorageKey(SCOPE))!), list.map(homeFavoriteKey));
  list = toggleHomeFavorite(SCOPE, { kind: "report", id: "spend" }, storage);
  assert.equal(isHomeFavorite(list, { kind: "report", id: "spend" }), false);
  assert.deepEqual(loadHomeFavorites(SCOPE, storage), list);
  assert.deepEqual(toggleHomeFavorite(SCOPE, { kind: "report", id: "made-up" }, storage), list);
  assert.equal(isHomeFavorite(list, { kind: "view", id: "capmap" }), true);
  assert.equal(isHomeFavorite(list, { kind: "report", id: "capmap" }), false);
});

test("unpin down to zero is remembered; reset brings back the defaults", () => {
  const storage = memoryStorage();
  for (const ref of DEFAULT_HOME_FAVORITES) toggleHomeFavorite(SCOPE, ref, storage);
  assert.deepEqual(loadHomeFavorites(SCOPE, storage), []);
  assert.equal(hasCustomHomeFavorites(SCOPE, storage), true);
  assert.deepEqual(resetHomeFavorites(SCOPE, storage), [...DEFAULT_HOME_FAVORITES]);
  assert.equal(hasCustomHomeFavorites(SCOPE, storage), false);
  assert.deepEqual(loadHomeFavorites(SCOPE, storage), [...DEFAULT_HOME_FAVORITES]);
});

test("at most " + MAX_HOME_FAVORITES + " favorites; extra pins are ignored", () => {
  const storage = memoryStorage();
  for (const entry of HOME_FAVORITE_REGISTRY) toggleHomeFavorite(SCOPE, entry, storage);
  const list = loadHomeFavorites(SCOPE, storage);
  assert.equal(list.length, MAX_HOME_FAVORITES);
});

test("scoped per user and per workspace", () => {
  const storage = memoryStorage();
  toggleHomeFavorite(SCOPE, { kind: "report", id: "spend" }, storage);
  assert.equal(loadHomeFavorites(homeFavoritesScope("acme", "main", "user-2"), storage).length, 4);
  assert.equal(loadHomeFavorites(homeFavoritesScope("acme", "other", "user-1"), storage).length, 4);
  assert.equal(loadHomeFavorites(SCOPE, storage).length, 3);
  assert.equal(homeFavoritesScope(null, undefined, null), "anon:-:-");
});

test("sanitize drops unknown, duplicate and malformed entries", () => {
  assert.deepEqual(sanitizeHomeFavorites(["report:spend", "report:spend", "view:nope", 4, null, { kind: "view", id: "spof" }, { kind: "x", id: "spend" }]), [
    { kind: "report", id: "spend" },
    { kind: "view", id: "spof" },
  ]);
  assert.equal(sanitizeHomeFavorites("report:spend"), null);
});

test("picker filter matches title or description, per column", () => {
  assert.deepEqual(filterHomeFavoriteEntries("spend", "report").map((entry) => entry.id), ["spend"]);
  assert.ok(filterHomeFavoriteEntries("capab").some((entry) => entry.key === "view:capmap"));
  assert.ok(filterHomeFavoriteEntries("capab").some((entry) => entry.key === "report:capability-coverage"));
  assert.equal(filterHomeFavoriteEntries("", "view").length, HOME_FAVORITE_VIEWS.length);
  assert.equal(filterHomeFavoriteEntries("zzzz").length, 0);
});

const obj = (id: string, type: string, properties: Record<string, unknown> = {}) => ({ id, type, name: id, properties }) as never;
function sampleRows(): CatalogRow[] {
  return [
    obj("Teams", "application", { vendor: "Microsoft", annual_cost: "24600", owner_team: "IT" }),
    obj("Salesforce", "application", { vendor: "Salesforce", annual_cost: "17900" }),
    obj("Workday", "application", { vendor: "Workday", annual_cost: "9000" }),
    obj("AWS bill", "application", { vendor: "AWS", annual_cost: "13200" }),
    obj("AS400", "model", { vendor: "IBM" }),
  ].map(rowFromObject).filter(Boolean) as CatalogRow[];
}

test("pulse: spend, renewals, out of support, unowned and model health from the catalog", () => {
  const rows = sampleRows();
  const pulse = homePulse(rows);
  assert.equal(pulse.spend, 24600 + 17900 + 9000 + 13200);
  assert.equal(pulse.renewals.count, 0);
  assert.ok(pulse.unowned >= 4);
  assert.ok(pulse.completeness > 0 && pulse.completeness <= 100);
  assert.deepEqual(homePulse([]), { spend: 0, renewals: { count: 0, spend: 0 }, outOfSupport: 0, unowned: 0, completeness: 0, missing: 0 });
});

test("favorite cards: real data, spend shows the top 3 vendors; single points list the hosts", () => {
  const rows = sampleRows();
  const ids = ["a1", "a2", "a3"];
  const edges = ids.map((id) => ({ type: "runs_on", fromId: id, toId: "AS400" }));
  const ctx = homeFavoritesContext({ rows, edges, objects: rows.map((row) => row.object), relationships: [] });
  const spend = homeFavoriteCard("/b", { kind: "report", id: "spend" }, ctx)!;
  assert.equal(spend.metric, "$64,700");
  assert.equal(spend.href, "/b/reports/spend");
  assert.equal(spend.visual?.type, "bars");
  assert.deepEqual(spend.visual?.type === "bars" && spend.visual.rows.map((row) => row.label), ["Microsoft", "Salesforce", "Amazon"]);
  const spof = homeFavoriteCard("/b", { kind: "view", id: "spof" }, ctx)!;
  assert.equal(spof.metric, "1");
  assert.deepEqual(spof.visual, { type: "chips", items: ["AS400"], more: 0 });
  assert.equal(spof.href, "/b/reports/single-points");
});

test("every favorite renders a non-empty card on empty and on real data, and links somewhere real", () => {
  for (const rows of [[], sampleRows()]) {
    const ctx = homeFavoritesContext({ rows, edges: [], objects: rows.map((row) => row.object), relationships: [] });
    for (const entry of HOME_FAVORITE_REGISTRY) {
      const card = homeFavoriteCard("/b", entry, ctx);
      assert.ok(card, entry.key);
      assert.ok(card!.metric.trim().length > 0, entry.key);
      assert.ok(card!.visual || card!.unit || card!.detail, entry.key + " has supporting text");
      assert.match(card!.href, /^\/b\/(reports\/[a-z-]+|views(\/[a-z-]+)?(\?.*)?|model\/[a-z-]+)$/, entry.key + " " + card!.href);
    }
  }
  assert.equal(homeFavoriteHref("/b", { kind: "report", id: "tech-debt" }), "/b/views/tech-debt");
  assert.equal(homeFavoriteHref("/b", { kind: "view", id: "capmap" }), "/b/views/capability-map");
  assert.equal(homeFavoriteHref("/b", { kind: "view", id: "impact" }), "/b/views/impact");
});

test("home page: pulse bar, composer, prompts + More, Favorites; old pill and bottom Model health box removed", () => {
  const ask = src("components/mvp/AskScreen.tsx");
  assert.doesNotMatch(ask, /Answers come from your own records/);
  assert.doesNotMatch(ask, /Model health:/);
  assert.doesNotMatch(ask, /Popular reports/);
  assert.match(ask, /<AskHome/);
  assert.match(ask, /onAdd=\{anywhere \? beginAdd : undefined\}/);
  const home = src("components/home/AskHome.tsx");
  for (const part of ["<HomePulseBar", "<AskComposer", "<PromptLinks", "<HomeFavorites", 'health: modelPath(basePath, "applications")', 'aging: reportPath(basePath, "aging")', 'owners: reportPath(basePath, "ownership-gaps")']) assert.ok(home.includes(part), part);
  const composer = src("components/home/AskComposer.tsx");
  assert.match(composer, /id=\{ASK_BAR_ID\}/);
  assert.match(composer, /type="submit"/);
  const prompts = src("components/home/PromptLinks.tsx");
  assert.match(prompts, /prompts\.slice\(0, shown\)/);
  assert.match(prompts, /event\.key === "Escape"/);
});

test("stars on Reports and Views toggle without opening the card", () => {
  const star = src("components/home/FavoriteStar.tsx");
  assert.match(star, /event\.preventDefault\(\);\s*event\.stopPropagation\(\);/);
  assert.match(star, /"Pinned to home"/);
  assert.match(star, /"Pin to home"/);
  const reports = src("components/mvp/ReportsScreen.tsx");
  assert.match(reports, /<FavoriteStar/);
  assert.match(reports, /Star a report to pin it to home/);
  const views = src("components/views/ViewsHub.tsx");
  assert.match(views, /<FavoriteStar/);
  assert.match(views, /kind: "view", id: card\.id/);
  const card = src("components/home/FavoriteCard.tsx");
  assert.match(card, /aria-label="Remove from favorites"/);
  assert.match(card, /group-hover:opacity-100/);
});
