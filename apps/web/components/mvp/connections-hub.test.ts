import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const hub = readFileSync(new URL("./ConnectionsHub.tsx", import.meta.url), "utf8");
const layout = readFileSync(
  new URL("../../app/orgs/[orgSlug]/workspaces/[workspaceSlug]/layout.tsx", import.meta.url),
  "utf8",
);
const chat = readFileSync(new URL("../ai/ChatPanel.tsx", import.meta.url), "utf8");

test("Connections hub creates each type with the existing Create panels, not a new dialog", () => {
  assert.match(hub, /<CreateFlowPanel/);
  assert.match(hub, /<CreateApiPanel/);
  assert.match(hub, /<CreateEventPanel/);
  assert.match(hub, /<CreateIntegrationInfraPanel/);
  assert.match(hub, /data-testid="connections-add"/);
  assert.match(hub, /data-testid="connections-add-menu"/);
  assert.match(hub, /onPick=\{startCreate\}/);
  assert.doesNotMatch(hub, /CreateConnectionDialog|NewConnectionModal|one-off/);
  // "+ Add" opens the inline From → To panel on every tab except Integration infra, which keeps its form.
  assert.match(hub, /type !== "tools"/);
  assert.match(hub, /<ConnectionAddPanel/);
  assert.match(hub, /initialKind=\{panelKind\}/);
  assert.match(hub, /creating === "flows"/);
  assert.match(hub, /creating === "apis"/);
  assert.match(hub, /creating === "events"/);
  assert.match(hub, /creating === "tools"/);
});

test("the floating AI button is hidden by a flag and the component is still there", () => {
  assert.match(chat, /export function ChatPanel/);
  assert.match(chat, /export const SHOW_FLOATING_AI_BUTTON = false/);
  assert.match(chat, /fixed bottom-6 right-6/);
  assert.match(layout, /SHOW_FLOATING_AI_BUTTON && !isEmbed && !leavingGoneWorkspace && <ChatPanel \/>/);
});

test("the inline connection panel names the connection From → To and defaults to Flow", () => {
  const panel = readFileSync(new URL("./ConnectionAddPanel.tsx", import.meta.url), "utf8");
  assert.ok(panel.includes("${from.endpoint_name} → ${to.endpoint_name}"));
  assert.match(panel, /if \(!nameEdited\) setName\(autoName\);/);
  assert.match(panel, /initialKind = "flow"/);
  assert.match(panel, /mechanism: "manual"/);
});
