/** Pure helpers for the read-only system tech debt rollup on capabilities, activities and domains. */
import type { ObjectTechDebtSummary, ObjectTechDebtSystem, ProductTechDebtItem, TechDebtHostKind } from "@minea/types";

export type RollupLevel = "capability" | "activity" | "domain";

const SEVERITIES = ["critical", "high", "medium", "low"] as const;

export function rollupLevelNoun(level: RollupLevel): string {
  return level === "domain" ? "domain" : level === "activity" ? "activity" : "capability";
}

/** Supporting systems first, then the platforms / servers they run on (the API already orders by name). */
export function orderedSystems(summary: ObjectTechDebtSummary | undefined): ObjectTechDebtSystem[] {
  const systems = summary?.systems ?? [];
  return [...systems.filter((s) => s.role === "supporting"), ...systems.filter((s) => s.role !== "supporting")];
}

export function severityCounts(items: readonly ProductTechDebtItem[]): { severity: (typeof SEVERITIES)[number]; count: number }[] {
  return SEVERITIES.map((severity) => ({ severity, count: items.filter((item) => (item.severity || "medium") === severity).length })).filter(
    (entry) => entry.count > 0,
  );
}

export function topDebtItem(items: readonly ProductTechDebtItem[]): ProductTechDebtItem | null {
  let best: ProductTechDebtItem | null = null;
  for (const item of items) {
    if (!best || SEVERITIES.indexOf((item.severity || "medium") as never) < SEVERITIES.indexOf((best.severity || "medium") as never)) best = item;
  }
  return best;
}

/** Names of the systems that carry open debt, for the Overview card. */
export function systemsWithDebt(summary: ObjectTechDebtSummary | undefined): string[] {
  return orderedSystems(summary).filter((s) => s.items.length > 0).map((s) => s.name);
}

/** Section label used on "Open … →" / "+ Add on …": "application", "platform", "server". */
export function systemNoun(kind: string): string {
  if (kind === "cloud_service") return "platform";
  if (kind === "model") return "server";
  return "application";
}

export function asHostKind(kind: string): TechDebtHostKind {
  return kind as TechDebtHostKind;
}

export function legacyBannerText(count: number, level: RollupLevel): string {
  const noun = rollupLevelNoun(level);
  return `${count === 1 ? "1 item was" : `${count} items were`} logged directly on this ${noun} before tech debt moved to systems.`;
}
