import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const src = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("api client: the item-limit 403 becomes a friendly ObjectLimitError, with a toast unless the caller asks for quiet", () => {
  const api = src("lib/api-client.ts");
  assert.match(api, /objectLimitDetail\(err\?\.detail\)/);
  assert.match(api, /if \(!quietLimit\) announceObjectLimit\(limit\)/);
  assert.match(api, /throw new ObjectLimitError\(limit, resolvedPath\)/);
  assert.match(api, /\/objects\/limit`/);
  assert.match(src("components/providers.tsx"), /<ObjectLimitNotice \/>/);
});

test("Add cards: pre-check before saving, quiet batch, server 403 fills the same panel", () => {
  const cards = src("components/add/AddCards.tsx");
  assert.match(cards, /if \(ready && limit\?\.over\) \{\s*setBlockedTick\(\(n\) => n \+ 1\);\s*return;/);
  assert.match(cards, /\{ quietLimit: true \}/);
  assert.match(cards, /setServerRoom\(roomFromDetail\(refused\)\)/);
  assert.match(cards, /<LimitPanel limit=\{limit\}/);
  // Over the limit save() itself refuses too, so no path can send the list.
  assert.match(cards, /const save = async \(\) => \{\n    if \(!orgSlug \|\| !workspaceSlug\) return;\n[^\n]*\n    if \(limit\?\.over\) \{\n      setBlockedTick/);
  assert.match(cards, /saveAddDraft\(orgSlug, workspaceSlug, names, back\)/);
  // AddFlow (Model, Ask) and setup step 1 all render AppAddPanel → AskAdd.
  assert.match(src("components/mvp/setup-flow.tsx"), /<AppAddPanel/);
  assert.match(src("components/add/AddFlow.tsx"), /<AskAdd /);
  assert.match(src("components/add/AppAddPanel.tsx"), /takeAddDraft\(orgSlug, workspaceSlug\)/);
});

test("upgrade links respect who can buy", () => {
  const panel = src("components/add/LimitPanel.tsx");
  assert.match(panel, /overLimitCopy\(limit, action\)/);
  assert.match(panel, /copy\.link &&/);
  assert.match(panel, /data-testid="limit-upgrade"/);
  assert.match(panel, /onClick=\{onLeave\}/);
  const ask = src("components/mvp/AskScreen.tsx");
  assert.match(ask, /can_manage_billing \? "upgrade" : "ask-admin"/);
  assert.match(ask, /quotaOffer === "upgrade" && \(/);
});

test("no \"Add the first N for now\" anywhere: over the limit nothing is saved and the person shortens the list", () => {
  const cards = src("components/add/AddCards.tsx");
  const panel = src("components/add/LimitPanel.tsx");
  for (const text of [cards, panel, src("components/add/AddFlow.tsx"), src("components/add/AppAddPanel.tsx"), src("components/mvp/setup-flow.tsx")]) {
    assert.doesNotMatch(text, /Add the first|firstCount|takeFirst|onAddFirst|AddPartial|LimitActions|LimitDivider|LimitMeter|limit-waiting|limit-add-first|notAdded|undoPartial|setPartial/);
  }
  // No Add button on the cards while over the limit; Cancel and the "Adding N" footer stay.
  assert.match(cards, /\{view\.button && !limit\?\.over && \(/);
  assert.doesNotMatch(cards, /view\.button && limit\?\.over/);
  // Every card is shown the same way (none dimmed as "waiting").
  assert.doesNotMatch(cards, /opacity-\[0\.72\]|fitCards/);
  // The box's Add apps, Ctrl+Enter and setup's Next all end in the one submit effect, which counts the blocked press.
  const effect = cards.slice(cards.indexOf("const submitSeen"), cards.indexOf("const undo = async"));
  assert.match(effect, /if \(ready && limit\?\.over\) \{\s*setBlockedTick/);
  assert.match(src("components/add/AppAddPanel.tsx"), /const submitAdd = \(\) => \{[\s\S]*?setSubmit\(\(n\) => n \+ 1\);/);
  assert.match(src("components/add/AppAddPanel.tsx"), /limitAction=\{origin === "setup" \? "Next" : "Add"\}/);
  assert.match(src("components/mvp/setup-flow.tsx"), /const next = \(\) => setSubmitSignal\(\(n\) => n \+ 1\);/);
  // The message comes into view and is highlighted on each blocked press.
  assert.match(panel, /scrollIntoView\?\.\(\{ block: "center"/);
  assert.match(panel, /\}, \[attempt\]\);/);
  assert.match(cards, /blockedTick=\{blockedTick\}/);
  // The setup pill adds nothing for a list that won't be saved.
  assert.match(cards, /pendingAppCount\(freshTypes, limit\)/);
});
