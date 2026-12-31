"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { modelPath, type ModelSection } from "@/lib/mvp-paths";

export type SidebarIcon = LucideIcon;

export type SidebarNavItem = {
  label: string;
  href: string;
  icon?: SidebarIcon;
  count?: number;
  match: string[];
  children?: SidebarNavItem[];
  /** Full name for truncated labels (blueprint names). */
  title?: string;
  /** Indented text row without an icon (blueprint links, More…). */
  indent?: boolean;
  /** Only listed when the sidebar is expanded (blueprint links, More…). */
  hideWhenCollapsed?: boolean;
  /** Active only on the hub itself, not on a blueprint opened from it. */
  hubOnly?: boolean;
  /** Subtle green live dot for saved live system architectures. */
  liveDot?: boolean;
};

export type SidebarSection = {
  id: string;
  label: string | null;
  items: SidebarNavItem[];
};

function isActive(pathname: string, match: string[]): boolean {
  return match.some((fragment) => pathname.includes(fragment));
}

function itemIsActive(pathname: string, item: SidebarNavItem): boolean {
  if (item.hubOnly) {
    return item.match.some((fragment) => pathname.endsWith(fragment) || pathname.endsWith(`${fragment}/`));
  }
  return isActive(pathname, item.match);
}

export function ModelSidebarView({
  pathname,
  active,
  basePath,
  collapsed,
  onToggle,
  sections,
  subnav,
  completeness,
  completenessLabel,
  missing,
  showcaseTooltip,
}: {
  pathname: string;
  active?: ModelSection;
  basePath: string;
  collapsed: boolean;
  onToggle: () => void;
  sections: SidebarSection[];
  subnav: { open: Record<string, boolean>; toggle: (key: string, next: boolean) => void };
  completeness: number | null;
  completenessLabel: string;
  missing: number | null;
  showcaseTooltip?: string;
}) {
  return (
    <aside
      data-testid="model-sidebar"
      data-collapsed={collapsed ? "true" : "false"}
      className={cn(
        "relative z-10 flex h-full flex-shrink-0 flex-col overflow-hidden border-r border-[#e7e8ee] bg-[#f6f7f9]",
        collapsed ? "w-[60px]" : "w-[232px]"
      )}
    >
      <div className={cn("flex shrink-0", collapsed ? "justify-center px-0 pt-2" : "justify-end px-2 pt-2")}>
        <button
          type="button"
          data-testid="sidebar-collapse"
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-pressed={collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={onToggle}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#8b90a0] hover:bg-[#eceef3] hover:text-[#3c4254]"
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>
      <nav
        data-testid="model-sidebar-nav"
        className={cn(
          "min-h-0 flex-1",
          collapsed
            ? "overflow-y-auto overflow-x-hidden px-0 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            : "space-y-4 overflow-y-auto px-2 pb-2 pt-2"
        )}
      >
        {sections.map((section) => (
          <Section
            key={section.id}
            label={section.label}
            items={section.items}
            pathname={pathname}
            active={active}
            subnav={subnav}
            collapsed={collapsed}
            hairline={collapsed && section.id !== "overview"}
            showcaseTooltip={showcaseTooltip}
          />
        ))}
      </nav>
      <div className={cn("shrink-0 border-t border-[#e7e8ee]", collapsed ? "flex justify-center px-0 py-3" : "px-4 py-3")}>
        {collapsed ? (
          <div className="group relative">
            <span
              className="relative grid h-[22px] w-[22px] place-items-center rounded-full"
              style={{
                background: `conic-gradient(#5b4ce6 0 ${completeness ?? 0}%, #e6e8ee 0)`,
              }}
              aria-label={completenessLabel}
            >
              <span className="h-[14px] w-[14px] rounded-full bg-[#f6f7f9]" />
            </span>
            <RailTip label={completenessLabel} show={showcaseTooltip === completenessLabel || showcaseTooltip === "completeness"} />
          </div>
        ) : completeness != null ? (
          <>
            <p className="text-[12px] font-medium text-[#3c4254]">{completenessLabel}</p>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#e6e8ee]">
              <div className="h-full rounded-full bg-[#5b4ce6]" style={{ width: `${completeness}%` }} />
            </div>
            {missing != null && (
              <Link href={modelPath(basePath)} className="mt-1 inline-block text-[12px] text-[#5b4ce6]">
                {missing} key fields missing
              </Link>
            )}
          </>
        ) : (
          <p className="text-[12px] text-[#8b90a0]">{completenessLabel}</p>
        )}
      </div>
    </aside>
  );
}

/**
 * Hover/focus label for a collapsed rail icon.
 *
 * Rendered in a portal on document.body with position: fixed, placed from the
 * anchor's getBoundingClientRect(). The rail's <aside> clips overflow and the
 * collapsed <nav> scrolls, so an absolutely positioned label inside the rail
 * would be cut off at the rail's right edge.
 */
function RailTip({ label, show }: { label: string; show?: boolean }) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const visible = Boolean(show) || open;

  useEffect(() => {
    const anchor = anchorRef.current?.parentElement;
    if (!anchor) return;
    const enter = () => setOpen(true);
    const leave = () => setOpen(false);
    anchor.addEventListener("mouseenter", enter);
    anchor.addEventListener("mouseleave", leave);
    anchor.addEventListener("focusin", enter);
    anchor.addEventListener("focusout", leave);
    return () => {
      anchor.removeEventListener("mouseenter", enter);
      anchor.removeEventListener("mouseleave", leave);
      anchor.removeEventListener("focusin", enter);
      anchor.removeEventListener("focusout", leave);
    };
  }, []);

  useLayoutEffect(() => {
    if (!visible) return;
    const place = () => {
      const anchor = anchorRef.current?.parentElement;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      // Start past the rail's right edge (not just the icon button) so the label
      // and its arrow sit fully over the page content.
      const railRight = anchor.closest("aside")?.getBoundingClientRect().right ?? rect.right;
      setPos({ left: Math.max(rect.right, railRight) + 8, top: rect.top + rect.height / 2 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [visible]);

  return (
    <>
      <span ref={anchorRef} hidden aria-hidden="true" />
      {visible &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <span
            role="tooltip"
            data-testid="rail-tip"
            className="pointer-events-none fixed z-50 -translate-y-1/2 whitespace-nowrap rounded-md bg-[#111827] px-2 py-1 text-[11px] font-medium text-white shadow-[0_8px_20px_rgba(17,24,39,0.18)]"
            style={{ left: pos.left, top: pos.top }}
          >
            {label}
            <span className="absolute right-full top-1/2 -translate-y-1/2 border-[5px] border-transparent border-r-[#111827]" />
          </span>,
          document.body
        )}
    </>
  );
}

function Section({
  label,
  items,
  pathname,
  active,
  subnav,
  collapsed,
  hairline,
  showcaseTooltip,
}: {
  label: string | null;
  items: SidebarNavItem[];
  pathname: string;
  active?: ModelSection;
  subnav: { open: Record<string, boolean>; toggle: (key: string, next: boolean) => void };
  collapsed: boolean;
  hairline?: boolean;
  showcaseTooltip?: string;
}) {
  return (
    <div
      className={cn(
        collapsed && "flex flex-col items-center gap-0.5",
        collapsed && hairline && "mx-auto mt-2 w-9 border-t border-[#e7e8ee] pt-2"
      )}
    >
      {!collapsed && label && (
        <p className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-[0.14em] text-[#8b90a0]">
          {label.toUpperCase()}
        </p>
      )}
      <div className={cn(collapsed ? "flex flex-col items-center gap-0.5" : "space-y-0.5")}>
        {items.filter((item) => !(collapsed && item.hideWhenCollapsed)).map((item) => (
          <NavRows
            key={item.href + "::" + item.label}
            item={item}
            pathname={pathname}
            active={active}
            depth={0}
            subnav={subnav}
            collapsed={collapsed}
            showcaseTooltip={showcaseTooltip}
          />
        ))}
      </div>
    </div>
  );
}

function NavRows({
  item,
  pathname,
  active,
  depth,
  subnav,
  collapsed,
  showcaseTooltip,
}: {
  item: SidebarNavItem;
  pathname: string;
  active?: ModelSection;
  depth: number;
  subnav: { open: Record<string, boolean>; toggle: (key: string, next: boolean) => void };
  collapsed: boolean;
  showcaseTooltip?: string;
}) {
  const childActive = item.children?.some((child) => isActive(pathname, child.match)) ?? false;
  const expanded = Boolean(item.children) && subnav.open[item.label] !== false;

  useEffect(() => {
    if (childActive && subnav.open[item.label] === false) {
      subnav.toggle(item.label, true);
    }
    // Open a collapsed group when the route moves into it. A click to collapse stays put.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  const selected =
    !childActive &&
    (itemIsActive(pathname, item) || (active === "overview" && item.label === "Overview") || (active === "vendors" && item.label === "Vendors & contracts"));
  const Icon = item.icon;
  const tip = showcaseTooltip === item.label;

  if (collapsed) {
    const on = selected || childActive;
    const className = cn(
      "group relative inline-flex h-9 w-9 items-center justify-center rounded-lg",
      on ? "bg-[#ece9ff] text-[#5b4ce6]" : "text-[#8b90a0] hover:bg-[#eceef3] hover:text-[#3c4254]"
    );
    const body = (
      <>
        {Icon ? <Icon size={16} /> : <span className="text-[10px] font-semibold">{item.label.slice(0, 1)}</span>}
        <RailTip label={item.label} show={tip} />
      </>
    );
    return (
      <Link href={item.href} className={className} aria-label={item.label}>
        {body}
      </Link>
    );
  }

  const className = cn(
    "flex w-full items-center gap-2 rounded-lg py-1.5 text-left text-[13.5px]",
    depth === 0 ? "px-2.5" : "py-1.5 pl-9 pr-2.5 text-[13px]",
    selected ? "bg-[#ece9ff] font-semibold text-[#3f35b5]" : "text-[#3c4254] hover:bg-white"
  );
  const body = (
    <>
      {Icon && <Icon size={16} className={cn("shrink-0", selected || childActive ? "text-[#5b4ce6]" : "text-[#8b90a0]")} />}
      {item.children && (
        <ChevronRight
          size={14}
          className={cn("shrink-0 text-[#8b90a0] transition-transform", expanded && "rotate-90")}
        />
      )}
      <span className={cn("flex-1 truncate", childActive && "font-medium text-[#1f2430]")}>{item.label}</span>
      {item.liveDot && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />}
      {item.count != null && <span className="text-[12px] text-[#8b90a0]">{item.count}</span>}
    </>
  );

  return (
    <>
      {item.children ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => subnav.toggle(item.label, !expanded)}
          className={className}
        >
          {body}
        </button>
      ) : (
        <Link href={item.href} className={cn(className, item.indent && "pl-9 text-[13px]")} title={item.title}>
          {body}
        </Link>
      )}
      {expanded &&
        item.children?.map((child) => (
          <NavRows
            key={child.href}
            item={child}
            pathname={pathname}
            active={active}
            depth={depth + 1}
            subnav={subnav}
            collapsed={false}
          />
        ))}
    </>
  );
}
