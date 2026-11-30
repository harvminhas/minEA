import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addActivityRow,
  addCapabilityRow,
  addDomainRow,
  addRowAfter,
  canIndent,
  emptyOutline,
  indentRow,
  outdentRow,
  parsePastedText,
  previewFromRows,
  removeRow,
  rowsToDomains,
  type OutlineRow,
} from "./capability-outline.ts";

let n = 0;
const id = () => `r${++n}`;
const reset = () => {
  n = 0;
};

function texts(rows: OutlineRow[]) {
  return rows.map((row) => `${row.level}:${row.text}`);
}

test("parses an indented outline into domain, capabilities and activities", () => {
  reset();
  const rows = parsePastedText(
    [
      "Construction operations",
      "  Site operations",
      "    Daily site briefing",
      "    Plant and equipment checks",
      "  Quality and snagging",
      "    Inspection walk-through",
      "    Handover pack",
    ].join("\n"),
    id,
  );
  assert.deepEqual(texts(rows), [
    "0:Construction operations",
    "1:Site operations",
    "2:Daily site briefing",
    "2:Plant and equipment checks",
    "1:Quality and snagging",
    "2:Inspection walk-through",
    "2:Handover pack",
  ]);
  const preview = previewFromRows(rows);
  assert.equal(preview.domains, 1);
  assert.equal(preview.capabilities, 2);
  assert.equal(preview.activities, 4);
  assert.equal(preview.error, null);
  const domains = rowsToDomains(rows);
  assert.equal(domains[0]!.name, "Construction operations");
  assert.equal(domains[0]!.capabilities[0]!.activities.length, 2);
});

test("parses tab-indented lists the same way as two-space indents", () => {
  reset();
  const rows = parsePastedText("Finance\n\tPayroll\n\t\tRun payroll", id);
  assert.deepEqual(texts(rows), ["0:Finance", "1:Payroll", "2:Run payroll"]);
});

test("parses spreadsheet columns, skipping a header row and repeating the domain", () => {
  reset();
  const rows = parsePastedText(
    [
      "Domain\tCapability\tActivity",
      "Construction operations\tSite operations\tDaily site briefing",
      "Construction operations\tSite operations\tPlant and equipment checks",
      "Construction operations\tQuality and snagging\tInspection walk-through",
      "Construction operations\tQuality and snagging\tHandover pack",
    ].join("\n"),
    id,
  );
  assert.deepEqual(texts(rows), [
    "0:Construction operations",
    "1:Site operations",
    "2:Daily site briefing",
    "2:Plant and equipment checks",
    "1:Quality and snagging",
    "2:Inspection walk-through",
    "2:Handover pack",
  ]);
  const preview = previewFromRows(rows);
  assert.equal(preview.domains, 1);
  assert.equal(preview.capabilities, 2);
  assert.equal(preview.activities, 4);
});

test("parses comma-separated spreadsheet columns", () => {
  reset();
  const rows = parsePastedText(
    "Land,Site finding,Source land\nLand,Site finding,Initial viability",
    id,
  );
  assert.deepEqual(texts(rows), ["0:Land", "1:Site finding", "2:Source land", "2:Initial viability"]);
});

test("Tab indents a capability under a domain, but not past an activity", () => {
  reset();
  let rows: OutlineRow[] = [
    { id: "a", level: 0, text: "Finance" },
    { id: "b", level: 0, text: "Payroll" },
  ];
  assert.equal(canIndent(rows, 1), true);
  rows = indentRow(rows, 1);
  assert.equal(rows[1]!.level, 1);
  rows.push({ id: "c", level: 2, text: "Run payroll" });
  assert.equal(canIndent(rows, 2), false);
});

test("outdent and add/remove rows keep a valid tree", () => {
  reset();
  let rows: OutlineRow[] = [
    { id: "a", level: 0, text: "Finance" },
    { id: "b", level: 1, text: "Payroll" },
    { id: "c", level: 2, text: "Run payroll" },
  ];
  rows = outdentRow(rows, 2);
  assert.equal(rows[2]!.level, 1);
  const added = addRowAfter(rows, 1, id);
  assert.equal(added.rows.length, 4);
  assert.equal(added.rows[2]!.level, 1);
  assert.equal(added.focus, 2);
  const removed = removeRow(added.rows, 2);
  assert.equal(removed.rows.length, 3);
});

test("a first line that is indented is treated as the domain", () => {
  reset();
  const rows = parsePastedText("    Site operations\n      Daily briefing", id);
  assert.equal(rows[0]!.level, 0);
  assert.equal(rows[0]!.text, "Site operations");
  assert.equal(rows[1]!.level, 1);
});

test("preview asks for a capability when only a domain is typed", () => {
  const preview = previewFromRows([{ id: "a", level: 0, text: "Finance" }]);
  assert.equal(preview.domains, 1);
  assert.equal(preview.capabilities, 0);
  assert.match(preview.error ?? "", /capability/i);
});

test("empty paste yields a starter domain, capability and activity", () => {
  reset();
  const rows = parsePastedText("   \n\n", id);
  assert.deepEqual(texts(rows), ["0:", "1:", "2:"]);
  assert.equal(previewFromRows(rows).domains, 0);
});

test("a new outline starts with a visible domain, capability and activity", () => {
  reset();
  const rows = emptyOutline(id);
  assert.deepEqual(texts(rows), ["0:", "1:", "2:"]);
});

test("buttons add a capability under a domain, an activity under a capability, and another domain", () => {
  reset();
  let rows: OutlineRow[] = [
    { id: "d", level: 0, text: "Finance" },
    { id: "c", level: 1, text: "Payroll" },
    { id: "a", level: 2, text: "Run payroll" },
  ];
  const cap = addCapabilityRow(rows, 0, id);
  assert.equal(cap.rows[3]!.level, 1);
  assert.equal(cap.rows[3]!.text, "");
  const act = addActivityRow(cap.rows, 1, id);
  assert.equal(act.rows[3]!.level, 2);
  const domain = addDomainRow(act.rows, id);
  assert.deepEqual(
    domain.rows.slice(-3).map((row) => row.level),
    [0, 1, 2],
  );
});
