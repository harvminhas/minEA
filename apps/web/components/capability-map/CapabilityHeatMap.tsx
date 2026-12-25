"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import type { MinEAObject, Relationship } from "@minea/types";
import type { CatalogRow } from "@/lib/model-catalog";
import {
  buildCapabilityTree,
  countActivities,
  flatten,
  heatClass,
  heatMeta,
  moneyLabel,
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

/**
 * Option B (Dense Executive Matrix) heat tones. Block fills use the refined executive surfaces; legend
 * swatches use the slightly stronger fills from the mockup legend.
 */
type Tone = "bad" | "mid" | "good" | "best" | "none";
const TONE: Record<Tone, { surface: string; border: string; accent: string; title: string; legend: string; legendBorder: string }> = {
  bad: { surface: "#fff1f2", border: "#fda4af", accent: "#be123c", title: "#9f1239", legend: "#ffe4e6", legendBorder: "#fda4af" },
  mid: { surface: "#fffbeb", border: "#fcd34d", accent: "#b45309", title: "#92400e", legend: "#fef3c7", legendBorder: "#fcd34d" },
  good: { surface: "#ecfdf5", border: "#6ee7b7", accent: "#047857", title: "#065f46", legend: "#ccfbf1", legendBorder: "#5eead4" },
  best: { surface: "#d1fae5", border: "#34d399", accent: "#065f46", title: "#064e3b", legend: "#a7f3d0", legendBorder: "#34d399" },
  none: { surface: "#f8fafc", border: "#cbd5e1", accent: "#64748b", title: "#334155", legend: "#f8fafc", legendBorder: "#cbd5e1" },
};

const LEGEND: Record<HeatMetric, [Tone, string][]> = {
  coverage: [
    ["bad", "Gap"],
    ["mid", "Partial"],
    ["good", "Mostly covered"],
    ["best", "Covered"],
  ],
  apps: [
    ["none", "None"],
    ["good", "1–2"],
    ["good", "3–5"],
    ["best", "6+"],
  ],
  cost: [
    ["none", "None"],
    ["good", "Low"],
    ["best", "Medium"],
    ["best", "High"],
  ],
  risk: [
    ["none", "No apps"],
    ["best", "Low"],
    ["mid", "Medium"],
    ["bad", "Has a critical app"],
  ],
  fitness: [
    ["bad", "Weak"],
    ["mid", "Adequate"],
    ["best", "Strong"],
    ["none", "No app"],
  ],
  redundancy: [
    ["best", "No overlap"],
    ["mid", "2 apps"],
    ["bad", "3+ apps"],
    ["none", "No app"],
  ],
};

const FOOTNOTE: Record<HeatMetric, string> = {
  coverage:
    "Each block is rolled up from the activities under it. An app linked to a lower level also counts in its parents — once, not three times. Rename, move, or delete from the menu on a domain or block.",
  apps:
    "Each block is rolled up from the activities under it. An app linked to a lower level also counts in its parents — once, not three times. Rename, move, or delete from the menu on a domain or block.",
  cost:
    "Each block is rolled up from the activities under it. An app linked to a lower level also counts in its parents — once, not three times. Rename, move, or delete from the menu on a domain or block.",
  risk:
    "Each block is rolled up from the activities under it. An app linked to a lower level also counts in its parents — once, not three times. Rename, move, or delete from the menu on a domain or block.",
  fitness:
    "Fitness is the weakest app link under the block. Activities with no app stay a coverage gap — they are not scored as weak fitness.",
  redundancy:
    "An activity is flagged when two or more apps support it directly. Capabilities and domains inherit that flag. Two activities with one app each is not overlap — and the same app linked at two levels still counts once.",
};

/** Tone for a node on the active lens, from the same heatClass buckets the map has always used. */
function toneFor(node: TreeNode, metric: HeatMetric): Tone {
  const cls = heatClass(node, metric);
  if (cls === "a-0" || cls === "cost-0") return "none";
  if (metric === "coverage") return ({ "c-gap": "bad", "c-fair": "mid", "c-ok": "good", "c-good": "best" } as Record<string, Tone>)[cls] ?? "none";
  if (metric === "cost") return cls === "cost-1" ? "good" : "best";
  if (metric === "fitness") return ({ "c-gap": "bad", "c-fair": "mid", "c-good": "best" } as Record<string, Tone>)[cls] ?? "none";
  if (metric === "redundancy") return ({ "c-good": "best", "c-fair": "mid", "c-gap": "bad" } as Record<string, Tone>)[cls] ?? "none";
  if (metric === "risk") return ({ "r-low": "best", "r-med": "mid", "r-high": "bad" } as Record<string, Tone>)[cls] ?? "none";
  return "good";
}

/** High cost gets a deeper green than medium so the two steps stay distinguishable. */
function toneSurface(node: TreeNode, metric: HeatMetric): { surface: string; border: string } {
  const tone = toneFor(node, metric);
  if (metric === "cost" && heatClass(node, metric) === "cost-3") return { surface: "#a7f3d0", border: "#10b981" };
  return { surface: TONE[tone].surface, border: TONE[tone].border };
}

const pct = (node: TreeNode) => (node.leafCount ? Math.round((node.coveredLeaves / node.leafCount) * 100) : 0);

/** Activities under a node (a capability with no activities counts as itself). */
function activitiesOf(node: TreeNode): TreeNode[] {
  if (node.level === 3) return [node];
  if (node.level === 2) return node.children.length ? node.children : [node];
  return node.children.flatMap((child) => (child.children.length ? child.children : [child]));
}

const plural = (n: number, one: string, many = one + "s") => n + " " + (n === 1 ? one : many);

/** Short status word for a block on the active lens. */
function statusWord(node: TreeNode, metric: HeatMetric): string {
  if (metric === "coverage") return { gap: "Gap", partial: "Partial", mostly: "Mostly covered", covered: "Covered" }[node.coverage];
  if (metric === "cost") return node.cost ? "Annual spend" : "No cost data";
  if (metric === "risk") return { none: "No apps", low: "Low criticality", med: "Medium criticality", high: "Critical app" }[node.risk];
  if (metric === "fitness") {
    if (node.fitness === "none") return node.uniqueAppIds.length ? "No score" : "No app linked";
    return { strong: "Strong fitness", adequate: "Adequate fitness", weak: "Weak fitness" }[node.fitness];
  }
  if (metric === "redundancy") {
    if (node.redundancy === "gap") return "No app linked";
    if (node.redundancy === "none") return "No overlap";
    return node.redundancy === "many" ? "3+ apps overlap" : "2 apps overlap";
  }
  return heatMeta(node, metric);
}

/** White metric pill text. */
function pillText(node: TreeNode, metric: HeatMetric): string {
  if (metric === "coverage") return pct(node) + "%";
  if (metric === "cost") return node.cost ? moneyLabel(node.cost) : "—";
  if (metric === "risk") return { none: "—", low: "Low", med: "Medium", high: "Critical" }[node.risk];
  if (metric === "fitness") return node.fitness === "none" ? "—" : { strong: "Strong", adequate: "Adequate", weak: "Weak" }[node.fitness];
  if (metric === "redundancy") return { gap: "—", none: "None", two: "2 apps", many: "3+ apps" }[node.redundancy];
  return String(node.uniqueAppIds.length);
}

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
  executiveHref,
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
  /** Shows "Executive view ↗" at the right end of the KPI strip. */
  executiveHref?: string;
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
  const appIds = new Set(objects.filter((o) => o.type === "application" || o.type === "cloud_service").map((o) => o.id));
  const linked = new Set(
    edges.filter((e) => e.type === "supported_by" && appIds.has(e.to_object_id)).map((e) => e.to_object_id),
  );
  const leaves = flatten(tree, "l3");
  // Real activities only (level 3). A capability with no activities is a leaf for coverage, but not an activity.
  const activityCount = countActivities(tree);
  const gaps = leaves.filter((n) => n.uniqueAppIds.length === 0).length;
  const spend = rows.filter((row) => linked.has(row.id)).reduce((sum, row) => sum + (row.annualCostNumber ?? 0), 0);
  const capCount = flatten(tree, "l2").length;

  return (
    <div data-testid="capability-heat-map">
      <div
        data-testid="heat-kpi-strip"
        className="mb-3 flex flex-wrap items-center gap-y-1.5 rounded-[10px] border border-[#e2e8f0] bg-white px-4 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
      >
        <Kpi value={String(activityCount)} label="activities" extra={<><span className="text-[#cbd5e1]">·</span> <b className="text-[15px] font-bold text-[#0f172a]">{capCount}</b> capabilities</>} />
        <Sep />
        <Kpi value={linked.size + " / " + appIds.size} label="apps linked" />
        <Sep />
        <Kpi value={moneyLabel(spend)} label="annual spend" />
        <Sep />
        <Kpi value={String(gaps)} label="coverage gaps" warn dot />
        {executiveHref ? (
          <Link
            href={executiveHref}
            data-testid="capabilities-executive-view"
            className="ml-auto pl-4 text-[12.5px] font-medium text-[#5b4ce6] hover:underline"
          >
            Executive view ↗
          </Link>
        ) : null}
      </div>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Colour by" value={metric} options={METRICS} onChange={setMetric} testIdPrefix="heat-metric" />
        <div className="flex flex-wrap items-center gap-3.5 text-[12px] text-[#475569]" data-testid="heat-legend">
          <span className="mr-0.5 flex gap-[2px]" aria-hidden>
            {LEGEND[metric].map(([tone, label], i) => (
              <span key={label + i} className="inline-block h-2 w-[18px] rounded-[2px] border" style={{ background: TONE[tone].legend, borderColor: TONE[tone].legendBorder }} />
            ))}
          </span>
          {LEGEND[metric].map(([tone, label]) => (
            <span key={label} className="inline-flex items-center gap-1.5">
              <span
                className={cn("inline-block h-[13px] w-[13px] rounded-[4px] border", label === "No app" && "border-dashed")}
                style={{ background: TONE[tone].legend, borderColor: TONE[tone].legendBorder }}
              />
              {label}
            </span>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-2.5">
        {sections.map((domain) => (
          <DomainBand
            key={domain.id}
            domain={domain}
            metric={metric}
            appNames={appNames}
            onOpen={onOpen}
            onOpenDomain={onOpenDomain}
            onOpenDomainPage={onOpenDomainPage}
            structure={structure}
            focused={Boolean(focusDomainId)}
          />
        ))}
      </div>
      <p className="mt-4 max-w-[820px] text-[12px] text-[#8b90a0]">{FOOTNOTE[metric]}</p>
    </div>
  );
}

function Kpi({ value, label, extra, warn, dot }: { value: string; label: string; extra?: ReactNode; warn?: boolean; dot?: boolean }) {
  return (
    <div className={cn("flex items-baseline gap-1.5 whitespace-nowrap text-[12.5px] text-[#64748b]", warn && "items-center")}>
      {dot ? <span className={cn("h-2 w-2 self-center rounded-full", warn && value !== "0" ? "bg-[#f43f5e]" : "bg-[#cbd5e1]")} /> : null}
      <b className={cn("text-[15px] font-bold tracking-[-0.01em]", warn && value !== "0" ? "text-[#be123c]" : "text-[#0f172a]")}>{value}</b> {label}
      {extra ? <> {extra}</> : null}
    </div>
  );
}

function Sep() {
  return <span className="mx-[18px] hidden h-[18px] w-px bg-[#e2e8f0] sm:block" aria-hidden />;
}

function Tabs<T extends string>({ label, value, options, onChange, testIdPrefix }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (id: T) => void; testIdPrefix?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#94a3b8]">{label}</span>
      <div className="flex flex-wrap gap-0.5 rounded-[9px] border border-[#e2e8f0] bg-[#f1f5f9] p-[3px]">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => onChange(option.id)}
            data-testid={testIdPrefix ? testIdPrefix + "-" + option.id : undefined}
            aria-pressed={value === option.id}
            className={cn(
              "h-[26px] rounded-md px-3 text-[12.5px]",
              value === option.id
                ? "bg-white font-semibold text-[#0f172a] shadow-[0_1px_2px_rgba(15,23,42,0.1),0_0_0_1px_rgba(91,76,230,0.18)]"
                : "font-medium text-[#475569] hover:text-[#0f172a]",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Adaptive grid: 1 cap → 1 col, 2 → 2, 3 → 3, 4+ → 4 on xl (2–3 on narrower screens). */
function blockGridClass(count: number): string {
  if (count <= 1) return "grid-cols-1";
  if (count === 2) return "grid-cols-1 sm:grid-cols-2";
  if (count === 3) return "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";
  return "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
}

function DomainBand({
  domain,
  metric,
  appNames,
  onOpen,
  onOpenDomain,
  onOpenDomainPage,
  structure,
  focused,
}: {
  domain: TreeNode;
  metric: HeatMetric;
  appNames: Map<string, string>;
  onOpen?: (id: string) => void;
  onOpenDomain?: (id: string) => void;
  onOpenDomainPage?: (id: string) => void;
  structure?: HeatStructureActions;
  focused: boolean;
}) {
  const real = domain.id !== "no-domain";
  const acts = activitiesOf(domain);
  const gapCount = acts.filter((a) => a.uniqueAppIds.length === 0).length;
  const tone = toneFor(domain, metric);
  const coveragePct = pct(domain);
  const bigValue = metric === "coverage" ? coveragePct + "%" : pillText(domain, metric);
  const bigLabel =
    metric === "coverage" ? "covered" : metric === "cost" ? "annual spend" : metric === "risk" ? "criticality" : metric === "fitness" ? "fitness" : metric === "redundancy" ? "overlap" : "";
  const barPct =
    metric === "coverage"
      ? coveragePct
      : metric === "cost"
        ? domain.cost ? 100 : 0
        : metric === "fitness"
          ? { none: 0, weak: 33, adequate: 66, strong: 100 }[domain.fitness]
          : metric === "risk"
            ? { none: 0, low: 100, med: 60, high: 30 }[domain.risk]
            : { gap: 0, none: 100, two: 55, many: 25 }[domain.redundancy];
  const barColor = { bad: "#fb7185", mid: "#fbbf24", good: "#34d399", best: "#10b981", none: "#64748b" }[tone];
  const count = domain.children.length;
  // Activity chips: 2 columns in wide blocks (1–2 capability domains), 1 column in narrower 3–4 capability blocks.
  const chipCols = count <= 2 ? 2 : 1;

  return (
    <section
      data-testid={"heat-domain-" + domain.id}
      className="group/domain grid grid-cols-1 overflow-hidden rounded-[14px] border border-[#e2e8f0] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] md:grid-cols-[188px_1fr]"
    >
      <div className={cn(
          "group relative flex flex-col border-b border-stone-200 bg-[#fafaf9] py-3.5 pl-[19px] pr-3.5 text-[#1c1917] md:min-h-[120px] md:border-b-0 md:border-r",
          // Option 3: 5px owl-amber left accent stripe (muted stone for the ungrouped band).
          "before:absolute before:inset-y-0 before:left-0 before:w-[5px] before:content-['']",
          real ? "before:bg-[linear-gradient(180deg,#b45309_0%,#d97706_100%)]" : "before:bg-[#a8a29e]",
        )}>
        <div className="flex items-start justify-between gap-1">
          <span className={cn("text-[9.5px] font-semibold uppercase tracking-[0.14em]", real ? "text-[#b45309]" : "text-[#78716c]")}>{real ? "Domain" : "Ungrouped"}</span>
          {structure && real ? (
            <StructureKebab
              testId={"structure-menu-domain-" + domain.id}
              ariaLabel={"Actions for " + domain.name}
              className="-mr-1.5 -mt-1.5"
              buttonClassName="text-stone-400 hover:bg-stone-200/60 hover:text-stone-700 hover:shadow-none"
              items={[
                { label: "Rename", icon: <Pencil size={14} />, hidden: !structure.canEdit, onClick: () => structure.setRenamingId(domain.id) },
                { label: "Add capability", icon: <Plus size={14} />, hidden: !structure.canCreate, onClick: () => structure.addCapability(domain.id) },
                { label: "Delete domain…", icon: <Trash2 size={14} />, variant: "danger", hidden: !structure.canDelete, onClick: () => structure.openDelete({ id: domain.id, kind: "domain", name: domain.name }) },
              ]}
            />
          ) : null}
        </div>
        {structure && structure.renamingId === domain.id ? (
          <div className="mt-1 rounded-md bg-white px-1.5 py-0.5 text-[#1c2230]">
            <InlineRename
              value={domain.name}
              editing
              ariaLabel="Domain name"
              className="text-[13.5px]"
              onClose={() => structure.setRenamingId(null)}
              onSave={(name) => structure.rename(domain.id, name)}
            />
          </div>
        ) : (
          <button
            type="button"
            data-testid={"heat-domain-name-" + domain.id}
            className="mt-1 text-left text-[14px] font-bold leading-[1.25] tracking-[-0.005em] text-[#1c1917] hover:text-[#b45309] hover:underline disabled:no-underline disabled:cursor-default disabled:hover:text-[#1c1917]"
            disabled={!real}
            onClick={() => real && (onOpenDomainPage ?? onOpenDomain)?.(domain.id)}
          >
            {domain.name}
          </button>
        )}
        <div className="mt-[5px] text-[11px] leading-[1.45] text-[#78716c]">
          <button
            type="button"
            data-testid={"heat-domain-count-" + domain.id}
            className="block text-left hover:text-[#1c1917] disabled:cursor-default disabled:hover:text-[#78716c]"
            disabled={!real}
            onClick={() => real && onOpenDomain?.(domain.id)}
          >
            {count} {count === 1 ? "capability" : "capabilities"}
          </button>
          <span className="block">{plural(acts.length, "activity", "activities")}</span>
          {gapCount > 0 ? <span className="block">{plural(gapCount, "gap")}</span> : null}
        </div>
        <div className="mt-auto flex items-end justify-between gap-2 pt-2.5 md:block">
          <div>
            <div className="flex items-baseline">
              <b className="text-[22px] font-bold leading-none tracking-[-0.02em] text-[#0f172a]" data-testid={"heat-domain-metric-" + domain.id}>{bigValue}</b>
              <span className="ml-1 text-[10.5px] text-[#78716c]">{bigLabel}</span>
            </div>
            <div className="mt-1.5 h-[5px] w-full min-w-[80px] overflow-hidden rounded-[3px] bg-[#e7e5e4]">
              <span className="block h-full rounded-[3px]" style={{ width: Math.max(0, Math.min(100, barPct)) + "%", background: barColor }} />
            </div>
          </div>
          {structure?.canCreate && real ? (
            <button
              type="button"
              data-testid={"heat-add-capability-" + domain.id}
              className="mt-2.5 inline-flex items-center rounded-full border border-stone-300 bg-white px-[9px] py-0.5 text-[10.5px] font-semibold leading-[16px] text-stone-700 shadow-[0_1px_1px_rgba(28,25,23,0.04)] hover:border-stone-400 hover:bg-stone-50"
              onClick={(event) => {
                event.stopPropagation();
                structure.addCapability(domain.id);
              }}
            >
              + Capability
            </button>
          ) : null}
        </div>
      </div>
      <div className={cn("grid gap-2 p-2", blockGridClass(count))} data-testid={"heat-domain-blocks-" + domain.id}>
        {count === 0 ? (
          <p className="self-center px-2 py-4 text-[12.5px] text-[#94a3b8]">No capabilities in this domain yet.</p>
        ) : null}
        {domain.children.map((node) => (
          <Block
            key={node.id}
            node={node}
            metric={metric}
            appNames={appNames}
            onOpen={onOpen}
            focused={focused && node.domainId === domain.id}
            chipCols={chipCols}
            structure={structure}
          />
        ))}
      </div>
    </section>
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

/** Names of the apps linked directly to this capability or activity (not the rolled-up apps of its activities). */
function directAppNames(node: TreeNode, appNames: Map<string, string>): string[] {
  return node.appIds
    .map((id) => appNames.get(id))
    .filter((name): name is string => Boolean(name))
    .sort((a, b) => a.localeCompare(b));
}

const APP_LINE_LIMIT = 3;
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
      className="mt-0.5 flex flex-wrap items-center gap-1"
      data-testid="heat-app-line"
      onClick={(event) => event.stopPropagation()}
    >
      {shown.map((app) => (
        <span
          key={app}
          data-testid="heat-app-chip"
          className="inline-flex h-[17px] max-w-full items-center truncate rounded-full bg-[#ede9fe] px-1.5 text-[10.5px] font-medium leading-none text-[#3f35b5]"
        >
          {app}
        </span>
      ))}
      {hidden > 0 ? (
        <>
          <button
            ref={moreRef}
            type="button"
            aria-expanded={open}
            aria-haspopup="dialog"
            data-testid="heat-app-more"
            className={cn(
              "rounded-[3px] text-[10.5px] font-medium leading-[17px] underline decoration-dotted underline-offset-2",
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



function Block({
  node,
  metric,
  appNames,
  onOpen,
  focused,
  chipCols,
  structure,
}: {
  node: TreeNode;
  metric: HeatMetric;
  appNames: Map<string, string>;
  onOpen?: (id: string) => void;
  focused?: boolean;
  chipCols: 1 | 2;
  structure?: HeatStructureActions;
}) {
  const addingHere = structure?.draft?.kind === "activity" && structure.draft.parentId === node.id;
  const tone = toneFor(node, metric);
  const t = TONE[tone];
  const fill = toneSurface(node, metric);
  const dark = false;
  const apps = node.uniqueAppIds.length;
  const acts = node.children;
  const covered = acts.filter((a) => a.uniqueAppIds.length > 0).length;
  const status =
    metric === "coverage"
      ? acts.length
        ? statusWord(node, metric) + " · " + covered + "/" + acts.length + " activities"
        : statusWord(node, metric) + " · no activities"
      : statusWord(node, metric) + " · " + plural(acts.length, "activity", "activities");
  const direct = directAppNames(node, appNames);
  return (
    <div
      id={"heat-node-" + node.id}
      data-testid={"heat-capability-" + node.id}
      data-tone={tone}
      className={cn("group relative flex min-h-[88px] flex-col rounded-[10px] border-[1.5px] px-[9px] pb-[9px] pt-2 text-left", focused && "ring-2 ring-[#5b4ce6] ring-offset-2")}
      style={{ background: fill.surface, borderColor: fill.border }}
      onClick={() => onOpen?.(node.id)}
    >
      <div className={cn("flex items-start gap-1.5", structure && "pr-6")}>
        {structure && structure.renamingId === node.id ? (
          <div className="min-w-0 flex-1 rounded-md bg-white px-1" onClick={(event) => event.stopPropagation()}>
            <InlineRename
              value={node.name}
              editing
              ariaLabel="Capability name"
              className="text-[12.5px]"
              onClose={() => structure.setRenamingId(null)}
              onSave={(name) => structure.rename(node.id, name)}
            />
          </div>
        ) : (
          <button
            type="button"
            data-testid={"heat-capability-name-" + node.id}
            className="min-w-0 flex-1 text-left text-[12.5px] font-bold leading-[1.25] tracking-[-0.005em] hover:underline"
            style={{ color: t.title }}
            onClick={(event) => {
              event.stopPropagation();
              onOpen?.(node.id);
            }}
          >
            {node.name}
          </button>
        )}
        <span
          data-testid={"heat-capability-pill-" + node.id}
          className="flex-none rounded-md border bg-white px-1.5 text-[11px] font-bold leading-[16px]"
          style={{ color: t.accent, borderColor: t.border }}
        >
          {pillText(node, metric)}
        </span>
      </div>
      <div className="mt-[3px] flex items-center gap-1.5 text-[10.5px] font-semibold" style={{ color: t.accent }}>
        <span className="min-w-0 truncate" data-testid={"heat-capability-status-" + node.id}>{status}</span>
        <span
          className="ml-auto flex-none rounded-[5px] border border-[rgba(15,23,42,0.08)] bg-white/80 px-[5px] text-[10px] font-semibold leading-[15px] text-[#475569]"
          data-testid={"heat-capability-apps-" + node.id}
        >
          {apps} {apps === 1 ? "app" : "apps"}
        </span>
      </div>
      {direct.length ? <AppLine owner={node.name} apps={direct} dark={dark} /> : null}
      {acts.length > 0 || addingHere ? (
        <ul
          className={cn("mt-[7px] grid gap-1", chipCols === 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1")}
          data-testid={"heat-activities-" + node.id}
        >
          {node.children.map((child) => (
            <ActivityChip key={child.id} child={child} metric={metric} appNames={appNames} onOpen={onOpen} />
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
          data-testid={"heat-add-activity-" + node.id}
          className="mt-auto self-start pt-1.5 text-[11px] font-medium text-[#64748b]/80 hover:text-[#5b4ce6] hover:underline"
          onClick={(event) => {
            event.stopPropagation();
            structure.addActivity(node.id, node.domainId);
          }}
        >
          + Activity
        </button>
      ) : null}
      {structure ? (
        <div className="absolute right-1 top-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100" onClick={(event) => event.stopPropagation()}>
          <StructureKebab
            testId={"structure-menu-capability-" + node.id}
            ariaLabel={"Actions for " + node.name}
            buttonClassName="h-[22px] w-[22px] bg-white/70"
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

/** White activity micro-chip: status dot, clickable name, linked app names underneath (nothing when unlinked). */
function ActivityChip({ child, metric, appNames, onOpen }: { child: TreeNode; metric: HeatMetric; appNames: Map<string, string>; onOpen?: (id: string) => void }) {
  const covered = child.uniqueAppIds.length > 0;
  const tone = metric === "coverage" ? (covered ? "best" : "bad") : toneFor(child, metric);
  const dotColor = { bad: "#f43f5e", mid: "#f59e0b", good: "#10b981", best: "#10b981", none: "#94a3b8" }[tone];
  const hollow = metric === "coverage" ? !covered : tone === "bad" && metric !== "cost";
  const gapText = metric === "coverage" && !covered;
  const apps = directAppNames(child, appNames);
  const lensNote = metric === "coverage" ? "" : activityMeta(child, metric);
  return (
    <li
      data-testid={"heat-activity-" + child.id}
      className={cn(
        "flex min-h-[22px] items-start gap-[5px] rounded-md border px-1.5 py-[3px] text-[10.8px] font-medium leading-[1.25]",
        gapText ? "border-white/90 bg-white/60 text-[#881337]" : "border-white/90 bg-white/[0.78] text-[#1e293b]",
      )}
      onClick={(event) => event.stopPropagation()}
      title={lensNote && lensNote !== "No app" ? lensNote : undefined}
    >
      <span
        aria-hidden
        className="mt-[3.5px] h-[7px] w-[7px] flex-none rounded-full"
        style={hollow ? { background: "#fff", border: "1.6px solid " + dotColor } : { background: dotColor }}
      />
      <span className="flex min-w-0 flex-col">
        {/* An activity name opens its detail page (for editors and viewers); rename it there. */}
        <button
          type="button"
          data-testid={"heat-activity-name-" + child.id}
          className="break-words text-left hover:underline"
          onClick={(event) => {
            event.stopPropagation();
            onOpen?.(child.id);
          }}
        >
          {child.name}
        </button>
        {apps.length ? (
          <span className="mt-px text-[9.5px] font-semibold leading-[1.2] text-[#64748b]" data-testid={"heat-activity-apps-" + child.id}>
            {apps.slice(0, 2).join(", ")}{apps.length > 2 ? " +" + (apps.length - 2) : ""}
          </span>
        ) : null}
        {metric !== "coverage" && lensNote && lensNote !== "No app" && lensNote !== "—" ? (
          <span className="sr-only" data-testid={"heat-activity-metric-" + child.id}>{lensNote}</span>
        ) : null}
      </span>
    </li>
  );
}
