import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HAND_PLANS, STRIPE_BLOCK, canConfirmDowngrade, changeSummary, isDowngrade, manualNote, planErrorMessage, planSummary } from "./manual-plan";

test("only Free, Starter and Business, matching the API", () => {
  assert.deepEqual([...HAND_PLANS], ["free", "starter", "business"]);
  const py = readFileSync(new URL("../../../api/app/services/manual_plan.py", import.meta.url), "utf8");
  assert.match(py, /HAND_PLANS = \("free", "starter", "business"\)/);
});

test("plan and change summaries come from the plan catalogue", () => {
  assert.equal(planSummary("free"), "1 licence · 25 apps & agents · 25 AI answers/mo");
  assert.equal(planSummary("business"), "10 licences · unlimited · 5,000 AI answers/mo");
  assert.equal(changeSummary("free", "business"), "Free → Business: licences 1 → 10, AI answers 25 → 5,000, apps & agents 25 → unlimited. Nobody loses access.");
  assert.match(changeSummary("business", "free"), /People already editing keep access/);
});

test("audit note on the row", () => {
  assert.equal(manualNote(null), "");
  assert.equal(manualNote({ by: "harvinder@bubomap.com", at: "2026-10-20T19:00:00Z", reason: "Pilot" }), "Set by hand · harvinder@bubomap.com · Oct 20, 2026 · “Pilot”");
  assert.equal(manualNote({ by: "a@b.c", at: null, reason: "" }), "Set by hand · a@b.c");
});

test("Stripe orgs see the block, not the choices; the row uses the control", () => {
  const source = readFileSync(new URL("../../components/platform/OrgPlanControl.tsx", import.meta.url), "utf8");
  assert.match(source, /org\.subscription \?/);
  assert.match(source, /STRIPE_BLOCK/);
  assert.match(STRIPE_BLOCK, /Cancel in Stripe first/);
  assert.match(source, /platformAdminApi\.setPlan/);
  const admin = readFileSync(new URL("../../components/platform/UsersAdmin.tsx", import.meta.url), "utf8");
  assert.match(admin, /<OrgPlanControl org=\{o\}/);
  assert.match(admin, /manualNote\(o\.manual\)/);
});

test("downgrades are every move to a lower plan", () => {
  const found: string[] = [];
  for (const from of HAND_PLANS) {
    for (const to of HAND_PLANS) {
      if (isDowngrade(from, to)) found.push(`${from}>${to}`);
    }
  }
  assert.deepEqual(found.sort(), ["business>free", "business>starter", "starter>free"]);
});

test("retired Team and legacy plan names are treated like the API does", () => {
  assert.equal(isDowngrade("team", "starter"), true);
  assert.equal(isDowngrade("team", "free"), true);
  assert.equal(isDowngrade("team", "business"), false);
  assert.equal(isDowngrade("solo", "starter"), true);
  assert.equal(isDowngrade("growth", "free"), true);
  assert.equal(isDowngrade("growth", "business"), false);
  assert.equal(isDowngrade("", "starter"), false);
  assert.equal(isDowngrade("unknown", "free"), false);
});

test("downgrade confirmation needs the exact org name and a trimmed reason of ten characters", () => {
  assert.equal(canConfirmDowngrade("Acme Corp", "Acme Corp", "1234567890"), true);
  assert.equal(canConfirmDowngrade("Acme Corp", "Acme Corp", "   1234567890   "), true);
  assert.equal(canConfirmDowngrade("Acme Corp", "Acme Corp", "   123456789   "), false);
  assert.equal(canConfirmDowngrade("Acme Corp", "Acme Corp", ""), false);
  assert.equal(canConfirmDowngrade("Acme Corp", "acme corp", "Pilot has ended"), false);
  assert.equal(canConfirmDowngrade("Acme Corp", "Acme Corp ", "Pilot has ended"), false);
  assert.equal(canConfirmDowngrade("Acme Corp", "", "Pilot has ended"), false);
});

test("downgrade errors show the API's plain message", () => {
  const error = new Error('422 {"code":"reason_required","message":"Enter a reason."} (/platform/admin/orgs/a/plan)');
  assert.equal(planErrorMessage(error), "Enter a reason.");
  assert.equal(planErrorMessage(new Error("Network error")), "Network error");
});
