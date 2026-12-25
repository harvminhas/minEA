import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  modelNavGroups,
  platformsCloudCount,
} from "./architecture-nav.ts";

const B = "/orgs/o/workspaces/w";
const labels = () => modelNavGroups(B).flatMap((group) => group.items.map((item) => item.label));
const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Overview sits alone, then Business, Technology, Blueprints, Plan, Organisation", () => {
  const groups = modelNavGroups(B);
  assert.deepEqual(groups.map((group) => group.label), [null, "Business", "Technology", "Blueprints", "Plan", "Organisation"]);
  assert.deepEqual(groups[0]!.items.map((item) => item.label), ["Overview"]);
  assert.deepEqual(groups[1]!.items.map((item) => item.label), ["Capability map", "Data model"]);
  assert.deepEqual(groups[2]!.items.map((item) => item.label), [
    "Applications", "AI Agents", "Platforms & cloud", "Servers & devices", "Data stores", "Connections",
  ]);
  assert.deepEqual(groups[3]!.items.map((item) => item.label), ["Draw with AI"]);
  assert.deepEqual(groups[4]!.items.map((item) => item.label), ["Roadmaps"]);
  assert.equal(groups[4]!.items[0]!.href, `${B}/strategy/roadmaps`);
  assert.deepEqual(groups[5]!.items.map((item) => item.label), ["Vendors & contracts", "People & teams"]);
  assert.ok(!labels().includes("Reference architectures"));
});

test("Processes, Investments, Products and Journeys are not listed in the Model sidebar", () => {
  for (const gone of ["Processes", "Investments", "Products", "Journeys", "Roadmap & renewals", "Capability heatmap"]) {
    assert.ok(!labels().includes(gone), gone);
  }
  const hrefs = modelNavGroups(B).flatMap((group) => group.items.map((item) => item.href));
  assert.ok(!hrefs.some((href) => href.includes("/views/processes") || href.includes("/views/investments")));
});

test("Show advanced is gone from the sidebar and its toggle hook is removed", () => {
  for (const file of ["components/mvp/ModelSidebar.tsx", "components/mvp/ModelSidebarView.tsx", "lib/architecture-nav.ts"]) {
    assert.doesNotMatch(src(file), /Show advanced|arch-advanced-toggle|ADVANCED_|advancedEnabled|hasAdvancedRecords|HiddenCount/, file);
  }
  assert.equal(existsSync(new URL("../lib/use-architecture-advanced.ts", import.meta.url)), false);
  assert.doesNotMatch(src("components/mvp/ModelSidebar.tsx"), /strategy\/products|views\/journeys|views\/processes/);
});

test("retired Processes and Investments routes redirect instead of rendering", () => {
  const processes = src("app/orgs/[orgSlug]/workspaces/[workspaceSlug]/views/processes/page.tsx");
  assert.match(processes, /router\.replace\(`\/orgs\/\$\{orgSlug\}\/workspaces\/\$\{workspaceSlug\}\/model\/capabilities`\)/);
  const investments = src("app/orgs/[orgSlug]/workspaces/[workspaceSlug]/views/investments/page.tsx");
  assert.match(investments, /strategy\/roadmaps\?tab=investments/);
  assert.doesNotMatch(src("app/orgs/[orgSlug]/workspaces/[workspaceSlug]/embed/[...segments]/page.tsx"), /views\/processes/);
  assert.doesNotMatch(src("lib/views.ts"), /PROCESSES_VIEW|"processes"/);
  assert.doesNotMatch(src("components/views/ViewsGallery.tsx"), /PROCESSES_VIEW|Processes/);
});

test("Roadmap page is titled Roadmaps and has Initiatives and Investments tabs", () => {
  const roadmap = src("components/strategy/RoadmapList.tsx");
  assert.match(roadmap, />Roadmaps<\/h1>/);
  assert.doesNotMatch(roadmap, /Roadmap &amp; renewals/);
  assert.match(roadmap, /label: "Initiatives"/);
  assert.match(roadmap, /label: "Investments"/);
  assert.match(roadmap, /searchParams\.get\("tab"\) === "investments"/);
  assert.match(roadmap, /<InvestmentPipelineView onSwitchToInitiatives=/);
  assert.doesNotMatch(src("components/views/InvestmentPipelineView.tsx"), /Strategy → Roadmap/);
});

test("Platforms & cloud count is platforms plus locations", () => {
  assert.equal(platformsCloudCount(1, 1), 2);
  assert.equal(platformsCloudCount(0, 0), 0);
});

test("pages are renamed and fintech examples are gone", () => {
  assert.match(src("components/data/SensitiveDataPage.tsx"), />Sensitive data</);
  const files = [
    "lib/views.ts", "components/views/ProductForm.tsx",
    "components/views/JourneyBuilder.tsx", "components/views/JourneyEdgeAnnotationPopover.tsx",
    "components/strategy/RoadmapTimeline.tsx", "components/strategy/RoadmapTrackSegmentDrawer.tsx", "components/data/CreateDataPanel.tsx", "components/data/DomainDetailPanel.tsx",
  ];
  for (const file of files) assert.doesNotMatch(src(file), /merchant|dispute resolution|KYC|Partner Sourcing|Payments team|like Payments|e\.g\. Payments/i, file);
});
