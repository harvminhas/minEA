import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDataQualityGap,
  domainQualityRollup,
  effectiveDataQuality,
  isSensitiveEntity,
  parseEntityInputList,
  parseEntitySensitivityTags,
  readDataQualityAssessment,
  removeDataQualityGap,
  suggestOverallDataQuality,
} from "./data-quality-assessment.ts";

test("suggestOverallDataQuality returns null when nothing is assessed", () => {
  const empty = readDataQualityAssessment({});
  assert.equal(suggestOverallDataQuality(empty), null);
  assert.equal(effectiveDataQuality(empty), null);
});

test("suggestOverallDataQuality flags at_risk if any dimension is weak", () => {
  const a = readDataQualityAssessment({
    dq_accuracy: "adequate",
    dq_consistency: "weak",
    dq_timeliness: "strong",
    dq_governance: "adequate",
  });
  const suggested = suggestOverallDataQuality(a);
  assert.equal(suggested?.rating, "at_risk");
  assert.match(suggested?.reason ?? "", /Consistency & Single Source of Truth is Weak/);
  assert.equal(effectiveDataQuality(a), "at_risk");
});

test("suggestOverallDataQuality returns strong when all assessed dimensions are strong", () => {
  const a = readDataQualityAssessment({
    dq_accuracy: "strong",
    dq_consistency: "strong",
    dq_timeliness: "strong",
    dq_governance: "strong",
  });
  assert.equal(suggestOverallDataQuality(a)?.rating, "strong");
  assert.equal(effectiveDataQuality(a), "strong");
});

test("suggestOverallDataQuality returns adequate when no weak and at least one adequate", () => {
  const a = readDataQualityAssessment({
    dq_accuracy: "strong",
    dq_consistency: "adequate",
  });
  assert.equal(suggestOverallDataQuality(a)?.rating, "adequate");
});

test("explicit dq_overall overrides auto-suggestion", () => {
  const a = readDataQualityAssessment({
    dq_consistency: "weak",
    dq_overall: "adequate",
    dq_override_reason: "Remediation scheduled next sprint",
  });
  assert.equal(suggestOverallDataQuality(a)?.rating, "at_risk");
  assert.equal(effectiveDataQuality(a), "adequate");
  assert.equal(a.dq_override_reason, "Remediation scheduled next sprint");
});

test("domainQualityRollup computes percentages and counts", () => {
  const rollup = domainQualityRollup([
    { properties: { dq_accuracy: "strong", dq_consistency: "strong" } },
    { properties: { dq_accuracy: "strong" } },
    { properties: { dq_consistency: "weak" } },
    { properties: {} },
  ]);
  assert.equal(rollup.total, 4);
  assert.equal(rollup.assessed, 3);
  assert.equal(rollup.strongCount, 2);
  assert.equal(rollup.atRiskCount, 1);
  assert.equal(rollup.unassessedCount, 1);
  assert.equal(rollup.strongPct, 50);
});

test("gaps add and remove cleanly", () => {
  const g1 = addDataQualityGap([], "Sync fails nightly", "Revenue Ops");
  assert.equal(g1.length, 1);
  assert.equal(g1[0]!.text, "Sync fails nightly");
  const g2 = removeDataQualityGap(g1, g1[0]!.id);
  assert.equal(g2.length, 0);
});

test("sensitivity tag parsing and bulk entity paste parsing", () => {
  assert.deepEqual(parseEntitySensitivityTags({ sensitivity: "pii, Financial" }), ["PII", "Financial"]);
  assert.equal(isSensitiveEntity({ sensitivity: "PII" }), true);
  assert.equal(isSensitiveEntity({ sensitivity: "Internal" }), false);
  assert.deepEqual(
    parseEntityInputList("Subscription Plan\n- Usage Metric, Billing Tier\nSubscription Plan"),
    ["Subscription Plan", "Usage Metric", "Billing Tier"],
  );
});
