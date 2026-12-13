import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildCapabilityTree } from "./capability-tree";
import {
  capabilityDetailPath,
  capabilityDomainMapPath,
  capabilityMapHref,
  capabilityOpenPath,
  capabilityPanelFrom,
  capabilityBackLink,
  capabilityOriginFrom,
  executiveMapHref,
  legacyExecutiveMapRedirect,
  coverageSummary,
  fitnessSummary,
  overlapNote,
  redundancySummary,
  linksOn,
  moveTargetsFor,
  planMoveRelationship,
} from "./capability-detail";

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const o = (id: string, type: string, name: string, properties: Record<string, unknown> = {}) => ({
  id,
  type,
  name,
  properties,
});

test("capability detail path includes an activity query when highlighting an activity", () => {
  assert.equal(
    capabilityDetailPath("/ws", "ap", { activity: "inv" }),
    "/ws/model/capabilities/ap?activity=inv"
  );
  assert.equal(capabilityDetailPath("/ws", "ap"), "/ws/model/capabilities/ap");
  assert.equal(
    capabilityDetailPath("/ws", "ap", { tab: "details", details: "inv", activity: "inv" }),
    "/ws/model/capabilities/ap?activity=inv&tab=details&details=inv"
  );
});

test("a domain opens the capability map focused on that domain", () => {
  assert.equal(capabilityDomainMapPath("/ws", "fin"), "/ws/model/capabilities?domain=fin");
  assert.equal(capabilityDomainMapPath("/ws", "no-domain"), "/ws/model/capabilities");
});

test("opening an activity goes to its parent capability with ?activity=", () => {
  const objects = [
    o("ap", "capability", "Accounts Payable", { domain_id: "fin" }),
    o("inv", "capability", "Invoice capture", { domain_id: "fin", parent_id: "ap" }),
  ];
  assert.equal(capabilityOpenPath("/ws", "inv", objects), "/ws/model/capabilities/ap?activity=inv");
  assert.equal(capabilityOpenPath("/ws", "ap", objects), "/ws/model/capabilities/ap");
});

test("opening a business domain focuses the map with ?domain= instead of a detail URL", () => {
  const objects = [o("fin", "business_domain", "Finance")];
  assert.equal(capabilityOpenPath("/ws", "fin", objects), "/ws/model/capabilities?domain=fin");
});

test("Model › Capabilities href keeps domain and List view; Views › Capability map keeps domain, panel and lens", () => {
  assert.equal(capabilityMapHref("/ws"), "/ws/model/capabilities");
  assert.equal(capabilityMapHref("/ws", { domain: "fin" }), "/ws/model/capabilities?domain=fin");
  assert.equal(capabilityMapHref("/ws", { domain: "fin", view: "list" }), "/ws/model/capabilities?domain=fin&view=list");
  assert.equal(capabilityMapHref("/ws", { view: "map" }), "/ws/model/capabilities");
  assert.equal(capabilityDomainMapPath("/ws", "fin"), "/ws/model/capabilities?domain=fin");
  assert.equal(executiveMapHref("/ws"), "/ws/views/capability-map");
  assert.equal(executiveMapHref("/ws", { domain: "fin", cap: "ap", lens: "spend" }), "/ws/views/capability-map?domain=fin&cap=ap&lens=spend");
  assert.equal(executiveMapHref("/ws", { lens: "posture" }), "/ws/views/capability-map");
  assert.equal(capabilityPanelFrom("?cap=ap"), "ap");
});

test("old executive links redirect to Views › Capability map; ?workspace=architect stays in Model", () => {
  assert.equal(
    legacyExecutiveMapRedirect("/ws", "?workspace=executive&domain=fin&cap=ap&lens=risk"),
    "/ws/views/capability-map?domain=fin&cap=ap&lens=risk"
  );
  assert.equal(legacyExecutiveMapRedirect("/ws", "?workspace=executive"), "/ws/views/capability-map");
  assert.equal(legacyExecutiveMapRedirect("/ws", "?cap=ap"), "/ws/views/capability-map?cap=ap");
  assert.equal(legacyExecutiveMapRedirect("/ws", "?workspace=architect&domain=fin"), null);
  assert.equal(legacyExecutiveMapRedirect("/ws", "?domain=fin&view=list"), null);
  assert.equal(legacyExecutiveMapRedirect("/ws", ""), null);
  const section = src("components/mvp/CapabilitiesSection.tsx");
  assert.match(section, /legacyExecutiveMapRedirect\(basePath, search\)/);
  assert.match(section, /router\.replace\(legacyRedirect\)/);
});

test("detail links carry their origin; the back link returns to Model or to Views", () => {
  const fromModel = capabilityDetailPath("/ws", "ap", { from: "model", domain: "fin", view: "list" });
  assert.equal(fromModel, "/ws/model/capabilities/ap?from=model&domain=fin&view=list");
  const fromViews = capabilityDetailPath("/ws", "ap", { from: "views", domain: "fin", cap: "ap", lens: "spend" });
  assert.equal(fromViews, "/ws/model/capabilities/ap?from=views&domain=fin&cap=ap&lens=spend");
  assert.equal(capabilityDetailPath("/ws", "ap", { activity: "x", from: "views", domain: "fin" }), "/ws/model/capabilities/ap?activity=x&from=views&domain=fin");
  // No origin: plain path (Overview, Reports, Ask links).
  assert.equal(capabilityDetailPath("/ws", "ap"), "/ws/model/capabilities/ap");

  assert.deepEqual(capabilityBackLink("/ws", capabilityOriginFrom(fromModel.split("?")[1]!)), {
    href: "/ws/model/capabilities?domain=fin&view=list",
    label: "Back to Capabilities",
  });
  assert.deepEqual(capabilityBackLink("/ws", capabilityOriginFrom(fromViews.split("?")[1]!)), {
    href: "/ws/views/capability-map?domain=fin&cap=ap&lens=spend",
    label: "Back to Executive view",
  });
  // Opened from elsewhere: Model › Capabilities focused on the capability's domain, never the executive map.
  assert.deepEqual(capabilityBackLink("/ws", capabilityOriginFrom(""), "fin"), {
    href: "/ws/model/capabilities?domain=fin",
    label: "Back to Capabilities",
  });
  assert.deepEqual(capabilityOriginFrom("?from=other&domain=fin"), {});

  const objects = [
    { id: "ap", type: "capability", properties: {} },
    { id: "inv", type: "capability", properties: { parent_id: "ap", is_activity: true, level: 3 } },
  ];
  assert.equal(
    capabilityOpenPath("/ws", "ap", objects, { from: "model", domain: "fin", view: "map" }),
    "/ws/model/capabilities/ap?from=model&domain=fin"
  );

  const page = src("components/capability-map/CapabilityDetailPage.tsx");
  assert.match(page, /capabilityOriginFrom\(params\.toString\(\)\)/);
  assert.match(page, /capabilityBackLink\(basePath, origin, node\.domainId\)/);
  assert.match(page, /capabilityDetailPath\(basePath, node\.id, \{ \.\.\.origin, activity: activityId \}\)/);
  assert.match(page, /\.\.\.origin,\s*activity: highlightId/);
  const section = src("components/mvp/CapabilitiesSection.tsx");
  assert.match(section, /capabilityOpenPath\(basePath, id, objects, \{ from: "model", domain: focusDomainId, view \}\)/);
  const exec = src("components/capability-map/CapabilityExecutiveView.tsx");
  assert.match(exec, /Open in Model →/);
  assert.match(exec, /from: "views", domain: focusDomainId, cap: selected\.id, lens/);
  assert.doesNotMatch(exec, /Architect workspace/);
});

test("domain detail goes back to Model, or to Views when opened from there", () => {
  const page = src("components/capability-map/DomainDetailPage.tsx");
  assert.match(page, /cameFromViews\(searchParams\)/);
  assert.match(page, /fromViews \? executiveMapPathFor\(orgSlug, workspaceSlug\) : capabilityMapPath\(orgSlug, workspaceSlug\)/);
  assert.match(page, /capabilitiesHref: capabilitiesPath/);
  assert.match(page, /Back to Executive view/);
  assert.match(page, /Back to Capabilities/);
});

test("moving a link to a sibling keeps attributes and creates before deleting", () => {
  const rel = {
    id: "r1",
    type: "supported_by",
    from_object_id: "inv",
    to_object_id: "qb",
    from_type: "capability",
    to_type: "application",
    attributes: { fitness: "weak", note: "keep me" },
  };
  const plan = planMoveRelationship(rel, "pay", []);
  assert.deepEqual(plan, {
    kind: "create-then-delete",
    sourceRelId: "r1",
    fromObjectId: "pay",
    toObjectId: "qb",
    toType: "application",
    attributes: { fitness: "weak", note: "keep me" },
  });
});

test("moving a link onto a target that already has that app only deletes the source", () => {
  const rel = {
    id: "r1",
    type: "supported_by",
    from_object_id: "inv",
    to_object_id: "qb",
    attributes: { fitness: "strong" },
  };
  const existing = [
    rel,
    { id: "r2", type: "supported_by", from_object_id: "ap", to_object_id: "qb" },
  ];
  const plan = planMoveRelationship(rel, "ap", existing);
  assert.deepEqual(plan, { kind: "delete-source", sourceRelId: "r1" });
});

test("coverage summary is Partial when a capability has apps but uncovered activities", () => {
  const d = o("d", "business_domain", "Finance");
  const ap = o("ap", "capability", "AP", { domain_id: "d" });
  const inv = o("inv", "capability", "Invoice capture", { domain_id: "d", parent_id: "ap" });
  const pay = o("pay", "capability", "Vendor payments", { domain_id: "d", parent_id: "ap" });
  const sage = o("sage", "application", "Sage");
  const tree = buildCapabilityTree(
    [d, ap, inv, pay, sage],
    [{ type: "supported_by", from_object_id: "ap", to_object_id: "sage" }]
  );
  const node = tree[0]!.children[0]!;
  const summary = coverageSummary(node);
  assert.equal(summary.headline, "Partial");
  assert.equal(summary.detail, "0 of 2 activities have an app");
  assert.equal(summary.tone, "fair");
  assert.deepEqual(
    moveTargetsFor(node, "inv").map((t) => t.id),
    ["ap", "pay"]
  );
});

test("linksOn lists direct apps on a target and ignores other levels", () => {
  const apps = new Map([
    ["sage", { id: "sage", name: "Sage", type: "application" }],
    ["qb", { id: "qb", name: "QuickBooks", type: "application" }],
  ]);
  const edges = [
    { id: "r1", type: "supported_by", from_object_id: "ap", to_object_id: "sage" },
    { id: "r2", type: "supported_by", from_object_id: "inv", to_object_id: "qb" },
  ];
  assert.deepEqual(
    linksOn("ap", edges, apps).map((link) => link.appName),
    ["Sage"]
  );
  assert.deepEqual(
    linksOn("inv", edges, apps).map((link) => link.appName),
    ["QuickBooks"]
  );
});

test("capability detail view and app form picker stay in source", () => {
  const page = readFileSync(new URL("../components/capability-map/CapabilityDetailPage.tsx", import.meta.url), "utf8");
  const view = readFileSync(new URL("../components/capability-map/CapabilityDetailView.tsx", import.meta.url), "utf8");
  const relForm = readFileSync(new URL("../components/objects/RelationshipForm.tsx", import.meta.url), "utf8");
  const picker = readFileSync(new URL("../components/objects/MapTargetPicker.tsx", import.meta.url), "utf8");
  const form = readFileSync(new URL("../components/objects/ObjectForm.tsx", import.meta.url), "utf8");
  const screen = readFileSync(new URL("../components/mvp/ModelScreen.tsx", import.meta.url), "utf8");
  const relSection = readFileSync(new URL("../components/capability-map/CapabilityRelationshipsSection.tsx", import.meta.url), "utf8");
  assert.match(view, /data-testid="capability-detail"/);
  assert.match(view, /backLabel = "Back to Capabilities"/);
  assert.match(view, /← \{backLabel\}/);
  assert.doesNotMatch(view, /Back to map/);
  assert.match(relSection, /Add relationship/);
  assert.match(view, /addStyle="button"/);
  assert.doesNotMatch(view, /\+ Link app/);
  assert.match(view, /role=\{navigable \? "button"/);
  assert.match(view, /cursor-pointer/);
  assert.match(view, /isCardChromeTarget/);
  assert.match(view, /event.key === "Enter" \|\| event.key === " "/);
  assert.match(view, /data-no-card-nav/);
  assert.match(view, /borderLeftColor/);
  assert.match(view, /ArchitectureBreadcrumb/);
  assert.match(view, /capability-detail-breadcrumb/);
  assert.match(view, /themeForDomain/);
  assert.match(view, /data-testid="capability-assessment"/);
  assert.match(view, /fitness-setter/);
  assert.match(view, /onSetFitness/);
  assert.match(page, /updateAttributes/);
  assert.match(page, /RelationshipForm/);
  assert.doesNotMatch(page, /AddRelationshipDialog/);
  const heat = readFileSync(new URL("../components/capability-map/CapabilityHeatMap.tsx", import.meta.url), "utf8");
  assert.match(heat, /label: "Fitness"/);
  assert.match(heat, /label: "Redundancy"/);
  assert.match(relForm, /data-testid="relationship-form"/);
  assert.match(relForm, /Activity/);
  assert.match(relForm, /\+ Create '/);
  assert.match(picker, /data-testid="map-target-picker"/);
  assert.match(picker, /Activity/);
  assert.match(form, /MapTargetPicker/);
  assert.doesNotMatch(form, /Pick L2 capabilities from your capability map/);
  assert.match(screen, /CapabilityDetailPage/);
  assert.match(screen, /detailsOpen = false/);
  assert.match(page, /recordPageTabFromSearch/);
  assert.match(page, /EntityOwnerLine/);
  assert.match(page, /SystemTechDebtRollup/);
  assert.match(page, /EntityHistoryPanel/);
  assert.match(view, /ObjectDrawerTabs/);
  assert.match(view, /id: "overview"/);
  assert.match(view, /showAssessment/);
  assert.match(view, /ActivityAssessmentTab/);
  assert.match(view, /CapabilityAssessmentTab/);
  assert.match(view, /data-testid="record-description"/);
  assert.doesNotMatch(view, />Details</);
  assert.doesNotMatch(page, /tab: "details"/);
  const domainPage = readFileSync(new URL("../components/capability-map/DomainDetailPage.tsx", import.meta.url), "utf8");
  assert.match(domainPage, /ObjectDrawerTabs/);
  assert.match(domainPage, /EntityOwnerLine/);
  assert.match(domainPage, /<SystemTechDebtRollup[\s\S]*level="domain"/);
  assert.match(domainPage, /DomainHistoryTab/);
  assert.match(domainPage, /domain-section-mapping/);
  assert.doesNotMatch(domainPage, />Details</);
  assert.doesNotMatch(domainPage, /domain-add-relationship/);
});

test("assessment summaries follow weakest-link fitness and inherited redundancy", () => {
  const d = o("d", "business_domain", "Finance");
  const ap = o("ap", "capability", "Accounts Payable", { domain_id: "d" });
  const inv = o("inv", "capability", "Invoice capture", { domain_id: "d", parent_id: "ap" });
  const pay = o("pay", "capability", "Vendor payments", { domain_id: "d", parent_id: "ap" });
  const sage = o("sage", "application", "Sage");
  const qb = o("qb", "application", "QuickBooks");
  const epic = o("epic", "application", "Epic");
  const tree = buildCapabilityTree(
    [d, ap, inv, pay, sage, qb, epic],
    [
      { type: "supported_by", from_object_id: "ap", to_object_id: "sage", attributes: { fitness: "strong" } },
      { type: "supported_by", from_object_id: "inv", to_object_id: "qb", attributes: { fitness: "adequate" } },
      { type: "supported_by", from_object_id: "inv", to_object_id: "epic", attributes: { fitness: "weak" } },
      { type: "supported_by", from_object_id: "pay", to_object_id: "qb", attributes: { fitness: "strong" } },
    ]
  );
  const node = tree[0]!.children[0]!;
  const fitness = fitnessSummary(node);
  assert.equal(fitness.headline, "Weak");
  assert.equal(fitness.detail, "Weakest link: Epic on Invoice capture");
  assert.equal(fitness.tone, "gap");
  const redundancy = redundancySummary(node);
  assert.equal(redundancy.headline, "Overlap");
  assert.equal(redundancy.detail, "QuickBooks and Epic overlap on Invoice capture");
  assert.equal(redundancy.tone, "fair");
  assert.equal(overlapNote(["QuickBooks", "Epic"]), "QuickBooks and Epic both support this activity.");
  assert.equal(
    overlapNote(["Power BI", "Dynamics 365"], "capability"),
    "Power BI and Dynamics 365 both support this capability."
  );
});

test("redundancy summary does not repeat this record's own name", () => {
  const d = o("d", "business_domain", "Customer");
  const home = o("home", "capability", "Homebuyer Experience", { domain_id: "d" });
  const pbi = o("pbi", "application", "Power BI");
  const dyn = o("dyn", "application", "Dynamics 365");
  const tree = buildCapabilityTree(
    [d, home, pbi, dyn],
    [
      { type: "supported_by", from_object_id: "home", to_object_id: "pbi", attributes: { fitness: "strong" } },
      { type: "supported_by", from_object_id: "home", to_object_id: "dyn", attributes: { fitness: "adequate" } },
    ]
  );
  const node = tree[0]!.children[0]!;
  const redundancy = redundancySummary(node);
  assert.equal(redundancy.headline, "Overlap");
  assert.equal(redundancy.detail, "Power BI and Dynamics 365 overlap");
  assert.doesNotMatch(redundancy.detail, /^Homebuyer Experience:/);
});
