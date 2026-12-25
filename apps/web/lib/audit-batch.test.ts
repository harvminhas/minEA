import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCapabilityNames } from "./capability-name-list.ts";
import { isEmptyEstate } from "./empty-estate.ts";
import { sectionCountLabel } from "./section-count-label.ts";

test("manual capability input accepts one name or a pasted list", () => {
  assert.deepEqual(parseCapabilityNames("Budgeting"), ["Budgeting"]);
  assert.deepEqual(parseCapabilityNames("Budgeting\nForecasting, Payroll; Budgeting"), ["Budgeting", "Forecasting", "Payroll"]);
  assert.deepEqual(parseCapabilityNames("- One\n2. Two"), ["One", "Two"]);
});

test("empty estate means no apps and no capability map", () => {
  assert.equal(isEmptyEstate([]), true);
  assert.equal(isEmptyEstate([{ type: "agent" }]), true);
  assert.equal(isEmptyEstate([{ type: "application" }]), false);
  assert.equal(isEmptyEstate([{ type: "business_domain" }]), false);
  assert.equal(isEmptyEstate(undefined), false);
});

test("section title count is not repeated", () => {
  assert.equal(sectionCountLabel("Applications", "118 Applications"), "118");
  assert.equal(sectionCountLabel("Applications", "1 Application"), "1");
  assert.equal(sectionCountLabel("Applications", "100 Applications and 18 Solutions"), "100 Applications and 18 Solutions");
});
