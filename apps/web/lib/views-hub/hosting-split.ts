import { choiceFromApp } from "@/lib/setup/hosting-choice";
import type { CatalogRow } from "@/lib/model-catalog";
import type { HomeEdge } from "@/lib/reports/home";

/**
 * Where things run: ONE split of the apps by where they run, shared by the Views card, the
 * /reports/hosting detail page and the Home Favorites, so their numbers always agree.
 *
 * The app's own "Where does it run?" choice (hosting_model, see lib/setup/hosting-choice) decides:
 *   saas / cloud → Cloud (SaaS) · own_cloud → Our cloud · desktop → People's computers
 *   on_premise   → Our servers, linked or not (an unlinked one sits in the "Unassigned server"
 *                  card on the landscape; the first-run setup minimum in lib/setup/setupMin still
 *                  asks for a server before it counts there)
 *   no choice    → Our servers when it runs on / is built on something, else Don't know
 * An unlinked own_cloud app is still "Our cloud": the choice itself says where it runs.
 */
export type HostingBucket = "cloud" | "ownCloud" | "servers" | "desktop" | "unknown";

export const HOSTING_BUCKETS: { id: HostingBucket; label: string; short: string; color: string }[] = [
  { id: "cloud", label: "Cloud (SaaS)", short: "Cloud (SaaS)", color: "#5b4ce6" },
  { id: "ownCloud", label: "Our cloud", short: "Our cloud", color: "#8b5cf6" },
  { id: "servers", label: "Our servers", short: "Our servers", color: "#0ea5e9" },
  { id: "desktop", label: "On people's computers", short: "People's computers", color: "#14b8a6" },
  { id: "unknown", label: "Don't know", short: "Don't know", color: "#f59e0b" },
];

export type HostingSplitApp = {
  id: string;
  name: string;
  bucket: HostingBucket;
  /** Records this app runs on / is built on (servers, platforms, tenants). */
  hosts: { id: string; name: string; kind: CatalogRow["kind"] }[];
};

export type HostingSplit = {
  apps: HostingSplitApp[];
  groups: Record<HostingBucket, HostingSplitApp[]>;
  counts: Record<HostingBucket, number>;
  total: number;
  known: number;
  unknown: number;
  /** Distinct servers / platforms that apps run on or are built on. */
  hosts: number;
};

const HOST_LINKS = new Set(["runs_on", "built_on"]);

export function hostingOf(row: CatalogRow): string {
  const props = ((row.effective ?? row.object).properties ?? {}) as Record<string, unknown>;
  return typeof props.hosting_model === "string" ? props.hosting_model.trim().toLowerCase() : "";
}

export function hostingSplit(rows: readonly CatalogRow[], edges: readonly HomeEdge[]): HostingSplit {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const linksFrom = new Map<string, string[]>();
  for (const edge of edges) {
    if (!HOST_LINKS.has(edge.type)) continue;
    const list = linksFrom.get(edge.fromId) ?? [];
    if (!list.includes(edge.toId)) list.push(edge.toId);
    linksFrom.set(edge.fromId, list);
  }
  const groups: Record<HostingBucket, HostingSplitApp[]> = { cloud: [], ownCloud: [], servers: [], desktop: [], unknown: [] };
  const hosts = new Set<string>();
  const apps: HostingSplitApp[] = [];
  for (const row of rows) {
    if (row.kind !== "application") continue;
    const targets = linksFrom.get(row.id) ?? [];
    for (const id of targets) hosts.add(id);
    const linked = targets.length > 0;
    const choice = choiceFromApp(hostingOf(row));
    let bucket: HostingBucket;
    if (choice === "saas") bucket = "cloud";
    else if (choice === "own_cloud") bucket = "ownCloud";
    else if (choice === "desktop") bucket = "desktop";
    else if (choice === "own") bucket = "servers";
    else bucket = linked ? "servers" : "unknown";
    const app: HostingSplitApp = {
      id: row.id,
      name: row.name,
      bucket,
      hosts: targets.map((id) => {
        const host = byId.get(id);
        return { id, name: host?.name ?? "", kind: host?.kind ?? "runtime" };
      }).filter((host) => host.name),
    };
    apps.push(app);
    groups[bucket].push(app);
  }
  for (const list of Object.values(groups)) list.sort((a, b) => a.name.localeCompare(b.name));
  const counts = Object.fromEntries(Object.entries(groups).map(([key, list]) => [key, list.length])) as Record<HostingBucket, number>;
  const total = apps.length;
  return { apps, groups, counts, total, known: total - counts.unknown, unknown: counts.unknown, hosts: hosts.size };
}
