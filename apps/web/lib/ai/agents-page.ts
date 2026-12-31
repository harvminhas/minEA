import type { MinEAObject, Relationship } from "@minea/types";
import { annualCost } from "../cost/service";
import { readActsAs } from "./acts-as";
import { isCustomerOrFinancial, sensitiveKinds } from "./sensitive";
import {
  computeSlotMappingSummary,
  type BlueprintAlignmentSummary,
} from "../reference-architectures/slot-mapping";
import { readBlueprintVersionMeta } from "../reference-architectures/versioning";
import { isSystemArchitectureObject } from "../reference-architectures/system-layout";

export type AgentStatusKey = "live" | "pilot" | "shadow" | "retired";
export type AgentAutonomyKey = "assists" | "human_in_loop" | "autonomous";
export type AgentReviewKey = "not_reviewed" | "in_review" | "approved";
export type AgentLens = "security" | "governance" | "cost";
export type AgentGroupBy = "business_area" | "platform" | "blueprint";
export type AgentQuickFilter =
  | "all"
  | "shadow"
  | "unowned"
  | "writes"
  | "pii"
  | "drift";

export interface AgentAccessTarget {
  id: string;
  name: string;
  type: string;
  relationshipId: string;
  isPii: boolean;
  sensitivityLabel: string | null;
}

export interface AgentViewModel {
  object: MinEAObject;
  id: string;
  name: string;
  status: AgentStatusKey;
  statusLabel: string;
  owner: string;
  isUnowned: boolean;
  businessArea: string;
  platforms: { id: string; name: string }[];
  platformLabel: string;
  models: { id: string; name: string }[];
  modelLabel: string;
  reads: AgentAccessTarget[];
  writes: AgentAccessTarget[];
  writesData: boolean;
  touchesPii: boolean;
  autonomy: AgentAutonomyKey;
  autonomyLabel: string;
  actsAs: { type: string; name: string } | null;
  missingIdentity: boolean;
  personIdentity: boolean;
  reviewStatus: AgentReviewKey;
  reviewLabel: string;
  monthlyCost: number;
  annualCost: number;
  blueprint: BlueprintAlignmentSummary | null;
  isShadowOrUnreviewed: boolean;
  isHighRisk: boolean;
  isOffPatternOrDrift: boolean;
  governanceGaps: string[];
}

export interface AgentKpiSummary {
  activeAndPilot: number;
  liveCount: number;
  pilotCount: number;
  shadowCount: number;
  platformNames: string[];
  platformCount: number;
  highRiskCount: number;
  totalMonthlySpend: number;
  totalAnnualSpend: number;
  offPatternCount: number;
  unownedCount: number;
}

export interface AgentGroup {
  key: string;
  label: string;
  eyebrow: string;
  agents: AgentViewModel[];
  platformCount: number;
  monthlySpend: number;
  sprawlNote: string | null;
}

export const UNASSIGNED_DOMAIN = "Unassigned";

export const AGENT_STATUS_LABEL: Record<AgentStatusKey, string> = {
  live: "Live",
  pilot: "Pilot",
  shadow: "Shadow / Unreviewed",
  retired: "Retired",
};

export const AGENT_AUTONOMY_LABEL: Record<AgentAutonomyKey, string> = {
  assists: "Assists only",
  human_in_loop: "Human-in-the-loop",
  autonomous: "Runs autonomously",
};

export const AGENT_REVIEW_LABEL: Record<AgentReviewKey, string> = {
  not_reviewed: "Not reviewed",
  in_review: "In review",
  approved: "Approved",
};

export function resolveAgentStatus(obj: MinEAObject): AgentStatusKey {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const explicit = typeof props.agent_status === "string" ? props.agent_status.toLowerCase() : "";
  if (explicit === "live" || explicit === "pilot" || explicit === "shadow" || explicit === "retired") {
    return explicit;
  }
  const raw = (obj.status ?? "").toLowerCase();
  if (raw === "retired" || raw === "decommissioned") return "retired";
  if (raw === "under_evaluation" || raw === "pilot" || raw === "planned") return "pilot";
  if (raw === "shadow" || raw === "unreviewed" || raw === "draft") return "shadow";
  if (raw === "active" || raw === "live") {
    // "active" is the default record status, not a deliberate "Live" choice. Without an
    // explicit agent_status, only an approved review makes the agent count as Live.
    const rev = typeof props.review_status === "string" ? props.review_status.toLowerCase() : "";
    if (rev === "approved") return "live";
    return "shadow";
  }
  return "shadow";
}

export function resolveAgentAutonomy(obj: MinEAObject): AgentAutonomyKey {
  const raw = String((obj.properties ?? {}).autonomy ?? "").toLowerCase();
  if (raw === "autonomous" || raw === "runs_autonomously" || raw === "runs autonomously") return "autonomous";
  if (raw === "human_in_loop" || raw === "human-in-the-loop" || raw === "human_in_the_loop") return "human_in_loop";
  return "assists";
}

export function resolveAgentReviewStatus(obj: MinEAObject, status: AgentStatusKey): AgentReviewKey {
  const raw = String((obj.properties ?? {}).review_status ?? "").toLowerCase();
  if (raw === "approved" || raw === "in_review" || raw === "not_reviewed") return raw;
  // No review recorded: the agent has not been reviewed, whatever its status.
  return "not_reviewed";
}

function resolveAgentMonthlyCost(obj: MinEAObject): { monthly: number; annual: number } {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const rawMonthly = props.monthly_cost;
  if (typeof rawMonthly === "number" && Number.isFinite(rawMonthly) && rawMonthly > 0) {
    return { monthly: Math.round(rawMonthly), annual: Math.round(rawMonthly * 12) };
  }
  const ann = annualCost(props).run ?? 0;
  if (ann > 0) {
    return { monthly: Math.round(ann / 12), annual: Math.round(ann) };
  }
  return { monthly: 0, annual: 0 };
}

function targetSensitivity(obj: MinEAObject): { isPii: boolean; label: string | null } {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const cls = typeof props.classification === "string" ? props.classification.toLowerCase() : "";
  const piiFlag = props.contains_pii === true || props.pii === true || cls === "pii" || cls === "restricted" || cls === "confidential";
  const kinds = sensitiveKinds(obj);
  const sensitive = piiFlag || isCustomerOrFinancial(obj) || kinds.size > 0;
  if (!sensitive) return { isPii: false, label: null };
  if (props.contains_pii === true || props.pii === true || cls === "pii" || kinds.has("customer") || kinds.has("health")) {
    return { isPii: true, label: "PII" };
  }
  if (cls === "confidential" || cls === "restricted") {
    return { isPii: true, label: "Confidential" };
  }
  return { isPii: true, label: "Sensitive" };
}

/** True when the workspace has at least one approved blueprint version to compare agents against. */
export function workspaceHasApprovedBlueprint(objects: readonly MinEAObject[]): boolean {
  return objects.some(
    (o) => o.type === "reference_architecture" && !isSystemArchitectureObject(o) && readBlueprintVersionMeta(o).lifecycleStatus === "approved",
  );
}

export function buildAgentViewModels(
  objects: readonly MinEAObject[],
  relationships: readonly Relationship[]
): AgentViewModel[] {
  const byId = new Map(objects.map((o) => [o.id, o]));
  // Without an approved blueprint there is nothing to drift from.
  const hasApprovedBlueprint = workspaceHasApprovedBlueprint(objects);

  return objects
    .filter((o) => o.type === "agent")
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((obj) => {
      const props = (obj.properties ?? {}) as Record<string, unknown>;
      const status = resolveAgentStatus(obj);
      const autonomy = resolveAgentAutonomy(obj);
      const reviewStatus = resolveAgentReviewStatus(obj, status);
      const ownerRaw = obj.owner_team_name || obj.point_of_contact_name || obj.owner || "";
      const owner = typeof ownerRaw === "string" ? ownerRaw.trim() : "";
      const isUnowned = !owner;

      const outbound = relationships.filter((r) => r.from_object_id === obj.id);

      // Business domain, resolved in order:
      // 1. properties.domain_id -> business_domain name (renaming a domain updates agents)
      // 2. linked capability's domain (or capability name when it has no domain) via supports
      // 3. legacy free-text properties.business_area
      // 4. "Unassigned"
      const domainId = typeof props.domain_id === "string" ? props.domain_id : "";
      const domainObj = domainId ? byId.get(domainId) : undefined;
      const directDomain =
        domainObj && domainObj.type === "business_domain" ? domainObj.name.trim() : "";
      const capRel = outbound.find((r) => r.type === "supports");
      const capObj = capRel ? byId.get(capRel.to_object_id) : undefined;
      let capDomain = "";
      if (capObj) {
        const capDomainId =
          typeof capObj.properties?.domain_id === "string" ? (capObj.properties.domain_id as string) : "";
        const capDomainObj = capDomainId ? byId.get(capDomainId) : undefined;
        capDomain =
          capDomainObj && capDomainObj.type === "business_domain"
            ? capDomainObj.name.trim()
            : capObj.name?.trim() || "";
      }
      const explicitArea = typeof props.business_area === "string" ? props.business_area.trim() : "";
      const businessArea = directDomain || capDomain || explicitArea || UNASSIGNED_DOMAIN;

      // Platforms (built_on)
      const platforms = outbound
        .filter((r) => r.type === "built_on")
        .map((r) => byId.get(r.to_object_id))
        .filter((o): o is MinEAObject => Boolean(o))
        .map((o) => ({ id: o.id, name: o.name }));
      const fallbackPlatform = typeof props.platform_name === "string" ? props.platform_name.trim() : "";
      const platformLabel = platforms.length > 0
        ? platforms.map((p) => p.name).join(", ")
        : fallbackPlatform || "Unspecified platform";

      // Models (uses_model)
      const models = outbound
        .filter((r) => r.type === "uses_model")
        .map((r) => byId.get(r.to_object_id))
        .filter((o): o is MinEAObject => Boolean(o))
        .map((o) => ({ id: o.id, name: o.name }));
      const fallbackModel = typeof props.model_name === "string" ? props.model_name.trim() : "";
      const modelLabel = models.length > 0
        ? models.map((m) => m.name).join(", ")
        : fallbackModel || "No model linked";

      // Reads & writes
      const reads: AgentAccessTarget[] = outbound
        .filter((r) => r.type === "reads")
        .map((r) => {
          const target = byId.get(r.to_object_id);
          if (!target) return null;
          const sens = targetSensitivity(target);
          return {
            id: target.id,
            name: target.name,
            type: target.type,
            relationshipId: r.id,
            isPii: sens.isPii,
            sensitivityLabel: sens.label,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const writes: AgentAccessTarget[] = outbound
        .filter((r) => r.type === "writes")
        .map((r) => {
          const target = byId.get(r.to_object_id);
          if (!target) return null;
          const sens = targetSensitivity(target);
          return {
            id: target.id,
            name: target.name,
            type: target.type,
            relationshipId: r.id,
            isPii: sens.isPii,
            sensitivityLabel: sens.label,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const writesData = writes.length > 0;
      const touchesPii = [...reads, ...writes].some((t) => t.isPii);
      const actsAs = readActsAs(props.acts_as);
      const missingIdentity = !actsAs;
      const personIdentity = actsAs?.type === "contact";

      const { monthly: monthlyCost, annual: annualCostVal } = resolveAgentMonthlyCost(obj);
      const blueprint = computeSlotMappingSummary(obj, objects, relationships);

      const isShadowOrUnreviewed = status === "shadow" || reviewStatus === "not_reviewed";
      const isHighRisk =
        (autonomy === "autonomous" && writesData) ||
        (writesData && touchesPii);
      const isOffPatternOrDrift =
        hasApprovedBlueprint &&
        (!blueprint ||
        blueprint.driftStatus !== "aligned" ||
        Boolean(blueprint.newerApprovedVersion));

      const governanceGaps: string[] = [];
      if (isUnowned) governanceGaps.push("No owner");
      if (missingIdentity && (writesData || status !== "retired")) governanceGaps.push("No dedicated service account");
      if (personIdentity) governanceGaps.push("Uses a person's account");
      if (writesData && isShadowOrUnreviewed) {
        governanceGaps.push(`Writes to ${writes[0].name} without approval`);
      } else if (status === "shadow") {
        governanceGaps.push("Shadow / unreviewed agent");
      }
      if (blueprint && blueprint.driftStatus !== "aligned") {
        governanceGaps.push(`${blueprint.mappedCount}/${blueprint.requiredCount} reference architecture slots aligned`);
      }
      if (blueprint?.newerApprovedVersion) {
        governanceGaps.push(`Reference architecture v${blueprint.newerApprovedVersionNumber} available`);
      }

      return {
        object: obj,
        id: obj.id,
        name: obj.name,
        status,
        statusLabel: AGENT_STATUS_LABEL[status],
        owner,
        isUnowned,
        businessArea,
        platforms,
        platformLabel,
        models,
        modelLabel,
        reads,
        writes,
        writesData,
        touchesPii,
        autonomy,
        autonomyLabel: AGENT_AUTONOMY_LABEL[autonomy],
        actsAs,
        missingIdentity,
        personIdentity,
        reviewStatus,
        reviewLabel: AGENT_REVIEW_LABEL[reviewStatus],
        monthlyCost,
        annualCost: annualCostVal,
        blueprint,
        isShadowOrUnreviewed,
        isHighRisk,
        isOffPatternOrDrift,
        governanceGaps,
      };
    });
}

export function computeAgentKpis(agents: readonly AgentViewModel[]): AgentKpiSummary {
  let liveCount = 0;
  let pilotCount = 0;
  let shadowCount = 0;
  let highRiskCount = 0;
  let totalMonthlySpend = 0;
  let totalAnnualSpend = 0;
  let offPatternCount = 0;
  let unownedCount = 0;
  const platformSet = new Set<string>();

  for (const a of agents) {
    if (a.status === "live") liveCount += 1;
    if (a.status === "pilot") pilotCount += 1;
    if (a.isShadowOrUnreviewed) shadowCount += 1;
    if (a.isHighRisk) highRiskCount += 1;
    if (a.isOffPatternOrDrift) offPatternCount += 1;
    if (a.isUnowned) unownedCount += 1;
    totalMonthlySpend += a.monthlyCost;
    totalAnnualSpend += a.annualCost;
    if (a.platforms.length > 0) {
      for (const p of a.platforms) platformSet.add(p.name);
    } else if (a.platformLabel !== "Unspecified platform") {
      platformSet.add(a.platformLabel);
    }
  }

  return {
    activeAndPilot: liveCount + pilotCount,
    liveCount,
    pilotCount,
    shadowCount,
    platformNames: Array.from(platformSet).sort((a, b) => a.localeCompare(b)),
    platformCount: platformSet.size,
    highRiskCount,
    totalMonthlySpend,
    totalAnnualSpend,
    offPatternCount,
    unownedCount,
  };
}

export function matchesAgentQuickFilter(agent: AgentViewModel, filter: AgentQuickFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "shadow":
      return agent.isShadowOrUnreviewed;
    case "unowned":
      return agent.isUnowned;
    case "writes":
      return agent.writesData;
    case "pii":
      return agent.touchesPii;
    case "drift":
      return agent.isOffPatternOrDrift;
  }
}

export function groupAgents(agents: readonly AgentViewModel[], groupBy: AgentGroupBy): AgentGroup[] {
  const buckets = new Map<string, { label: string; eyebrow: string; agents: AgentViewModel[] }>();

  for (const a of agents) {
    let key: string;
    let label: string;
    let eyebrow: string;
    if (groupBy === "platform") {
      key = a.platformLabel;
      label = a.platformLabel;
      eyebrow = "PLATFORM";
    } else if (groupBy === "blueprint") {
      if (a.blueprint) {
        key = `${a.blueprint.blueprint.id}`;
        label = `${a.blueprint.blueprint.name} (v${a.blueprint.blueprintVersion})`;
      } else {
        key = "__no_blueprint__";
        label = "No reference architecture assigned";
      }
      eyebrow = "REFERENCE ARCHITECTURE";
    } else {
      key = a.businessArea;
      label = a.businessArea;
      eyebrow = "BUSINESS DOMAIN";
    }
    const existing = buckets.get(key) ?? { label, eyebrow, agents: [] };
    existing.agents.push(a);
    buckets.set(key, existing);
  }

  return Array.from(buckets.entries())
    .map(([key, bucket]) => {
      const platforms = new Set<string>();
      let monthlySpend = 0;
      for (const a of bucket.agents) {
        monthlySpend += a.monthlyCost;
        if (a.platforms.length > 0) a.platforms.forEach((p) => platforms.add(p.name));
        else if (a.platformLabel !== "Unspecified platform") platforms.add(a.platformLabel);
      }
      let sprawlNote: string | null = null;
      if (groupBy === "business_area" && platforms.size >= 3) {
        sprawlNote = `${platforms.size} platforms`;
      } else if (groupBy === "business_area" && bucket.agents.length >= 2 && platforms.size >= 2) {
        sprawlNote = `Overlap: ${bucket.agents.length} agents across ${platforms.size} platforms`;
      } else if (groupBy === "blueprint" && key === "__no_blueprint__" && bucket.agents.length > 0) {
        sprawlNote = "Unaligned to standard";
      }
      return {
        key,
        label: bucket.label,
        eyebrow: bucket.eyebrow,
        agents: bucket.agents,
        platformCount: platforms.size,
        monthlySpend,
        sprawlNote,
      };
    })
    .sort((a, b) => {
      if (a.key === "__no_blueprint__") return 1;
      if (b.key === "__no_blueprint__") return -1;
      if (a.label === UNASSIGNED_DOMAIN) return 1;
      if (b.label === UNASSIGNED_DOMAIN) return -1;
      return b.agents.length - a.agents.length || a.label.localeCompare(b.label);
    });
}
