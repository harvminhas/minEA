"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MinEAObject, Relationship } from "@minea/types";
import type { CatalogRow } from "@/lib/model-catalog";
import {
  buildCapabilityTree,
  flatten,
  heatClass,
  heatMeta,
  moneyLabel,
  tilesInDomain,
  type HeatMetric,
  type TreeNode,
} from "@/lib/capability-tree";
import { cn } from "@/lib/utils";
import { ArrowRight, Pencil, Plus, Trash2 } from "lucide-react";
import { InlineCreate, InlineRename, StructureKebab, type StructureDraft, type StructureTarget } from "@/components/capability-map/StructureActions";

const METRICS: { id: HeatMetric; label: string }[] = [
  { id: "coverage", label: "Coverage" },
  { id: "cost", label: "Cost" },
  { id: "risk", label: "Criticality" },
  { id: "fitness", label: "Fitness" },
  { id: "redundancy", label: "Redundancy" },
];
const LEGEND: Record<HeatMetric, [string, string][]> = {
  coverage: [
    ["#fef2f2", "Gap"],
    ["#fff7ed", "Partial"],
    ["#f0fdf4", "Mostly covered"],
    ["#ecfdf3", "Covered"],
  ],
  apps: [
    ["#fafafb", "None"],
    ["#f5f3ff", "1–2"],
    ["#ede9fe", "3–5"],
    ["#ddd6fe", "6+"],
  ],
  cost: [
    ["#fafafb", "None"],
    ["#d1fae5", "Low"],
    ["#6ee7b7", "Medium"],
    ["#059669", "High"],
  ],
  risk: [
    ["#ecfdf3", "Low"],
    ["#fff7ed", "Medium"],
    ["#fef2f2", "Has a critical app"],
  ],
  fitness: [
    ["#fef2f2", "Weak"],
    ["#fff7ed", "Adequate"],
    ["#ecfdf5", "Strong"],
    ["#fafafb", "No app"],
  ],
  redundancy: [
    ["#ecfdf5", "No overlap"],
    ["#fff7ed", "2 apps"],
    ["#fef2f2", "3+ apps"],
    ["#fafafb", "No app"],
  ],
};

const FOOTNOTE: Record<HeatMetric, string> = {
  coverage:
    "Each tile is rolled up from the activities under it. An app linked to a lower level also counts in its parents — once, not three times. Rename, move, or delete from the menu on a domain or tile.",
  apps:
    "Each tile is rolled up from the activities under it. An app linked to a lower level also counts in its parents — once, not three times. Rename, move, or delete from the menu on a domain or tile.",
  cost:
    "Each tile is rolled up from the activities under it. An app linked to a lower level also counts in its parents — once, not three times. Rename, move, or delete from the menu on a domain or tile.",
  risk:
    "Each tile is rolled up from the activities under it. An app linked to a lower level also counts in its parents — once, not three times. Rename, move, or delete from the menu on a domain or tile.",
  fitness:
    "Fitness is the weakest app link under the tile. Activities with no app stay a coverage gap — they are not scored as weak fitness.",
  redundancy:
    "An activity is flagged when two or more apps support it directly. Capabilities and domains inherit that flag. Two activities with one app each is not overlap — and the same app linked at two levels still counts once.",
};

const TILE: Record<string, string> = {
  "c-good": "bg-emerald-50 border-emerald-200 text-emerald-800",
  "c-ok": "bg-lime-50 border-lime-200 text-lime-800",
  "c-fair": "bg-orange-50 border-orange-200 text-orange-900",
  "c-gap": "bg-red-50 border-red-200 text-red-800",
  "a-0": "border-dashed border-[#e6e8ee] bg-[#fafafb] text-[#6b7289]",
  "a-1": "bg-violet-50 border-violet-200 text-violet-900",
  "a-2": "bg-violet-100 border-violet-300 text-violet-950",
  "a-3": "bg-violet-200 border-violet-400 text-violet-950",
  "cost-0": "border-dashed border-[#e6e8ee] bg-[#fafafb] text-[#6b7289]",
  "cost-1": "bg-emerald-100 border-emerald-200 text-emerald-900",
  "cost-2": "bg-emerald-300 border-emerald-400 text-emerald-950",
  "cost-3": "bg-emerald-600 border-emerald-700 text-emerald-50",
  "r-low": "bg-emerald-50 border-emerald-200 text-emerald-800",
  "r-med": "bg-orange-50 border-orange-200 text-orange-900",
  "r-high": "bg-red-50 border-red-200 text-red-800",
};

export type HeatStructureActions = {
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  pending: boolean;
  error: string;
  renamingId: string | null;
  setRenamingId: (id: string | null) => void;
  rename: (id: string, name: string) => void | Promise<void>;
  draft: StructureDraft | null;
  addCapability: (domainId: string) => void;
  addActivity: (parentId: string, domainId?: string | null) => void;
  cancelDraft: () => void;
  commitDraft: (name: string) => void | Promise<void>;
  openDelete: (target: StructureTarget) => void;
  openMove: (target: StructureTarget) => void;
};

export function CapabilityHeatMap({
  objects,
  edges,
  rows,
  onOpen,
  onOpenDomain,
  onOpenDomainPage,
  focusDomainId,
  initialMetric = "coverage",
  structure,
}: {
  objects: readonly MinEAObject[];
  edges: readonly Relationship[];
  rows: readonly CatalogRow[];
  onOpen?: (id: string) => void;
  /** The "N capabilities" count filters the map to the domain. */
  onOpenDomain?: (id: string) => void;
  /** A domain name opens its detail page. */
  onOpenDomainPage?: (id: string) => void;
  focusDomainId?: string | null;
  initialMetric?: HeatMetric;
  structure?: HeatStructureActions;
}) {
  // Apps is no longer a Colour by option; a caller asking for it opens on Coverage.
  const [metric, setMetric] = useState<HeatMetric>(initialMetric === "apps" ? "coverage" : initialMetric);
  const tree = useMemo(
    () => buildCapabilityTree(objects, edges, rows),
    [objects, edges, rows],
  );
  const domains = focusDomainId ? tree.filter((node) => node.id === focusDomainId) : tree;
  const sections = (domains.length ? domains : tree).filter((node) => node.children.length > 0 || node.id !== "no-domain");
  const appNames = useMemo(
    () => new Map(objects.filter((o) => o.type === "application" || o.type === "cloud_service").map((o) => [o.id, o.name])),
    [objects],
  );
  const allTiles = flatten(tree, "l2");
  const tiles = focusDomainId ? tilesInDomain(allTiles, focusDomainId) : allTiles;
  const appIds = new Set(objects.filter((o) => o.type === "application" || o.type === "cloud_service").map((o) => o.id));
  const linked = new Set(
    edges.filter((e) => e.type === "supported_by" && appIds.has(e.to_object_id)).map((e) => e.to_object_id),
  );
  const leaves = flatten(tree, "l3");
  const gaps = leaves.filter((n) => n.uniqueAppIds.length === 0).length;
  const spend = rows.filter((row) => linked.has(row.id)).reduce((sum, row) => sum + (row.annualCostNumber ?? 0), 0);

  return (
    <div data-testid="capability-heat-map">
      <div className="mb-4 grid grid-cols-4 gap-2.5">
        <Kpi value={String(leaves.length)} label={`Activities · ${flatten(tree, "l2").length} capabilities`} />
        <Kpi value={`${linked.size} / ${appIds.size}`} label="Apps linked to a capability" />
        <Kpi value={moneyLabel(spend)} label="Annual spend rolled up" />
        <Kpi value={String(gaps)} label="Activities with no app" />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-4">
        <Tabs label="Colour by" value={metric} options={METRICS} onChange={setMetric} testIdPrefix="heat-metric" />
        <div className="ml-auto flex items-center gap-2 text-[11.5px] text-[#6b7289]">
          {LEGEND[metric].map(([color, label], i) => (
            <span key={label} className="inline-flex items-center gap-1">
              {i > 0 && <span className="text-[#c0c3cc]">·</span>}
              <span
                className={cn(
                  "inline-block h-3.5 w-3.5 rounded-sm border border-black/5",
                  label === "No app" && "border-dashed bg-[#fafafb]",
                )}
                style={label === "No app" ? undefined : { background: color }}
              />
              {label}
            </span>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-6">
        {sections.map((domain) => (
          <section key={domain.id} data-testid={`heat-domain-${domain.id}`} className="group/domain">
            <div className="group mb-2 flex items-center justify-between gap-3 border-b border-[#e6e8ee] pb-1.5">
              {structure && structure.renamingId === domain.id ? (
                <InlineRename
                  value={domain.name}
                  editing
                  ariaLabel="Domain name"
                  className="text-[13.5px]"
                  onClose={() => structure.setRenamingId(null)}
                  onSave={(name) => structure.rename(domain.id, name)}
                />
              ) : (
                <button
                  type="button"
                  data-testid={`heat-domain-name-${domain.id}`}
                  className="text-left text-[13.5px] font-semibold text-[#1c2230] disabled:cursor-default"
                  disabled={domain.id === "no-domain"}
                  onClick={() => domain.id !== "no-domain" && (onOpenDomainPage ?? onOpenDomain)?.(domain.id)}
                >
                  {domain.name}
                </button>
              )}
              <span className="flex items-center gap-2 text-[11.5px] text-[#8b90a0]">
                {structure?.canCreate && domain.id !== "no-domain" ? (
                  <button
                    type="button"
                    data-testid={`heat-add-capability-${domain.id}`}
                    className="font-medium text-[#5b4ce6] hover:underline"
                    onClick={(event) => {
                      event.stopPropagation();
                      structure.addCapability(domain.id);
                    }}
                  >
                    + Capability
                  </button>
                ) : null}
                <button
                  type="button"
                  className="text-[11.5px] text-[#8b90a0] disabled:cursor-default"
                  disabled={domain.id === "no-domain"}
                  onClick={() => domain.id !== "no-domain" && onOpenDomain?.(domain.id)}
                >
                  {domain.children.length} {domain.children.length === 1 ? "capability" : "capabilities"}
                </button>
                {structure && domain.id !== "no-domain" ? (
                  <StructureKebab
                    testId={`structure-menu-domain-${domain.id}`}
                    ariaLabel={`Actions for ${domain.name}`}
                    items={[
                      { label: "Rename", icon: <Pencil size={14} />, hidden: !structure.canEdit, onClick: () => structure.setRenamingId(domain.id) },
                      { label: "Add capability", icon: <Plus size={14} />, hidden: !structure.canCreate, onClick: () => structure.addCapability(domain.id) },
                      { label: "Delete domain…", icon: <Trash2 size={14} />, variant: "danger", hidden: !structure.canDelete, onClick: () => structure.openDelete({ id: domain.id, kind: "domain", name: domain.name }) },
                    ]}
                  />
                ) : null}
              </span>
            </div>
            <div className={cn("grid gap-2.5", focusDomainId ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-3" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3")}>
              {domain.children.map((node) => (
                <Tile key={node.id} node={node} metric={metric} appNames={appNames} onOpen={onOpen} focused={Boolean(focusDomainId) && node.domainId === focusDomainId} structure={structure} />
              ))}
            </div>
          </section>
        ))}
      </div>
      <p className="mt-4 max-w-[820px] text-[12px] text-[#8b90a0]">{FOOTNOTE[metric]}</p>
    </div>
  );
}

function Kpi({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl border border-[#eef0f4] px-3.5 py-3">
      <div className="text-[20px] font-semibold text-[#1c2230]">{value}</div>
      <div className="mt-0.5 text-[12px] text-[#6b7289]">{label}</div>
    </div>
  );
}

function Tabs<T extends string>({ label, value, options, onChange, testIdPrefix }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (id: T) => void; testIdPrefix?: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] text-[#8b90a0]">{label}</span>
      <div className="flex flex-wrap gap-0.5 rounded-lg bg-[#f3f4f8] p-0.5">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => onChange(option.id)}
            data-testid={testIdPrefix ? `${testIdPrefix}-${option.id}` : undefined}
            className={cn("h-[26px] rounded-md px-2.5 text-[12.5px]", value === option.id ? "bg-white font-semibold text-[#1c2230] shadow-sm" : "text-[#4b5163]")}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * An activity's own result. Same labels as heatMeta, except the weak-fitness and overlap labels drop the
 * "Weakest:" / "on <name>" hint, which repeats the activity's own name and does not fit beside it.
 */
function activityMeta(node: TreeNode, metric: HeatMetric): string {
  if (metric === "fitness" && node.fitness === "weak") return "Weak";
  if (metric === "redundancy" && (node.redundancy === "two" || node.redundancy === "many")) {
    return node.redundancy === "many" ? "3+ apps" : "2 apps";
  }
  return heatMeta(node, metric);
}

const APP_LINE_LIMIT = 3;

/** Names of the apps linked directly to this capability or activity (not the rolled-up apps of its activities). */
function directAppNames(node: TreeNode, appNames: Map<string, string>): string[] {
  return node.appIds
    .map((id) => appNames.get(id))
    .filter((name): name is string => Boolean(name))
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Quieter line under a result: the first few linked app names, then "+N more", which opens a small
 * list of every app linked to that row. Nothing is shown when the row has no apps.
 */
function AppLine({ owner, apps, dark }: { owner: string; apps: string[]; dark: boolean }) {
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  if (apps.length === 0) return null;
  const shown = apps.slice(0, APP_LINE_LIMIT);
  const hidden = apps.length - shown.length;
  return (
    <div
      className={cn("mt-px text-[11px] leading-[15px]", dark ? "text-emerald-50/80" : "opacity-70")}
      data-testid="heat-app-line"
      onClick={(event) => event.stopPropagation()}
    >
      {shown.join(", ")}
      {hidden > 0 ? (
        <>
          {", "}
          <button
            ref={moreRef}
            type="button"
            aria-expanded={open}
            aria-haspopup="dialog"
            data-testid="heat-app-more"
            className={cn(
              "rounded-[3px] text-[11px] font-medium underline decoration-dotted underline-offset-2",
              dark ? "text-emerald-50" : "text-[#5b4ce6]",
              open && (dark ? "bg-white/20" : "bg-[#ece9ff]"),
            )}
            onClick={(event) => {
              event.stopPropagation();
              setOpen((v) => !v);
            }}
          >
            +{hidden} more
          </button>
        </>
      ) : null}
      {open && moreRef.current ? (
        <AppListPopover owner={owner} apps={apps} anchor={moreRef.current} onClose={() => setOpen(false)} />
      ) : null}
    </div>
  );
}

/** Small list of every app linked to one row, anchored beside "+N more" (to its right, or left if there is no room). */
function AppListPopover({ owner, apps, anchor, onClose }: { owner: string; apps: string[]; anchor: HTMLElement; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const pop = ref.current;
    if (!pop) return;
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const gap = 8;
    const margin = 8;
    let left = r.right + gap;
    if (left + w > window.innerWidth - margin) left = r.left - gap - w;
    if (left < margin) left = Math.max(margin, Math.min(r.left, window.innerWidth - margin - w));
    let top = r.top + r.height / 2 - h / 2;
    top = Math.max(margin, Math.min(top, window.innerHeight - margin - h));
    setPos({ left, top });
  }, [anchor]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const onAway = (event: Event) => {
      const t = event.target as Node | null;
      if (t && (ref.current?.contains(t) || anchor.contains(t))) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onAway);
    window.addEventListener("scroll", onAway, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onAway);
      window.removeEventListener("scroll", onAway, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={"Apps linked to " + owner}
      data-testid="heat-app-popover"
      className="fixed z-50 w-[230px] rounded-[10px] border border-[#e2e8f0] bg-white px-3 py-2.5 text-[12px] text-[#1c2230] shadow-[0_10px_24px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.08)]"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? "visible" : "hidden" }}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="mb-1.5 text-[11px] text-[#6b7289]">
        Apps linked to <span className="font-semibold text-[#1c2230]">{owner}</span> · {apps.length}
      </div>
      <ul className="flex flex-col gap-1">
        {apps.map((app) => (
          <li key={app} className="flex items-center gap-[7px]">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#94a3b8]" />
            {app}
          </li>
        ))}
      </ul>
    </div>,
    document.body,
  );
}

function Tile({ node, metric, appNames, onOpen, focused, structure }: { node: TreeNode; metric: HeatMetric; appNames: Map<string, string>; onOpen?: (id: string) => void; focused?: boolean; structure?: HeatStructureActions }) {
  const addingHere = structure?.draft?.kind === "activity" && structure.draft.parentId === node.id;
  const dark = heatClass(node, metric) === "cost-3";
  return (
    <div
      id={`heat-node-${node.id}`}
      className={cn("group relative flex min-h-[88px] flex-col rounded-xl border p-3 text-left", TILE[heatClass(node, metric)], focused && "ring-2 ring-[#5b4ce6] ring-offset-2")}
      onClick={() => onOpen?.(node.id)}
    >
      {structure && structure.renamingId === node.id ? (
        <div onClick={(event) => event.stopPropagation()}>
          <InlineRename
            value={node.name}
            editing
            ariaLabel="Capability name"
            className="text-[13.5px]"
            onClose={() => structure.setRenamingId(null)}
            onSave={(name) => structure.rename(node.id, name)}
          />
        </div>
      ) : (
        <button
          type="button"
          data-testid={`heat-capability-name-${node.id}`}
          className="pr-7 text-left text-[13.5px] font-semibold"
          onClick={(event) => {
            event.stopPropagation();
            onOpen?.(node.id);
          }}
        >
          {node.name}
        </button>
      )}
      <div className="mt-0.5 text-[11.5px]">{heatMeta(node, metric)}</div>
      <AppLine owner={node.name} apps={directAppNames(node, appNames)} dark={dark} />
      {node.children.length > 0 || addingHere || structure?.canCreate ? (
        <ul className="mt-2 space-y-0.5" data-testid={`heat-activities-${node.id}`}>
          {node.children.map((child) => (
            <li key={child.id} data-testid={`heat-activity-${child.id}`} className="text-[12px] leading-4 text-[#334155]" onClick={(event) => event.stopPropagation()}>
              <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">
              {structure && structure.renamingId === child.id ? (
                <InlineRename
                  value={child.name}
                  editing
                  ariaLabel="Activity name"
                  className="text-[12px]"
                  onClose={() => structure.setRenamingId(null)}
                  onSave={(name) => structure.rename(child.id, name)}
                />
              ) : structure?.canEdit ? (
                <button
                  type="button"
                  data-testid={`heat-activity-name-${child.id}`}
                  className="text-left"
                  onClick={() => structure.setRenamingId(child.id)}
                >
                  {child.name}
                </button>
              ) : (
                <span>{child.name}</span>
              )}
              </span>
              <span className="shrink-0 text-right text-[11.5px] opacity-80" data-testid={`heat-activity-metric-${child.id}`}>
                {activityMeta(child, metric)}
              </span>
              </div>
              <AppLine owner={child.name} apps={directAppNames(child, appNames)} dark={dark} />
            </li>
          ))}
        </ul>
      ) : null}
      {addingHere ? (
        <div className="mt-2" data-testid="structure-create-activity-slot" onClick={(event) => event.stopPropagation()}>
          <InlineCreate
            ariaLabel="New activity name"
            placeholder="Activity name"
            testId="structure-create-activity"
            className="w-full text-[13px]"
            pending={structure.pending}
            error={structure.error}
            onCancel={structure.cancelDraft}
            onSave={(name) => structure.commitDraft(name)}
          />
        </div>
      ) : structure?.canCreate ? (
        <button
          type="button"
          data-testid={`heat-add-activity-${node.id}`}
          className="mt-2 self-start text-[12px] font-medium text-[#5b4ce6] hover:underline"
          onClick={(event) => {
            event.stopPropagation();
            structure.addActivity(node.id, node.domainId);
          }}
        >
          + Activity
        </button>
      ) : null}
      {structure ? (
        <div className="absolute right-1.5 top-1.5" onClick={(event) => event.stopPropagation()}>
          <StructureKebab
            testId={`structure-menu-capability-${node.id}`}
            ariaLabel={`Actions for ${node.name}`}
            items={[
              { label: "Rename", icon: <Pencil size={14} />, hidden: !structure.canEdit, onClick: () => structure.setRenamingId(node.id) },
              { label: "Move to another domain…", icon: <ArrowRight size={14} />, hidden: !structure.canEdit, onClick: () => structure.openMove({ id: node.id, kind: "capability", name: node.name, domainId: node.domainId }) },
              { label: "Add activity", icon: <Plus size={14} />, hidden: !structure.canCreate, onClick: () => structure.addActivity(node.id, node.domainId) },
              { label: "Delete capability…", icon: <Trash2 size={14} />, variant: "danger", hidden: !structure.canDelete, onClick: () => structure.openDelete({ id: node.id, kind: "capability", name: node.name, domainId: node.domainId }) },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}
