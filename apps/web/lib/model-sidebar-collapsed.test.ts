import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readSidebarCollapsed, SIDEBAR_COLLAPSED_KEY, writeSidebarCollapsed } from "./model-sidebar-collapsed";

test("the collapsed flag is stored per user", () => {
  assert.equal(SIDEBAR_COLLAPSED_KEY("user-1"), "bubomap-model-sidebar-collapsed:user-1");
  assert.equal(SIDEBAR_COLLAPSED_KEY(), "bubomap-model-sidebar-collapsed");
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
  assert.equal(readSidebarCollapsed(storage, "user-1"), false);
  writeSidebarCollapsed(storage, true, "user-1");
  assert.equal(store.get(SIDEBAR_COLLAPSED_KEY("user-1")), "1");
  assert.equal(readSidebarCollapsed(storage, "user-1"), true);
  assert.equal(readSidebarCollapsed(storage, "user-2"), false);
});

test("the model sidebar has a collapse control, icon rail and tooltips", () => {
  const sidebar = readFileSync(new URL("../components/mvp/ModelSidebar.tsx", import.meta.url), "utf8");
  const view = readFileSync(new URL("../components/mvp/ModelSidebarView.tsx", import.meta.url), "utf8");
  const src = sidebar + view;
  assert.match(src, /data-testid="sidebar-collapse"/);
  assert.match(src, /w-\[60px\]/);
  assert.match(src, /w-\[232px\]/);
  assert.match(src, /PanelLeftClose/);
  assert.match(src, /PanelLeftOpen/);
  assert.doesNotMatch(src, /SlidersHorizontal|Show advanced/);
  assert.match(sidebar, /writeSidebarCollapsed/);
  assert.match(src, /showcaseTooltip/);
  assert.match(src, /data-testid="model-sidebar"/);
});

test("collapsed rail sections share one centered column", () => {
  const view = readFileSync(new URL("../components/mvp/ModelSidebarView.tsx", import.meta.url), "utf8");
  // Sections after Overview draw a short divider; they must be centered (mx-auto),
  // otherwise their w-9 column sits against the left edge of the 60px rail.
  const hairline = view.match(/collapsed && hairline && "([^"]+)"/);
  assert.ok(hairline, "hairline section classes");
  assert.match(hairline![1], /\bmx-auto\b/);
  assert.match(hairline![1], /\bw-9\b/);
  assert.match(view, /collapsed && "flex flex-col items-center gap-0.5"/);
  assert.match(view, /collapsed \? "justify-center px-0 pt-2"/);
  assert.match(view, /collapsed \? "flex justify-center px-0 py-3"/);
});

test("collapsed rail hover labels are portaled and fixed so the rail cannot clip them", () => {
  const view = readFileSync(new URL("../components/mvp/ModelSidebarView.tsx", import.meta.url), "utf8");
  assert.match(view, /createPortal\(/);
  assert.match(view, /document\.body/);
  assert.match(view, /getBoundingClientRect\(\)/);
  assert.match(view, /role="tooltip"[\s\S]*?fixed z-50/);
  assert.doesNotMatch(view, /absolute left-\[calc\(100%\+8px\)\]/);
});

test("collapsed rail nav scrolls instead of spilling over the completeness footer", () => {
  const view = readFileSync(new URL("../components/mvp/ModelSidebarView.tsx", import.meta.url), "utf8");
  const nav = view.match(/<nav[\s\S]*?>/);
  assert.ok(nav, "nav element");
  assert.match(nav![0], /overflow-y-auto overflow-x-hidden/);
  assert.doesNotMatch(view, /overflow-visible/);
  assert.match(view, /shrink-0 border-t border-\[#e7e8ee\]/);
});
