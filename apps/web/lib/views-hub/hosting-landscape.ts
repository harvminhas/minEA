import type { CatalogRow } from "@/lib/model-catalog";
import type { HomeEdge } from "@/lib/reports/home";
import { hostSourceIds, readPlatformInfra, readRuntimeInfra } from "@/lib/infra/read";
import { infraStatus } from "@/lib/infra/status";
import { providerLabel, tenantProvider } from "@/lib/hosting/cloud";
import { choiceFromApp } from "@/lib/setup/hosting-choice";
import { hostingOf, hostingSplit, type HostingBucket, type HostingSplit } from "@/lib/views-hub/hosting-split";

/**
 * Where things run, as a landscape: the shared split (hosting-split.ts) grouped into host cards.
 *   Our servers  → one card per server / platform the apps run on, plus "Unassigned server"
 *   Our cloud    → one card per tenant / account, plus "Unassigned cloud tenant"
 *   Cloud (SaaS) / People's computers → the apps themselves
 *   Don't know   → the triage strip
 */
export type LandscapeApp = {
  id: string;
  name: string;
  /** Annual recurring spend in dollars (0 when none recorded). */
  spend: number;
  outOfSupport: boolean;
  /** "Our server" chosen but no server linked yet. */
  unlinkedServer: boolean;
};

export type LandscapeHost = {
  id: string;
  name: string;
  kind: CatalogRow["kind"];
  /** Location / kind for servers; provider label ("Azure") for cloud tenants. */
  subtitle: string;
  provider: string | null;
  apps: LandscapeApp[];
  /** Everything that runs on / is built on this host. */
  dependents: number;
  spend: number;
  outOfSupport: boolean;
  spof: boolean;
  unassigned: boolean;
};

export type HostingLandscape = {
  split: HostingSplit;
  servers: LandscapeHost[];
  serverApps: number;
  serverHosts: number;
  serverSpend: number;
  serverOutOfSupport: number;
  tenants: LandscapeHost[];
  cloudApps: number;
  cloudTenants: number;
  cloudSpend: number;
  saas: LandscapeApp[];
  saasSpend: number;
  desktop: LandscapeApp[];
  unknown: LandscapeApp[];
  mappedSpend: number;
  outOfSupport: number;
};

const EOL_LIFECYCLE = new Set(["end_of_life", "retired", "deprecated"]);

export function appSpend(row: CatalogRow | undefined): number {
  const value = row?.annualCostNumber;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function hostOutOfSupport(row: CatalogRow | undefined, today: Date): boolean {
  if (!row) return false;
  if (EOL_LIFECYCLE.has(row.lifecycle)) return true;
  if (row.kind !== "runtime") return false;
  const status = infraStatus(readRuntimeInfra(row.object), today).status;
  return status === "out_of_support" || status === "unsupported_os";
}

function hostSubtitle(row: CatalogRow | undefined): string {
  if (!row) return "";
  if (row.kind === "runtime") {
    const infra = readRuntimeInfra(row.object);
    return infra.locationLabel || infra.kindLabel || row.typeLabel;
  }
  if (row.kind === "platform") return readPlatformInfra(row.object).kindLabel || row.typeLabel;
  return row.typeLabel;
}

export function hostingLandscape(rows: readonly CatalogRow[], edges: readonly HomeEdge[], today = new Date()): HostingLandscape {
  const split = hostingSplit(rows, edges);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const appOf = (id: string, unlinkedServer = false): LandscapeApp => {
    const row = byId.get(id);
    return {
      id,
      name: row?.name ?? "",
      spend: appSpend(row),
      outOfSupport: row ? EOL_LIFECYCLE.has(row.lifecycle) : false,
      unlinkedServer,
    };
  };
  const sum = (apps: LandscapeApp[]) => apps.reduce((total, app) => total + app.spend, 0);

  const hostCards = (bucket: HostingBucket, unassignedName: string): LandscapeHost[] => {
    const cards = new Map<string, LandscapeHost>();
    const unassigned: LandscapeApp[] = [];
    for (const app of split.groups[bucket]) {
      const row = byId.get(app.id);
      const entry = appOf(app.id, app.hosts.length === 0 && !!row && choiceFromApp(hostingOf(row)) === "own");
      if (app.hosts.length === 0) {
        unassigned.push(entry);
        continue;
      }
      for (const host of app.hosts) {
        let card = cards.get(host.id);
        if (!card) {
          const hostRow = byId.get(host.id);
          const provider = hostRow?.kind === "platform" ? providerLabel(tenantProvider(hostRow.object.properties as Record<string, unknown>, hostRow.name)) : null;
          card = {
            id: host.id,
            name: host.name,
            kind: host.kind,
            subtitle: hostSubtitle(hostRow),
            provider: provider && provider !== "Other" ? provider : null,
            apps: [],
            dependents: hostSourceIds(host.id, edges as { type: string; fromId: string; toId: string }[]).length,
            spend: 0,
            outOfSupport: hostOutOfSupport(hostRow, today),
            spof: false,
            unassigned: false,
          };
          cards.set(host.id, card);
        }
        card.apps.push(entry);
      }
    }
    const list = [...cards.values()];
    for (const card of list) {
      card.apps.sort((a, b) => a.name.localeCompare(b.name));
      card.spend = sum(card.apps);
      card.spof = card.dependents >= 2;
    }
    list.sort((a, b) => b.apps.length - a.apps.length || a.name.localeCompare(b.name));
    if (unassigned.length > 0) {
      unassigned.sort((a, b) => a.name.localeCompare(b.name));
      list.push({
        id: "unassigned-" + bucket,
        name: unassignedName,
        kind: bucket === "servers" ? "runtime" : "platform",
        subtitle: "",
        provider: null,
        apps: unassigned,
        dependents: 0,
        spend: sum(unassigned),
        outOfSupport: false,
        spof: false,
        unassigned: true,
      });
    }
    return list;
  };

  const servers = hostCards("servers", "Unassigned server");
  const tenants = hostCards("ownCloud", "Unassigned cloud tenant");
  const saas = split.groups.cloud.map((app) => appOf(app.id));
  const desktop = split.groups.desktop.map((app) => appOf(app.id));
  const unknown = split.groups.unknown.map((app) => appOf(app.id));
  const knownApps = [...split.groups.cloud, ...split.groups.ownCloud, ...split.groups.servers, ...split.groups.desktop].map((app) => appOf(app.id));
  const outHosts = [...servers, ...tenants].filter((host) => !host.unassigned && host.outOfSupport).length;
  return {
    split,
    servers,
    serverApps: split.counts.servers,
    serverHosts: servers.filter((host) => !host.unassigned).length,
    serverSpend: sum(split.groups.servers.map((app) => appOf(app.id))),
    serverOutOfSupport: servers.filter((host) => !host.unassigned && host.outOfSupport).length,
    tenants,
    cloudApps: split.counts.ownCloud,
    cloudTenants: tenants.filter((host) => !host.unassigned).length,
    cloudSpend: sum(split.groups.ownCloud.map((app) => appOf(app.id))),
    saas,
    saasSpend: sum(saas),
    desktop,
    unknown,
    mappedSpend: sum(knownApps),
    outOfSupport: outHosts + knownApps.filter((app) => app.outOfSupport).length,
  };
}

/** $24.6k, $1.3k, $980, $1.2M */
export function compactMoney(amount: number): string {
  if (amount >= 1_000_000) return "$" + (amount / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (amount >= 1_000) return "$" + (amount / 1_000).toFixed(1).replace(/\.0$/, "") + "k";
  return "$" + Math.round(amount).toLocaleString("en-US");
}

export function fullMoney(amount: number): string {
  return "$" + Math.round(amount).toLocaleString("en-US");
}
