/**
 * Paths and relationship helpers for the capability detail page.
 * Move preserves relationship attributes (fitness) by creating the new
 * link first, then deleting the old one — never a bare delete+recreate.
 */
import type { ObjectType } from "@minea/types";
import { isActivity, parseLinkFitness, type FitnessKind, type TreeNode } from "@/lib/capability-tree";
import { modelItemPath, modelPath } from "@/lib/mvp-paths";

export type ExecutiveLensName = "posture" | "spend" | "risk" | "coverage";

/**
 * Where a capability page was opened from, so its back link returns there.
 * "model": Model › Capabilities (keeps domain focus and List view).
 * "views": Views › Capability map (keeps domain focus, open side panel and lens).
 */
export type CapabilityOrigin = {
  from?: "model" | "views" | null;
  domain?: string | null;
  view?: "map" | "list" | null;
  cap?: string | null;
  lens?: ExecutiveLensName | null;
};

export type CapabilityDetailQuery = CapabilityOrigin & {
  activity?: string | null;
  tab?: string | null;
  details?: string | null;
  focus?: string | null;
};

function setOrigin(params: URLSearchParams, origin: CapabilityOrigin): void {
  if (origin.from !== "model" && origin.from !== "views") return;
  params.set("from", origin.from);
  if (origin.domain && origin.domain !== "no-domain") params.set("domain", origin.domain);
  if (origin.from === "model" && origin.view === "list") params.set("view", "list");
  if (origin.from === "views" && origin.cap) params.set("cap", origin.cap);
  if (origin.from === "views" && origin.lens && origin.lens !== "posture") params.set("lens", origin.lens);
}

export function capabilityDetailPath(
  basePath: string,
  capabilityId: string,
  opts: CapabilityDetailQuery = {}
): string {
  const path = `${basePath}/model/capabilities/${encodeURIComponent(capabilityId)}`;
  const params = new URLSearchParams();
  if (opts.activity) params.set("activity", opts.activity);
  if (opts.tab) params.set("tab", opts.tab);
  if (opts.details) params.set("details", opts.details);
  if (opts.focus) params.set("focus", opts.focus);
  setOrigin(params, opts);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** Read the origin a detail page was opened with (see capabilityDetailPath). */
export function capabilityOriginFrom(search: string): CapabilityOrigin {
  const params = new URLSearchParams(search);
  const from = params.get("from");
  if (from !== "model" && from !== "views") return {};
  const domain = params.get("domain")?.trim() || null;
  if (from === "model") return { from, domain, view: params.get("view") === "list" ? "list" : null };
  const lens = capabilityLensFrom(search);
  return { from, domain, cap: capabilityPanelFrom(search), lens: lens === "posture" ? null : lens };
}

export function capabilityMapPath(basePath: string): string {
  return modelPath(basePath, "capabilities");
}

/** Model › Capabilities: the editing map (heat map or list). */
export type CapabilityMapQuery = {
  domain?: string | null;
  view?: "map" | "list" | null;
};

/** Views › Capability map: the executive map. */
export type ExecutiveMapQuery = {
  domain?: string | null;
  cap?: string | null;
  lens?: ExecutiveLensName | null;
};

export function capabilityPanelFrom(search: string): string | null {
  const id = new URLSearchParams(search).get("cap")?.trim() ?? "";
  return id || null;
}

export function capabilityLensFrom(search: string): ExecutiveLensName {
  const raw = new URLSearchParams(search).get("lens")?.trim().toLowerCase();
  return raw === "spend" || raw === "risk" || raw === "coverage" ? raw : "posture";
}

export function capabilityMapHref(basePath: string, query: CapabilityMapQuery = {}): string {
  const params = new URLSearchParams();
  if (query.domain && query.domain !== "no-domain") params.set("domain", query.domain);
  if (query.view === "list") params.set("view", "list");
  const suffix = params.toString();
  return suffix ? `${capabilityMapPath(basePath)}?${suffix}` : capabilityMapPath(basePath);
}

export function executiveMapPath(basePath: string): string {
  return `${basePath}/views/capability-map`;
}

export function executiveMapHref(basePath: string, query: ExecutiveMapQuery = {}): string {
  const params = new URLSearchParams();
  if (query.domain && query.domain !== "no-domain") params.set("domain", query.domain);
  if (query.cap) params.set("cap", query.cap);
  if (query.lens && query.lens !== "posture") params.set("lens", query.lens);
  const suffix = params.toString();
  return suffix ? `${executiveMapPath(basePath)}?${suffix}` : executiveMapPath(basePath);
}

/**
 * Old Model › Capabilities links that meant the executive map (?workspace=executive, or the
 * executive-only ?cap= / ?lens=) now open Views › Capability map with the same focus.
 */
export function legacyExecutiveMapRedirect(basePath: string, search: string): string | null {
  const params = new URLSearchParams(search);
  const workspace = params.get("workspace");
  if (workspace === "architect") return null;
  if (workspace !== "executive" && !params.get("cap") && !params.get("lens")) return null;
  const lens = capabilityLensFrom(search);
  return executiveMapHref(basePath, { domain: params.get("domain"), cap: capabilityPanelFrom(search), lens });
}

export type CapabilityBackLink = { href: string; label: string };

/** "← Back to Executive view" when opened from Views, else "← Back to Capabilities" (Model). */
export function capabilityBackLink(basePath: string, origin: CapabilityOrigin, fallbackDomain?: string | null): CapabilityBackLink {
  if (origin.from === "views") {
    return { href: executiveMapHref(basePath, origin), label: "Back to Executive view" };
  }
  if (origin.from === "model") {
    return { href: capabilityMapHref(basePath, { domain: origin.domain, view: origin.view }), label: "Back to Capabilities" };
  }
  return { href: capabilityMapHref(basePath, { domain: fallbackDomain }), label: "Back to Capabilities" };
}

/** Heat map focused on one domain. The synthetic "No domain" group has no id to open. */
export function capabilityDomainMapPath(basePath: string, domainId: string): string {
  return capabilityMapHref(basePath, { domain: domainId });
}

export function capabilityOpenPath(
  basePath: string,
  id: string,
  objects: Array<{ id: string; type: string; properties?: Record<string, unknown> | null }>,
  origin: CapabilityOrigin = {}
): string {
  const object = objects.find((item) => item.id === id);
  if (object?.type === "business_domain") return capabilityDomainMapPath(basePath, object.id);
  if (object?.type === "capability" && isActivity(object.properties)) {
    const parentId = String(object.properties?.parent_id ?? "");
    if (parentId) return capabilityDetailPath(basePath, parentId, { ...origin, activity: object.id });
  }
  if (object?.type === "capability") return capabilityDetailPath(basePath, object.id, origin);
  return modelItemPath(basePath, "capabilities", id);
}

export type RelLike = {
  id: string;
  type: string;
  from_object_id: string;
  to_object_id: string;
  from_type?: string;
  to_type?: string;
  attributes?: Record<string, unknown> | null;
};

export type AppRef = {
  id: string;
  name: string;
  type: string;
  status?: string | null;
};

const LINKABLE_TYPES = new Set<ObjectType>(["application", "cloud_service", "solution", "technical_capability"]);

export function asLinkableType(type: string | null | undefined): ObjectType {
  return LINKABLE_TYPES.has(type as ObjectType) ? (type as ObjectType) : "application";
}

export function isLinkableApp(object: { type: string; status?: string | null }): boolean {
  if (!LINKABLE_TYPES.has(object.type as ObjectType)) return false;
  return String(object.status ?? "").toLowerCase() !== "retired";
}

export type AppLink = {
  relId: string;
  appId: string;
  appName: string;
  appType: string;
  targetId: string;
  attributes: Record<string, unknown>;
};

export function linksOn(
  targetId: string,
  edges: RelLike[],
  apps: Map<string, AppRef>
): AppLink[] {
  const links: AppLink[] = [];
  for (const rel of edges) {
    if (rel.type !== "supported_by" || rel.from_object_id !== targetId) continue;
    const app = apps.get(rel.to_object_id);
    if (!app) continue;
    links.push({
      relId: rel.id,
      appId: app.id,
      appName: app.name,
      appType: app.type,
      targetId,
      attributes: { ...(rel.attributes ?? {}) },
    });
  }
  links.sort((a, b) => a.appName.localeCompare(b.appName));
  return links;
}

export type MovePlan =
  | { kind: "noop" }
  | { kind: "delete-source"; sourceRelId: string }
  | {
      kind: "create-then-delete";
      sourceRelId: string;
      fromObjectId: string;
      toObjectId: string;
      toType: string;
      attributes: Record<string, unknown>;
    };

/** Plan a level move that keeps attributes (e.g. fitness). Never delete first. */
export function planMoveRelationship(rel: RelLike, targetId: string, existing: RelLike[]): MovePlan {
  if (!targetId || rel.from_object_id === targetId) return { kind: "noop" };
  const already = existing.find(
    (item) =>
      item.type === (rel.type || "supported_by") &&
      item.from_object_id === targetId &&
      item.to_object_id === rel.to_object_id
  );
  if (already) return { kind: "delete-source", sourceRelId: rel.id };
  return {
    kind: "create-then-delete",
    sourceRelId: rel.id,
    fromObjectId: targetId,
    toObjectId: rel.to_object_id,
    toType: asLinkableType(rel.to_type),
    attributes: { ...(rel.attributes ?? {}) },
  };
}

export type CoverageSummary = {
  headline: string;
  detail: string;
  tone: "good" | "fair" | "gap";
};

export function linkFitnessOf(link: { attributes?: Record<string, unknown> | null }): Exclude<FitnessKind, "none"> {
  const fitness = parseLinkFitness(link.attributes);
  return fitness === "none" ? "adequate" : fitness;
}

export function overlapList(appNames: string[]): string {
  const names = appNames.filter(Boolean);
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

export function overlapNote(appNames: string[], level: "activity" | "capability" = "activity"): string {
  const phrase = overlapList(appNames);
  if (!phrase || appNames.filter(Boolean).length < 2) return "";
  const verb = appNames.filter(Boolean).length === 2 ? "both support" : "all support";
  return `${phrase} ${verb} this ${level}.`;
}

export function fitnessSummary(node: TreeNode): CoverageSummary {
  if (node.fitness === "none") {
    return {
      headline: "—",
      detail: node.uniqueAppIds.length ? "No scored app link" : "No app to score",
      tone: "gap",
    };
  }
  if (node.fitness === "strong") return { headline: "Strong", detail: "All scored links are strong", tone: "good" };
  if (node.fitness === "adequate") {
    return {
      headline: "Adequate",
      detail: node.fitnessHint ? `Weakest link: ${node.fitnessHint}` : "Weakest scored link is adequate",
      tone: "fair",
    };
  }
  return {
    headline: "Weak",
    detail: node.fitnessHint ? `Weakest link: ${node.fitnessHint}` : "A scored link is weak",
    tone: "gap",
  };
}

export function redundancySummary(node: TreeNode): CoverageSummary {
  if (node.redundancy === "gap") return { headline: "—", detail: "No app", tone: "gap" };
  if (node.redundancy === "none") return { headline: "None", detail: "No overlap", tone: "good" };
  const phrase = overlapList(node.redundancyApps);
  let detail = node.redundancyHint ?? "Two or more apps support the same activity";
  if (phrase) {
    // Don't lead with this record's own name ("Homebuyer Experience: Power BI, Dynamics 365").
    detail = node.redundancyPlace && node.redundancyPlace !== node.name
      ? `${phrase} overlap on ${node.redundancyPlace}`
      : `${phrase} overlap`;
  }
  return { headline: "Overlap", detail, tone: node.redundancy === "many" ? "gap" : "fair" };
}

export function coverageSummary(node: TreeNode): CoverageSummary {
  const total = node.leafCount;
  const covered = node.coveredLeaves;
  if (total === 0) {
    if (node.uniqueAppIds.length) {
      return { headline: "Covered", detail: "No activities — apps on the capability", tone: "good" };
    }
    return { headline: "Gap", detail: "No activities and no app", tone: "gap" };
  }
  const detail = `${covered} of ${total} ${total === 1 ? "activity has" : "activities have"} an app`;
  if (node.coverage === "covered") return { headline: "Covered", detail, tone: "good" };
  if (node.coverage === "gap") return { headline: "Gap", detail, tone: "gap" };
  return { headline: "Partial", detail, tone: "fair" };
}

export type MoveTarget = { id: string; name: string; level: "capability" | "activity" };

export function moveTargetsFor(capability: TreeNode, currentTargetId: string): MoveTarget[] {
  const targets: MoveTarget[] = [{ id: capability.id, name: capability.name, level: "capability" }];
  for (const child of capability.children) {
    targets.push({ id: child.id, name: child.name, level: "activity" });
  }
  return targets.filter((target) => target.id !== currentTargetId);
}

export function findCapabilityNode(tree: TreeNode[], id: string): TreeNode | undefined {
  for (const domain of tree) {
    const hit = domain.children.find((child) => child.id === id);
    if (hit) return hit;
  }
  return undefined;
}
