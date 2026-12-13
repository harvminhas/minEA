import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { ObjectTechDebtSummary, ProductTechDebtItem } from "@minea/types";
import { legacyBannerText, orderedSystems, severityCounts, systemNoun, systemsWithDebt, topDebtItem } from "./tech-debt-rollup.ts";
import { activityGapsFor, addAssessmentGap, capabilityNotes, parseAssessmentGaps, removeAssessmentGap } from "./capability-notes.ts";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const item = (id: string, severity: string): ProductTechDebtItem => ({
  id, name: id, severity, debt_type_label: "Tech", age_days: 3, affects_name: "Procore", affects_kind: "application",
});
const summary: ObjectTechDebtSummary = {
  open_count: 3,
  items: [item("a", "high"), item("b", "critical"), item("c", "low")],
  rollup_products: [],
  rollup: true,
  level: "capability",
  systems: [
    { id: "az", name: "Azure", kind: "cloud_service", kind_label: "Platforms & cloud", role: "underlying", context: "Runs Procore", items: [item("c", "low")] },
    { id: "pc", name: "Procore", kind: "application", kind_label: "Application", role: "supporting", context: "Supports this capability directly", items: [item("a", "high"), item("b", "critical")] },
    { id: "sh", name: "Sheets", kind: "application", kind_label: "Application", role: "supporting", context: "Supports 1 activity", items: [] },
  ],
  legacy_direct_items: [item("old", "medium")],
};

describe("system tech debt rollup helpers", () => {
  it("lists supporting systems before underlying ones", () => {
    assert.deepEqual(orderedSystems(summary).map((s) => s.id), ["pc", "sh", "az"]);
    assert.deepEqual(systemsWithDebt(summary), ["Procore", "Azure"]);
  });
  it("counts severities and picks the top item", () => {
    assert.deepEqual(severityCounts(summary.items), [
      { severity: "critical", count: 1 }, { severity: "high", count: 1 }, { severity: "low", count: 1 },
    ]);
    assert.equal(topDebtItem(summary.items)?.id, "b");
    assert.equal(topDebtItem([]), null);
  });
  it("labels systems and the legacy banner plainly", () => {
    assert.equal(systemNoun("cloud_service"), "platform");
    assert.equal(systemNoun("model"), "server");
    assert.equal(systemNoun("solution"), "application");
    assert.equal(legacyBannerText(1, "capability"), "1 item was logged directly on this capability before tech debt moved to systems.");
    assert.equal(legacyBannerText(2, "domain"), "2 items were logged directly on this domain before tech debt moved to systems.");
  });
});

describe("rollup tab", () => {
  const tab = src("components/capability-map/SystemTechDebtRollup.tsx");
  it("is read-only, grouped by system, with Open and Add on actions", () => {
    assert.match(tab, /Tech debt on supporting systems/);
    assert.match(tab, /Open \{systemNoun\(system\.kind\)\} →/);
    assert.match(tab, /\+ Add on \$\{systemNoun\(system\.kind\)\}/);
    assert.match(tab, /scopedObject=\{\{ object_id: addOn\.id/);
    assert.match(tab, /rollup-empty-no-debt/);
    assert.match(tab, /rollup-empty-no-systems/);
  });
  it("shows the legacy banner with move and delete", () => {
    assert.match(tab, /legacy-debt-banner/);
    assert.match(tab, /Nothing is deleted\./);
    assert.match(tab, /Move to a system…/);
    assert.match(tab, /Delete…/);
    assert.match(tab, /objectsApi\.moveTechDebt\(/);
  });
  it("replaces the editable tab on capability, activity and domain pages", () => {
    const cap = src("components/capability-map/CapabilityDetailPage.tsx");
    const dom = src("components/capability-map/DomainDetailPage.tsx");
    assert.match(cap, /<SystemTechDebtRollup[\s\S]*level=\{activityNode \? "activity" : "capability"\}/);
    assert.match(cap, /openDebtCount=\{debt\.data\?\.open_count \?\? 0\}/);
    assert.match(dom, /<SystemTechDebtRollup[\s\S]*level="domain"/);
    assert.doesNotMatch(cap + dom, /ObjectTechDebtTab/);
  });
  it("calls the move endpoint", () => {
    assert.match(src("lib/api-client.ts"), /\/objects\/\$\{debtId\}\/tech-debt\/move/);
  });
});

describe("assessment gaps", () => {
  it("parses strings and objects and drops blanks", () => {
    const gaps = parseAssessmentGaps(["  Paper forms ", "", { id: "g1", text: "No offline mode", added_by: "Harv" }, { text: "  " }, 5]);
    assert.deepEqual(gaps.map((g) => g.text), ["Paper forms", "No offline mode"]);
    assert.equal(gaps[1].added_by, "Harv");
    assert.deepEqual(parseAssessmentGaps(null), []);
  });
  it("adds and removes gaps", () => {
    const added = addAssessmentGap([], "  Slow sync ", "Harv", new Date("2026-12-13T12:00:00Z"));
    assert.equal(added[0].text, "Slow sync");
    assert.equal(added[0].added_at, "2026-12-13T12:00:00.000Z");
    assert.deepEqual(addAssessmentGap(added, "   ", null), added);
    assert.deepEqual(removeAssessmentGap(added, added[0].id), []);
  });
  it("rolls up activity gaps once per activity", () => {
    const links = new Map([
      ["act1", [
        { attributes: { functional_assessment: { scores: {}, gaps: ["Double entry", "double entry "] } } },
        { attributes: { functional_assessment: { scores: {}, gaps: ["No photos"] } } },
      ]],
    ]) as never;
    assert.deepEqual(activityGapsFor([{ id: "act1", name: "Daily briefing" }, { id: "act2", name: "Close-out" }], links), [
      { activityId: "act1", activityName: "Daily briefing", text: "Double entry" },
      { activityId: "act1", activityName: "Daily briefing", text: "No photos" },
    ]);
  });
  it("renders a Gaps & pain points column saved to assessment_gaps", () => {
    const fields = src("components/capability-map/CapabilityAssessmentFields.tsx");
    assert.match(fields, /Gaps & pain points/);
    assert.match(fields, /onChange\(\{ assessment_gaps: next \}\)/);
    assert.match(fields, /From activity: \{gap\.activityName\}/);
    assert.match(src("components/assessment/CapabilityAssessmentTab.tsx"), /activityGaps=\{activityGapsFor\(activities, linksByTarget\)\}/);
  });
});

describe("overview notes and tech debt card", () => {
  it("reads notes from properties", () => {
    assert.equal(capabilityNotes({ notes: "Owned by ops" }), "Owned by ops");
    assert.equal(capabilityNotes({ notes: 4 }), "");
    assert.equal(capabilityNotes(undefined), "");
  });
  it("shows Notes & context and the summary card under the description", () => {
    const view = src("components/capability-map/CapabilityDetailView.tsx");
    const cards = src("components/capability-map/CapabilityOverviewCards.tsx");
    assert.match(view, /record-description[\s\S]*<CapabilityNotesBlock[\s\S]*<TechDebtSummaryCard summary=\{techDebtSummary\} onView=\{\(\) => onTab\("tech_debt"\)\} \/>/);
    assert.match(cards, /NOTES &amp; CONTEXT/);
    assert.match(cards, /View →/);
    assert.match(src("components/capability-map/CapabilityDetailPage.tsx"), /properties: \{ notes: value \}/);
  });
});
