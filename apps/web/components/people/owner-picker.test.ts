import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: typeof React }).React = React;
let OwnerPickerView: typeof import("./OwnerPicker.tsx").OwnerPickerView;
before(async () => {
  ({ OwnerPickerView } = await import("./OwnerPicker.tsx"));
});

const people = [
  { id: "p1", name: "Ana Ruiz", title: "CFO" },
  { id: "p2", name: "Raj Patel", team_name: "Platform" },
];
const teams = [
  { id: "t1", name: "Finance" },
  { id: "t2", name: "Platform" },
];
const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const view = (props: Record<string, unknown>) =>
  renderToStaticMarkup(
    React.createElement(OwnerPickerView, { people, teams, label: "Owner", onPick: () => {}, onCreate: () => {}, ...props } as never),
  );

test("the field itself is the search box (combobox) and shows the picked record's name", () => {
  const closed = view({ mode: "team", value: { kind: "team", id: "t1" } });
  assert.match(closed, /role="combobox"/);
  assert.match(closed, /value="Finance"/);
  assert.doesNotMatch(closed, /role="listbox"/);
  const legacy = view({ mode: "team", value: null, legacyName: "Finance team" });
  assert.match(legacy, /value="Finance team \(not in People\)"/);
});

test("typed text filters the list and offers + New team for a new name", () => {
  const html = view({ mode: "team", defaultOpen: true, defaultQuery: "Data Office" });
  assert.match(html, /No match in People &amp; teams|New team “Data Office”/);
  assert.match(html, /New team “Data Office”/);
  assert.doesNotMatch(html, /Finance/);
  const fin = view({ mode: "team", defaultOpen: true, defaultQuery: "fin" });
  assert.match(fin, /Finance/);
  assert.doesNotMatch(fin, /Platform/);
  assert.doesNotMatch(view({ mode: "team", defaultOpen: true, defaultQuery: "finance" }), /New team/);
});

test("both mode groups People and Teams and offers both creates", () => {
  const html = view({ mode: "both", defaultOpen: true, defaultQuery: "" });
  assert.ok(html.indexOf(">People<") > -1 && html.indexOf(">People<") < html.indexOf(">Teams<"));
  const created = view({ mode: "both", defaultOpen: true, defaultQuery: "Priya" });
  assert.match(created, /New person “Priya”/);
  assert.match(created, /New team “Priya”/);
});

test("no create row without a create handler, and a pending create shows in the field", () => {
  assert.doesNotMatch(view({ mode: "team", defaultOpen: true, defaultQuery: "Zed", onCreate: undefined }), /New team/);
  assert.match(view({ mode: "team", busyName: "Data Office" }), /Adding “Data Office”…/);
});

test("owner fields across the app pick from People & teams by id (no typed name saved as a new team)", () => {
  const fields = src("../ownership/OwnershipFields.tsx");
  assert.match(fields, /<OwnerPicker/);
  assert.doesNotMatch(fields, /NameCombobox|create the team on save/);
  assert.match(src("../mvp/OwnershipCard.tsx"), /<OwnerPicker[\s\S]*mode="team"/);
  assert.doesNotMatch(src("../mvp/OwnershipCard.tsx"), /<select/);
  assert.match(src("./EntityOwnerLine.tsx"), /mode="both"/);
  assert.doesNotMatch(src("./EntityOwnerLine.tsx"), /<select/);
  assert.match(src("./PersonDetailPanel.tsx"), /label="Add to team"/);
  assert.doesNotMatch(src("./PersonDetailPanel.tsx"), /or new team…/);
  assert.match(src("./TeamDetailPanel.tsx"), /label="Move to"/);
  for (const file of ["../data/CreateDataPanel.tsx", "../data/DomainDetailPanel.tsx", "../integration/FlowFormContent.tsx", "../org/CloudsTenantsPage.tsx", "../org/PeopleTeamsPage.tsx", "../mvp/AskScreen.tsx", "../add/AddCards.tsx", "../objects/ObjectForm.tsx"]) {
    assert.match(src(file), /<OwnerPicker/, file);
  }
  assert.match(src("../data/CreateDataPanel.tsx"), /owner_team_id: owningTeam\.id/);
  assert.match(src("../org/PeopleTeamsPage.tsx"), /lead_contact_id: lead\?\.id/);
});
