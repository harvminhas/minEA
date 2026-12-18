import test from "node:test";
import assert from "node:assert/strict";
import { rowFromObject, catalogStats } from "./model-catalog.ts";

const iso = (days: number) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const row = (days: number, type = "application") =>
  rowFromObject({ id: `r${days}-${type}`, name: `r${days}`, type, status: "active", properties: type === "model" ? { commitment_ends: iso(days) } : { contract_renewal: iso(days) } } as never)!;

test("renewalSoon is the next 90 days only: past-due dates are not coming up", () => {
  assert.equal(row(-1).renewalSoon, false);
  assert.equal(row(-30).renewalSoon, false);
  assert.equal(row(0).renewalSoon, true);
  assert.equal(row(30).renewalSoon, true);
  assert.equal(row(90).renewalSoon, true);
  assert.equal(row(91).renewalSoon, false);
  assert.equal(row(-5, "model").renewalSoon, false);
  assert.equal(row(10, "model").renewalSoon, true);
});

test("catalogStats renewals (Home pulse, Renewals report) exclude past-due renewals", () => {
  const stats = catalogStats([row(-10), row(30), row(120)]);
  assert.deepEqual(stats.renewals.map((r) => r.name), ["r30"]);
});
