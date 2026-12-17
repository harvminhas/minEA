import type { HubCard } from "@/lib/views-hub/hub";
import { modelPath, reportPath, viewsImpactPath, type ModelSection } from "@/lib/mvp-paths";
import { executiveMapPath } from "@/lib/capability-detail";

/** Query params the impact view reads; /views with any of them is an old impact link. */
export const IMPACT_PARAMS = ["tab", "sel", "ready", "demo"] as const;

export function legacyImpactRedirect(basePath: string, params: { get(name: string): string | null; toString(): string } | null): string | null {
  if (!params) return null;
  if (!IMPACT_PARAMS.some((name) => params.get(name) !== null)) return null;
  const query = params.toString();
  return `${basePath}/views/impact${query ? `?${query}` : ""}`;
}

/** Reports opened from a hub card carry ?from=views so they can link back to the hub. */
export const FROM_VIEWS = "from=views";

export function withFromViews(href: string): string {
  return `${href}${href.includes("?") ? "&" : "?"}${FROM_VIEWS}`;
}

export function cameFromViews(params: { get(name: string): string | null } | null): boolean {
  return params?.get("from") === "views";
}

/** Reports opened from the hub drop the Reports sidebar and read full width (capped). */
export function showReportsSidebar(pathname: string, params: { get(name: string): string | null } | null): boolean {
  return /\/reports(\/|$)/.test(pathname) && !cameFromViews(params);
}

export type ViewsPillId = "capability-map" | "impact" | "ai-landscape" | "single-points" | "hosting" | "all";

/** The Views pill bar under "← Back to Views": the main views, one click apart. */
export function viewsPills(basePath: string): { id: ViewsPillId; label: string; href: string }[] {
  return [
    { id: "capability-map", label: "Capability map", href: `${basePath}/views/capability-map` },
    { id: "impact", label: "Impact analysis", href: `${basePath}/views/impact` },
    { id: "ai-landscape", label: "AI landscape", href: withFromViews(`${basePath}/reports/ai-landscape`) },
    { id: "single-points", label: "Single points of failure", href: withFromViews(`${basePath}/reports/single-points`) },
    { id: "hosting", label: "Where things run", href: withFromViews(`${basePath}/reports/hosting`) },
    { id: "all", label: "All views", href: `${basePath}/views` },
  ];
}

export function activeViewsPill(pathname: string): ViewsPillId | null {
  if (/\/views\/capability-map\/?$/.test(pathname)) return "capability-map";
  if (/\/views\/impact\/?$/.test(pathname)) return "impact";
  const report = /\/reports\/(ai-landscape|single-points|hosting)\/?$/.exec(pathname);
  if (report) return report[1] as ViewsPillId;
  if (/\/views\/?$/.test(pathname)) return "all";
  return null;
}

/** Where a Views hub card opens. From the hub, reports carry ?from=views; from home they open normally. */
export function hubCardHref(basePath: string, open: HubCard["open"], fromViews = true): string {
  if (open.kind === "report") return fromViews ? withFromViews(reportPath(basePath, open.reportId)) : reportPath(basePath, open.reportId);
  if (open.kind === "model") return modelPath(basePath, open.section as ModelSection);
  if (open.kind === "capmap") return executiveMapPath(basePath);
  return viewsImpactPath(basePath, open.sel);
}
