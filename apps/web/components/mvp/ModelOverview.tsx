"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Check, RefreshCw, UploadCloud } from "lucide-react";
import type { MinEAObject, Relationship } from "@minea/types";
import { cn } from "@/lib/utils";
import { useTenancy } from "@/lib/tenancy";
import { usePermissions } from "@/lib/use-permissions";
import { catalogQueryKey, useModelCatalog } from "@/lib/use-model-catalog";
import type { CatalogRow } from "@/lib/model-catalog";
import { capabilityOpenPath, executiveMapPath } from "@/lib/capability-detail";
import { buildCapabilityTree, heatClass } from "@/lib/capability-tree";
import { domainIdentityColor, orderedDomainIdsFromTree } from "@/lib/capability-assessment";
import { CapabilityOnboarding } from "@/components/capability-map/CapabilityOnboarding";
import { OverviewSetupNotice } from "@/components/mvp/SetupProgressCard";
import { useWorkspaceSetup } from "@/lib/setup/use-setup";
import { useCompanyContext } from "@/lib/use-company-context";
import { usePlanFeatures } from "@/lib/use-plan-features";
import { businessGetStartedHref } from "@/lib/billing/business-request";
import { useAppStore } from "@/lib/store";
import {
  domainStripMeta,
  overviewCapabilityEmpty,
  type OverviewLens,
} from "@/lib/model-overview";
import {
  estateCompleteness,
  estateCostBreakdown,
  estateSnapshot,
  modelGuidance,
  type GuidanceItem,
} from "@/lib/model-overview-estate";

const TILE: Record<string, string> = {
  "c-good": "bg-emerald-50 border-emerald-200",
  "c-ok": "bg-lime-50 border-lime-200",
  "c-fair": "bg-orange-50 border-orange-200",
  "c-gap": "bg-red-50 border-red-200",
  "a-0": "border-dashed border-[#e6e8ee] bg-[#fafafb]",
};

const CARD = "rounded-xl border border-[#e6e8ee] bg-white";

export function ModelOverview({
  pending,
  failed,
  basePath,
}: {
  pending: boolean;
  failed: boolean;
  basePath: string;
}) {
  const catalog = useModelCatalog();
  const setup = useWorkspaceSetup();
  const objects = catalog.data?.objects ?? [];
  const relationships = catalog.data?.relationships ?? [];
  const rows = catalog.data?.rows ?? [];
  const showSetup = setup.enabled && Boolean(catalog.data) && !setup.state.met;

  if (failed) {
    return (
      <div className="px-8 py-8">
        <h1 className="text-[28px] font-semibold text-[#1c2230]">Overview</h1>
        <p className="mt-1 text-[14px] text-[#6b7289]">The model didn&apos;t load. Refresh the page to try again.</p>
      </div>
    );
  }
  if (pending || !catalog.data) {
    return (
      <div className="px-8 py-8">
        <h1 className="text-[28px] font-semibold text-[#1c2230]">Overview</h1>
        <p className="mt-1 text-[14px] text-[#6b7289]">Loading the model…</p>
      </div>
    );
  }

  return (
    <div className="px-8 py-8" data-testid="model-overview">
      <EstateOverview
        basePath={basePath}
        rows={rows}
        objects={objects}
        relationships={relationships}
        showSetup={showSetup}
        setup={setup}
      />
    </div>
  );
}

type SaveState = "idle" | "saving" | "saved" | "error";

function EstateOverview({
  basePath,
  rows,
  objects,
  relationships,
  showSetup,
  setup,
}: {
  basePath: string;
  rows: CatalogRow[];
  objects: MinEAObject[];
  relationships: Relationship[];
  showSetup: boolean;
  setup: ReturnType<typeof useWorkspaceSetup>;
}) {
  const { orgSlug, workspaceSlug } = useTenancy();
  const { canEdit } = usePermissions();
  const queryClient = useQueryClient();
  const company = useCompanyContext();
  const { plan } = usePlanFeatures();
  const activeOrg = useAppStore((state) => state.activeOrg);
  const isBusiness = plan === "business";

  const snapshot = useMemo(() => estateSnapshot(objects, relationships, rows), [objects, relationships, rows]);
  const breakdown = useMemo(() => estateCostBreakdown(objects, relationships, rows), [objects, relationships, rows]);
  const completeness = useMemo(() => estateCompleteness(snapshot), [snapshot]);

  const [interviewOpen, setInterviewOpen] = useState(false);
  const contextRef = useRef<HTMLTextAreaElement>(null);

  // Company context draft (auto-saves on blur and after a short pause).
  const [draft, setDraft] = useState("");
  const [website, setWebsite] = useState("");
  const hydrated = useRef(false);
  const savedContext = useRef("");
  const savedWebsite = useRef("");
  const [contextState, setContextState] = useState<SaveState>("idle");
  const [websiteState, setWebsiteState] = useState<SaveState>("idle");
  const [guidanceStamp, setGuidanceStamp] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!company.loaded || hydrated.current) return;
    hydrated.current = true;
    setDraft(company.data.companyContext);
    setWebsite(company.data.companyWebsite);
    savedContext.current = company.data.companyContext;
    savedWebsite.current = company.data.companyWebsite;
    if (company.data.companyContext || company.data.companyWebsite) setContextState("saved");
  }, [company.loaded, company.data]);

  const saveContext = useCallback(async () => {
    if (!hydrated.current || draft === savedContext.current) return;
    setContextState("saving");
    try {
      await company.save({ companyContext: draft });
      savedContext.current = draft;
      setContextState("saved");
    } catch {
      setContextState("error");
    }
  }, [company, draft]);

  useEffect(() => {
    if (!hydrated.current || draft === savedContext.current) return;
    const timer = window.setTimeout(() => void saveContext(), 900);
    return () => window.clearTimeout(timer);
  }, [draft, saveContext]);

  const saveWebsite = useCallback(async () => {
    const next = website.trim();
    if (!hydrated.current) return;
    if (next === savedWebsite.current) {
      if (next) setWebsiteState("saved");
      return;
    }
    setWebsiteState("saving");
    try {
      await company.save({ companyWebsite: next });
      savedWebsite.current = next;
      setWebsite(next);
      setWebsiteState("saved");
    } catch {
      setWebsiteState("error");
    }
  }, [company, website]);

  const refreshGuidance = async () => {
    setRefreshing(true);
    try {
      await saveContext();
      await saveWebsite();
      await Promise.all([
        company.refetch(),
        queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) }),
      ]);
      setGuidanceStamp(Date.now());
    } finally {
      setRefreshing(false);
    }
  };

  const guidance = useMemo(
    () => modelGuidance(snapshot, { companyContext: draft || company.data.companyContext, companyWebsite: website }, basePath),
    [snapshot, draft, company.data.companyContext, website, basePath],
  );

  const openInterview = () => {
    setInterviewOpen(true);
    window.setTimeout(() => {
      document.querySelector<HTMLElement>('[data-testid="overview-map-setup"]')?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  };

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["capability-map", orgSlug, workspaceSlug] });
    void queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
    setInterviewOpen(false);
  };

  const onGuidance = (item: GuidanceItem) => {
    if (item.action === "capability-interview") openInterview();
    if (item.action === "focus-context") contextRef.current?.focus();
  };

  const statusLabel = (state: SaveState) =>
    state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state === "error" ? "Couldn't save" : "";

  const appsHref = `${basePath}/model/applications`;
  const agentsHref = `${basePath}/model/agents`;
  const capsHref = `${basePath}/model/capabilities`;
  const blueprintsHref = `${basePath}/architecture/reference`;

  return (
    <>
      <h1 className="text-[28px] font-semibold text-[#1c2230]">Overview</h1>
      <p className="mt-1 text-[14px] text-[#6b7289]">
        Your architecture estate and company context, used across Ask, Capabilities and AI suggestions.
      </p>
      {showSetup && (
        <div className="mt-3" data-testid="overview-first-run">
          <OverviewSetupNotice state={setup.state} />
        </div>
      )}

      {/* Estate snapshot */}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="estate-snapshot">
        <KpiCard href={appsHref} label="Applications" value={String(snapshot.applications)} testId="kpi-applications">
          {snapshot.activeApplications} active · {snapshot.unownedApplications} unowned apps
        </KpiCard>
        <KpiCard
          href={agentsHref}
          label="AI Agents"
          value={String(snapshot.agents)}
          tone={snapshot.shadowAgents > 0 ? "amber" : undefined}
          testId="kpi-agents"
        >
          {snapshot.shadowAgents} shadow / unreviewed
        </KpiCard>
        <div className={cn(CARD, "px-4 py-3")} data-testid="kpi-capabilities">
          <div className="text-[12px] font-medium text-[#6b7289]">Capabilities</div>
          {snapshot.capabilitiesEmpty ? (
            <>
              <div className="mt-1 text-[18px] font-semibold text-[#1c2230]">Not mapped yet</div>
              <button
                type="button"
                data-testid="kpi-generate-map"
                onClick={openInterview}
                className="mt-0.5 text-[12.5px] font-medium text-[#4f46e5] hover:underline"
              >
                Generate map →
              </button>
            </>
          ) : (
            <>
              <div className="mt-1 text-[24px] font-semibold text-[#1c2230]">{snapshot.capabilities}</div>
              <Link href={capsHref} className="mt-0.5 inline-block text-[12.5px] text-[#6b7289] hover:text-[#4f46e5]">
                View capabilities →
              </Link>
            </>
          )}
        </div>
        <KpiCard href={blueprintsHref} label="Reference architectures" value={String(snapshot.blueprintFamilies)} testId="kpi-blueprints">
          {snapshot.approvedBlueprints} approved · {snapshot.driftedAgents} drifted {snapshot.driftedAgents === 1 ? "agent" : "agents"}
        </KpiCard>
        <div className={cn(CARD, "px-4 py-3")} data-testid="kpi-cost">
          <div className="text-[12px] font-medium text-[#6b7289]">Annual run cost</div>
          <div className="mt-1 text-[24px] font-semibold text-[#1c2230]">{snapshot.annualCostLabel}</div>
          <div className="mt-0.5 text-[12.5px] text-[#6b7289]">across {snapshot.pricedApplications} priced apps</div>
        </div>
      </div>

      {/* Company context + Model guidance */}
      <div className="mt-3 grid items-start gap-3 lg:grid-cols-[3fr_2fr]">
        <section className={cn(CARD, "p-4")} data-testid="company-context-card">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-semibold text-[#1c2230]">Company context</h2>
            <span className="rounded-full bg-[#f1f0fb] px-2 py-0.5 text-[11px] font-medium text-[#5b4ce6]">
              Used by Ask &amp; AI suggestions
            </span>
            <span
              className={cn("ml-auto text-[12px]", contextState === "error" ? "text-[#b42318]" : "text-[#8b90a0]")}
              data-testid="company-context-status"
              aria-live="polite"
            >
              {statusLabel(contextState)}
            </span>
          </div>
          <p className="mt-1 text-[12.5px] text-[#6b7289]">
            Describe what your business does, your architecture principles, and current priorities. BuboMap uses this to
            tailor guidance and suggestions across your model.
          </p>
          <textarea
            ref={contextRef}
            data-testid="company-context-input"
            aria-label="Company context"
            value={draft}
            readOnly={!canEdit}
            onChange={(e) => {
              setDraft(e.target.value);
              if (contextState !== "idle") setContextState("idle");
            }}
            onBlur={() => void saveContext()}
            rows={6}
            placeholder="e.g. Regional homebuilder operating in 3 provinces. Priorities: consolidate overlapping CRM tools, move core systems to cloud, and govern AI agents before scaling."
            className="mt-3 w-full resize-y rounded-lg border border-[#e6e8ee] px-3 py-2 text-[13px] leading-relaxed text-[#1c2230] outline-none focus:border-[#5b4ce6]"
          />

          <label className="mt-3 block">
            <span className="mb-1 block text-[12.5px] font-medium text-[#3c4254]">
              Website <span className="font-normal text-[#8b90a0]">(optional)</span>
            </span>
            <span className="relative block">
              <input
                data-testid="company-website-input"
                aria-label="Website"
                value={website}
                readOnly={!canEdit}
                onChange={(e) => {
                  setWebsite(e.target.value);
                  setWebsiteState("idle");
                }}
                onBlur={() => void saveWebsite()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveWebsite();
                  }
                }}
                placeholder="https://"
                className="w-full rounded-lg border border-[#e6e8ee] py-2 pl-3 pr-20 text-[13px] text-[#1c2230] outline-none focus:border-[#5b4ce6]"
              />
              <span className="absolute inset-y-0 right-1.5 flex items-center gap-1.5">
                {websiteState !== "idle" && (
                  <span className={cn("text-[11.5px]", websiteState === "error" ? "text-[#b42318]" : "text-[#8b90a0]")} data-testid="company-website-status">
                    {statusLabel(websiteState)}
                  </span>
                )}
                {canEdit && (
                  <button
                    type="button"
                    data-testid="company-website-confirm"
                    aria-label="Save website"
                    title="Save website"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void saveWebsite()}
                    className={cn(
                      "inline-flex h-6 w-6 items-center justify-center rounded-md border transition-colors",
                      websiteState === "saved"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-600"
                        : "border-[#e0ddf9] bg-[#f6f5ff] text-[#5b4ce6] hover:bg-[#ece9ff]",
                    )}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                )}
              </span>
            </span>
          </label>

          {/* Documents & reference files */}
          <div
            className="mt-4 rounded-xl border-2 border-dashed border-[#cfcaf7] bg-[#f8f7ff] px-5 py-5"
            data-testid="documents-dropzone"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-[#5b4ce6] shadow-xs ring-1 ring-[#e0ddf9]">
                <UploadCloud className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[14.5px] font-semibold text-[#1c2230]">Documents &amp; reference files</h3>
                  <span className="rounded-full bg-[#5b4ce6] px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-white">
                    Business
                  </span>
                </div>
                <p className="mt-1 text-[12.5px] leading-snug text-[#5b6170]">
                  Drop strategy decks, architecture standards, vendor contracts, or diagrams to enrich AI guidance across your model.
                </p>
                {isBusiness && (
                  <p className="mt-1 text-[12px] text-[#6b7289]" data-testid="documents-business-ready">
                    Included in your Business plan. Your saved company context above is used by AI guidance today.
                  </p>
                )}
              </div>
              {!isBusiness && (
                <Link
                  href={businessGetStartedHref({ org: activeOrg?.slug ?? orgSlug, from: "overview_documents" })}
                  data-testid="documents-upgrade"
                  className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[#5b4ce6] px-3.5 py-2 text-[13px] font-semibold text-white shadow-xs hover:bg-[#4c3ed4]"
                >
                  Upgrade to Business
                </Link>
              )}
            </div>
          </div>
        </section>

        <section className={cn(CARD, "p-4")} data-testid="model-guidance-card">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-[#1c2230]">Model guidance</h2>
            <button
              type="button"
              data-testid="refresh-guidance"
              onClick={() => void refreshGuidance()}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#e6e8ee] bg-white px-2.5 py-1 text-[12px] font-medium text-[#3c4254] hover:bg-[#f6f7f9] disabled:opacity-60"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              Refresh guidance
            </button>
          </div>
          <p className="mt-1 text-[12.5px] text-[#6b7289]">
            Based on your company context and {snapshot.applications} {snapshot.applications === 1 ? "application" : "applications"}
          </p>
          {guidance.length === 0 ? (
            <p className="mt-3 text-[13px] text-[#8b90a0]">No gaps flagged right now.</p>
          ) : (
            <ol className="mt-3 flex flex-col gap-3">
              {guidance.map((item, index) => (
                <li key={item.id} className="flex gap-2.5" data-testid={`guidance-${item.id}`}>
                  <span className="mt-0.5 inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full bg-[#ece9ff] text-[11px] font-semibold text-[#3f35b5]">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-[#1c2230]">{item.title}</div>
                    <p className="mt-0.5 text-[12.5px] leading-snug text-[#5b6170]">{item.detail}</p>
                    {item.action === "link" && item.href ? (
                      <Link href={item.href} className="mt-1 inline-block text-[12.5px] font-medium text-[#4f46e5] hover:underline">
                        {item.actionLabel}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onGuidance(item)}
                        className="mt-1 text-[12.5px] font-medium text-[#4f46e5] hover:underline"
                      >
                        {item.actionLabel}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {guidanceStamp && (
            <p className="mt-3 text-[11.5px] text-[#8b90a0]" data-testid="guidance-refreshed">
              Guidance refreshed just now
            </p>
          )}
        </section>
      </div>

      {interviewOpen && snapshot.capabilitiesEmpty && (
        <div className="mt-3" data-testid="overview-map-setup">
          {canEdit ? (
            <CapabilityOnboarding onSaved={refresh} />
          ) : (
            <p className="text-[13px] text-[#6b7289]">No capabilities yet.</p>
          )}
        </div>
      )}

      {/* Annual run cost + Model completeness */}
      <div className="mt-3 grid items-start gap-3 lg:grid-cols-2">
        <section className={cn(CARD, "p-4")} data-testid="overview-cost-breakdown">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="text-[14px] font-medium text-[#1c2230]">Annual run cost</h2>
            <Link href={`${basePath}/reports/spend`} className="text-[13px] font-medium text-[#5b4ce6]">
              View spend
            </Link>
          </div>
          <p className="mb-2 text-[12.5px] text-[#6b7289]">
            {snapshot.annualCostLabel}/yr total · {snapshot.uncostedApplications} {snapshot.uncostedApplications === 1 ? "app" : "apps"} missing cost
            {breakdown.basis === "domain" ? " · by business domain" : breakdown.basis === "category" ? " · by category" : ""}
          </p>
          {breakdown.rows.length === 0 ? (
            <p className="text-[13px] text-[#8b90a0]">No spend recorded yet.</p>
          ) : (
            <CostBars rows={breakdown.rows} />
          )}
        </section>
        <section className={cn(CARD, "p-4")} data-testid="overview-completeness">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="text-[14px] font-medium text-[#1c2230]">Model completeness</h2>
            <span className="text-[12px] text-[#8b90a0]">4 checks across your estate</span>
          </div>
          <div className="flex flex-col gap-2.5">
            {completeness.map((row) => (
              <div key={row.id} className="grid grid-cols-[170px_1fr_44px] items-center gap-3 text-[13px]">
                <span className="text-[#1c2230]">{row.label}</span>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#eef0f4]">
                  <div
                    className={cn("h-full rounded-full", row.pct === 0 ? "bg-[#f0b45a]" : row.pct < 70 ? "bg-[#8b80ee]" : "bg-[#5b4ce6]")}
                    style={{ width: `${row.pct}%` }}
                  />
                </div>
                <span className={cn("text-right font-semibold", row.pct === 0 ? "text-[#b45309]" : "text-[#1c2230]")}>{row.pct}%</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {!snapshot.capabilitiesEmpty && (
        <div className="mt-4" data-testid="overview-capability-coverage">
          <CapabilityCoverage basePath={basePath} rows={rows} objects={objects} relationships={relationships} />
        </div>
      )}
    </>
  );
}

function KpiCard({
  href,
  label,
  value,
  tone,
  testId,
  children,
}: {
  href: string;
  label: string;
  value: string;
  tone?: "amber";
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      data-testid={testId}
      className={cn(
        "block rounded-xl border px-4 py-3 transition-colors",
        tone === "amber" ? "border-[#f5d7a8] bg-[#fffaf0] hover:bg-[#fff6e3]" : "border-[#e6e8ee] bg-white hover:bg-[#fafafb]",
      )}
    >
      <div className={cn("text-[12px] font-medium", tone === "amber" ? "text-amber-900" : "text-[#6b7289]")}>{label}</div>
      <div className="mt-1 text-[24px] font-semibold text-[#1c2230]">{value}</div>
      <div className={cn("mt-0.5 text-[12.5px]", tone === "amber" ? "font-medium text-amber-800" : "text-[#6b7289]")}>{children}</div>
    </Link>
  );
}

function CostBars({ rows }: { rows: { id: string; name: string; cost: number; costLabel: string }[] }) {
  const max = Math.max(0, ...rows.map((row) => row.cost));
  return (
    <div className="flex flex-col gap-2">
      {rows.map((row) => (
        <div key={row.id}>
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="truncate text-[#1c2230]">{row.name}</span>
            <span className="font-semibold text-[#1c2230]">{row.costLabel}</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#eef0f4]">
            <div className="h-full rounded-full bg-[#5b4ce6]" style={{ width: `${max ? Math.round((100 * row.cost) / max) : 0}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Existing capability coverage heatmap by domain (kept when the capability map has content). */
function CapabilityCoverage({
  basePath,
  rows,
  objects,
  relationships,
}: {
  basePath: string;
  rows: CatalogRow[];
  objects: MinEAObject[];
  relationships: Relationship[];
}) {
  const [lens, setLens] = useState<OverviewLens>("coverage");
  const tree = useMemo(() => buildCapabilityTree(objects, relationships, rows), [objects, relationships, rows]);
  const estateIds = useMemo(() => orderedDomainIdsFromTree(tree), [tree]);
  const domains = tree.filter((node) => node.id !== "no-domain");

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="mb-1 text-[11px] font-semibold tracking-[0.08em] text-[#8b90a0]">COLOUR BY</div>
          <div className="flex gap-1" role="tablist" aria-label="Colour by">
            {(["coverage", "support"] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={lens === item}
                data-testid={`overview-lens-${item}`}
                onClick={() => setLens(item)}
                className={cn(
                  "border-b-2 px-2 pb-1 text-[13px]",
                  lens === item ? "border-[#1c2230] font-semibold text-[#1c2230]" : "border-transparent text-[#5b6170]",
                )}
              >
                {item === "coverage" ? "Coverage" : "Support"}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 pb-1 text-[12.5px] text-[#3d4354]">
          {lens === "coverage" ? (
            <>
              <Legend swatch="bg-emerald-50 border-emerald-200" label="Covered" />
              <Legend swatch="bg-lime-50 border-lime-200" label="Mostly" />
              <Legend swatch="bg-orange-50 border-orange-200" label="Partial" />
              <Legend swatch="bg-red-50 border-red-200" label="No app" />
            </>
          ) : (
            <>
              <Legend swatch="bg-emerald-50 border-emerald-200" label="Strong" />
              <Legend swatch="bg-orange-50 border-orange-200" label="Adequate" />
              <Legend swatch="bg-red-50 border-red-200" label="Weak" />
              <Legend swatch="border-dashed border-[#e6e8ee] bg-[#fafafb]" label="No score" />
            </>
          )}
        </div>
      </div>

      <div className="mt-2 rounded-xl border border-[#e6e8ee] p-3" data-testid="overview-map-strip">
        <div className="mb-2 flex items-baseline justify-between px-1">
          <h2 className="text-[14px] font-medium text-[#1c2230]">Support by area</h2>
          <Link href={executiveMapPath(basePath)} data-testid="overview-open-map" className="text-[13px] font-medium text-[#5b4ce6]">
            Open map ↗
          </Link>
        </div>
        <div className="flex flex-col gap-1.5">
          {domains.map((domain) => {
            const identity = domainIdentityColor(domain.id, estateIds);
            const metric = lens === "support" ? "fitness" : "coverage";
            return (
              <div
                key={domain.id}
                className="grid grid-cols-[200px_1fr] items-center gap-3 rounded-[10px] py-1.5 pl-3 pr-2.5"
                style={{ background: `rgba(${identity.rgb}, 0.045)`, boxShadow: `inset 3px 0 0 rgb(${identity.rgb})` }}
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-[#1c2230]">{domain.name}</div>
                  <div className="text-[11.5px] text-[#8b90a0]">{domainStripMeta(domain, lens)}</div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {domain.children.map((child) => (
                    <Link
                      key={child.id}
                      href={capabilityOpenPath(basePath, child.id, objects)}
                      title={child.name}
                      className={cn("h-[22px] w-[22px] rounded-[4px] border", TILE[heatClass(child, metric)] ?? TILE["a-0"])}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("inline-block h-3.5 w-3.5 rounded-[3px] border", swatch)} />
      {label}
    </span>
  );
}
