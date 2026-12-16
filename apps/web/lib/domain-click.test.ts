import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { domainDetailPath, NO_DOMAIN_ID } from "./capability-map-paths.ts";

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const B = "/orgs/o/workspaces/w/business/capabilities/domains";

test("a domain page opened from the map or list remembers where it came from", () => {
  assert.equal(domainDetailPath("o", "w", "d1", { fromModel: { domain: null, view: "map" } }), `${B}/d1?from=model`);
  assert.equal(domainDetailPath("o", "w", "d1", { fromModel: { domain: "d1", view: "list" } }), `${B}/d1?from=model&domain=d1&view=list`);
  assert.equal(domainDetailPath("o", "w", "d1", { fromViews: true }), `${B}/d1?from=views`);
  assert.equal(domainDetailPath("o", "w", NO_DOMAIN_ID, { fromModel: { view: "list" } }), null);
});

test("map: a domain name opens the domain page and a capability name opens the capability, for everyone; counts still filter", () => {
  const heat = src("components/capability-map/CapabilityHeatMap.tsx");
  assert.match(heat, /onOpenDomainPage\?\.\(domain\.id\)|\(onOpenDomainPage \?\? onOpenDomain\)\?\.\(domain\.id\)/);
  assert.doesNotMatch(heat, /if \(structure\?\.canEdit\) structure\.setRenamingId\(domain\.id\)/);
  assert.doesNotMatch(heat, /if \(structure\?\.canEdit\) structure\.setRenamingId\(node\.id\)/);
  assert.match(heat, /onOpenDomain\?\.\(domain\.id\)/); // the "N capabilities" count still filters
  assert.doesNotMatch(heat, /structure\.setRenamingId\(child\.id\)/); // activity names open the activity page instead of renaming
  assert.match(heat, /onOpen\?\.\(child\.id\)/);
  assert.match(heat, /structure\.setRenamingId\(domain\.id\)/); // ⋮ › Rename stays
  assert.match(heat, /structure\.setRenamingId\(node\.id\)/);
});

test("list: domain and capability names open their pages for everyone; activity names keep inline rename", () => {
  const section = src("components/mvp/CapabilitiesSection.tsx");
  assert.match(section, /openDomainPage\(domainObj\.id\)/);
  assert.doesNotMatch(section, /structure\.setRenamingId\(domainObj\.id\); }}\s*>\s*\{group\.domain\}/);
  assert.match(section, /onClick=\{\(event\) => \{ event\.stopPropagation\(\); onOpen\(row\.id\); \}\}/);
  assert.match(section, /fromModel: \{ domain: focusDomainId, view \}/);
  assert.match(section, /list-activity-name-/);
  assert.match(section, /structure\.setRenamingId\(row\.id\)/);
});

test("domain page: the title is the shared click-to-edit title for editors, saved through the domain update", () => {
  const page = src("components/capability-map/DomainDetailPage.tsx");
  assert.match(page, /<EditableTitle/);
  assert.match(page, /canEdit=\{canEdit\}/);
  assert.match(page, /objectsApi\.update/);
  assert.match(page, /capabilityOriginFrom/);
  const title = src("components/capability-map/EditableTitle.tsx");
  assert.match(title, /"Enter"/);
  assert.match(title, /"Escape"/);
  assert.match(title, /onBlur/);
  assert.match(title, /if \(!canEdit\)/);
});

test("capability and activity pages: one edit box per record (the repeated block title is plain)", () => {
  const view = src("components/capability-map/CapabilityDetailView.tsx");
  assert.match(view, /repeatsPageTitle/);
  assert.match(view, /import \{ EditableTitle \}/);
  assert.doesNotMatch(view, /function EditableTitle/);
  assert.match(view, /testId="capability-title"/);
});
