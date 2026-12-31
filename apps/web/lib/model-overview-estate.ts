/** Estate snapshot, cost breakdown, completeness and model guidance for the redesigned Model > Overview. */

import { moneyLabel, type CatalogRow } from "@/lib/model-catalog";
import { buildAgentViewModels } from "@/lib/ai/agents-page";
import { groupBlueprintFamilies } from "@/lib/reference-architectures/versioning";
import { overviewCapabilityEmpty, overviewCostByDomain } from "@/lib/model-overview";
import { l2Capabilities } from "@/lib/capability-assessment";
import type { MinEAObject, Relationship } from "@minea/types";

export type EstateSnapshot = {
  applications: number;
  activeApplications: number;
  unownedApplications: number;
  agents: number;
  shadowAgents: number;
  capabilities: number;
  capabilitiesEmpty: boolean;
  blueprintFamilies: number;
  approvedBlueprints: number;
  driftedAgents: number;
  annualCost: number;
  annualCostLabel: string;
  pricedApplications: number;
  uncostedApplications: number;
  mappedApplications: number;
  alignedAgents: number;
};

const INACTIVE = new Set(["retiring", "deprecated", "end_of_life", "retired", "planned"]);

function isActiveApp(row: CatalogRow): boolean {
  const props = (row.object.properties ?? {}) as Record<string, unknown>;
  const propLifecycle = typeof props.lifecycle === "string" ? props.lifecycle : "";
  const lifecycle = (propLifecycle || row.lifecycle || "").toLowerCase();
  return !INACTIVE.has(lifecycle);
}

/** Agents linked to a blueprint whose slots drifted / are off pattern, or that have a newer approved version. */
function agentBlueprintState(objects: readonly MinEAObject[], relationships: readonly Relationship[]) {
  const agents = buildAgentViewModels(objects as MinEAObject[], relationships as Relationship[]);
  let drifted = 0;
  let aligned = 0;
  for (const agent of agents) {
    if (!agent.blueprint) continue;
    const drift = agent.blueprint.driftStatus !== "aligned" || Boolean(agent.blueprint.newerApprovedVersion);
    if (drift) drifted += 1;
    else aligned += 1;
  }
  return { agents, drifted, aligned };
}

export function estateSnapshot(
  objects: readonly MinEAObject[],
  relationships: readonly Relationship[],
  rows: readonly CatalogRow[],
): EstateSnapshot {
  const appRows = rows.filter((row) => row.kind === "application");
  const appIds = new Set(objects.filter((o) => o.type === "application").map((o) => o.id));
  const cost = overviewCostByDomain(objects, relationships, rows);
  const { agents, drifted, aligned } = agentBlueprintState(objects, relationships);
  const families = groupBlueprintFamilies(objects);
  const mapped = new Set<string>();
  for (const rel of relationships) {
    if (rel.type !== "supported_by") continue;
    if (appIds.has(rel.to_object_id)) mapped.add(rel.to_object_id);
    if (appIds.has(rel.from_object_id)) mapped.add(rel.from_object_id);
  }
  return {
    applications: appIds.size,
    activeApplications: appRows.filter(isActiveApp).length,
    unownedApplications: appRows.filter((row) => row.missing.owner).length,
    agents: agents.length,
    shadowAgents: agents.filter((a) => a.isShadowOrUnreviewed).length,
    capabilities: l2Capabilities(objects).length,
    capabilitiesEmpty: overviewCapabilityEmpty(objects),
    blueprintFamilies: families.length,
    approvedBlueprints: families.filter((f) => f.latestApproved).length,
    driftedAgents: drifted,
    annualCost: cost.total,
    annualCostLabel: cost.total ? moneyLabel(cost.total) : "$0",
    pricedApplications: cost.appsWithCost,
    uncostedApplications: Math.max(0, appIds.size - cost.appsWithCost),
    mappedApplications: mapped.size,
    alignedAgents: aligned,
  };
}

const ACRONYMS = new Set(["crm", "erp", "hr", "pos", "bi", "it", "ai", "ehr", "hcm", "scm"]);

function categoryLabel(raw: string): string {
  return raw
    .replace(/_/g, " ")
    .split(/\s+/)
    .map((word) => (ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ");
}

export type CostBreakdownRow = { id: string; name: string; cost: number; costLabel: string };

/** By business domain when the capability map has domains; otherwise by application category, else top apps. */
export function estateCostBreakdown(
  objects: readonly MinEAObject[],
  relationships: readonly Relationship[],
  rows: readonly CatalogRow[],
): { rows: CostBreakdownRow[]; basis: "domain" | "category" | "application" } {
  const byDomain = overviewCostByDomain(objects, relationships, rows);
  const domains = byDomain.domains.filter((d) => d.cost > 0);
  if (domains.length > 0) {
    return {
      basis: "domain",
      rows: domains.map((d) => ({ id: d.id, name: d.name, cost: d.cost, costLabel: d.costLabel })),
    };
  }
  const priced = rows.filter((row) => row.kind === "application" && (row.annualCostNumber ?? 0) > 0);
  const byCategory = new Map<string, number>();
  for (const row of priced) {
    const props = (row.object.properties ?? {}) as Record<string, unknown>;
    const raw = typeof props.category === "string" ? props.category.trim() : "";
    const name = raw ? categoryLabel(raw) : "Uncategorised";
    byCategory.set(name, (byCategory.get(name) ?? 0) + (row.annualCostNumber ?? 0));
  }
  const categorised = [...byCategory.keys()].some((name) => name !== "Uncategorised");
  if (categorised) {
    const sorted = [...byCategory.entries()].sort((a, b) => b[1] - a[1]);
    const top = sorted.slice(0, 5);
    const rest = sorted.slice(5).reduce((sum, [, cost]) => sum + cost, 0);
    const out = top.map(([name, cost]) => ({ id: name, name, cost, costLabel: moneyLabel(cost) }));
    if (rest > 0) out.push({ id: "other", name: "Other", cost: rest, costLabel: moneyLabel(rest) });
    return { basis: "category", rows: out };
  }
  const top = [...priced].sort((a, b) => (b.annualCostNumber ?? 0) - (a.annualCostNumber ?? 0)).slice(0, 6);
  return {
    basis: "application",
    rows: top.map((row) => ({
      id: row.id,
      name: row.name,
      cost: row.annualCostNumber ?? 0,
      costLabel: moneyLabel(row.annualCostNumber ?? 0),
    })),
  };
}

export type CompletenessRow = { id: string; label: string; pct: number };

function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((100 * part) / whole) : 0;
}

export function estateCompleteness(s: EstateSnapshot): CompletenessRow[] {
  const linkedAgents = s.alignedAgents + s.driftedAgents;
  return [
    { id: "owners", label: "Applications with owners", pct: pct(s.applications - s.unownedApplications, s.applications) },
    { id: "costed", label: "Costed apps", pct: pct(s.pricedApplications, s.applications) },
    { id: "capabilities", label: "Capability mapping", pct: pct(s.mappedApplications, s.applications) },
    { id: "blueprints", label: "Reference architecture alignment", pct: pct(s.alignedAgents, linkedAgents || s.agents) },
  ];
}

export type GuidanceAction = "capability-interview" | "focus-context" | "link";

export type GuidanceItem = {
  id: string;
  title: string;
  detail: string;
  actionLabel: string;
  action: GuidanceAction;
  href?: string;
};

const plural = (n: number, one: string, many = one + "s") => (n === 1 ? one : many);

/** Deterministic, data-driven guidance: every count comes from the workspace; context only adds priority notes. */
export function modelGuidance(
  s: EstateSnapshot,
  context: { companyContext: string; companyWebsite: string },
  basePath: string,
): GuidanceItem[] {
  const items: GuidanceItem[] = [];
  const text = (context.companyContext || "").toLowerCase();

  if (s.capabilitiesEmpty && s.applications > 0) {
    items.push({
      id: "capability-map",
      title: "Generate a starting capability map",
      detail: `You have ${s.applications} ${plural(s.applications, "application")} but no capabilities yet. Draft domains and capabilities from your company context, then map apps.`,
      actionLabel: "Draft capability map →",
      action: "capability-interview",
    });
  }
  if (s.shadowAgents > 0) {
    items.push({
      id: "shadow-agents",
      title: `Review ${s.shadowAgents} shadow ${plural(s.shadowAgents, "AI agent")}`,
      detail: "Shadow or unreviewed agents need an owner and ARB review before they are relied on.",
      actionLabel: "Open AI Agents →",
      action: "link",
      href: `${basePath}/model/agents`,
    });
  }
  if (s.unownedApplications > 0) {
    items.push({
      id: "unowned-apps",
      title: `${s.unownedApplications} ${plural(s.unownedApplications, "application")} ${s.unownedApplications === 1 ? "has" : "have"} no owner`,
      detail: "Assigning owners improves accountability and renewal tracking.",
      actionLabel: "Assign owners →",
      action: "link",
      href: `${basePath}/model/applications`,
    });
  }
  if (s.driftedAgents > 0) {
    items.push({
      id: "drifted-agents",
      title: `${s.driftedAgents} ${plural(s.driftedAgents, "agent")} ${s.driftedAgents === 1 ? "needs" : "need"} reference architecture review`,
      detail: "These agents drifted from their reference architecture slots or have a newer approved reference architecture version.",
      actionLabel: "Open AI Agents →",
      action: "link",
      href: `${basePath}/model/agents`,
    });
  }
  if (s.uncostedApplications > 0) {
    items.push({
      id: "uncosted-apps",
      title: `${s.uncostedApplications} ${plural(s.uncostedApplications, "application")} missing annual cost`,
      detail: "Adding annual cost makes the run-cost totals and spend views complete.",
      actionLabel: "Review applications →",
      action: "link",
      href: `${basePath}/model/applications`,
    });
  }

  if (/consolidat|overlap|duplicat|rationali[sz]/.test(text)) {
    items.push({
      id: "context-consolidation",
      title: "Check for overlapping applications",
      detail: "Your company context mentions consolidation or overlap. Compare applications that serve the same capability to spot duplicates.",
      actionLabel: "Open Applications →",
      action: "link",
      href: `${basePath}/model/applications`,
    });
  }
  if (/\bcloud\b|migrat/.test(text)) {
    items.push({
      id: "context-cloud",
      title: "Review cloud and hosting choices",
      detail: "Your company context mentions cloud or migration. Review where applications and platforms are hosted.",
      actionLabel: "Open Platforms & cloud →",
      action: "link",
      href: `${basePath}/model/platforms`,
    });
  }
  if (/ai governance|govern.*\bai\b|\bai\b.*govern|responsible ai/.test(text) && s.agents > 0) {
    items.push({
      id: "context-ai-governance",
      title: "Tighten AI governance",
      detail: `Your company context mentions AI governance. Review ownership, review status and reference architecture alignment across your ${s.agents} AI ${plural(s.agents, "agent")}.`,
      actionLabel: "Open AI Agents →",
      action: "link",
      href: `${basePath}/model/agents`,
    });
  }

  if (!text.trim()) {
    items.push({
      id: "add-context",
      title: "Add company context",
      detail: "Describe what your business does, your architecture principles and priorities so guidance and AI suggestions fit your organisation.",
      actionLabel: "Add context →",
      action: "focus-context",
    });
  }
  return items;
}
