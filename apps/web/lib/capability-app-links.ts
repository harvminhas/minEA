import type { MinEAObject, Relationship } from "@minea/types";

/** Records that can be linked to a capability or activity as the app that supports it. */
export const LINKABLE_APP_TYPES = new Set(["application", "cloud_service"]);

export type LinkableApp = { id: string; name: string; type: string };

export function linkableApps(objects: readonly MinEAObject[]): LinkableApp[] {
  return objects
    .filter((object) => LINKABLE_APP_TYPES.has(object.type))
    .map((object) => ({ id: object.id, name: object.name, type: object.type }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * App names in what was typed or pasted: one per line or per spreadsheet cell. Blank entries and
 * repeats (ignoring case) are dropped, keeping the first spelling.
 */
export function splitAppNames(text: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of text.split(/[\r\n\t]+/)) {
    const name = part.trim().replace(/^[-*•]\s+/, "").trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

/** The apps linked directly to one capability or activity (supported_by, that record as "from"). */
export function directLinks(
  edges: readonly Relationship[],
  nodeId: string,
  apps: ReadonlyMap<string, LinkableApp>,
): { relationship: Relationship; app: LinkableApp }[] {
  const out: { relationship: Relationship; app: LinkableApp }[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    if (edge.type !== "supported_by" || edge.from_object_id !== nodeId) continue;
    const app = apps.get(edge.to_object_id);
    if (!app || seen.has(app.id)) continue;
    seen.add(app.id);
    out.push({ relationship: edge, app });
  }
  return out.sort((a, b) => a.app.name.localeCompare(b.app.name));
}

export type LinkPlan = {
  /** Existing apps to link, in the order they were given, with no repeats. */
  toLink: LinkableApp[];
  /** Names that are already linked here. */
  alreadyLinked: string[];
  /** Names that match no app in the workspace. */
  unknown: string[];
};

/** Match names to existing apps (ignoring case) and leave out apps already linked to this record. */
export function planLinks(
  names: readonly string[],
  apps: readonly LinkableApp[],
  linkedAppIds: ReadonlySet<string>,
): LinkPlan {
  const byName = new Map<string, LinkableApp>();
  for (const app of apps) {
    const key = app.name.trim().toLowerCase();
    if (!byName.has(key)) byName.set(key, app);
  }
  const plan: LinkPlan = { toLink: [], alreadyLinked: [], unknown: [] };
  const planned = new Set<string>();
  for (const name of names) {
    const app = byName.get(name.trim().toLowerCase());
    if (!app) plan.unknown.push(name);
    else if (linkedAppIds.has(app.id)) plan.alreadyLinked.push(app.name);
    else if (!planned.has(app.id)) {
      planned.add(app.id);
      plan.toLink.push(app);
    }
  }
  return plan;
}

/** Apps to suggest while typing: name contains the text, not already linked here. */
export function suggestApps(
  query: string,
  apps: readonly LinkableApp[],
  linkedAppIds: ReadonlySet<string>,
  limit = 8,
): LinkableApp[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const starts: LinkableApp[] = [];
  const contains: LinkableApp[] = [];
  for (const app of apps) {
    if (linkedAppIds.has(app.id)) continue;
    const name = app.name.toLowerCase();
    if (name.startsWith(needle)) starts.push(app);
    else if (name.includes(needle)) contains.push(app);
  }
  return [...starts, ...contains].slice(0, limit);
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The line under the field after linking, e.g. "3 apps linked · 1 already linked". */
export function describeLinkResult(result: { linked: number; alreadyLinked: string[]; fromList: boolean }): string {
  const parts: string[] = [];
  if (result.linked) parts.push(`${plural(result.linked, "app", "apps")} linked${result.fromList ? " from a pasted list" : ""}`);
  if (result.alreadyLinked.length) parts.push(`${result.alreadyLinked.length} already linked`);
  return parts.join(" · ");
}
