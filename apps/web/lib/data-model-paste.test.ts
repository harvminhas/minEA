import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBusinessObjectPaste, parseDomainPaste } from "./data-model-paste.ts";

const DOMAINS = ["Customer & Sales", "Finance & Billing", "Legal"];

test("single-column newline list", () => {
  const { rows, layout } = parseBusinessObjectPaste("Customer\nInvoice\nContract", { knownDomainNames: DOMAINS });
  assert.equal(layout, "single");
  assert.deepEqual(rows.map((r) => r.name), ["Customer", "Invoice", "Contract"]);
  assert.ok(rows.every((r) => r.domainName === null && r.description === null));
});

test("2-column Business Object + Description", () => {
  const { rows, layout } = parseBusinessObjectPaste(
    "Customer\tCore customer master record\nInvoice\tCustomer invoices\nContract\tSigned agreements",
    { knownDomainNames: DOMAINS }
  );
  assert.equal(layout, "object_description");
  assert.deepEqual(
    rows.map((r) => [r.name, r.description, r.domainName]),
    [
      ["Customer", "Core customer master record", null],
      ["Invoice", "Customer invoices", null],
      ["Contract", "Signed agreements", null],
    ]
  );
});

test("2-column Domain + Business Object when column 1 matches a known domain", () => {
  const { rows, layout } = parseBusinessObjectPaste("Finance & Billing\tInvoice\nLegal\tContract", {
    knownDomainNames: DOMAINS,
  });
  assert.equal(layout, "domain_object");
  assert.deepEqual(rows.map((r) => [r.domainName, r.name]), [
    ["Finance & Billing", "Invoice"],
    ["Legal", "Contract"],
  ]);
});

test("2-column Domain + Business Object when column 1 repeats as a grouping (unknown domains)", () => {
  const { rows, layout } = parseBusinessObjectPaste("HR\tEmployee\nHR\tPayroll\nIT\tAsset", {
    knownDomainNames: DOMAINS,
  });
  assert.equal(layout, "domain_object");
  assert.deepEqual(rows.map((r) => [r.domainName, r.name]), [
    ["HR", "Employee"],
    ["HR", "Payroll"],
    ["IT", "Asset"],
  ]);
});

test("opened from a domain: 2 columns without known domains are Business Object + Description", () => {
  const { layout } = parseBusinessObjectPaste("Employee\tStaff record\nPayroll\tPay runs", {
    knownDomainNames: DOMAINS,
    fixedDomain: true,
  });
  assert.equal(layout, "object_description");
});

test("3-column Domain + Business Object + Description", () => {
  const { rows, layout } = parseBusinessObjectPaste(
    "Customer & Sales\tLead\tPipeline records\nFinance & Billing\tPayment\tIncoming payments",
    { knownDomainNames: DOMAINS }
  );
  assert.equal(layout, "domain_object_description");
  assert.deepEqual(rows.map((r) => [r.domainName, r.name, r.description]), [
    ["Customer & Sales", "Lead", "Pipeline records"],
    ["Finance & Billing", "Payment", "Incoming payments"],
  ]);
});

test("strips common Excel header rows", () => {
  const a = parseBusinessObjectPaste("Business Object\tDescription\nInvoice\tBills", { knownDomainNames: DOMAINS });
  assert.deepEqual(a.rows.map((r) => r.name), ["Invoice"]);
  const b = parseBusinessObjectPaste("Domain\tEntity\tDescription\nLegal\tMatter\tCases", { knownDomainNames: DOMAINS });
  assert.deepEqual(b.rows.map((r) => [r.domainName, r.name, r.description]), [["Legal", "Matter", "Cases"]]);
  const c = parseBusinessObjectPaste("Name\nCustomer\nInvoice", { knownDomainNames: DOMAINS });
  assert.deepEqual(c.rows.map((r) => r.name), ["Customer", "Invoice"]);
  const d = parseDomainPaste("Data Domain\nCustomer\nFinance");
  assert.deepEqual(d.map((r) => r.name), ["Customer", "Finance"]);
});

test("ignores blank lines and deduplicates", () => {
  const { rows } = parseBusinessObjectPaste("Customer\n\n  \ninvoice\nInvoice\n- Contract\n2. Quote", {
    knownDomainNames: DOMAINS,
    existingObjectNames: ["customer"],
  });
  assert.deepEqual(rows.map((r) => r.name), ["Customer", "invoice", "Contract", "Quote"]);
  assert.equal(rows[0].duplicateExisting, true);
  assert.equal(rows[1].duplicateExisting, false);
});

test("domain paste flags existing domains and dedupes", () => {
  const rows = parseDomainPaste("Customer & Sales\r\nHR\r\nhr\r\n\r\nLegal", DOMAINS);
  assert.deepEqual(rows, [
    { name: "Customer & Sales", duplicateExisting: true },
    { name: "HR", duplicateExisting: false },
    { name: "Legal", duplicateExisting: true },
  ]);
});
