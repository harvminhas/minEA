"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Cloud, HelpCircle, Monitor, Server } from "lucide-react";
import { BackToViews } from "@/components/views/BackToViews";
import { ViewsPillBar } from "@/components/views/ViewsPillBar";
import { cameFromViews } from "@/lib/views-hub/routes";
import { useTenancy } from "@/lib/tenancy";
import { modelItemPath, reportsPath, sectionForKind } from "@/lib/mvp-paths";
import { countLabel } from "@/lib/labels";
import type { CatalogRow } from "@/lib/model-catalog";
import { useModelCatalog } from "@/lib/use-model-catalog";
import { useImpactGraph } from "@/lib/impact/use-impact-graph";
import { HOSTING_BUCKETS, hostingSplit, type HostingBucket, type HostingSplitApp } from "@/lib/views-hub/hosting-split";

const ICON: Record<HostingBucket, React.ReactNode> = {
  cloud: <Cloud size={14} />,
  ownCloud: <Cloud size={14} />,
  servers: <Server size={14} />,
  desktop: <Monitor size={14} />,
  unknown: <HelpCircle size={14} />,
};

const HINT: Record<HostingBucket, string> = {
  cloud: "Run by the vendor",
  ownCloud: "Our Azure, AWS or Google Cloud tenant / account",
  servers: "Runs on one of our servers or platforms",
  desktop: "Installed desktop software",
  unknown: "No location recorded yet. Set it on the app.",
};

/** Reports › Hosting map, and Views › Where things run: every app grouped by where it runs. */
export function HostingReport({ rows }: { rows: CatalogRow[] }) {
  const { basePath } = useTenancy();
  const fromViews = cameFromViews(useSearchParams());
  const catalog = useModelCatalog();
  const impact = useImpactGraph();
  const split = useMemo(() => hostingSplit(rows, impact.edges), [rows, impact.edges]);
  const loading = (catalog.isLoading && !catalog.data) || impact.isLoading;
  const shown = HOSTING_BUCKETS.filter((bucket) => split.groups[bucket.id].length > 0);

  const appHref = (app: HostingSplitApp) => modelItemPath(basePath, "applications", app.id);

  return (
    <div className="px-8 py-6" data-testid="hosting-report">
      <div className={`${fromViews ? "mb-2" : "mb-4"} flex items-center justify-between`}>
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
      <h1 className="text-[22px] font-semibold text-[#1c2230]">Where things run</h1>
      {loading ? (
        <p className="mt-3 text-[13px] text-[#8b90a0]">Loading…</p>
      ) : split.total === 0 ? (
        <p className="mt-3 text-[14px] text-[#6b7289]">No apps yet. Add apps and say where each one runs.</p>
      ) : (
        <>
          <p className="mb-5 mt-1 text-[14px] text-[#6b7289]" data-testid="hosting-summary">
            <span className="font-semibold text-[#1c2230]">{split.known} of {split.total} known</span>
            {" · "}
            <span className={split.unknown ? "font-semibold text-[#b45309]" : ""}>{split.unknown} unknown</span>
            {" · "}
            {countLabel(split.hosts, "server or platform linked", "servers & platforms linked")}
          </p>
          <div className="mb-5 flex h-3 overflow-hidden rounded-full bg-[#f3f4f8]">
            {HOSTING_BUCKETS.map((bucket) => (
              <span key={bucket.id} style={{ width: `${(split.counts[bucket.id] / split.total) * 100}%`, background: bucket.color }} />
            ))}
          </div>
          <div className="space-y-4">
            {shown.map((bucket) => (
              <section key={bucket.id} data-testid={`hosting-group-${bucket.id}`} className="overflow-hidden rounded-xl border border-[#e6e8ee] bg-white">
                <div className="flex items-center gap-2 border-b border-[#f3f4f8] px-4 py-2.5">
                  <span style={{ color: bucket.color }}>{ICON[bucket.id]}</span>
                  <h2 className="text-[14px] font-semibold text-[#1c2230]">{bucket.label}</h2>
                  <span className="rounded-full bg-[#f3f4f8] px-2 py-0.5 text-[11px] font-semibold text-[#4b5163]" data-testid={`hosting-count-${bucket.id}`}>{split.counts[bucket.id]}</span>
                  <span className="ml-auto text-[12px] text-[#8b90a0]">{HINT[bucket.id]}</span>
                </div>
                <ul className="divide-y divide-[#f3f4f8]">
                  {split.groups[bucket.id].map((app) => (
                    <li key={app.id} className="flex items-center justify-between gap-3 px-4 py-2 text-[13px]">
                      <Link href={appHref(app)} className="truncate font-medium text-[#3f35b5] hover:underline" data-testid="hosting-app">{app.name}</Link>
                      {app.hosts.length > 0 && (
                        <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                          {app.hosts.map((host) => (
                            <Link
                              key={host.id}
                              href={modelItemPath(basePath, sectionForKind(host.kind), host.id)}
                              className="rounded-full bg-[#f1f5f9] px-2 py-0.5 text-[11.5px] text-[#475569] hover:underline"
                              data-testid="hosting-host"
                            >
                              {bucket.id === "servers" ? "on " : ""}{host.name}
                            </Link>
                          ))}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <p className="mt-4 text-[12px] text-[#8b90a0]">
            Grouped by each app&apos;s &quot;Where does it run?&quot; choice. &quot;Our server&quot; counts once a server is linked.
          </p>
        </>
      )}
    </div>
  );
}
