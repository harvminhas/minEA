/**
 * Live figures for the Ask home page: the slim pulse bar and the Favorite bento cards.
 * Every number reuses the function behind the screen it opens (catalogStats, viewsHub, reportStat,
 * capabilityCoverage, vendorRollup, singlePoints, aiLandscape) so home always agrees with Views and Reports.
 */
import type { MinEAObject, Relationship } from "@minea/types";
import { catalogStats, moneyLabel, vendorRollup, type CatalogRow } from "@/lib/model-catalog";
import { supportCounts, type HomeEdge } from "@/lib/reports/home";
import { reportHref, reportStat, reportStatsContext, type ReportStatsContext } from "@/lib/reports/report-stats";
import { capabilityCoverage } from "@/lib/reports/capability-coverage";
import { viewsHub, type HubCard } from "@/lib/views-hub/hub";
import { HOSTING_BUCKETS } from "@/lib/views-hub/hosting-split";
import { hubCardHref } from "@/lib/views-hub/routes";
import { aiLandscape } from "@/lib/ai/landscape";
import { countLabel } from "@/lib/labels";
import { homeFavoriteEntry, homeFavoriteKey, type HomeFavoriteKind, type HomeFavoriteRef } from "@/lib/home-favorites";

export type HomePulse = {
  spend: number;
  renewals: { count: number; spend: number };
  outOfSupport: number;
  unowned: number;
  completeness: number;
  missing: number;
};

export function homePulse(rows: CatalogRow[], today = new Date()): HomePulse {
  const stats = catalogStats(rows);
  return {
    spend: stats.spend,
    renewals: { count: stats.renewals.length, spend: stats.renewalSpend },
    outOfSupport: supportCounts(rows, today).out,
    unowned: stats.noOwner.length,
    completeness: stats.completeness,
    missing: stats.missing,
  };
}

export type CoverageSegment = "covered" | "partial" | "gap";

export type FavoriteVisual =
  | { type: "coverage"; covered: number; total: number; segments: CoverageSegment[] | null; pct: number; gaps: number }
  | { type: "bars"; rows: { label: string; value: number; display: string }[] }
  | { type: "chips"; items: string[]; more: number }
  | { type: "badges"; items: { text: string; tone: "red" | "amber" | "neutral" | "green" }[] }
  | { type: "list"; rows: { name: string; tag: string }[] }
  | { type: "split"; parts: { label: string; n: number; color: string }[] };

export type FavoriteCardData = {
  key: string;
  kind: HomeFavoriteKind;
  id: string;
  title: string;
  href: string;
  metric: string;
  /** Small text right after the big metric (e.g. "/ 24 capabilities covered"). */
  unit?: string;
  detail?: string;
  alert?: boolean;
  visual?: FavoriteVisual;
};

export type HomeFavoritesInput = {
  rows: CatalogRow[];
  edges: HomeEdge[];
  objects: readonly MinEAObject[];
  /** Contract-applied objects (the Views hub reads these). */
  effective?: readonly MinEAObject[];
  relationships: readonly Relationship[];
  today?: Date;
};

export type HomeFavoritesContext = {
  input: HomeFavoritesInput;
  hub: HubCard[];
  reports: ReportStatsContext;
};

export function homeFavoritesContext(input: HomeFavoritesInput): HomeFavoritesContext {
  const ai = aiLandscape({ objects: input.objects, relationships: input.relationships });
  return {
    input,
    hub: viewsHub({ rows: input.rows, edges: input.edges, objects: input.effective ?? input.objects, relationships: input.relationships }),
    reports: reportStatsContext({ rows: input.rows, edges: input.edges, objects: input.objects, relationships: input.relationships, today: input.today, ai }),
  };
}

const VIEW_TO_HUB: Record<string, HubCard["id"]> = {
  capmap: "capmap",
  ai: "ai",
  spof: "spof",
  owners: "owners",
  hosting: "hosting",
  impact: "impact",
  renewals: "renewals",
  licences: "licences",
  overlaps: "overlaps",
};

/** Where a favorite opens. Views follow the hub card (which may point at Model when empty). */
export function homeFavoriteHref(basePath: string, ref: HomeFavoriteRef, hub: HubCard[] = []): string {
  if (ref.kind === "report") return reportHref(basePath, ref.id);
  const card = hub.find((item) => item.id === VIEW_TO_HUB[ref.id]);
  if (card) return hubCardHref(basePath, card.open, false);
  if (ref.id === "capmap") return basePath + "/views/capability-map";
  if (ref.id === "impact") return basePath + "/views/impact";
  return basePath + "/views";
}

function coverageVisual(ctx: HomeFavoritesContext): { metric: string; unit?: string; detail?: string; visual?: FavoriteVisual } {
  const { objects, relationships, rows } = ctx.input;
  const coverage = capabilityCoverage(objects, relationships, rows);
  if (coverage.empty || coverage.total === 0) {
    return { metric: "No map yet", detail: "Add what the business does to see how well your apps support it." };
  }
  const caps = coverage.domains.flatMap((domain) => domain.caps);
  const segments: CoverageSegment[] | null =
    coverage.total <= 30 && caps.length === coverage.total
      ? caps
          .map((cap): CoverageSegment => (cap.coverage === "covered" || cap.coverage === "mostly" ? "covered" : cap.coverage === "partial" ? "partial" : "gap"))
          .sort((a, b) => ["covered", "partial", "gap"].indexOf(a) - ["covered", "partial", "gap"].indexOf(b))
      : null;
  const pct = Math.round((coverage.covered / coverage.total) * 100);
  return {
    metric: String(coverage.covered),
    unit: "/ " + coverage.total + " capabilities covered",
    visual: { type: "coverage", covered: coverage.covered, total: coverage.total, segments, pct, gaps: coverage.noSystem.length },
  };
}

function spendVisual(ctx: HomeFavoritesContext): { metric: string; unit?: string; detail?: string; visual?: FavoriteVisual } {
  const stats = catalogStats(ctx.input.rows);
  if (!(stats.spend > 0)) return { metric: "No costs tracked yet", detail: "Add annual costs on your apps to see where the money goes." };
  const top = vendorRollup(ctx.input.rows)
    .filter((vendor) => vendor.annual > 0)
    .slice(0, 3)
    .map((vendor) => ({ label: vendor.vendor, value: vendor.annual, display: moneyLabel(vendor.annual) }));
  return {
    metric: moneyLabel(stats.spend),
    unit: "/ yr · " + countLabel(stats.vendorCount, "vendor", "vendors"),
    visual: top.length ? { type: "bars", rows: top } : undefined,
    detail: top.length ? undefined : "No spend linked to a vendor yet.",
  };
}

function spofVisual(ctx: HomeFavoritesContext): { metric: string; unit?: string; detail?: string; alert?: boolean; visual?: FavoriteVisual } {
  const spof = ctx.reports.spof;
  const hosts = ctx.input.rows.filter((row) => row.kind === "platform" || row.kind === "runtime").length;
  if (!hosts) return { metric: "—", detail: "Add your servers and platforms and link apps to them to find these." };
  if (!spof.length) return { metric: "0", unit: "shared hosts with 3+ dependents", detail: "Nothing has 3 or more things running on it." };
  return {
    metric: String(spof.length),
    unit: spof.length === 1 ? "shared host with 3+ dependents" : "shared hosts with 3+ dependents",
    visual: { type: "chips", items: spof.slice(0, 4).map((host) => host.name), more: Math.max(0, spof.length - 4) },
  };
}

function aiVisual(ctx: HomeFavoritesContext): { metric: string; unit?: string; detail?: string; visual?: FavoriteVisual } {
  const ai = ctx.reports.ai;
  const running = ai.agents.filter((agent) => agent.active).length;
  if (!ai.places && !ai.agents.length) return { metric: "0", unit: "places AI touches the business", detail: "No AI agents or AI features recorded yet." };
  const items: { text: string; tone: "red" | "amber" | "neutral" | "green" }[] = [];
  if (ai.highFlags > 0) items.push({ text: countLabel(ai.highFlags, "high flag", "high flags"), tone: "red" });
  else if (ai.flags.length > 0) items.push({ text: countLabel(ai.flags.length, "flag", "flags"), tone: "amber" });
  else items.push({ text: "No risk flags", tone: "green" });
  items.push({ text: countLabel(running, "agent running", "agents running"), tone: "neutral" });
  return { metric: String(ai.places), unit: ai.places === 1 ? "place AI touches the business" : "places AI touches the business", visual: { type: "badges", items } };
}

function renewalsVisual(ctx: HomeFavoritesContext): { metric: string; unit?: string; detail?: string; visual?: FavoriteVisual } {
  const card = ctx.hub.find((item) => item.id === "renewals");
  const stat = reportStat("renewals", ctx.reports);
  const rows = card && card.id === "renewals" ? card.preview : [];
  const count = catalogStats(ctx.input.rows).renewals.length;
  if (!count) return { metric: stat.value, detail: stat.detail === "Add" ? "Add renewal dates on your apps to see what's coming up." : stat.detail };
  return {
    metric: String(count),
    unit: stat.detail,
    visual: rows.length ? { type: "list", rows: rows.map((row) => ({ name: row.name, tag: [row.date, row.cost && row.cost !== "—" ? row.cost : ""].filter(Boolean).join(" · ") })) } : undefined,
  };
}

function ownersVisual(ctx: HomeFavoritesContext): { metric: string; unit?: string; detail?: string; visual?: FavoriteVisual } {
  const none = catalogStats(ctx.input.rows).noOwner;
  if (!ctx.input.rows.length) return { metric: "—", detail: "Add your apps first; then name who is accountable for each." };
  if (!none.length) return { metric: "0", unit: "with no owner", detail: "Every record has an owner." };
  return { metric: String(none.length), unit: "with no owner", visual: { type: "chips", items: none.slice(0, 4).map((row) => row.name), more: Math.max(0, none.length - 4) } };
}

function hubGeneric(card: HubCard): { metric: string; unit?: string; detail?: string; alert?: boolean; visual?: FavoriteVisual } {
  const base = { metric: card.big, unit: card.unit, detail: card.line, alert: card.tone === "red" };
  switch (card.id) {
    case "hosting": {
      const p = card.preview;
      const parts = HOSTING_BUCKETS.filter((bucket) => bucket.id !== "ownCloud" || p.ownCloud > 0).map((bucket) => ({
        label: bucket.id === "cloud" ? "Cloud" : bucket.id === "desktop" ? "Computers" : bucket.short,
        n: p[bucket.id],
        color: bucket.color,
      }));
      return parts.some((part) => part.n > 0) ? { ...base, detail: undefined, visual: { type: "split", parts } } : base;
    }
    case "impact":
      return card.preview && card.preview.dependents.length
        ? { metric: card.preview.source, unit: "→ " + countLabel(card.preview.dependents.length, "thing depends on it", "things depend on it"), visual: { type: "chips", items: card.preview.dependents, more: 0 } }
        : base;
    case "licences":
      return card.preview.length ? { ...base, detail: undefined, visual: { type: "list", rows: card.preview.map((row) => ({ name: row.name, tag: [row.idle + " idle", row.wasted].filter(Boolean).join(" · ") })) } } : base;
    case "overlaps":
      return card.preview.length ? { ...base, detail: undefined, visual: { type: "list", rows: card.preview.map((row) => ({ name: row.name, tag: row.tools.join(" · ") })) } } : base;
    case "ai": {
      const flags = card.preview.flags.filter((flag) => flag.count > 0);
      return flags.length
        ? { ...base, detail: undefined, visual: { type: "badges", items: flags.slice(0, 4).map((flag) => ({ text: flag.title + " · " + flag.count, tone: flag.high ? ("red" as const) : ("amber" as const) })) } }
        : base;
    }
    default:
      return base;
  }
}

/** One Favorite card, from real workspace data. Never blank: unknown/empty cases fall back to the report or hub copy. */
export function homeFavoriteCard(basePath: string, ref: HomeFavoriteRef, ctx: HomeFavoritesContext): FavoriteCardData | null {
  const entry = homeFavoriteEntry(ref);
  if (!entry) return null;
  const head = { key: homeFavoriteKey(ref), kind: entry.kind, id: entry.id, title: entry.title, href: homeFavoriteHref(basePath, ref, ctx.hub) };
  const key = head.key;
  if (key === "view:capmap" || key === "report:capability-coverage") return { ...head, ...coverageVisual(ctx) };
  if (key === "report:spend") return { ...head, ...spendVisual(ctx) };
  if (key === "view:spof" || key === "report:single-points") return { ...head, ...spofVisual(ctx) };
  if (key === "report:ai-landscape") return { ...head, ...aiVisual(ctx) };
  if (key === "view:renewals" || key === "report:renewals") return { ...head, ...renewalsVisual(ctx) };
  if (key === "view:owners" || key === "report:ownership-gaps") return { ...head, ...ownersVisual(ctx) };
  if (ref.kind === "view") {
    const card = ctx.hub.find((item) => item.id === VIEW_TO_HUB[ref.id]);
    if (card) return { ...head, ...hubGeneric(card) };
    return { ...head, metric: "Open", detail: entry.body };
  }
  if (key === "report:infrastructure-cost") {
    const cost = ctx.reports.cost;
    const bars = [
      { label: "Platforms", value: cost.platforms, display: moneyLabel(cost.platforms) },
      { label: "Servers & devices", value: cost.servers, display: moneyLabel(cost.servers) },
    ].filter((bar) => bar.value > 0);
    return { ...head, metric: moneyLabel(cost.total), unit: "/ yr", visual: bars.length ? { type: "bars", rows: bars } : undefined, detail: bars.length ? undefined : "No infrastructure costs tracked yet." };
  }
  if (key === "report:end-of-life") {
    const retiring = catalogStats(ctx.input.rows).endOfLife;
    return retiring.length
      ? { ...head, metric: String(retiring.length), unit: retiring.length === 1 ? "item retiring" : "items retiring", visual: { type: "chips", items: retiring.slice(0, 4).map((row) => row.name), more: Math.max(0, retiring.length - 4) } }
      : { ...head, metric: "0", unit: "items retiring", detail: "Nothing is being phased out." };
  }
  if (key === "report:hosting") {
    // Same split as the Views "Where things run" card and the /reports/hosting page.
    const hub = ctx.hub.find((item) => item.id === "hosting");
    if (hub) return { ...head, ...hubGeneric(hub) };
    const stat = reportStat("hosting", ctx.reports);
    return { ...head, metric: stat.value, detail: stat.detail };
  }
  const stat = reportStat(ref.id, ctx.reports);
  return { ...head, metric: stat.value, detail: stat.detail || entry.body, alert: stat.alert };
}
