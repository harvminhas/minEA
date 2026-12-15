import type { SuggestedDomain } from "@minea/types";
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
  lockOutlineToDomain,
  outlineForDomain,
  describePaste,
  hasChildren,
  outdentRow,
  parsePastedText,
  pasteIntoRow,
  previewFromRows,
  removeBlock,
  removeRow,
  rowsToDomains,
  type OutlineRow,
  isBulkPaste,
  pasteIntoReview,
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

test("empty paste yields a single empty domain row", () => {
  reset();
  const rows = parsePastedText("   \n\n", id);
  assert.deepEqual(texts(rows), ["0:"]);
  assert.equal(previewFromRows(rows).domains, 0);
});

test("a new outline starts with one empty domain row and no starter capability or activity", () => {
  reset();
  const rows = emptyOutline(id);
  assert.deepEqual(texts(rows), ["0:"]);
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
  assert.equal(domain.rows.length, act.rows.length + 1);
  assert.equal(domain.rows[domain.rows.length - 1]!.level, 0);
  assert.equal(domain.focus, act.rows.length);
});

test("+ Capability and + Activity add the row at the end of their parent, not below empty rows", () => {
  reset();
  const rows: OutlineRow[] = [
    { id: "d", level: 0, text: "Finance" },
    { id: "c1", level: 1, text: "Accounts payable" },
    { id: "a1", level: 2, text: "Approve invoice" },
    { id: "c2", level: 1, text: "Accounts receivable" },
    { id: "d2", level: 0, text: "People" },
  ];
  const cap = addCapabilityRow(rows, 0, id);
  assert.deepEqual(texts(cap.rows), ["0:Finance", "1:Accounts payable", "2:Approve invoice", "1:Accounts receivable", "1:", "0:People"]);
  assert.equal(cap.focus, 4);
  const act = addActivityRow(rows, 1, id);
  assert.deepEqual(texts(act.rows).slice(0, 4), ["0:Finance", "1:Accounts payable", "2:Approve invoice", "2:"]);
  assert.equal(act.focus, 3);
});

test("Enter adds a row at the same level after the row's own children", () => {
  reset();
  const rows: OutlineRow[] = [
    { id: "d", level: 0, text: "Finance" },
    { id: "c1", level: 1, text: "Accounts payable" },
    { id: "a1", level: 2, text: "Approve invoice" },
  ];
  const added = addRowAfter(rows, 1, id);
  assert.deepEqual(texts(added.rows), ["0:Finance", "1:Accounts payable", "2:Approve invoice", "1:"]);
  assert.equal(added.focus, 3);
});

test("removeBlock removes a row with everything beneath it and keeps one domain row", () => {
  reset();
  const rows: OutlineRow[] = [
    { id: "d", level: 0, text: "Finance" },
    { id: "c1", level: 1, text: "Accounts payable" },
    { id: "a1", level: 2, text: "Approve invoice" },
    { id: "c2", level: 1, text: "Accounts receivable" },
  ];
  assert.deepEqual(texts(removeBlock(rows, 1, id).rows), ["0:Finance", "1:Accounts receivable"]);
  assert.equal(hasChildren(rows, 0), true);
  assert.equal(hasChildren(rows, 3), false);
  assert.deepEqual(texts(removeBlock([rows[0]!], 0, id).rows), ["0:"]);
});

// --- pasteIntoRow ----------------------------------------------------------

const finance = (): OutlineRow[] => [
  { id: "d", level: 0, text: "Finance" },
  { id: "c1", level: 1, text: "Accounts payable" },
  { id: "a1", level: 2, text: "Match invoice to purchase order" },
  { id: "c2", level: 1, text: "" },
];

test("a single name with its line break, pasted into a capability row, stays a capability (Harvinder's case)", () => {
  reset();
  for (const text of ["Accounts Payable Management\n", "Accounts Payable Management\r\n", "\n\nAccounts Payable Management\n\n", "Accounts Payable Management"]) {
    const result = pasteIntoRow(finance(), 3, text, { makeId: id });
    assert.deepEqual(texts(result.rows), [
      "0:Finance",
      "1:Accounts payable",
      "2:Match invoice to purchase order",
      "1:Accounts Payable Management",
    ]);
    assert.equal(result.kind, "name");
    assert.equal(result.focus, 3);
    assert.equal(describePaste(result), null);
  }
});

test("a single name goes into the cursor position of a row that already has text", () => {
  reset();
  const rows: OutlineRow[] = [{ id: "d", level: 0, text: "Finance Management" }];
  const result = pasteIntoRow(rows, 0, "Group\n", { makeId: id, selection: { start: 7, end: 7 } });
  assert.equal(result.rows[0]!.text, "FinanceGroup Management");
});

test("a multi-line list pasted into an empty capability row fills it and adds capabilities, keeping every other row", () => {
  reset();
  const result = pasteIntoRow(finance(), 3, "Invoice processing\nPayment runs\nCredit control\nCollections\n", { makeId: id });
  assert.deepEqual(texts(result.rows), [
    "0:Finance",
    "1:Accounts payable",
    "2:Match invoice to purchase order",
    "1:Invoice processing",
    "1:Payment runs",
    "1:Credit control",
    "1:Collections",
  ]);
  assert.equal(result.rows[3]!.id, "c2");
  assert.equal(result.focus, 6);
  assert.deepEqual(result.added, { domains: 0, capabilities: 4, activities: 0 });
  assert.equal(result.under, "Finance");
  assert.equal(describePaste(result), "Pasted 4 capabilities under Finance.");
});

test("lines pasted into a capability row that has text go after that capability and its activities", () => {
  reset();
  const result = pasteIntoRow(finance(), 1, "Invoice processing\nPayment runs", { makeId: id });
  assert.deepEqual(texts(result.rows), [
    "0:Finance",
    "1:Accounts payable",
    "2:Match invoice to purchase order",
    "1:Invoice processing",
    "1:Payment runs",
    "1:",
  ]);
  assert.equal(result.focus, 4);
});

test("lines indented further nest beneath the first line", () => {
  reset();
  const result = pasteIntoRow(
    finance(),
    3,
    "Invoice processing\n  Match invoice\n  Approve invoice\nPayment runs\n  Run payment batch",
    { makeId: id },
  );
  assert.deepEqual(texts(result.rows).slice(3), [
    "1:Invoice processing",
    "2:Match invoice",
    "2:Approve invoice",
    "1:Payment runs",
    "2:Run payment batch",
  ]);
  assert.equal(describePaste(result), "Pasted 2 capabilities and 3 activities under Finance.");
});

test("activities pasted into an activity row stay activities under the same capability", () => {
  reset();
  const rows: OutlineRow[] = [
    { id: "d", level: 0, text: "Finance" },
    { id: "c1", level: 1, text: "Accounts payable" },
    { id: "a1", level: 2, text: "" },
    { id: "c2", level: 1, text: "Accounts receivable" },
  ];
  const result = pasteIntoRow(rows, 2, "Match invoice\nApprove invoice\n", { makeId: id });
  assert.deepEqual(texts(result.rows), [
    "0:Finance",
    "1:Accounts payable",
    "2:Match invoice",
    "2:Approve invoice",
    "1:Accounts receivable",
  ]);
  assert.equal(describePaste(result), "Pasted 2 activities under Accounts payable.");
});

test("a list pasted into the empty domain row fills it and nests the indented lines (a whole area)", () => {
  reset();
  const result = pasteIntoRow(emptyOutline(id), 0, "Finance\n  Accounts payable\n    Approve invoice\n  Payroll", { makeId: id });
  assert.deepEqual(texts(result.rows), ["0:Finance", "1:Accounts payable", "2:Approve invoice", "1:Payroll"]);
  assert.equal(result.focus, 3);
});

test("pasting into a domain row that has text keeps it and adds the lines as domains after its block", () => {
  reset();
  const result = pasteIntoRow(finance(), 0, "People\nLegal", { makeId: id });
  assert.deepEqual(texts(result.rows), [
    "0:Finance",
    "1:Accounts payable",
    "2:Match invoice to purchase order",
    "1:",
    "0:People",
    "0:Legal",
  ]);
  assert.equal(describePaste(result), "Pasted 2 domains.");
});

test("bullets are dropped and blank lines in the middle are ignored", () => {
  reset();
  const result = pasteIntoRow(finance(), 3, "• Invoice processing\n\n- Payment runs\n", { makeId: id });
  assert.deepEqual(texts(result.rows).slice(3), ["1:Invoice processing", "1:Payment runs"]);
});

test("pasting nothing changes nothing", () => {
  reset();
  const rows = finance();
  const result = pasteIntoRow(rows, 3, "  \n\n", { makeId: id });
  assert.equal(result.kind, "none");
  assert.equal(result.rows, rows);
});

test("two columns pasted into a capability row are Capability and Activity, under the domain (mock-d)", () => {
  reset();
  const rows: OutlineRow[] = [
    { id: "d", level: 0, text: "Finance" },
    { id: "c1", level: 1, text: "Accounts payable" },
    { id: "a1", level: 2, text: "Match invoice" },
    { id: "c2", level: 1, text: "" },
  ];
  const result = pasteIntoRow(
    rows,
    3,
    "General ledger\tPost journal entries\nGeneral ledger\tClose the month\nFixed assets\tRecord asset purchases\nFixed assets\tRun depreciation\n",
    { makeId: id },
  );
  assert.deepEqual(texts(result.rows), [
    "0:Finance",
    "1:Accounts payable",
    "2:Match invoice",
    "1:General ledger",
    "2:Post journal entries",
    "2:Close the month",
    "1:Fixed assets",
    "2:Record asset purchases",
    "2:Run depreciation",
  ]);
  assert.equal(result.focus, 8);
  assert.equal(result.kind, "columns");
  assert.equal(describePaste(result), "Pasted 2 capabilities and 4 activities under Finance, using the spreadsheet columns.");
});

test("three columns whose first column is the target domain, or blank, go under that domain", () => {
  reset();
  const result = pasteIntoRow(
    finance(),
    3,
    "Finance\tGeneral ledger\tPost journal entries\n\tGeneral ledger\tClose the month\nfinance\tFixed assets\tRun depreciation",
    { makeId: id },
  );
  assert.deepEqual(texts(result.rows), [
    "0:Finance",
    "1:Accounts payable",
    "2:Match invoice to purchase order",
    "1:General ledger",
    "2:Post journal entries",
    "2:Close the month",
    "1:Fixed assets",
    "2:Run depreciation",
  ]);
  assert.equal(describePaste(result), "Pasted 2 capabilities and 3 activities under Finance, using the spreadsheet columns.");
});

test("three columns with other domains become new domains after the existing rows", () => {
  reset();
  const result = pasteIntoRow(
    finance(),
    1,
    "Domain\tCapability\tActivity\nPeople\tPayroll\tRun payroll\nPeople\tPayroll\tPay contractors\nLegal\tContracts\tReview a contract",
    { makeId: id },
  );
  assert.deepEqual(texts(result.rows), [
    "0:Finance",
    "1:Accounts payable",
    "2:Match invoice to purchase order",
    "1:",
    "0:People",
    "1:Payroll",
    "2:Run payroll",
    "2:Pay contractors",
    "0:Legal",
    "1:Contracts",
    "2:Review a contract",
  ]);
  assert.equal(describePaste(result), "Pasted 2 domains, 2 capabilities and 3 activities, using the spreadsheet columns.");
});

test("columns pasted into the empty first domain row fill it with the first domain", () => {
  reset();
  const result = pasteIntoRow(
    emptyOutline(id),
    0,
    "Domain\tCapability\tActivity\nPeople\tPayroll\tRun payroll\nLegal\tContracts\tReview a contract",
    { makeId: id },
  );
  assert.deepEqual(texts(result.rows), ["0:People", "1:Payroll", "2:Run payroll", "0:Legal", "1:Contracts", "2:Review a contract"]);
});

test("a header row names the columns, so Capability and Activity columns go under the domain", () => {
  reset();
  const result = pasteIntoRow(finance(), 3, "Capability\tActivity\nGeneral ledger\tPost journal entries", { makeId: id });
  assert.deepEqual(texts(result.rows).slice(3), ["1:General ledger", "2:Post journal entries"]);
});

test("a single column copied from a spreadsheet is a plain list at the row's level", () => {
  reset();
  const result = pasteIntoRow(finance(), 3, "Accounts Payable Management\nAccounts Receivable Management\nGeneral Ledger\n", { makeId: id });
  assert.deepEqual(texts(result.rows).slice(3), [
    "1:Accounts Payable Management",
    "1:Accounts Receivable Management",
    "1:General Ledger",
  ]);
  assert.equal(result.kind, "list");
});

test("a pasted outline never leaves a capability or activity without its parent", () => {
  reset();
  const result = pasteIntoRow(emptyOutline(id), 0, "      Deep activity\n  Capability\nDomain", { makeId: id });
  assert.equal(result.rows[0]!.level, 0);
  assert.ok(result.rows.every((row, i) => i === 0 || row.level <= result.rows[i - 1]!.level + 1));
});

// --- adding capabilities to an existing domain -----------------------------

test("adding to an existing domain starts with that domain and one empty capability row", async () => {
  reset();
  assert.deepEqual(texts(outlineForDomain("Finance", id)), ["0:Finance", "1:"]);
});

test("a domain outline keeps the existing domain first and turns any other domain into its capability", async () => {
  reset();
  const start = outlineForDomain("Finance", id);
  // A list pasted into the capability row becomes capabilities under Finance.
  const list = pasteIntoRow(start, 1, "Invoice processing\nPayment runs\n", { makeId: id });
  assert.deepEqual(texts(lockOutlineToDomain(list.rows, "Finance")), ["0:Finance", "1:Invoice processing", "1:Payment runs"]);
  // Columns that name other domains are folded in under Finance, with their contents one level down.
  const columns = pasteIntoRow(
    start,
    1,
    "Domain\tCapability\tActivity\nFinance\tGeneral ledger\tClose the month\nPeople\tPayroll\tRun payroll\nLegal\tContracts\tReview a contract",
    { makeId: id },
  );
  assert.deepEqual(texts(lockOutlineToDomain(columns.rows, "Finance")), [
    "0:Finance",
    "1:General ledger",
    "2:Close the month",
    "1:People",
    "2:Payroll",
    "2:Run payroll",
    "1:Legal",
    "2:Contracts",
    "2:Review a contract",
  ]);
  // The domain row can't be renamed or lost.
  assert.deepEqual(texts(lockOutlineToDomain([{ id: "x", level: 0, text: "Something else" }], "Finance")), ["0:Finance", "1:"]);
  const domains = rowsToDomains(lockOutlineToDomain(columns.rows, "Finance"));
  assert.equal(domains.length, 1);
  assert.equal(domains[0]!.name, "Finance");
});

const review = (): SuggestedDomain[] => [
  {
    name: "Patient care",
    id: "d1",
    capabilities: [
      { name: "Appointment scheduling", id: "c1", activities: ["Book visit"] },
      { name: "Clinical documentation", activities: [] },
    ],
  },
  { name: "Finance", capabilities: [{ name: "Billing", activities: ["Send invoice"] }] },
];

const names = (domain: SuggestedDomain | undefined) => domain?.capabilities.map((cap) => cap.name);

test("one name, or one name with a trailing line break, is not a bulk paste into the field", () => {
  assert.equal(isBulkPaste("Referrals"), false);
  assert.equal(isBulkPaste("Referrals\n"), true);
  const result = pasteIntoReview(review(), 0, null, "", "Referrals\n");
  assert.equal(result.kind, "name");
  assert.equal(result.draft, "Referrals");
  assert.equal(result.message, null);
});

test("a name pasted with a line break goes in at the caret of what was typed", () => {
  const result = pasteIntoReview(review(), 0, null, "Refer", "rals\n", { start: 5, end: 5 });
  assert.equal(result.kind, "name");
  assert.equal(result.draft, "Referrals");
});

test("a pasted list of capabilities is added under the selected domain, after the existing ones", () => {
  const before = review();
  const result = pasteIntoReview(before, 0, null, "", "Referrals\nBilling support\n");
  assert.equal(result.kind, "list");
  assert.deepEqual(names(result.domains[0]), ["Appointment scheduling", "Clinical documentation", "Referrals", "Billing support"]);
  assert.deepEqual(names(result.domains[1]), ["Billing"]);
  assert.equal(result.message, "Pasted 2 capabilities under Patient care.");
  assert.deepEqual(before, review(), "the review that was passed in is not changed");
});

test("existing ids, descriptions and activities survive a paste", () => {
  const result = pasteIntoReview(review(), 0, null, "", "Referrals\nBilling support");
  assert.equal(result.domains[0]?.id, "d1");
  assert.equal(result.domains[0]?.capabilities[0]?.id, "c1");
  assert.deepEqual(result.domains[0]?.capabilities[0]?.activities, ["Book visit"]);
});

test("two spreadsheet columns are capability and activity", () => {
  const result = pasteIntoReview(review(), 0, null, "", "Referrals\tReceive referral\nReferrals\tBook follow-up\nBilling support\tSend invoice");
  assert.equal(result.kind, "columns");
  const caps = result.domains[0]!.capabilities;
  assert.deepEqual(caps.map((cap) => cap.name), ["Appointment scheduling", "Clinical documentation", "Referrals", "Billing support"]);
  assert.deepEqual(caps[2]!.activities, ["Receive referral", "Book follow-up"]);
  assert.deepEqual(caps[3]!.activities, ["Send invoice"]);
  assert.equal(result.message, "Pasted 2 capabilities and 3 activities under Patient care, using the spreadsheet columns.");
});

test("one spreadsheet row, a capability and an activity, is added as both", () => {
  const result = pasteIntoReview(review(), 1, null, "", "Collections\tChase payment");
  assert.equal(result.kind, "columns");
  assert.deepEqual(result.domains[1]!.capabilities.map((cap) => [cap.name, cap.activities]), [
    ["Billing", ["Send invoice"]],
    ["Collections", ["Chase payment"]],
  ]);
});

test("three columns are domain, capability and activity: the selected domain keeps its rows, another domain is added", () => {
  const result = pasteIntoReview(
    review(),
    0,
    null,
    "",
    "Patient care\tReferrals\tReceive referral\nOperations\tFacilities\tBook room\nFinance\tBudgeting\tSet budget",
    undefined,
    (domain) => ({ ...domain, icon: "building", color: "blue" }),
  );
  assert.deepEqual(result.domains.map((domain) => domain.name), ["Patient care", "Finance", "Operations"]);
  assert.deepEqual(names(result.domains[0]), ["Appointment scheduling", "Clinical documentation", "Referrals"]);
  assert.deepEqual(names(result.domains[2]), ["Facilities"]);
  // A pasted domain that is already in the review adds to it rather than appearing twice.
  assert.deepEqual(names(result.domains[1]), ["Billing", "Budgeting"]);
  assert.ok(result.domains[2]!.icon && result.domains[2]!.color, "a new domain gets an icon and colour like any other");
});

test("a header row is read as the columns and is not added as a capability", () => {
  const result = pasteIntoReview(review(), 0, null, "", "Capability\tActivity\nReferrals\tReceive referral");
  assert.deepEqual(names(result.domains[0]), ["Appointment scheduling", "Clinical documentation", "Referrals"]);
  assert.deepEqual(result.domains[0]!.capabilities[2]!.activities, ["Receive referral"]);
});

test("text already typed in the field stays as a capability when a list is pasted", () => {
  const result = pasteIntoReview(review(), 0, null, "Intake", "Referrals\nBilling support");
  assert.deepEqual(names(result.domains[0]), ["Appointment scheduling", "Clinical documentation", "Intake", "Referrals", "Billing support"]);
});

test("a pasted list of activities goes under that capability, after its own", () => {
  const result = pasteIntoReview(review(), 0, 0, "", "Send reminder\nCancel visit\n");
  assert.equal(result.kind, "list");
  assert.deepEqual(result.domains[0]!.capabilities[0]!.activities, ["Book visit", "Send reminder", "Cancel visit"]);
  assert.deepEqual(result.domains[0]!.capabilities[1]!.activities, []);
  assert.deepEqual(result.domains[1]!.capabilities[0]!.activities, ["Send invoice"]);
  assert.equal(result.message, "Pasted 2 activities under Appointment scheduling.");
});

test("activities pasted as tab-separated cells are all activities of that capability", () => {
  const result = pasteIntoReview(review(), 0, 1, "", "Record notes\tSign off\tFile report");
  assert.deepEqual(result.domains[0]!.capabilities[1]!.activities, ["Record notes", "Sign off", "File report"]);
  assert.equal(result.domains[0]!.capabilities.length, 2);
});

test("one activity name is put in the field, with bullets removed", () => {
  const result = pasteIntoReview(review(), 0, 0, "", "• Send reminder\n");
  assert.equal(result.kind, "name");
  assert.equal(result.draft, "Send reminder");
});

test("nothing to paste, or a field that is not in the review, changes nothing", () => {
  const before = review();
  assert.equal(pasteIntoReview(before, 0, null, "", "\n\n").kind, "none");
  assert.equal(pasteIntoReview(before, 5, null, "", "a\nb").kind, "none");
  assert.equal(pasteIntoReview(before, 0, 9, "", "a\nb").kind, "none");
  assert.deepEqual(before, review());
});
