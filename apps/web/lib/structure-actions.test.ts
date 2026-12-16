import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deleteConfirmLabel, deleteTitle, impactSummary } from "./structure-actions.ts";

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("impact summary lists capabilities only for a domain, activities for domain and L2, and links for every kind", () => {
  const domain = impactSummary({
    id: "d1",
    kind: "domain",
    name: "Customer",
    capabilities: 4,
    activities: 9,
    application_links: 6,
  });
  assert.match(domain.intro, /domain and everything inside it/);
  assert.deepEqual(domain.rows, [
    { label: "Capabilities", value: 4 },
    { label: "Activities", value: 9 },
    { label: "Application links", value: 6 },
  ]);
  assert.match(domain.note, /applications themselves are not deleted/);

  const cap = impactSummary({
    id: "c1",
    kind: "capability",
    name: "Lead capture",
    capabilities: 0,
    activities: 4,
    application_links: 5,
  });
  assert.match(cap.intro, /activities under it/);
  assert.deepEqual(cap.rows.map((row) => row.label), ["Activities", "Application links"]);

  const activity = impactSummary({
    id: "a1",
    kind: "activity",
    name: "Qualify leads",
    capabilities: 0,
    activities: 0,
    application_links: 2,
  });
  assert.deepEqual(activity.rows, [{ label: "Application links", value: 2 }]);
});

test("delete labels and titles name the thing being removed", () => {
  assert.equal(deleteConfirmLabel("domain"), "Delete domain");
  assert.equal(deleteConfirmLabel("capability"), "Delete capability");
  assert.equal(deleteConfirmLabel("activity"), "Delete activity");
  assert.equal(deleteTitle({ id: "d", kind: "domain", name: "Customer & After-Sales" }), "Delete Customer & After-Sales?");
});

test("executive KPI cards use a label-row chevron and stay kebab-free", () => {
  const exec = src("components/capability-map/CapabilityExecutiveView.tsx");
  assert.match(exec, /hint-toggle/);
  assert.match(exec, /ChevronDown/);
  assert.match(exec, /aria-expanded=\{open\}/);
  assert.doesNotMatch(exec, /StructureKebab/);
  assert.doesNotMatch(exec, /structure-menu-/);
});

test("architect heat map and list expose structure menus; structure editor no longer uses window.confirm", () => {
  const heat = src("components/capability-map/CapabilityHeatMap.tsx");
  assert.match(heat, /StructureKebab/);
  assert.match(heat, /structure-menu-domain-/);
  assert.match(heat, /structure-menu-capability-/);
  assert.match(heat, /Move to another domain/);
  const section = src("components/mvp/CapabilitiesSection.tsx");
  assert.match(section, /useStructureActions/);
  assert.match(section, /structure=\{structure\}/);
  assert.match(section, /structure-menu-activity-/);
  const editor = src("components/capability-map/CapabilityStructureEditor.tsx");
  assert.doesNotMatch(editor, /window\.confirm/);
  assert.match(editor, /openDelete/);
  const detail = src("components/capability-map/CapabilityDetailView.tsx");
  assert.match(detail, /structure-menu-activity-/);
  assert.match(detail, /Move to another capability/);
});

test("Add capability on a domain opens the shared Add capabilities editor for that domain", () => {
  const actions = src("components/capability-map/StructureActions.tsx");
  const addCapability = actions.slice(actions.indexOf("const addCapability"), actions.indexOf("const addActivity"));
  assert.match(addCapability, /options\?\.onAddCapability\?\.\(\{ id: domain\.id, name: domain\.name \}\)/);
  assert.doesNotMatch(addCapability, /objectsApi\.create/);
  assert.doesNotMatch(actions, /kind: "capability"; domainId/);

  const section = src("components/mvp/CapabilitiesSection.tsx");
  assert.match(section, /onAddCapability: \(domain\) => \{/);
  assert.match(section, /setAddToDomain\(domain\)/);
  assert.match(section, /domain=\{addToDomain\}/);
  assert.doesNotMatch(section, /structure-create-capability/);
  const heat = src("components/capability-map/CapabilityHeatMap.tsx");
  assert.match(heat, /structure\.addCapability\(domain\.id\)/);
  assert.doesNotMatch(heat, /structure-create-capability/);
  const editor = src("components/capability-map/CapabilityStructureEditor.tsx");
  assert.match(editor, /structure\.addCapability\(domainId\)/);

  const panel = src("components/capability-map/CapabilityAddPanel.tsx");
  assert.match(panel, /outlineForDomain\(locked\.name\)/);
  assert.match(panel, /lockOutlineToDomain\(next, lockedName\)/);
  assert.match(panel, /"Add capabilities"/);
  assert.match(panel, /Add capabilities and their activities to \$\{locked\.name\}/);
  assert.match(panel, /readOnly=\{Boolean\(locked\) && index === 0\}/);
  assert.match(panel, /\{locked \? null : \(/);
  assert.match(panel, /capabilityMapApi\.accept/);
});

test("Add activity opens an inline name field instead of creating immediately", () => {
  const actions = src("components/capability-map/StructureActions.tsx");
  const addActivity = actions.slice(actions.indexOf("const addActivity"), actions.indexOf("const cancelDraft"));
  const addCapability = actions.slice(actions.indexOf("const addCapability"), actions.indexOf("const addActivity"));
  assert.match(addActivity, /setDraft\(\{ kind: "activity"/);
  assert.doesNotMatch(addActivity, /objectsApi\.create/);
  assert.match(actions, /const commitDraft/);
  assert.match(actions, /export function InlineCreate/);
  assert.match(actions.slice(actions.indexOf("const commitDraft")), /objectsApi\.create/);

  const heat = src("components/capability-map/CapabilityHeatMap.tsx");
  assert.match(heat, /structure-create-activity/);
  assert.match(heat, /heat-activity-/);
  assert.match(heat, /node.children.map/);

  assert.match(heat, /structure\.addActivity\(node\.id, node\.domainId\)/);
  assert.match(heat, /structure\.addCapability\(domain\.id\)/);

  const section = src("components/mvp/CapabilitiesSection.tsx");
  assert.match(section, /structure-create-activity/);
  assert.match(section, /structure\.addActivity\(row\.id, domainId\)/);

  const detail = src("components/capability-map/CapabilityDetailView.tsx");
  assert.match(detail, /structure-create-activity/);
  assert.match(detail, /structure\.addActivity\(node\.id, node\.domainId\)/);
});

test("deleting the open capability from its detail page returns to Model › Capabilities, keeping the domain", () => {
  const page = src("components/capability-map/CapabilityDetailPage.tsx");
  assert.match(page, /onDeleted/);
  assert.match(page, /router\.replace\(capabilityMapHref\(basePath, \{ domain: target\.domainId \}\)\)/);
  assert.doesNotMatch(page, /workspace: "architect"/);
  assert.match(page, /router\.replace/);
  assert.match(page, /capability-detail-leaving/);
  assert.match(page, /useStructureActions\(objects, \{ onDeleted \}\)/);
});

test("the architect map shows a visible + Activity on each card and + Capability in each domain, and tile activity names open the activity page", () => {
  const heat = src("components/capability-map/CapabilityHeatMap.tsx");
  assert.match(heat, /\+ Capability/);
  assert.match(heat, /\+ Activity/);
  assert.match(heat, /heat-add-capability-/);
  assert.match(heat, /heat-add-activity-/);
  assert.match(heat, /structure\.setRenamingId\(domain\.id\)/);
  assert.match(heat, /structure\.setRenamingId\(node\.id\)/);
  assert.doesNotMatch(heat, /structure\.setRenamingId\(child\.id\)/); // tile activity names open the activity page; rename is on that page
  const section = src("components/mvp/CapabilitiesSection.tsx");
  assert.match(section, /\+ Capability/);
  assert.match(section, /\+ Activity/);
  assert.match(section, /list-add-capability-/);
  assert.match(section, /list-add-activity-/);
  assert.match(section, /structure\.setRenamingId\(row\.id\)/);
});

test("Add to the map opens in the standard dialog, with a visible outline and accept_map", () => {
  const section = src("components/mvp/CapabilitiesSection.tsx");
  assert.match(section, /CapabilityAddPanel/);
  assert.doesNotMatch(section, /mode !== "add"/);
  const panel = src("components/capability-map/CapabilityAddPanel.tsx");
  const dialog = src("components/ui/Dialog.tsx");
  assert.match(dialog, /role="dialog"/);
  assert.match(dialog, /aria-modal="true"/);
  assert.match(dialog, /bg-black\/40/);
  assert.match(dialog, /rounded-xl bg-white shadow-2xl/);
  assert.match(panel, /<Dialog/);
  assert.match(panel, /from "@\/components\/ui\/Dialog"/);
  assert.doesNotMatch(panel, /mb-4 rounded-xl border/);
  assert.match(panel, /A whole area/);
  assert.match(panel, /One capability/);
  assert.match(panel, /Add to the map/);
  assert.match(panel, /Add this capability/);
  assert.match(panel, /e\.g\. Customer service/);
  assert.match(panel, /Capability name/);
  assert.match(panel, /Activity name/);
  assert.match(panel, /\+ Capability/);
  assert.match(panel, /\+ Activity/);
  assert.match(panel, /\+ Another domain/);
  assert.match(panel, /outline-add-capability/);
  assert.match(panel, /outline-add-activity/);
  assert.match(panel, /outline-add-domain/);
  assert.match(panel, /As you add names, the area appears here/);
  assert.match(panel, /item\.activities\.map/);
  assert.match(panel, /capabilityMapApi\.accept/);
  assert.match(panel, /Paste a list or spreadsheet columns into any row/);
  assert.match(panel, /pasteIntoRow/);
  assert.match(panel, /Undo paste/);
  assert.match(panel, /adds another row at the same level/);
  assert.match(panel, /moves it one level in/);
  assert.match(panel, /moves it one level out/);
  assert.doesNotMatch(panel, /capability-outline-paste/);
  assert.match(panel, /SUPPORTED_BY/);
  assert.doesNotMatch(panel, /Start from a typical/);
  assert.doesNotMatch(panel, /we'll suggest this area/i);
});

test("Map apps is one list of capability and activity rows; the app record keeps its activity checklist", () => {
  const mapping = src("components/capability-map/CapabilityAppMapping.tsx");
  assert.match(mapping, /NodeLinks/);
  assert.match(mapping, /useAppLinkWrites/);
  assert.match(mapping, /suggested/);
  assert.match(mapping, /Back to map/);
  for (const old of [/Choose activities/, /Unmapped apps/, /Already on the map/, /function LinkPicker/, /Accept remaining/]) {
    assert.doesNotMatch(mapping, old);
  }
  const editor = src("components/capability-map/CapabilityAppLinkEditor.tsx");
  assert.match(editor, /relationshipsApi\.create/);
  assert.match(editor, /SUPPORTED_BY/);
  assert.match(editor, /Add an app/);
  assert.doesNotMatch(editor, /Paste from/i);
  assert.doesNotMatch(src("components/capability-map/CapabilityHeatMap.tsx"), /Edit mapping/);
  const panel = src("components/capability-map/AppSupportsPanel.tsx");
  assert.match(panel, /Tick the activities this app supports/);
  assert.match(panel, /relationshipsApi\.create/);
  assert.match(panel, /SUPPORTED_BY/);
  const detail = src("components/mvp/ModelDetailPanel.tsx");
  assert.match(detail, /AppSupportsPanel/);
  assert.match(detail, /THIS APP SUPPORTS THESE ACTIVITIES/);
});
