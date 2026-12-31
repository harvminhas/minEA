"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Bot,
  ChevronRight,
  GitBranch,
  LayoutGrid,
  Plus,
  Table2,
  User,
  UserX,
} from "lucide-react";
import { useModelCatalog } from "@/lib/use-model-catalog";
import { useTenancy } from "@/lib/tenancy";
import { usePermissions } from "@/lib/use-permissions";
import { modelPath } from "@/lib/mvp-paths";
import { cn } from "@/lib/utils";
import { AiTable } from "@/components/mvp/AiTables";
import { AddAgentsModal } from "@/components/ai/AddAgentsModal";
import { AgentDetailDrawer } from "@/components/ai/AgentDetailDrawer";
import {
  buildAgentViewModels,
  computeAgentKpis,
  workspaceHasApprovedBlueprint,
  groupAgents,
  matchesAgentQuickFilter,
  type AgentGroupBy,
  type AgentLens,
  type AgentQuickFilter,
  type AgentStatusKey,
  type AgentViewModel,
} from "@/lib/ai/agents-page";

interface AiAgentsPageProps {
  initialTab?: "agents" | "models";
  selectedId?: string;
}

const STATUS_BADGE: Record<AgentStatusKey, string> = {
  live: "bg-emerald-50 text-emerald-700 border-emerald-200",
  pilot: "bg-indigo-50 text-indigo-700 border-indigo-200",
  shadow: "bg-amber-50 text-amber-800 border-amber-300",
  retired: "bg-slate-100 text-slate-600 border-slate-200",
};

function formatMonthly(amount: number): string {
  if (!amount) return "$0/mo";
  return "$" + amount.toLocaleString("en-US") + "/mo";
}

function formatAnnualShort(amount: number): string {
  if (!amount) return "$0 / yr";
  if (amount >= 1000) return "$" + (amount / 1000).toFixed(1) + "k / yr";
  return "$" + amount.toLocaleString("en-US") + " / yr";
}

export function AiAgentsPage({ initialTab = "agents", selectedId }: AiAgentsPageProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { basePath } = useTenancy();
  const { canEdit, canDelete } = usePermissions();
  const catalog = useModelCatalog();

  const objects = catalog.data?.objects ?? [];
  const relationships = catalog.data?.relationships ?? [];

  const [tab, setTab] = useState<"agents" | "models">(initialTab);
  const [lens, setLens] = useState<AgentLens>("security");
  const [groupBy, setGroupBy] = useState<AgentGroupBy>("business_area");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [quickFilter, setQuickFilter] = useState<AgentQuickFilter>("all");
  const [activeAgentId, setActiveAgentId] = useState<string | null>(
    selectedId ?? searchParams.get("selected")
  );
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const paramId = selectedId ?? searchParams.get("selected");
    if (paramId) setActiveAgentId(paramId);
  }, [selectedId, searchParams]);

  const agents = useMemo(
    () => buildAgentViewModels(objects, relationships),
    [objects, relationships]
  );
  const modelCount = useMemo(
    () => objects.filter((o) => o.type === "ai_model").length,
    [objects]
  );
  const kpis = useMemo(() => computeAgentKpis(agents), [agents]);
  const hasApprovedBlueprint = useMemo(() => workspaceHasApprovedBlueprint(objects), [objects]);

  const filteredAgents = useMemo(
    () => agents.filter((a) => matchesAgentQuickFilter(a, quickFilter)),
    [agents, quickFilter]
  );
  const groups = useMemo(
    () => groupAgents(filteredAgents, groupBy),
    [filteredAgents, groupBy]
  );

  const selectedAgent = useMemo(
    () => (activeAgentId ? agents.find((a) => a.id === activeAgentId) ?? null : null),
    [agents, activeAgentId]
  );

  const openAgent = (agent: AgentViewModel) => {
    setActiveAgentId(agent.id);
  };

  const closeDrawer = () => {
    setActiveAgentId(null);
    if (selectedId) {
      router.replace(modelPath(basePath, "agents"), { scroll: false });
    }
  };

  const switchTab = (next: "agents" | "models") => {
    setTab(next);
    router.replace(modelPath(basePath, next === "models" ? "ai-models" : "agents"), {
      scroll: false,
    });
  };

  const toggleKpiFilter = (target: AgentQuickFilter) => {
    setQuickFilter((cur) => (cur === target ? "all" : target));
  };

  const counts = useMemo(
    () => ({
      all: agents.length,
      shadow: agents.filter((a) => a.isShadowOrUnreviewed).length,
      unowned: agents.filter((a) => a.isUnowned).length,
      writes: agents.filter((a) => a.writesData).length,
      pii: agents.filter((a) => a.touchesPii).length,
      drift: agents.filter((a) => a.isOffPatternOrDrift).length,
    }),
    [agents]
  );

  return (
    <div className="px-6 py-5 max-w-[1360px]" data-testid="ai-agents-page">
      {/* Breadcrumb — always starts with Business */}
      <nav className="flex items-center gap-1.5 text-[12px] text-[#8b90a0] mb-1.5" aria-label="Breadcrumb">
        <Link href={modelPath(basePath, "overview")} className="hover:text-[#5b4ce6]">
          Business
        </Link>
        <ChevronRight className="w-3.5 h-3.5 text-[#b4b8c5]" />
        <span className="font-medium text-[#1c2230]">AI Agents</span>
      </nav>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div>
          <p className="text-[10.5px] font-semibold tracking-[0.14em] text-[#8b90a0] uppercase">
            WHAT THE BUSINESS AUTOMATES
          </p>
          <div className="flex flex-wrap items-center gap-3 mt-0.5">
            <h1 className="text-[24px] font-bold tracking-tight text-[#1c2230]">AI Agents</h1>
            <div className="inline-flex rounded-lg border border-[#e2e5ee] bg-white p-0.5 text-[12.5px]">
              <button
                type="button"
                data-testid="ai-tab-agents"
                onClick={() => switchTab("agents")}
                className={cn(
                  "rounded-md px-3 py-1 font-medium transition-colors",
                  tab === "agents"
                    ? "bg-[#ece9ff] text-[#3f35b5] font-semibold"
                    : "text-[#6b7289] hover:text-[#1c2230]"
                )}
              >
                Agents ({agents.length})
              </button>
              <button
                type="button"
                data-testid="ai-tab-models"
                onClick={() => switchTab("models")}
                className={cn(
                  "rounded-md px-3 py-1 font-medium transition-colors",
                  tab === "models"
                    ? "bg-[#ece9ff] text-[#3f35b5] font-semibold"
                    : "text-[#6b7289] hover:text-[#1c2230]"
                )}
              >
                Models ({modelCount})
              </button>
            </div>
          </div>
          <p className="text-[13px] text-[#6b7289] mt-1">
            AI agents across your organisation: who owns them, what they can access, reference architecture alignment, and what they cost.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {tab === "agents" && canEdit && (
            <button
              type="button"
              data-testid="add-agents-btn"
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#5b4ce6] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#4c3ed4] shadow-xs transition-colors"
            >
              <Plus className="w-4 h-4" />
              Add agents
            </button>
          )}
        </div>
      </div>

      {tab === "models" ? (
        <div className="rounded-2xl border border-[#e6e8ee] bg-white p-4">
          <AiTable type="ai_model" selectedId={selectedId} hideHeader />
        </div>
      ) : (
        <>
          {/* 5-card KPI strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mb-5" data-testid="ai-agents-kpi-strip">
            {/* 1. Active & Pilot */}
            <button
              type="button"
              onClick={() => setQuickFilter("all")}
              className={cn(
                "text-left rounded-2xl border bg-white px-4 py-3.5 transition-all hover:border-[#c8ccf0]",
                quickFilter === "all" ? "border-[#d8dce8]" : "border-[#e6e8ee]"
              )}
            >
              <p className="text-[12px] font-medium text-[#4b5163]">Active &amp; Pilot</p>
              <p className="text-[26px] font-bold text-[#1c2230] leading-tight mt-1">
                {kpis.activeAndPilot}
              </p>
              <p className="text-[11.5px] text-[#8b90a0] mt-1">
                {kpis.liveCount} live · {kpis.pilotCount} pilot
              </p>
            </button>

            {/* 2. Shadow / Unreviewed */}
            <button
              type="button"
              onClick={() => toggleKpiFilter("shadow")}
              className={cn(
                "text-left rounded-2xl border border-l-[3px] px-4 py-3.5 transition-all",
                kpis.shadowCount > 0
                  ? "border-amber-200 border-l-amber-500 bg-amber-50/60 hover:bg-amber-50"
                  : "border-[#e6e8ee] border-l-slate-300 bg-white",
                quickFilter === "shadow" && "ring-2 ring-amber-400/60"
              )}
            >
              <p className="text-[12px] font-medium text-amber-950">Shadow / Unreviewed</p>
              <p className="text-[26px] font-bold text-amber-700 leading-tight mt-1">
                {kpis.shadowCount}
              </p>
              <p className="text-[11.5px] font-medium text-amber-800/90 mt-1">
                {kpis.shadowCount > 0 ? "Need review" : agents.length === 0 ? "No agents yet" : "All reviewed"}
              </p>
            </button>

            {/* 3. Platforms in use */}
            <button
              type="button"
              onClick={() => setGroupBy("platform")}
              className="text-left rounded-2xl border border-[#e6e8ee] bg-white px-4 py-3.5 transition-all hover:border-[#c8ccf0]"
            >
              <p className="text-[12px] font-medium text-[#4b5163]">Platforms in use</p>
              <p className="text-[26px] font-bold text-[#1c2230] leading-tight mt-1">
                {kpis.platformCount}
              </p>
              <p className="text-[11.5px] text-[#8b90a0] mt-1 truncate">
                {kpis.platformNames.length > 0 ? kpis.platformNames.join(" · ") : "No platforms linked"}
              </p>
            </button>

            {/* 4. High-risk access */}
            <button
              type="button"
              onClick={() => toggleKpiFilter("writes")}
              className={cn(
                "text-left rounded-2xl border border-l-[3px] px-4 py-3.5 transition-all",
                kpis.highRiskCount > 0
                  ? "border-red-200 border-l-red-500 bg-red-50/50 hover:bg-red-50"
                  : "border-[#e6e8ee] border-l-slate-300 bg-white",
                quickFilter === "writes" && "ring-2 ring-red-400/50"
              )}
            >
              <p className="text-[12px] font-medium text-red-950">High-risk access</p>
              <p className="text-[26px] font-bold text-red-700 leading-tight mt-1">
                {kpis.highRiskCount}
              </p>
              <p className="text-[11.5px] font-medium text-red-700/90 mt-1">
                Autonomous + writes or PII
              </p>
            </button>

            {/* 5. Est. monthly spend */}
            <button
              type="button"
              onClick={() => setLens("cost")}
              className="text-left rounded-2xl border border-[#e6e8ee] bg-white px-4 py-3.5 transition-all hover:border-[#c8ccf0]"
            >
              <p className="text-[12px] font-medium text-[#4b5163]">Est. monthly spend</p>
              <p className="text-[24px] font-bold text-[#1c2230] leading-tight mt-1">
                {"$"}{kpis.totalMonthlySpend.toLocaleString("en-US")}
                <span className="text-[13px] font-medium text-[#6b7289]">/mo</span>
              </p>
              <p className="text-[11.5px] text-[#8b90a0] mt-1">
                {formatAnnualShort(kpis.totalAnnualSpend)}
              </p>
            </button>
          </div>

          {/* Toolbar: Lenses, Group by, Cards/Table */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="flex flex-wrap items-center gap-4">
              {/* Lenses */}
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-[#6b7289]">Lens</span>
                <div className="inline-flex rounded-lg border border-[#e2e5ee] bg-white p-0.5 text-[12px]">
                  {(
                    [
                      ["security", "Security & Blast Radius"],
                      ["governance", "Governance"],
                      ["cost", "Cost"],
                    ] as [AgentLens, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setLens(key)}
                      className={cn(
                        "rounded-md px-2.5 py-1 font-medium transition-colors",
                        lens === key
                          ? "bg-[#f0f1f6] text-[#1c2230] font-semibold"
                          : "text-[#6b7289] hover:text-[#1c2230]"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Group by */}
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-[#6b7289]">Group by</span>
                <div className="inline-flex rounded-lg border border-[#e2e5ee] bg-white p-0.5 text-[12px]">
                  {(
                    [
                      ["business_area", "Business domain"],
                      ["platform", "Platform"],
                      ["blueprint", "Reference architecture"],
                    ] as [AgentGroupBy, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setGroupBy(key)}
                      className={cn(
                        "rounded-md px-2.5 py-1 font-medium transition-colors",
                        groupBy === key
                          ? "bg-[#f0f1f6] text-[#1c2230] font-semibold"
                          : "text-[#6b7289] hover:text-[#1c2230]"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Cards / Table toggle */}
            <div className="inline-flex rounded-lg border border-[#e2e5ee] bg-white p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium",
                  viewMode === "cards"
                    ? "bg-[#f0f1f6] text-[#1c2230] font-semibold"
                    : "text-[#6b7289] hover:text-[#1c2230]"
                )}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Cards
              </button>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium",
                  viewMode === "table"
                    ? "bg-[#f0f1f6] text-[#1c2230] font-semibold"
                    : "text-[#6b7289] hover:text-[#1c2230]"
                )}
              >
                <Table2 className="w-3.5 h-3.5" />
                Table
              </button>
            </div>
          </div>

          {/* Quick filter chips */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "All (" + counts.all + ")"],
                  ["shadow", "Shadow / Unapproved (" + counts.shadow + ")"],
                  ["unowned", "Unowned (" + counts.unowned + ")"],
                  ["writes", "Writes data (" + counts.writes + ")"],
                  ["pii", "Touches PII (" + counts.pii + ")"],
                  ["drift", hasApprovedBlueprint ? "Off-pattern / Drift (" + counts.drift + ")" : "No reference architecture to compare"],
                ] as [AgentQuickFilter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setQuickFilter(key)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-[12px] font-medium transition-colors",
                    quickFilter === key
                      ? "border-[#1c2230] bg-[#1c2230] text-white"
                      : "border-[#e2e5ee] bg-white text-[#4b5163] hover:border-[#c8ccf0]"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="hidden md:flex items-center gap-3 text-[11.5px] text-[#6b7289]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-100 border border-red-300" />
                High-risk
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-100 border border-amber-300" />
                Shadow / Unreviewed
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-100 border border-emerald-300" />
                Approved
              </span>
            </div>
          </div>

          {/* Empty state */}
          {agents.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#d5d8e2] bg-white px-6 py-12 text-center">
              <div className="w-11 h-11 rounded-xl bg-[#ece9ff] text-[#5b4ce6] flex items-center justify-center mx-auto mb-3">
                <Bot className="w-5 h-5" />
              </div>
              <h2 className="text-[15px] font-semibold text-[#1c2230]">No AI agents mapped yet</h2>
              <p className="text-[13px] text-[#6b7289] max-w-md mx-auto mt-1">
                Add the AI agents and copilots in use; link them to a reference architecture later.
              </p>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setAddOpen(true)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#5b4ce6] px-4 py-2 text-[13px] font-semibold text-white hover:bg-[#4c3ed4]"
                >
                  <Plus className="w-4 h-4" />
                  Add agents
                </button>
              )}
            </div>
          ) : filteredAgents.length === 0 ? (
            <div className="rounded-2xl border border-[#e6e8ee] bg-white px-6 py-10 text-center text-[13px] text-[#6b7289]">
              No agents match this filter.{" "}
              <button
                type="button"
                onClick={() => setQuickFilter("all")}
                className="font-semibold text-[#5b4ce6] hover:underline"
              >
                Show all agents
              </button>
            </div>
          ) : viewMode === "cards" ? (
            /* Grouped Sprawl Cards view */
            <div className="space-y-3.5" data-testid="ai-agents-grouped-cards">
              {groups.map((group) => (
                <section
                  key={group.key}
                  className="rounded-2xl border border-[#e6e8ee] border-l-[3px] border-l-[#d97706] bg-white overflow-hidden"
                >
                  <div className="flex flex-col lg:flex-row">
                    {/* Left group summary rail */}
                    <div className="lg:w-[225px] shrink-0 p-4 border-b lg:border-b-0 lg:border-r border-[#f0f1f6] flex flex-col justify-between gap-3 bg-[#fcfcfd]">
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8b90a0]">
                          {group.eyebrow}
                        </p>
                        <h2 className="text-[15px] font-bold text-[#1c2230] mt-0.5 leading-snug">
                          {group.label}
                        </h2>
                        <p className="text-[12px] text-[#6b7289] mt-1">
                          {group.agents.length} {group.agents.length === 1 ? "agent" : "agents"}
                          {groupBy !== "platform" && group.platformCount > 0
                            ? " · " + group.platformCount + " " + (group.platformCount === 1 ? "platform" : "platforms")
                            : ""}
                        </p>
                        {group.sprawlNote && (
                          <div className="mt-2 inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                            <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                            <span>{group.sprawlNote}</span>
                          </div>
                        )}
                      </div>
                      <p className="text-[14px] font-bold text-[#1c2230]">
                        {"$"}{group.monthlySpend.toLocaleString("en-US")}
                        <span className="text-[11.5px] font-normal text-[#8b90a0]"> /mo</span>
                      </p>
                    </div>

                    {/* Right agent cards grid */}
                    <div className="flex-1 p-3.5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                      {group.agents.map((agent) => {
                        const cardSurface = agent.isHighRisk
                          ? "border-red-200 border-l-red-500 bg-red-50/35 hover:border-red-300"
                          : agent.isShadowOrUnreviewed
                            ? "border-amber-200 border-l-amber-500 bg-amber-50/45 hover:border-amber-300"
                            : "border-emerald-200/90 border-l-emerald-500 bg-emerald-50/30 hover:border-emerald-300";

                        return (
                          <button
                            key={agent.id}
                            type="button"
                            data-testid={"agent-card-" + agent.id}
                            onClick={() => openAgent(agent)}
                            className={cn(
                              "text-left rounded-xl border border-l-[3px] p-3.5 flex flex-col justify-between gap-3 transition-all hover:shadow-xs",
                              cardSurface,
                              activeAgentId === agent.id && "ring-2 ring-[#5b4ce6]"
                            )}
                          >
                            <div className="space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <h3 className="text-[14px] font-bold text-[#1c2230] leading-snug">
                                  {agent.name}
                                </h3>
                                <span
                                  className={cn(
                                    "shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold",
                                    STATUS_BADGE[agent.status]
                                  )}
                                >
                                  {agent.statusLabel}
                                </span>
                              </div>

                              {/* Platform + Model */}
                              <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#4b5163]">
                                <span className="inline-flex items-center gap-1 rounded-md bg-white/80 border border-[#e6e8ee] px-1.5 py-0.5 font-medium">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#5b4ce6]" />
                                  {agent.platformLabel}
                                </span>
                                {agent.modelLabel !== "No model linked" && (
                                  <span className="text-[#6b7289]">· {agent.modelLabel}</span>
                                )}
                              </div>

                              {/* Lens-specific badges */}
                              <div className="flex flex-wrap items-center gap-1.5">
                                {lens === "security" && (
                                  <>
                                    {agent.writesData ? (
                                      <span className="rounded-md bg-red-100/80 border border-red-200 px-1.5 py-0.5 text-[11px] font-semibold text-red-800">
                                        Writes · {agent.writes[0].name}
                                      </span>
                                    ) : (
                                      <span className="rounded-md bg-emerald-100/70 border border-emerald-200 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800">
                                        Read-only
                                      </span>
                                    )}
                                    {agent.touchesPii && (
                                      <span className="rounded-md bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                                        PII
                                      </span>
                                    )}
                                    {agent.autonomy === "autonomous" && (
                                      <span className="rounded-md bg-amber-100/80 border border-amber-200 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                                        Autonomous
                                      </span>
                                    )}
                                    {agent.missingIdentity && (
                                      <span className="rounded-md bg-amber-100/80 border border-amber-300 border-dashed px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                                        No service account
                                      </span>
                                    )}
                                  </>
                                )}

                                {lens === "governance" && (
                                  <>
                                    {agent.blueprint ? (
                                      <span
                                        className={cn(
                                          "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold",
                                          agent.blueprint.driftStatus === "aligned"
                                            ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                                            : "bg-amber-50 border-amber-200 text-amber-800"
                                        )}
                                      >
                                        <GitBranch className="w-3 h-3" />
                                        v{agent.blueprint.blueprintVersion} · {agent.blueprint.mappedCount}/{agent.blueprint.requiredCount} slots
                                      </span>
                                    ) : (
                                      <span className="rounded-md bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                        No reference architecture
                                      </span>
                                    )}
                                    {agent.blueprint?.newerApprovedVersion && (
                                      <span className="rounded-md bg-amber-200/80 px-1.5 py-0.5 text-[11px] font-semibold text-amber-950">
                                        v{agent.blueprint.newerApprovedVersionNumber} available
                                      </span>
                                    )}
                                    <span className="rounded-md bg-white/80 border border-[#e2e5ee] px-1.5 py-0.5 text-[11px] text-[#4b5163]">
                                      {agent.reviewLabel}
                                    </span>
                                  </>
                                )}

                                {lens === "cost" && (
                                  <>
                                    <span className="rounded-md bg-white border border-[#e2e5ee] px-1.5 py-0.5 text-[11px] font-semibold text-[#1c2230]">
                                      {formatAnnualShort(agent.annualCost)}
                                    </span>
                                    <span className="rounded-md bg-white/80 border border-[#e2e5ee] px-1.5 py-0.5 text-[11px] text-[#4b5163]">
                                      {agent.autonomyLabel}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Footer: Owner + Blueprint drift hint + Monthly cost */}
                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-black/5 text-[11.5px]">
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 truncate",
                                  agent.isUnowned ? "text-red-700 font-semibold" : "text-[#4b5163]"
                                )}
                              >
                                {agent.isUnowned ? (
                                  <UserX className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <User className="w-3.5 h-3.5 shrink-0 text-[#8b90a0]" />
                                )}
                                {agent.owner || "Unassigned"}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                {lens !== "governance" && agent.blueprint?.newerApprovedVersion && (
                                  <span className="rounded bg-amber-200/80 px-1.5 py-0.2 text-[10px] font-semibold text-amber-950">
                                    v{agent.blueprint.newerApprovedVersionNumber} available
                                  </span>
                                )}
                                <span className="font-semibold text-[#1c2230]">
                                  {formatMonthly(agent.monthlyCost)}
                                </span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>
              ))}
            </div>
          ) : (
            /* Governance Table view */
            <div className="rounded-2xl border border-[#e6e8ee] bg-white overflow-x-auto" data-testid="ai-agents-table">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#eceef4] bg-[#fafbfd] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6b7289]">
                    <th className="px-4 py-3">Agent</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">Platform</th>
                    <th className="px-3 py-3">Model</th>
                    <th className="px-3 py-3">Reference architecture &amp; Drift</th>
                    <th className="px-3 py-3">Access</th>
                    <th className="px-3 py-3">Autonomy</th>
                    <th className="px-3 py-3">Owner</th>
                    <th className="px-4 py-3 text-right">Monthly cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f1f6]">
                  {filteredAgents.map((agent) => (
                    <tr
                      key={agent.id}
                      onClick={() => openAgent(agent)}
                      className="cursor-pointer hover:bg-[#f7f7fb] transition-colors"
                    >
                      <td className="px-4 py-3 font-semibold text-[#1c2230]">
                        <div>{agent.name}</div>
                        <div className="text-[11px] font-normal text-[#8b90a0]">{agent.businessArea}</div>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                            STATUS_BADGE[agent.status]
                          )}
                        >
                          {agent.statusLabel}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-[#4b5163]">{agent.platformLabel}</td>
                      <td className="px-3 py-3 text-[#4b5163]">{agent.modelLabel}</td>
                      <td className="px-3 py-3">
                        {agent.blueprint ? (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[12px] font-medium text-[#1c2230]">
                              {agent.blueprint.blueprint.name} v{agent.blueprint.blueprintVersion}
                            </span>
                            <span
                              className={cn(
                                "rounded-full border px-1.5 py-0.2 text-[10.5px] font-semibold",
                                agent.blueprint.driftStatus === "aligned"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-amber-50 text-amber-800 border-amber-200"
                              )}
                            >
                              {agent.blueprint.mappedCount}/{agent.blueprint.requiredCount}
                            </span>
                            {agent.blueprint.newerApprovedVersion && (
                              <span className="rounded bg-amber-200/80 px-1.5 py-0.2 text-[10px] font-semibold text-amber-950">
                                v{agent.blueprint.newerApprovedVersionNumber}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#8b90a0]">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-[12px]">
                        {agent.writesData ? (
                          <span className="font-semibold text-red-700">
                            Writes ({agent.writes.length}){agent.touchesPii ? " · PII" : ""}
                          </span>
                        ) : (
                          <span className="text-emerald-700">
                            Read-only{agent.touchesPii ? " · PII" : ""}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-[#4b5163]">{agent.autonomyLabel}</td>
                      <td className="px-3 py-3">
                        <span className={agent.isUnowned ? "text-red-700 font-semibold" : "text-[#4b5163]"}>
                          {agent.owner || "Unassigned"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-[#1c2230]">
                        {formatMonthly(agent.monthlyCost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Add Agents Modal */}
      <AddAgentsModal open={addOpen} onClose={() => setAddOpen(false)} objects={objects} />

      {/* Instant right-hand Agent Detail Drawer */}
      {selectedAgent && (
        <AgentDetailDrawer
          key={selectedAgent.id}
          agent={selectedAgent}
          objects={objects}
          relationships={relationships}
          canEdit={canEdit}
          canDelete={canDelete}
          onClose={closeDrawer}
        />
      )}
    </div>
  );
}
