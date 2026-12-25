"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTenancy } from "@/lib/tenancy";
import { askPath } from "@/lib/mvp-paths";
import { SampleCompanyBadge, SetupProgressCard } from "@/components/mvp/SetupProgressCard";
import { useWorkspaceSetup } from "@/lib/setup/use-setup";
import { useModelCatalog } from "@/lib/use-model-catalog";
import { useImpactGraph } from "@/lib/impact/use-impact-graph";
import { aiLandscape } from "@/lib/ai/landscape";
import { EXAMPLE_REPORT_STATS, REPORT_REGISTRY, reportCardBody } from "@/lib/reports/home";
import { reportHref, reportStat, reportStatsContext, type ReportStat } from "@/lib/reports/report-stats";
import { useHomeFavorites } from "@/lib/use-home-favorites";
import { FavoriteHint, FavoriteStar } from "@/components/home/FavoriteStar";

export function ReportsScreen() {
  const { basePath } = useTenancy();
  const params = useSearchParams();
  const group = params.get("group");
  const catalog = useModelCatalog();
  const impact = useImpactGraph();
  const rows = catalog.data?.rows ?? [];
  const [saved, setSaved] = useState<{ q: string; prose: string; at: string }[]>([]);
  const setup = useWorkspaceSetup();
  const blocked = setup.enabled && Boolean(catalog.data) && !setup.state.met;

  useEffect(() => {
    try {
      setSaved(JSON.parse(window.localStorage.getItem("bubomap-saved-asks") || "[]"));
    } catch {
      setSaved([]);
    }
  }, []);

  const objects = catalog.data?.objects;
  const relationships = catalog.data?.relationships;
  const ai = useMemo(() => aiLandscape({ objects: objects ?? [], relationships: relationships ?? [] }), [objects, relationships]);
  const statsContext = reportStatsContext({ rows, edges: impact.edges, objects: objects ?? [], relationships: relationships ?? [], ai });
  const shown = REPORT_REGISTRY.filter((item) => !group || item.category === group);
  const favorites = useHomeFavorites();

  const statFor = (id: string): ReportStat => {
    if (blocked) return EXAMPLE_REPORT_STATS[id] ?? { value: "—", detail: "" };
    return reportStat(id, statsContext);
  };

  return (
    <div className="px-8 py-6">
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-semibold text-[#1c2230]">Reports <span className="text-[14px] font-normal text-[#6b7289]">Ready-made answers to the questions you get asked most</span></h1>
        </div>
        <div className="flex items-center gap-4">
          <FavoriteHint text="Star a report to pin it to home" />
          <Link href={askPath(basePath)} className="rounded-lg border border-[#e6e8ee] px-3 py-1.5 text-[13px] font-medium text-[#3c4254]">
            Ask a new question
          </Link>
        </div>
      </div>
      {blocked && <SampleCompanyBadge className="mb-3" />}
      <div className="relative">
        <div className={blocked ? "pointer-events-none select-none opacity-40" : ""} aria-hidden={blocked || undefined}>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {shown.map((card) => {
          const stat = statFor(card.id);
          const href = reportHref(basePath, card.id);
          const ref = { kind: "report" as const, id: card.id };
          const pinned = favorites.has(ref);
          return (
            <Link key={card.id} href={href} data-report={card.id} className="relative rounded-xl border border-[#e6e8ee] p-4 hover:border-[#c9c6f5]">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 text-[14px] font-semibold text-[#1c2230]">{card.title}</div>
                <FavoriteStar pinned={pinned} disabled={favorites.full} onToggle={() => favorites.toggle(ref)} className="-mr-2 -mt-1.5" />
              </div>
              <p className="mt-1 min-h-[40px] text-[12px] leading-5 text-[#6b7289]">{reportCardBody(card)}</p>
              <div className={`mt-3 text-[18px] font-semibold ${stat.alert ? "text-[#b42318]" : "text-[#1c2230]"}`}>{stat.value}</div>
              {stat.detail && <div className="text-[12px] text-[#8b90a0]">{stat.detail}</div>}
            </Link>
          );
        })}
      </div>
        </div>
        {blocked && (
          <div className="absolute inset-0 flex items-start justify-center px-3 pt-16">
            <SetupProgressCard
              state={setup.state}
              gap={setup.gap}
              addLabel="+ Add apps here"
              sampleText={`You have ${setup.state.apps} app${setup.state.apps === 1 ? "" : "s"} so far. Until then this is a sample company; nothing here is saved to your workspace.`}
            />
          </div>
        )}
      </div>
      <div className="mt-8">
        <h2 className="mb-2 text-[13px] font-semibold text-[#1c2230]">Saved from Ask · {saved.length}</h2>
        {saved.length === 0 && <p className="text-[13px] text-[#8b90a0]">Save an answer and it will show up here on this browser.</p>}
        <div className="space-y-2">
          {saved.map((item) => (
            <Link key={item.at + item.q} href={askPath(basePath, item.q)} className="block rounded-xl border border-[#e6e8ee] px-4 py-3 hover:border-[#c9c6f5]">
              <div className="text-[14px] font-medium text-[#1c2230]">{item.q}</div>
              <p className="mt-1 line-clamp-2 text-[12px] text-[#6b7289]">{item.prose}</p>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
