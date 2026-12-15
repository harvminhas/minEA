import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NO_DOMAIN, withEmptyDomains, type CapGroup } from "@/lib/capabilities";

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("first-time card: one Next button, the hierarchy guide, no add-yourself links", () => {
  const interview = src("components/capability-map/CapabilityInterview.tsx");
  assert.match(interview, /"Next"/);
  assert.doesNotMatch(interview, /Suggest a capability map/);
  assert.doesNotMatch(interview, /yourself/);
  assert.doesNotMatch(interview, /onAddYourself/);
  assert.match(interview, /Your map is built as domains, then the capabilities in each domain, then the activities under each capability\./);
  assert.match(interview, /Nothing is saved until you confirm the map on the last step\./);
});

test("Overview, Capabilities and Capability coverage share the one onboarding path", () => {
  for (const file of ["components/mvp/ModelOverview.tsx", "components/mvp/CapabilitiesSection.tsx", "components/mvp/CapabilityCoverageReport.tsx"]) {
    const s = src(file);
    assert.match(s, /<CapabilityOnboarding\b/, file);
    assert.doesNotMatch(s, /onAddYourself|addYourselfLabel/, file);
  }
  assert.doesNotMatch(src("components/mvp/ModelOverview.tsx"), /Area of the business/);
  assert.doesNotMatch(src("components/mvp/CapabilityCoverageReport.tsx"), /Domain \(optional\)|aria-label="Capability name"/);
  // The empty Capabilities page has no "+ Add"; it shows once the map has content.
  assert.match(src("components/mvp/CapabilitiesSection.tsx"), /\{!empty \? \(\s*<button[^>]*>[\s\S]*?\+ Add/);
});

test("a failed or empty suggestion opens the same domains step, empty, with + Domain", () => {
  const flow = src("components/capability-map/CapabilityOnboarding.tsx");
  assert.match(flow, /capabilityMapApi\.suggest/);
  assert.match(flow, /capabilityMapApi\.accept/);
  assert.match(flow, /setNoSuggestion\(domains\.length === 0\)/);
  assert.match(flow, /setStep\("review"\)/);
  const review = src("components/capability-map/CapabilityReview.tsx");
  assert.match(review, /No suggestions this time\. Add your domains with \+ Domain, then continue\./);
  assert.match(review, /disabled=\{busy \|\| domains\.length === 0\}/);
});

test("a domain without capabilities still gets a list group", () => {
  const groups: CapGroup[] = [
    { domain: "Sales", rows: [{ id: "c", name: "Quoting", domain: "Sales", owner: "", supportedBy: [], gap: true }] },
    { domain: NO_DOMAIN, rows: [{ id: "x", name: "Loose", domain: "", owner: "", supportedBy: [], gap: true }] },
  ];
  const objects = [
    { id: "d1", type: "business_domain", name: "Sales" },
    { id: "d2", type: "business_domain", name: "Operations" },
    { id: "a", type: "application", name: "CRM" },
  ];
  assert.deepEqual(withEmptyDomains(groups, objects as never).map((g) => [g.domain, g.rows.length]), [
    ["Operations", 0],
    ["Sales", 1],
    [NO_DOMAIN, 1],
  ]);
  assert.deepEqual(withEmptyDomains([], [] as never), []);
});
