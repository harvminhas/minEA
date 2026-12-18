"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Cloud, HelpCircle, Loader2, Monitor, Server } from "lucide-react";
import type { MinEAObject } from "@minea/types";
import { BackToViews } from "@/components/views/BackToViews";
import { ViewsPillBar } from "@/components/views/ViewsPillBar";
import { cameFromViews } from "@/lib/views-hub/routes";
import { useTenancy } from "@/lib/tenancy";
import { useAuth } from "@/lib/auth-context";
import { objectsApi } from "@/lib/api-client";
import { modelItemPath, reportsPath, sectionForKind } from "@/lib/mvp-paths";
import { countLabel } from "@/lib/labels";
import type { CatalogRow } from "@/lib/model-catalog";
import { applyCatalogWrite, catalogQueryKey, useModelCatalog } from "@/lib/use-model-catalog";
import { useImpactGraph } from "@/lib/impact/use-impact-graph";
import { usePermissions } from "@/lib/use-permissions";
import { hostingForChoice, type LocationChoice } from "@/lib/setup/hosting-choice";
import { HOSTING_BUCKETS, hostingSplit, type HostingBucket } from "@/lib/views-hub/hosting-split";
import { compactMoney, fullMoney, hostingLandscape, type LandscapeApp, type LandscapeHost } from "@/lib/views-hub/hosting-landscape";

type Lens = "default" | "spend" | "risk";
const LENSES: { id: Lens; label: string }[] = [
  { id: "default", label: "Default" },
  { id: "spend", label: "Spend" },
  { id: "risk", label: "Risk" },
];

const ZONE_ICON: Record<HostingBucket, React.ReactNode> = {
  cloud: <Cloud size={15} />,
  ownCloud: <Cloud size={15} />,
  servers: <Server size={15} />,
  desktop: <Monitor size={15} />,
  unknown: <HelpCircle size={15} />,
};

const ZONE_STYLE: Record<HostingBucket, { accent: string; iconBg: string }> = {
  cloud: { accent: "#5b4ce6", iconBg: "#eeecfd" },
  ownCloud: { accent: "#8b5cf6", iconBg: "#f1edfe" },
  servers: { accent: "#0ea5e9", iconBg: "#e8f6fe" },
  desktop: { accent: "#14b8a6", iconBg: "#e6f8f6" },
  unknown: { accent: "#f59e0b", iconBg: "#fef3c7" },
};

const TAGS: { choice: Exclude<LocationChoice, "unknown">; label: string }[] = [
  { choice: "saas", label: "SaaS" },
  { choice: "own_cloud", label: "Our cloud" },
  { choice: "own", label: "Our server" },
  { choice: "desktop", label: "Desktop" },
];

const INLINE_UNKNOWN = 4;

const card = "relative overflow-hidden rounded-[14px] border border-[#e6e8ef] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_1px_3px_rgba(16,24,40,0.03)]";

/** Reports › Hosting map, and Views › Where things run: the hosting landscape. */
export function HostingReport({ rows }: { rows: CatalogRow[] }) {
  const { basePath, orgSlug, workspaceSlug } = useTenancy();
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const fromViews = cameFromViews(useSearchParams());
  const catalog = useModelCatalog();
  const impact = useImpactGraph();
  const { canEdit } = usePermissions();
  const [lens, setLens] = useState<Lens>("default");
  const [highlight, setHighlight] = useState<HostingBucket | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const landscape = useMemo(() => hostingLandscape(rows, impact.edges), [rows, impact.edges]);
  const split = useMemo(() => hostingSplit(rows, impact.edges), [rows, impact.edges]);
  const loading = (catalog.isLoading && !catalog.data) || impact.isLoading;
  const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);

  const appHref = (id: string) => modelItemPath(basePath, "applications", id);
  const hostHref = (host: LandscapeHost) => modelItemPath(basePath, sectionForKind(host.kind), host.id);

  const tag = async (appId: string, choice: Exclude<LocationChoice, "unknown">) => {
    const row = rowById.get(appId);
    if (!row || !orgSlug || !workspaceSlug || busyId) return;
    const object = row.object;
    const props = (object.properties ?? {}) as Record<string, unknown>;
    const hosting = hostingForChoice(choice);
    setBusyId(appId);
    setErrors((prev) => ({ ...prev, [appId]: "" }));
    applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: { ...object, properties: { ...props, hosting_model: hosting } } as MinEAObject });
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const saved = await objectsApi.update(orgSlug, workspaceSlug, appId, { properties: { hosting_model: hosting } }, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: saved });
    } catch (err) {
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object });
      setErrors((prev) => ({ ...prev, [appId]: err instanceof Error ? err.message : "Could not save" }));
    } finally {
      setBusyId(null);
      void queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
      void queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug] });
    }
  };

  const zoneClass = (bucket: HostingBucket) =>
    highlight && highlight !== bucket ? "opacity-40 transition-opacity" : "transition-opacity";

  const scrollTo = (bucket: HostingBucket) => {
    setHighlight((current) => (current === bucket ? null : bucket));
    const target = document.getElementById(bucket === "unknown" ? "hosting-zone-unknown" : "hosting-zone-" + bucket);
    target?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const unknownFiltered = landscape.unknown.filter((app) => app.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const unknownShown = expanded ? unknownFiltered : landscape.unknown.slice(0, INLINE_UNKNOWN);

  return (
    <div className="px-8 py-6" data-testid="hosting-report">
      <div className={(fromViews ? "mb-2" : "mb-4") + " flex items-center justify-between"}>
        {fromViews ? (
          <BackToViews className="" />
        ) : (
          <div className="text-[13px] text-[#6b7289]">
            <Link href={reportsPath(basePath)} className="hover:text-[#1c2230]">Reports</Link>
            <span> / </span>
            <span className="text-[#1c2230]">Hosting map</span>
          </div>
        )}
      </div>
      {fromViews && <ViewsPillBar />}

      <div className="mb-[18px] flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.01em] text-[#1c2230]">Where things run</h1>
          {!loading && split.total > 0 && (
            <div className="mt-[5px] flex flex-wrap items-center gap-2 text-[14px] text-[#6b7289]" data-testid="hosting-summary">
              <span className="font-semibold text-[#1c2230]">{split.known} of {split.total} known</span>
              <span className="text-[#c3c7d3]">·</span>
              <span className={split.unknown ? "font-semibold text-[#b45309]" : ""}>{split.unknown} unknown</span>
              {landscape.mappedSpend > 0 && (
                <>
                  <span className="text-[#c3c7d3]">·</span>
                  <span data-testid="hosting-mapped-spend">{fullMoney(landscape.mappedSpend)}/yr mapped</span>
                </>
              )}
              {landscape.outOfSupport > 0 && (
                <>
                  <span className="text-[#c3c7d3]">·</span>
                  <span className="inline-flex items-center gap-[5px] font-semibold text-[#be123c]" data-testid="hosting-out-of-support">
                    <span className="inline-block h-2 w-2 rounded-full bg-[#e11d48]" />
                    {landscape.outOfSupport} out of support
                  </span>
                </>
              )}
            </div>
          )}
        </div>
        {!loading && split.total > 0 && (
          <div className="inline-flex gap-0.5 rounded-[9px] bg-[#eef0f5] p-[3px]" role="tablist" aria-label="Lens" data-testid="hosting-lens">
            {LENSES.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={lens === item.id}
                data-lens={item.id}
                onClick={() => setLens(item.id)}
                className={
                  "rounded-[7px] px-3 py-[5px] text-[12.5px] transition-colors " +
                  (lens === item.id ? "bg-white font-semibold text-[#1c2230] shadow-[0_1px_2px_rgba(16,24,40,0.08)]" : "font-medium text-[#5b6172] hover:text-[#1c2230]")
                }
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <p className="mt-3 text-[13px] text-[#8b90a0]">Loading…</p>
      ) : split.total === 0 ? (
        <p className="mt-3 text-[14px] text-[#6b7289]">No apps yet. Add apps and say where each one runs.</p>
      ) : (
        <div data-lens-active={lens}>
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-[#eef0f5]" data-testid="hosting-bar">
            {HOSTING_BUCKETS.filter((bucket) => split.counts[bucket.id] > 0).map((bucket) => (
              <span
                key={bucket.id}
                title={bucket.label + ": " + split.counts[bucket.id]}
                className={highlight && highlight !== bucket.id ? "opacity-40" : ""}
                style={{ width: (split.counts[bucket.id] / split.total) * 100 + "%", background: bucket.color }}
              />
            ))}
          </div>
          <div className="mb-[22px] mt-[11px] flex flex-wrap gap-[18px] text-[12.5px] text-[#5b6172]" data-testid="hosting-legend">
            {HOSTING_BUCKETS.map((bucket) => (
              <button
                key={bucket.id}
                type="button"
                onClick={() => scrollTo(bucket.id)}
                aria-pressed={highlight === bucket.id}
                data-legend={bucket.id}
                className={"inline-flex items-center gap-1.5 hover:text-[#1c2230] " + (highlight && highlight !== bucket.id ? "opacity-50" : "") + (highlight === bucket.id ? " font-semibold text-[#1c2230]" : "")}
              >
                <span className="inline-block h-2 w-2 rounded-full" style={{ background: bucket.color }} />
                {bucket.short} <b className="font-semibold text-[#1c2230]">{split.counts[bucket.id]}</b>
              </button>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-[55fr_45fr]">
            <Zone bucket="servers" className={zoneClass("servers")} title="Our servers"
              summary={[countLabel(landscape.serverApps, "app", "apps"), countLabel(landscape.serverHosts, "host", "hosts"), landscape.serverSpend > 0 ? compactMoney(landscape.serverSpend) + "/yr" : ""].filter(Boolean).join(" · ")}
              right={landscape.serverOutOfSupport > 0 ? <RosePill>{landscape.serverOutOfSupport} out of support</RosePill> : null}
            >
              {landscape.servers.length === 0 ? (
                <EmptyZone>No apps run on our servers yet.</EmptyZone>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {sortHosts(landscape.servers, lens).map((host) => (
                    <HostCard key={host.id} host={host} lens={lens} tone="servers" href={host.unassigned ? null : hostHref(host)} appHref={appHref} zoneSpend={landscape.serverSpend} />
                  ))}
                </div>
              )}
            </Zone>

            <Zone bucket="ownCloud" className={zoneClass("ownCloud")} title="Our cloud"
              summary={[countLabel(landscape.cloudApps, "app", "apps"), countLabel(landscape.cloudTenants, "tenant", "tenants"), landscape.cloudSpend > 0 ? compactMoney(landscape.cloudSpend) + "/yr" : ""].filter(Boolean).join(" · ")}
            >
              {landscape.tenants.length === 0 ? (
                <EmptyZone>No apps run in our own cloud yet.</EmptyZone>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {sortHosts(landscape.tenants, lens).map((host) => (
                    <HostCard key={host.id} host={host} lens={lens} tone="ownCloud" href={host.unassigned ? null : hostHref(host)} appHref={appHref} zoneSpend={landscape.cloudSpend} />
                  ))}
                </div>
              )}
            </Zone>
          </div>

          <div className="mt-[18px] grid gap-4 lg:grid-cols-[1fr_270px]">
            <Zone bucket="cloud" className={zoneClass("cloud")} title="Cloud (SaaS)"
              summary={[countLabel(landscape.saas.length, "app", "apps"), landscape.saasSpend > 0 ? compactMoney(landscape.saasSpend) + "/yr" : "", "run by the vendor"].filter(Boolean).join(" · ")}
              right={landscape.mappedSpend > 0 && landscape.saasSpend > 0 ? <span className="text-[12px] text-[#6b7289]">{Math.round((landscape.saasSpend / landscape.mappedSpend) * 100)}% of mapped spend</span> : null}
            >
              {landscape.saas.length === 0 ? (
                <EmptyZone>No SaaS apps yet.</EmptyZone>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(172px,1fr))] gap-[9px]">
                  {sortApps(landscape.saas, lens).map((app) => {
                    const dim = (lens === "spend" && app.spend === 0) || (lens === "risk" && !app.outOfSupport);
                    const top = lens === "spend" && app.spend > 0 && app.spend === Math.max(...landscape.saas.map((item) => item.spend));
                    return (
                      <div
                        key={app.id}
                        className={
                          "flex h-[42px] items-center justify-between gap-1.5 rounded-[9px] border bg-white pl-[9px] pr-2.5 text-[12.5px] font-medium text-[#2a3042] transition-opacity " +
                          (top ? "border-[#c9c4f5] ring-1 ring-[#c9c4f5] " : "border-[#e3e6ee] ") +
                          (lens === "risk" && app.outOfSupport ? "border-[#fecdd3] bg-[#fff1f2] " : "") +
                          (dim ? "opacity-50" : "")
                        }
                      >
                        <span className="flex min-w-0 items-center gap-[7px]">
                          <span className="flex h-5 w-5 flex-none items-center justify-center rounded-md bg-[#eeecfd] text-[10px] font-bold text-[#4a3fd1]">{app.name.trim().charAt(0).toUpperCase()}</span>
                          <Link href={appHref(app.id)} className="truncate hover:underline" data-testid="hosting-app" title={app.name}>{app.name}</Link>
                        </span>
                        {app.spend > 0 && (
                          <span className={"flex-none text-[11px] font-semibold " + (lens === "spend" ? "rounded-[5px] bg-[#eeecfd] px-[5px] py-px text-[#3f35b5]" : "text-[#5b6172]")}>{compactMoney(app.spend)}</span>
                        )}
                        {lens === "risk" && app.outOfSupport && <RosePill>EOL</RosePill>}
                      </div>
                    );
                  })}
                </div>
              )}
            </Zone>

            <Zone bucket="desktop" className={zoneClass("desktop") + " flex flex-col"} title="People's computers" right={<span className="text-[12.5px] text-[#6b7289]">{countLabel(landscape.desktop.length, "app", "apps")}</span>}>
              <div className="flex flex-1 flex-col rounded-[11px] border border-[#cdeee9] bg-[#f8fdfc] px-3.5 py-3.5">
                <div className="text-[12px] text-[#6b7289]">Installed desktop software</div>
                {landscape.desktop.length === 0 ? (
                  <p className="mt-3 text-[12.5px] text-[#8b90a0]">None recorded.</p>
                ) : (
                  <div className="mt-[13px] flex flex-wrap gap-1.5">
                    {sortApps(landscape.desktop, lens).map((app) => (
                      <AppChip key={app.id} app={app} href={appHref(app.id)} lens={lens} />
                    ))}
                  </div>
                )}
              </div>
            </Zone>
          </div>

          {landscape.unknown.length > 0 && (
            <section
              id="hosting-zone-unknown"
              data-testid="hosting-unknown"
              className={
                "mt-[18px] rounded-[14px] border border-dashed border-[#f3d38a] bg-gradient-to-b from-[#fffdf7] to-white px-4 pb-[15px] pt-3.5 " +
                (lens === "risk" ? "ring-2 ring-[#fcd34d] " : "") +
                zoneClass("unknown")
              }
            >
              <div className="mb-[11px] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-[9px] text-[14.5px] font-semibold text-[#1c2230]">
                  <span className="flex h-[26px] w-[26px] items-center justify-center rounded-lg bg-[#fef3c7] text-[#b45309]"><HelpCircle size={15} /></span>
                  {countLabel(landscape.unknown.length, "app without a location", "apps without a location")}
                  <small className="text-[12.5px] font-normal text-[#6b7289]">{canEdit ? "Tag one to place it on the map" : "Open an app to see its details"}</small>
                </div>
                {landscape.unknown.length > INLINE_UNKNOWN && (
                  <button
                    type="button"
                    data-testid="hosting-unknown-toggle"
                    onClick={() => { setExpanded((value) => !value); setFilter(""); }}
                    className="text-[12.5px] font-semibold text-[#5b4ce6] hover:underline"
                  >
                    {expanded ? "Show fewer" : "Show all " + landscape.unknown.length + " →"}
                  </button>
                )}
              </div>
              {expanded && (
                <input
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="Filter apps…"
                  aria-label="Filter apps without a location"
                  data-testid="hosting-unknown-filter"
                  className="mb-3 h-8 w-full max-w-xs rounded-lg border border-[#e3e6ee] bg-white px-2.5 text-[12.5px] outline-none focus:border-[#c9c4f5]"
                />
              )}
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {unknownShown.map((app) => (
                  <div key={app.id} data-testid="hosting-unknown-app" className="rounded-[10px] border border-[#ece7d8] bg-white px-[9px] py-2.5 pl-3">
                    <div className="flex flex-col items-start gap-1.5">
                      <Link href={appHref(app.id)} className="min-w-0 max-w-full truncate text-[12.5px] font-medium text-[#2a3042] hover:underline" data-testid="hosting-app" title={app.name}>{app.name}</Link>
                      {busyId === app.id ? (
                        <Loader2 size={14} className="animate-spin text-[#8b90a0]" aria-label="Saving" />
                      ) : canEdit ? (
                        <div className="flex flex-wrap gap-[3px]">
                          {TAGS.map((item) => (
                            <button
                              key={item.choice}
                              type="button"
                              disabled={busyId !== null}
                              data-testid={"hosting-tag-" + item.choice}
                              onClick={() => void tag(app.id, item.choice)}
                              className="whitespace-nowrap rounded-md border border-[#e3e6ee] bg-[#fafbfd] px-[5px] py-[3px] text-[10.5px] font-semibold text-[#5b6172] hover:border-[#c9c4f5] hover:bg-[#f4f3ff] hover:text-[#3f35b5] disabled:opacity-50"
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    {errors[app.id] && <p className="mt-1 text-[11.5px] text-[#b42318]" role="alert">Couldn&apos;t save: {errors[app.id]}</p>}
                  </div>
                ))}
                {expanded && unknownShown.length === 0 && <p className="text-[12.5px] text-[#8b90a0]">No apps match.</p>}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function sortApps(apps: LandscapeApp[], lens: Lens): LandscapeApp[] {
  if (lens === "spend") return [...apps].sort((a, b) => b.spend - a.spend || a.name.localeCompare(b.name));
  if (lens === "risk") return [...apps].sort((a, b) => Number(b.outOfSupport) - Number(a.outOfSupport) || a.name.localeCompare(b.name));
  return apps;
}

function sortHosts(hosts: LandscapeHost[], lens: Lens): LandscapeHost[] {
  const assigned = hosts.filter((host) => !host.unassigned);
  const rest = hosts.filter((host) => host.unassigned);
  if (lens === "spend") assigned.sort((a, b) => b.spend - a.spend || a.name.localeCompare(b.name));
  if (lens === "risk") assigned.sort((a, b) => Number(b.outOfSupport) - Number(a.outOfSupport) || Number(b.spof) - Number(a.spof) || b.dependents - a.dependents || a.name.localeCompare(b.name));
  return [...assigned, ...rest];
}

function Zone({ bucket, title, summary, right, className = "", children }: { bucket: HostingBucket; title: string; summary?: string; right?: React.ReactNode; className?: string; children: React.ReactNode }) {
  const style = ZONE_STYLE[bucket];
  return (
    <section id={"hosting-zone-" + bucket} data-testid={"hosting-group-" + bucket} className={card + " p-[18px] " + className}>
      <span className="absolute bottom-0 left-0 top-0 w-[3px]" style={{ background: style.accent }} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-[9px]">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg" style={{ background: style.iconBg, color: style.accent }}>{ZONE_ICON[bucket]}</span>
          <h2 className="text-[15px] font-semibold text-[#1c2230]">{title}</h2>
          {summary && <span className="ml-0.5 text-[12.5px] text-[#6b7289]" data-testid={"hosting-count-" + bucket}>{summary}</span>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function HostCard({ host, lens, tone, href, appHref, zoneSpend }: { host: LandscapeHost; lens: Lens; tone: "servers" | "ownCloud"; href: string | null; appHref: (id: string) => string; zoneSpend: number }) {
  const risky = host.outOfSupport || (lens === "risk" && host.spof);
  const dim = lens === "spend" && host.spend === 0 && zoneSpend > 0;
  const count = host.apps.length;
  return (
    <div
      data-testid={host.unassigned ? "hosting-unassigned" : "hosting-host-card"}
      className={
        "rounded-[11px] border px-3.5 pb-[15px] pt-3.5 transition-opacity " +
        (host.unassigned ? "border-dashed border-[#d6dae5] bg-[#fafbfd] sm:col-span-2 " : risky ? "border-[#fbd5da] bg-gradient-to-b from-[#fffbfb] to-white " : "border-[#e6e8ef] bg-[#fafbfd] ") +
        (dim ? "opacity-50" : "")
      }
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {href ? (
            <Link href={href} className="truncate text-[14px] font-semibold text-[#1c2230] hover:underline" data-testid="hosting-host">{host.name}</Link>
          ) : (
            <span className="truncate text-[14px] font-semibold text-[#4b5163]">{host.name}</span>
          )}
          {tone === "servers" && !host.unassigned && host.subtitle && <span className="text-[11.5px] font-medium text-[#8b90a0]">{host.subtitle}</span>}
          {tone === "ownCloud" && host.provider && (
            <span className="inline-flex h-5 items-center rounded-full border border-[#ddd6fe] bg-[#f5f3ff] px-[7px] text-[11px] font-semibold text-[#6d28d9]">{host.provider}</span>
          )}
        </div>
        <div className="flex flex-none items-center gap-[5px]">
          {tone === "ownCloud" && host.spend > 0 && <span className="text-[12px] font-semibold text-[#5b6172]">{compactMoney(host.spend)}/yr</span>}
          {host.outOfSupport && <RosePill>Out of support</RosePill>}
          {tone === "servers" && host.spof && (
            <span className="inline-flex h-5 items-center rounded-full border border-[#fde68a] bg-[#fffbeb] px-[7px] text-[11px] font-semibold text-[#b45309]" title="Several things depend on this host">SPOF</span>
          )}
        </div>
      </div>
      <div className="mt-[3px] text-[12px] text-[#6b7289]">
        {host.unassigned ? (
          countLabel(count, "app", "apps") + (tone === "servers" ? " not linked to a specific server" : " not linked to a specific tenant")
        ) : tone === "servers" ? (
          host.dependents >= 2 ? (
            <><b className="font-semibold text-[#be123c]">{host.dependents} dependents</b> · go down if this host fails</>
          ) : (
            count === 1 ? "1 app runs here" : countLabel(count, "app runs here", "apps run here")
          )
        ) : (
          countLabel(count, "app", "apps")
        )}
        {tone === "servers" && host.spend > 0 && <span> · {compactMoney(host.spend)}/yr</span>}
      </div>
      <div className="mt-[13px] flex flex-wrap gap-1.5">
        {sortApps(host.apps, lens).map((app) => (
          <AppChip key={app.id} app={app} href={appHref(app.id)} lens={lens} inUnassigned={host.unassigned} hostAtRisk={host.outOfSupport || host.spof} />
        ))}
      </div>
    </div>
  );
}

function AppChip({ app, href, lens, inUnassigned = false, hostAtRisk = false }: { app: LandscapeApp; href: string; lens: Lens; inUnassigned?: boolean; hostAtRisk?: boolean }) {
  const dim = (lens === "spend" && app.spend === 0) || (lens === "risk" && !app.outOfSupport && !hostAtRisk);
  return (
    <span
      className={
        "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[12.5px] font-medium shadow-[0_1px_1px_rgba(16,24,40,0.03)] transition-opacity " +
        (lens === "risk" && app.outOfSupport ? "border-[#fecdd3] bg-[#fff1f2] text-[#be123c] " : "border-[#e3e6ee] bg-white text-[#2a3042] ") +
        (dim ? "opacity-50" : "")
      }
    >
      <Link href={href} className="hover:underline" data-testid="hosting-app">{app.name}</Link>
      {app.unlinkedServer && !inUnassigned && <span className="text-[10.5px] font-medium text-[#8b90a0]" title="No server linked yet">no server linked</span>}
      {lens === "spend" && app.spend > 0 && <span className="rounded-[5px] bg-[#f3f4f8] px-[5px] py-px text-[11px] font-semibold text-[#6b7289]">{compactMoney(app.spend)}</span>}
    </span>
  );
}

function RosePill({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex h-5 items-center whitespace-nowrap rounded-full border border-[#fecdd3] bg-[#fff1f2] px-[7px] text-[11px] font-semibold text-[#be123c]">{children}</span>;
}

function EmptyZone({ children }: { children: React.ReactNode }) {
  return <p className="rounded-[11px] border border-dashed border-[#e3e6ee] bg-[#fafbfd] px-3.5 py-3 text-[12.5px] text-[#8b90a0]">{children}</p>;
}
