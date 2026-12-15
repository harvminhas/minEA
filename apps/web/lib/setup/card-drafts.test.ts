import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { choiceFromHosting, draftsFromCards, draftsFromSavedLines } from "./card-drafts";
import { prepareRows } from "./add-plan";
import { receiptLines } from "./add-cards";
import { setupMatch } from "./match-tools";

test("cards' location picks prefill the where step", () => {
  assert.equal(choiceFromHosting("saas"), "saas");
  assert.equal(choiceFromHosting("on_premise"), "own");
  assert.equal(choiceFromHosting("desktop"), "desktop");
  assert.equal(choiceFromHosting(undefined), "unknown");
});

test("saved cards link back to drafts by tool or typed name", () => {
  const drafts = [
    { input: "sf", tool: { name: "Salesforce" }, choice: "unknown" as const },
    { input: "Order Entry", tool: null, choice: "unknown" as const },
    { input: "Nothing", tool: null, choice: "unknown" as const },
  ];
  const out = draftsFromCards(drafts, [
    { id: "a", name: "Salesforce", type: "application", properties: { hosting_model: "saas" } },
    { id: "b", name: "order entry", type: "application", properties: { hosting_model: "on_premise" } },
  ], ["a"]);
  assert.equal(out[0].objectId, "a");
  assert.equal(out[0].choice, "saas");
  assert.equal(out[1].objectId, "b");
  assert.equal(out[1].choice, "own");
  assert.equal(out[2].objectId, undefined);
});

test("wizard step 1 uses the shared add panel, not its own table", () => {
  const src = readFileSync(new URL("../../components/mvp/setup-flow.tsx", import.meta.url), "utf8");
  assert.match(src, /<AppAddPanel[\s\S]*origin="setup"/);
  assert.doesNotMatch(src, /We found \{drafts\.length\} items/);
  assert.doesNotMatch(src, /setup-results/);
  assert.match(src, /Skip for now/);
  assert.match(src, /Next →/);
  assert.match(src, /<SetupProgress apps=\{catalogState\.apps \+ panelPending\} located=\{catalogState\.located \+ newlyLocated\} \/>/);
  assert.match(src, /onPendingApps=\{setPanelPending\}/);
  assert.match(src, /createApps\(savedDrafts\(receipt\)\)/);
  assert.doesNotMatch(src, /Your map needs both|of \{SETUP_MIN\.located\} app with a known location/);
});

test("a 'Did you mean' answer carries into the later wizard steps", () => {
  const base = { input: "ArchGIS", tool: { name: "ArcGIS Online" }, choice: "unknown" as const, status: "weak" };
  const [accepted] = draftsFromCards([base], [{ id: "o1", name: "ArcGIS Online", type: "application" }]);
  assert.equal(accepted!.status, "matched");
  const [kept] = draftsFromCards([base], [{ id: "o2", name: "ArchGIS", type: "application" }]);
  assert.equal(kept!.status, "custom");
  assert.equal(kept!.tool, null);
});

test("a line saved under a suggested name ties by id, so it is neither counted nor created twice", () => {
  const drafts = [
    { input: "Wait While", tool: null, choice: "unknown" as const },
    { input: "Zillow", tool: null, choice: "unknown" as const },
  ];
  const objects = [{ id: "w1", name: "Waitwhile", type: "application" }];
  const byName = draftsFromCards(drafts, objects, ["w1"]);
  assert.equal(byName[0]!.objectId, undefined, "names differ: the old tie missed it");
  const byId = draftsFromCards(drafts, objects, ["w1"], { "wait while": "w1" });
  assert.equal(byId[0]!.objectId, "w1");
  assert.equal(byId[1]!.objectId, undefined);
});

test("regression: after the cards saved, setup builds its drafts from the lines the cards handled, never from the pasted text read another way", () => {
  // The add cards read "&", "and" and ";" as separators and merge two names for one catalogue app; setup's own reading (new lines and commas only) did not.
  const text = "Acme Billing & Acme Payroll\nM365 and Microsoft 365; HubSpot, Zoom";
  const rows = prepareRows(text, "app", []);
  const objects = rows.map((row, index) => ({ id: `o${index}`, name: row.name, type: "application" }));
  const ids = new Map(rows.map((row, index) => [row.key, `o${index}`]));
  const created = [...ids.values()];
  const lines = receiptLines(rows, ids);
  assert.equal(lines.length, rows.length);
  const withChoice = (names: string) => setupMatch(names).map((item) => ({ ...item, choice: "unknown" as const }));
  // The old way: one draft per comma/new-line piece, so "Acme Billing & Acme Payroll" stays one untied line and would be sent to be created again.
  const old = draftsFromCards(withChoice(text), objects, created);
  assert.ok(old.some((draft) => !draft.objectId), "the old reading leaves a line with no record");
  const drafts = draftsFromSavedLines(withChoice, lines, objects, created);
  assert.ok(drafts.length > 0 && drafts.every((draft) => Boolean(draft.objectId)), "every draft is a record the cards saved");
  assert.deepEqual(new Set(drafts.map((draft) => draft.objectId)), new Set(created));
  assert.ok(!drafts.some((draft) => /&|;| and /i.test(draft.input)), "no line the cards had split is still in one piece");
});

test("lines already in the map come along by their record; nothing is made up", () => {
  const rows = prepareRows("HubSpot, Zoom", "app", [{ id: "hub1", type: "application", name: "HubSpot", owner: "", cost: "", lifecycle: "", category: "", catalogTool: "hubspot", vendor: "HubSpot", renewal: "" }]);
  const lines = receiptLines(rows, new Map());
  assert.deepEqual(lines, [{ input: "HubSpot", objectId: "hub1" }]);
  const withChoice = (names: string) => setupMatch(names).map((item) => ({ ...item, choice: "unknown" as const }));
  const drafts = draftsFromSavedLines(withChoice, lines, [{ id: "hub1", name: "HubSpot", type: "application" }]);
  assert.deepEqual(drafts.map((draft) => draft.objectId), ["hub1"]);
  assert.deepEqual(draftsFromSavedLines(withChoice, [], []), []);
});
