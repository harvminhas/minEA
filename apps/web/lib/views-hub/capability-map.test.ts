import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { viewsHub } from "./hub.ts";
import { activeViewsPill, viewsPills } from "./routes.ts";
import { isEstateViewsPath } from "../views.ts";
import { activeTopNavTab } from "../org-access.ts";
import { orgShellFor } from "../app-shell.ts";

const ws = "/orgs/o/workspaces/w";
const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("/views/capability-map is a Views route: Views tab active, workspace shell, no Model sidebar", () => {
  const path = `${ws}/views/capability-map`;
  assert.ok(existsSync(new URL("../../app/orgs/[orgSlug]/workspaces/[workspaceSlug]/views/capability-map/page.tsx", import.meta.url)));
  assert.equal(activeTopNavTab(path), "views");
  assert.equal(isEstateViewsPath(path), true);
  assert.equal(isEstateViewsPath(`${path}/`), true);
  assert.equal(orgShellFor(path, "views"), "mvp");
  // Capability detail stays in Model.
  assert.equal(activeTopNavTab(`${ws}/model/capabilities/ap`), "model");
  const page = src("components/views/ExecutiveCapabilityMap.tsx");
  assert.match(page, /<ViewsNav \/>/);
  assert.match(page, /<CapabilityExecutiveView\b/);
  assert.match(page, /Open Capabilities in Model →/);
  assert.match(page, /capabilityMapHref\(basePath, \{ domain: focusDomainId \}\)/);
});

test("Views pill bar: the main views in order, the current one marked", () => {
  const pills = viewsPills("/b");
  assert.deepEqual(pills.map((pill) => pill.label), [
    "Capability map", "Impact analysis", "AI landscape", "Single points of failure", "Where things run", "All views",
  ]);
  assert.deepEqual(pills.map((pill) => pill.href), [
    "/b/views/capability-map",
    "/b/views/impact",
    "/b/reports/ai-landscape?from=views",
    "/b/reports/single-points?from=views",
    "/b/reports/hosting?from=views",
    "/b/views",
  ]);
  assert.equal(activeViewsPill(`${ws}/views/capability-map`), "capability-map");
  assert.equal(activeViewsPill(`${ws}/views/impact`), "impact");
  assert.equal(activeViewsPill(`${ws}/reports/ai-landscape`), "ai-landscape");
  assert.equal(activeViewsPill(`${ws}/reports/single-points`), "single-points");
  assert.equal(activeViewsPill(`${ws}/reports/hosting`), "hosting");
  assert.equal(activeViewsPill(`${ws}/reports/renewals`), null);
  assert.equal(activeViewsPill(`${ws}/views`), "all");

  const bar = src("components/views/ViewsPillBar.tsx");
  assert.match(bar, /aria-current=\{active === pill\.id \? "page" : undefined\}/);
  const back = src("components/views/BackToViews.tsx");
  assert.match(back, /<BackToViews className="mb-2" \/>\s*<ViewsPillBar/);
  assert.match(src("components/mvp/EstateViews.tsx"), /<ViewsNav \/>/);
  for (const file of ["components/mvp/ReportDetailScreen.tsx", "components/mvp/AiLandscapeReport.tsx"]) {
    assert.match(src(file), /\{fromViews && <ViewsPillBar \/>\}/, file);
  }
});

test("Views hub has a Capability map card that opens the executive map", () => {
  const obj = (id: string, type: string, name: string, properties: Record<string, unknown> = {}) => ({ id, type, name, properties });
  const objects = [
    obj("d1", "business_domain", "Sell"),
    obj("c1", "capability", "Lead capture", { domain_id: "d1" }),
    obj("c2", "capability", "Handover", { domain_id: "d1" }),
    obj("app1", "application", "Salesforce"),
  ];
  const relationships = [{ id: "r1", type: "supported_by", from_object_id: "c1", to_object_id: "app1", attributes: {} }];
  const cards = viewsHub({ rows: [], edges: [], objects: objects as never, relationships: relationships as never });
  const card = cards.find((item) => item.id === "capmap")!;
  assert.equal(card.title, "Capability map");
  assert.deepEqual(card.open, { kind: "capmap", label: "Open" });
  assert.equal(card.big, "1");
  assert.equal(card.unit, "of 2 covered");
  assert.equal(card.pill, "1 with no app");
  assert.deepEqual(card.id === "capmap" && card.preview, [{ name: "Sell", covered: 1, total: 2 }]);

  const empty = viewsHub({ rows: [], edges: [], objects: [], relationships: [] }).find((item) => item.id === "capmap")!;
  assert.equal(empty.tone, "empty");
  assert.deepEqual(empty.open, { kind: "model", section: "capabilities", label: "Build the map" });

  const routes = src("lib/views-hub/routes.ts");
  assert.match(routes, /if \(open\.kind === "capmap"\) return executiveMapPath\(basePath\);/);
  assert.match(src("components/views/ViewsHub.tsx"), /hubCardHref\(basePath, card\.open\)/);
});

test("Model › Capabilities: no Executive/Architect toggle, Map/List follows the URL, Executive view link", () => {
  const section = src("components/mvp/CapabilitiesSection.tsx");
  assert.doesNotMatch(section, /Architect workspace/);
  assert.doesNotMatch(section, /capability-workspace-/);
  assert.match(section, />\s*Capability map <span/);
  assert.match(section, /data-testid="capability-map-count">\{countSummary\}<\/span>/);
  assert.match(section, /domainCount === 1 \? "domain" : "domains"/);
  assert.match(section, /l2Count === 1 \? "capability" : "capabilities"/);
  // Derived from searchParams on every render (no mount-only state), so Back/Forward updates the toggle.
  assert.match(section, /const view = capabilityViewFrom\(search\);/);
  assert.doesNotMatch(section, /useState<CapabilityView>/);
  assert.doesNotMatch(section, /setView\(/);
  assert.match(section, /onClick=\{\(\) => pushMap\(mapQuery\(\{ view: item \}\)\)\}/);
  assert.match(section, /Executive view ↗/);
  assert.match(section, /executiveMapHref\(basePath, \{ domain: focusDomainId \}\)/);
  assert.doesNotMatch(section, /Suggest activities/);
  for (const keep of ["Map apps", "Edit structure", "+ Add", "<CapabilityHeatMap", "<CapabilityAddPanel", "InlineCreate", "InlineRename"]) {
    assert.ok(section.includes(keep), keep);
  }
  const overview = src("components/mvp/ModelOverview.tsx");
  assert.match(overview, /href=\{executiveMapPath\(basePath\)\} data-testid="overview-open-map"/);
});
