import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { estateCompleteness, modelGuidance, type EstateSnapshot } from "./model-overview-estate.ts";

const base: EstateSnapshot = {
  applications: 186,
  activeApplications: 142,
  unownedApplications: 18,
  agents: 6,
  shadowAgents: 2,
  capabilities: 0,
  capabilitiesEmpty: true,
  blueprintFamilies: 2,
  approvedBlueprints: 1,
  driftedAgents: 2,
  annualCost: 1000,
  annualCostLabel: "$1,000",
  pricedApplications: 118,
  uncostedApplications: 68,
  mappedApplications: 0,
  alignedAgents: 1,
};

test("guidance is grounded in estate counts and saved context", () => {
  const items = modelGuidance(base, { companyContext: "", companyWebsite: "" }, "/orgs/o/workspaces/w");
  const ids = items.map((item) => item.id);
  assert.deepEqual(ids, ["capability-map", "shadow-agents", "unowned-apps", "drifted-agents", "uncosted-apps", "add-context"]);
  assert.equal(items[1].title, "Review 2 shadow AI agents");
  assert.equal(items[2].title, "18 applications have no owner");
});

test("context keywords add priority notes and filled context drops the add-context prompt", () => {
  const items = modelGuidance(
    { ...base, capabilitiesEmpty: false, capabilities: 12, shadowAgents: 0, unownedApplications: 0, driftedAgents: 0, uncostedApplications: 0 },
    { companyContext: "Priority: consolidate overlapping CRM tools and AI governance.", companyWebsite: "" },
    "/base",
  );
  const ids = items.map((item) => item.id);
  assert.ok(ids.includes("context-consolidation"));
  assert.ok(ids.includes("context-ai-governance"));
  assert.ok(!ids.includes("add-context"));
  assert.ok(!ids.includes("capability-map"));
});

test("completeness percentages", () => {
  const rows = estateCompleteness(base);
  assert.equal(rows.find((row) => row.id === "owners")?.pct, 90);
  assert.equal(rows.find((row) => row.id === "costed")?.pct, 63);
  assert.equal(rows.find((row) => row.id === "capabilities")?.pct, 0);
});

test("overview always shows the estate snapshot and has no save or coming-soon buttons", () => {
  const overview = readFileSync(new URL("../components/mvp/ModelOverview.tsx", import.meta.url), "utf8");
  assert.match(overview, /data-testid="estate-snapshot"/);
  assert.match(overview, /Refresh guidance/);
  assert.match(overview, /Documents &amp; reference files/);
  assert.doesNotMatch(overview, /Coming soon/);
  assert.doesNotMatch(overview, /Save context/);
  assert.doesNotMatch(overview, /Suggest model improvements/);
  assert.doesNotMatch(overview, /emptyMap \?/);
});

test("dashboard structural gaps no longer flag legacy products", () => {
  const dash = readFileSync(new URL("./workspace-dashboard.ts", import.meta.url), "utf8");
  assert.doesNotMatch(dash, /reference no capabilities/);
});
