"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTenancy } from "@/lib/tenancy";
import { useModelCatalog } from "@/lib/use-model-catalog";
import { capabilityDomainFrom, capabilityRows } from "@/lib/capabilities";
import { l2Capabilities } from "@/lib/capability-assessment";
import {
  capabilityLensFrom,
  capabilityMapHref,
  capabilityPanelFrom,
  executiveMapHref,
  type ExecutiveMapQuery,
} from "@/lib/capability-detail";
import { CapabilityExecutiveView, type ExecutiveLens } from "@/components/capability-map/CapabilityExecutiveView";
import { ViewsNav } from "@/components/views/BackToViews";

/** Views › Capability map: how well the estate supports each part of the business. Read-only; edits happen in Model. */
export function ExecutiveCapabilityMap() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { basePath } = useTenancy();
  const catalog = useModelCatalog();
  const objects = useMemo(() => catalog.data?.objects ?? [], [catalog.data]);
  const edges = useMemo(() => catalog.data?.relationships ?? [], [catalog.data]);
  const catalogRows = useMemo(() => catalog.data?.rows ?? [], [catalog.data]);
  const rows = useMemo(() => capabilityRows(objects, edges), [objects, edges]);
  const l2Count = useMemo(() => l2Capabilities(objects).length, [objects]);
  const search = searchParams.toString();
  const focusDomainId = capabilityDomainFrom(search);
  const focusDomainName = focusDomainId ? objects.find((item) => item.id === focusDomainId)?.name ?? null : null;
  const panelId = capabilityPanelFrom(search);
  const lens = capabilityLensFrom(search) as ExecutiveLens;
  const query = (overrides: ExecutiveMapQuery = {}): ExecutiveMapQuery => ({ domain: focusDomainId, cap: panelId, lens, ...overrides });
  const push = (overrides: ExecutiveMapQuery) => router.push(executiveMapHref(basePath, query(overrides)));
  const modelHref = capabilityMapHref(basePath, { domain: focusDomainId });

  return (
    <div className="px-8 py-6" data-testid="views-capability-map">
      <ViewsNav />
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.16em] text-[#8b90a0]">VIEWS</p>
          <h1 className="text-[22px] font-semibold text-[#1c2230]">
            Capability map <span className="text-[14px] font-normal text-[#8b90a0]" data-testid="capability-map-count">{l2Count}</span>
          </h1>
          <p className="mt-0.5 text-[13.5px] text-[#6b7289]">How well the estate supports each part of the business</p>
        </div>
        <Link
          href={modelHref}
          data-testid="open-capabilities-in-model"
          className="whitespace-nowrap rounded-lg border border-[#e6e8ee] px-3 py-1.5 text-[13px] font-medium text-[#3f35b5] hover:bg-[#f4f3ff]"
        >
          Open Capabilities in Model →
        </Link>
      </div>

      {catalog.isLoading && !catalog.data ? (
        <p className="text-[13px] text-[#8b90a0]">Loading the map…</p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#e6e8ee] p-6 text-[13.5px] text-[#4b5163]" data-testid="views-capability-map-empty">
          No capabilities on the map yet.{" "}
          <Link href={capabilityMapHref(basePath)} className="font-medium text-[#4a43c9]">Build it in Model › Capabilities</Link>
        </div>
      ) : (
        <>
          <div className="mb-3 flex items-center gap-2 text-[13px] text-[#6b7289]" data-testid="capability-map-breadcrumb">
            {focusDomainName ? (
              <>
                <button type="button" onClick={() => push({ domain: null, cap: null })} className="font-medium text-[#4a43c9]">
                  All domains
                </button>
                <span className="text-[#c0c3cc]">/</span>
                <strong className="font-semibold text-[#1c2230]">{focusDomainName}</strong>
              </>
            ) : (
              <strong className="font-semibold text-[#1c2230]">All domains</strong>
            )}
          </div>
          <div data-testid="capability-map-view">
            <CapabilityExecutiveView
              objects={objects}
              edges={edges}
              rows={catalogRows}
              basePath={basePath}
              focusDomainId={focusDomainId}
              selectedId={panelId}
              lens={lens}
              onLens={(next) => push({ lens: next })}
              onOpenCap={(id, domainId) => push({ domain: focusDomainId || domainId, cap: id })}
              onOpenDomain={(id) => push({ domain: id, cap: null })}
              onClosePanel={() => push({ cap: null })}
            />
          </div>
        </>
      )}
    </div>
  );
}
