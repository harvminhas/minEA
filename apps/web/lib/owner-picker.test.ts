import assert from "node:assert/strict";
import { test } from "node:test";
import { choosableRows, exactOwner, matchOwners, ownerDisplay, ownerRows } from "./owner-picker.ts";

const people = [
  { id: "p1", name: "Ana Ruiz", title: "CFO" },
  { id: "p2", name: "Raj Patel", email: "raj@acme.test", team_name: "Platform" },
  { id: "p3", name: "Sara Ramos" },
];
const teams = [
  { id: "t1", name: "Finance" },
  { id: "t2", name: "Sales Ops" },
  { id: "t3", name: "Platform" },
];

test("typing filters live: names (and emails) containing the text, starts-with first, then A–Z", () => {
  assert.deepEqual(matchOwners(people, "ra").map((p) => p.name), ["Raj Patel", "Sara Ramos"]);
  assert.deepEqual(matchOwners(people, "RAJ@").map((p) => p.id), ["p2"]);
  assert.deepEqual(matchOwners(teams, "").map((t) => t.name), ["Finance", "Platform", "Sales Ops"]);
  assert.deepEqual(matchOwners(teams, "  sales   ops ").map((t) => t.id), ["t2"]);
});

test("exact match ignores case and extra spaces", () => {
  assert.equal(exactOwner(teams, "  finance ")?.id, "t1");
  assert.equal(exactOwner(teams, "sales  OPS")?.id, "t2");
  assert.equal(exactOwner(teams, "Fin"), undefined);
  assert.equal(exactOwner(teams, "   "), undefined);
});

test("team mode: matches, then + New team only for a name nobody has", () => {
  const rows = ownerRows({ mode: "team", people, teams, q: "Fin" });
  assert.deepEqual(rows, [
    { type: "option", kind: "team", id: "t1", name: "Finance", hint: "" },
    { type: "create", kind: "team", name: "Fin" },
  ]);
  const exact = ownerRows({ mode: "team", people, teams, q: "finance" });
  assert.ok(!exact.some((r) => r.type === "create"), "an existing team is picked, never created twice");
  const brandNew = ownerRows({ mode: "team", people, teams, q: "  Data   Office " });
  assert.deepEqual(brandNew, [{ type: "create", kind: "team", name: "Data Office" }]);
});

test("person mode never offers teams; + New person for a new name", () => {
  const rows = ownerRows({ mode: "person", people, teams, q: "Priya" });
  assert.deepEqual(rows, [{ type: "create", kind: "person", name: "Priya" }]);
  const hits = ownerRows({ mode: "person", people, teams, q: "platform" });
  assert.ok(hits.every((r) => r.type !== "option" || r.kind === "person"));
  // Matches by name or email only (Raj's team name doesn't make him a "platform" hit).
  assert.deepEqual(hits, [{ type: "create", kind: "person", name: "platform" }]);
});

test("both mode: grouped People / Teams, and both create options when the name is new", () => {
  const rows = ownerRows({ mode: "both", people, teams, q: "pla" });
  assert.deepEqual(
    rows.map((r) => (r.type === "header" ? `# ${r.label}` : r.type === "option" ? r.name : r.type === "create" ? `+ ${r.kind}` : r.label)),
    ["# Teams", "Platform", "+ person", "+ team"],
  );
  const named = ownerRows({ mode: "both", people, teams, q: "Platform" });
  assert.deepEqual(named.filter((r) => r.type === "create").map((r) => r.type === "create" && r.kind), ["person"]);
  const all = ownerRows({ mode: "both", people, teams, q: "" , noneLabel: "No owner" });
  assert.equal(all[0]!.type, "none");
  assert.deepEqual(all.filter((r) => r.type === "header").map((r) => r.type === "header" && r.label), ["People", "Teams"]);
  assert.equal(choosableRows(all).length, 1 + people.length + teams.length);
});

test("excluded ids are hidden but still block a duplicate create", () => {
  const rows = ownerRows({ mode: "team", people, teams, q: "finance", excludeIds: ["t1"] });
  assert.deepEqual(rows, []);
  assert.ok(!ownerRows({ mode: "team", people, teams, q: "fin", allowCreate: false }).some((r) => r.type === "create"));
});

test("closed picker shows the record's current name; old text is marked until replaced", () => {
  assert.deepEqual(ownerDisplay({ value: { kind: "team", id: "t2", name: "Old" }, people, teams }), { text: "Sales Ops", legacy: false });
  assert.deepEqual(ownerDisplay({ value: { kind: "person", id: "gone", name: "Kept" }, people, teams }), { text: "Kept", legacy: false });
  assert.deepEqual(ownerDisplay({ value: null, people, teams, legacyName: " Finance team " }), { text: "Finance team (not in People)", legacy: true });
  assert.equal(ownerDisplay({ value: null, people, teams }), null);
});
