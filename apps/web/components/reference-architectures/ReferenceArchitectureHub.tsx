"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Blocks,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  LayoutGrid,
  Loader2,
  Plus,
  Shield,
  Sparkles,
  Workflow,
  X,
} from "lucide-react";
import type { MinEAObject } from "@minea/types";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { usePermissions } from "@/lib/use-permissions";
import { objectsApi, orgsApi, referenceArchitecturesApi, relationshipsApi } from "@/lib/api-client";
import {
  FREE_REF_ARCH_CAP_NOTICE,
  FREE_REF_ARCH_CAP_TOOLTIP,
  isFreeRefArchCapReached,
} from "@/lib/reference-architectures/plan-cap";
import {
  alignedRoadmapIdsForPattern,
  computePatternStats,
  computeUnalignedRoadmapItems,
  parseRefArchSpec,
  type ReferenceArchitectureSpec,
  type SuggestedRefArchPattern,
} from "@/lib/reference-architectures/types";
import { REF_ARCH_TEMPLATES, type RefArchTemplate } from "@/lib/reference-architectures/templates";
import { roadmapDetailPath } from "@/lib/roadmap-utils";
import { cn } from "@/lib/utils";

const QUICK_CHIPS = [
  "Enterprise AI platform",
  "Event-driven integration",
  "Zero-trust identity",
  "Modern data platform",
] as const;

function TemplateIcon({ icon, className }: { icon: RefArchTemplate["icon"]; className?: string }) {
  switch (icon) {
    case "workflow":
      return <Workflow className={className} />;
    case "sparkles":
      return <Sparkles className={className} />;
    case "shield":
      return <Shield className={className} />;
    case "database":
      return <Database className={className} />;
    default:
      return <LayoutGrid className={className} />;
  }
}

export function ReferenceArchitectureHub() {
  const router = useRouter();
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const { canCreate } = usePermissions();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled();

  const [prompt, setPrompt] = useState("");
  const [aiPreview, setAiPreview] = useState<SuggestedRefArchPattern | null>(null);
  const [aiWarning, setAiWarning] = useState<string | null>(null);

  // Sidebar "Draw with AI" opens the hub with ?draw=1: focus the prompt once it is known to be usable.
  const pathname = usePathname();
  const wantsDraw = useSearchParams()?.get("draw") === "1";
  const drawInputRef = useRef<HTMLInputElement>(null);
  const [showUnalignedDrawer, setShowUnalignedDrawer] = useState(false);

  const patternsQueryKey = ["objects", orgSlug, workspaceSlug, "reference_architecture"] as const;
  const roadmapsQueryKey = ["objects", orgSlug, workspaceSlug, "roadmap_item"] as const;
  const allObjectsQueryKey = ["objects", orgSlug, workspaceSlug, "all-for-ref-arch"] as const;
  const alignsToQueryKey = ["relationships", orgSlug, workspaceSlug, "aligns_to"] as const;

  const { data: patternsData, isLoading: patternsLoading } = useQuery({
    queryKey: patternsQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.list(orgSlug, workspaceSlug, { type: "reference_architecture", page_size: 200 }, token!);
    },
    enabled,
  });

  const { data: roadmapsData } = useQuery({
    queryKey: roadmapsQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.list(orgSlug, workspaceSlug, { type: "roadmap_item", page_size: 200 }, token!);
    },
    enabled,
  });

  const { data: allObjectsData } = useQuery({
    queryKey: allObjectsQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.list(orgSlug, workspaceSlug, { page_size: 200 }, token!);
    },
    enabled,
  });

  const { data: alignsToRels = [] } = useQuery({
    queryKey: alignsToQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, { type: "aligns_to" }, token!);
    },
    enabled,
  });

  const patterns = patternsData?.items ?? [];
  const patternsLoaded = !patternsLoading && patternsData !== undefined;
  const { data: org } = useQuery({
    queryKey: ["org", orgSlug],
    queryFn: async () => {
      const token = await getToken();
      return orgsApi.get(orgSlug, token!);
    },
    enabled: enabled && !!orgSlug,
  });
  // Free plan includes 1 blueprint. Existing cards stay fully usable.
  const freeCapReached =
    org !== undefined &&
    patternsLoaded &&
    isFreeRefArchCapReached(org.plan, patterns.length);
  const canCreateNew = canCreate && !freeCapReached;
  const drawStateKnown = org !== undefined && patternsLoaded;
  useEffect(() => {
    if (!wantsDraw || !drawStateKnown) return;
    if (!freeCapReached) drawInputRef.current?.focus();
    // Drop ?draw=1 so a later reload or back navigation doesn't refocus.
    router.replace(pathname, { scroll: false });
  }, [wantsDraw, drawStateKnown, freeCapReached, pathname, router]);
  const roadmaps = roadmapsData?.items ?? [];
  const validObjectIds = useMemo(
    () => new Set((allObjectsData?.items ?? []).map((o) => o.id)),
    [allObjectsData?.items]
  );
  const roadmapById = useMemo(
    () => new Map(roadmaps.map((r) => [r.id, r])),
    [roadmaps]
  );

  const createPatternMutation = useMutation({
    mutationFn: async (input: { name: string; spec: ReferenceArchitectureSpec }) => {
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      return objectsApi.create(
        orgSlug,
        workspaceSlug,
        {
          type: "reference_architecture",
          name: input.name,
          description: input.spec.summary,
          status: "active",
          properties: {
            summary: input.spec.summary ?? "",
            status: input.spec.status ?? "target",
            layers: input.spec.layers,
            flows: input.spec.flows,
          },
        },
        token
      );
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: patternsQueryKey });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
      router.push(`${basePath}/strategy/reference-architectures/${created.id}`);
    },
  });

  const aiDrawMutation = useMutation({
    mutationFn: async (userPrompt: string) => {
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      return referenceArchitecturesApi.suggest(orgSlug, workspaceSlug, { prompt: userPrompt }, token);
    },
    onSuccess: (res) => {
      setAiWarning(res.warning ?? null);
      setAiPreview(res.pattern ?? null);
    },
    onError: (err: Error) => {
      setAiWarning(err.message || "Could not generate blueprint right now.");
      setAiPreview(null);
    },
  });

  const handleDrawSubmit = (text?: string) => {
    const q = (text ?? prompt).trim();
    if (!q || aiDrawMutation.isPending || freeCapReached) return;
    if (text) setPrompt(text);
    setAiWarning(null);
    aiDrawMutation.mutate(q);
  };

  const handleStartTemplate = (tpl: RefArchTemplate) => {
    if (!canCreateNew || createPatternMutation.isPending) return;
    createPatternMutation.mutate({
      name: tpl.name,
      spec: structuredClone(tpl.spec),
    });
  };

  const handleSaveAiPreview = () => {
    if (!aiPreview || !canCreateNew || createPatternMutation.isPending) return;
    createPatternMutation.mutate({
      name: aiPreview.name,
      spec: {
        summary: aiPreview.summary ?? undefined,
        status: "target",
        layers: aiPreview.layers,
        flows: aiPreview.flows,
      },
    });
  };

  // Hub summary metrics
  const patternCards = useMemo(() => {
    return patterns.map((obj) => {
      const spec = parseRefArchSpec(obj.properties, obj.description);
      const stats = computePatternStats(spec, validObjectIds.size > 0 ? validObjectIds : undefined);
      const alignedIds = alignedRoadmapIdsForPattern(alignsToRels, obj.id);
      const alignedRoadmaps = alignedIds
        .map((id) => roadmapById.get(id))
        .filter((r): r is MinEAObject => Boolean(r));
      return { obj, spec, stats, alignedRoadmaps };
    });
  }, [patterns, validObjectIds, alignsToRels, roadmapById]);

  const unalignedRoadmaps = useMemo(
    () => computeUnalignedRoadmapItems(roadmaps, alignsToRels),
    [roadmaps, alignsToRels]
  );

  return (
    <div className="flex flex-col h-full overflow-y-auto bg-[#f8f9fb]">
      <div className="max-w-[1220px] w-full mx-auto px-4 sm:px-8 py-6 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Blueprints
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">
              Define what good looks like for each part of your architecture.
            </p>
          </div>
          {canCreate && (
            <button
              type="button"
              data-testid="new-pattern-btn"
              disabled={createPatternMutation.isPending || freeCapReached}
              title={freeCapReached ? FREE_REF_ARCH_CAP_TOOLTIP : undefined}
              onClick={() => handleStartTemplate(REF_ARCH_TEMPLATES[4]!)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-60 transition-colors shadow-sm shrink-0"
            >
              {createPatternMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              New blueprint
            </button>
          )}
        </div>

        {freeCapReached && (
          <div
            data-testid="free-ref-arch-cap-notice"
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{FREE_REF_ARCH_CAP_NOTICE}</span>
            </div>
            <Link
              href={`/orgs/${orgSlug}/settings?tab=billing`}
              className="font-semibold text-indigo-700 hover:text-indigo-900 underline-offset-2 hover:underline shrink-0"
            >
              Plan &amp; billing
            </Link>
          </div>
        )}

        {/* AI Draw Bar */}
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 sm:p-5 space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleDrawSubmit();
            }}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <div className="flex-1 flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-slate-50/80 border border-slate-200 focus-within:border-indigo-400 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-100 transition-all">
              <Sparkles className="w-4 h-4 text-indigo-500 shrink-0" />
              <input
                ref={drawInputRef}
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                data-testid="ai-draw-input"
                disabled={freeCapReached}
                placeholder="Describe the architecture you want to draw — e.g. 'Event-driven integration with API gateway, Kafka, and Snowflake'"
                className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              data-testid="ai-draw-submit"
              disabled={!prompt.trim() || aiDrawMutation.isPending || freeCapReached}
              title={freeCapReached ? FREE_REF_ARCH_CAP_TOOLTIP : undefined}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 transition-colors shrink-0"
            >
              {aiDrawMutation.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Drawing…
                </>
              ) : (
                <>
                  Draw blueprint
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400 font-medium">Try:</span>
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => handleDrawSubmit(chip)}
                disabled={aiDrawMutation.isPending || freeCapReached}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:text-slate-700 disabled:hover:bg-white border border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700 hover:bg-indigo-50/40 transition-colors"
              >
                <Sparkles className="w-3 h-3 text-indigo-400" />
                {chip}
              </button>
            ))}
          </div>

          {aiWarning && (
            <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{aiWarning}</span>
              </div>
              <button
                type="button"
                onClick={() => setAiWarning(null)}
                className="text-amber-600 hover:text-amber-800"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {aiPreview && (
            <div
              data-testid="ai-draw-preview"
              className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-600">
                    <Sparkles className="w-3.5 h-3.5" />
                    AI draft preview
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                    {aiPreview.name}
                  </h3>
                  {aiPreview.summary && (
                    <p className="text-xs text-slate-600 mt-0.5">{aiPreview.summary}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAiPreview(null)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDrawSubmit()}
                    disabled={aiDrawMutation.isPending}
                    className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-white text-xs font-medium text-indigo-700 hover:bg-indigo-50"
                  >
                    Try again
                  </button>
                  {canCreate && (
                    <button
                      type="button"
                      onClick={handleSaveAiPreview}
                      disabled={createPatternMutation.isPending}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save &amp; open blueprint
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {aiPreview.layers.map((layer) => (
                  <div
                    key={layer.id}
                    className={cn(
                      "rounded-lg border p-2.5 text-xs",
                      layer.kind === "pillar"
                        ? "border-indigo-200 bg-indigo-50/70"
                        : "border-slate-200 bg-white"
                    )}
                  >
                    <div className="font-semibold text-slate-800 flex items-center justify-between">
                      <span>{layer.name}</span>
                      {layer.kind === "pillar" && (
                        <span className="text-[10px] font-semibold uppercase text-indigo-600">
                          Pillar
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {layer.roles.map((r) => (
                        <span
                          key={r.id}
                          className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px]"
                        >
                          {r.name}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {aiPreview.flows.length > 0 && (
                <div className="text-[11px] text-slate-500">
                  {aiPreview.flows.length} auto-routed flows included
                </div>
              )}
            </div>
          )}
        </div>

        {/* Your blueprints */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Your blueprints{" "}
              <span className="text-slate-400 font-normal">· {patterns.length}</span>
            </h2>
            {patterns.length > 0 && (
              <div className="text-xs text-slate-500">
                {patterns.length} {patterns.length === 1 ? "blueprint" : "blueprints"}
              </div>
            )}
          </div>

          {patternsLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1].map((i) => (
                <div
                  key={i}
                  className="h-52 rounded-2xl border border-slate-200 bg-white animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {patternCards.map(({ obj, spec, stats, alignedRoadmaps }) => {
                const isComplete = stats.totalRoles > 0 && stats.gapRoles === 0;
                return (
                  <Link
                    key={obj.id}
                    href={`${basePath}/strategy/reference-architectures/${obj.id}`}
                    data-testid={`pattern-card-${obj.id}`}
                    className="group flex flex-col justify-between bg-white rounded-2xl border border-slate-200/90 hover:border-indigo-300 hover:shadow-md transition-all p-5"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 mt-0.5">
                            <Blocks className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-base font-semibold text-slate-900 group-hover:text-indigo-700 truncate">
                              {obj.name}
                            </h3>
                            {spec.summary && (
                              <p className="text-xs text-slate-500 line-clamp-1 mt-0.5">
                                {spec.summary}
                              </p>
                            )}
                          </div>
                        </div>
                        {isComplete ? (
                          <span className="shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Complete
                          </span>
                        ) : null}
                      </div>

                      {/* Mini horizontal layer-strip preview */}
                      <div className="rounded-xl bg-slate-50/90 border border-slate-100 p-3 space-y-1.5">
                        {spec.layers.slice(0, 5).map((layer) => (
                          <div key={layer.id} className="flex items-center gap-2.5">
                            <span className="w-28 text-[11px] text-slate-500 truncate shrink-0">
                              {layer.name}
                            </span>
                            <div className="flex-1 flex items-center gap-1.5">
                              {layer.roles.map((role) => {
                                const filled =
                                  validObjectIds.size > 0
                                    ? role.object_ids.some((id) => validObjectIds.has(id))
                                    : role.object_ids.length > 0;
                                return (
                                  <div
                                    key={role.id}
                                    title={`${role.name} (${filled ? "Slotted" : "No system slotted"})`}
                                    className={cn(
                                      "h-2.5 flex-1 rounded-sm",
                                      filled
                                        ? isComplete
                                          ? "bg-emerald-300"
                                          : "bg-indigo-300/90"
                                        : "bg-white border border-dashed border-slate-300"
                                    )}
                                  />
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Footer stats */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3.5 mt-3 border-t border-slate-100 text-xs">
                      <div className="flex flex-wrap items-center gap-2.5 text-slate-600">
                        <span className="font-semibold text-slate-800">
                          {stats.filledRoles} of {stats.totalRoles} roles filled
                        </span>
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {alignedRoadmaps.length} roadmap {alignedRoadmaps.length === 1 ? "item" : "items"}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 font-semibold text-indigo-600 group-hover:translate-x-0.5 transition-transform">
                        Open <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </Link>
                );
              })}

              {/* Dashed add tile */}
              {canCreate && (
                <button
                  type="button"
                  onClick={() => handleStartTemplate(REF_ARCH_TEMPLATES[4]!)}
                  disabled={createPatternMutation.isPending || freeCapReached}
                  title={freeCapReached ? FREE_REF_ARCH_CAP_TOOLTIP : undefined}
                  className="flex items-center gap-4 rounded-2xl border-2 border-dashed disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:bg-white/60 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/20 bg-white/60 p-6 text-left transition-all min-h-[140px]"
                >
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                    <Plus className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-indigo-700">
                      Add another blueprint
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Describe it above and AI draws the layers and roles, or start from a template below.
                    </p>
                  </div>
                </button>
              )}
            </div>
          )}
        </section>

        {/* ARB Alignment Callout */}
        {unalignedRoadmaps.length > 0 && (
          <div
            data-testid="arb-alignment-callout"
            className="rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
                  <AlertCircle className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {unalignedRoadmaps.length} roadmap{" "}
                    {unalignedRoadmaps.length === 1 ? "item isn't" : "items aren't"} aligned to a blueprint
                  </div>
                  <p className="text-xs text-slate-600">
                    Links are optional — routine upgrades and renewals can stay unaligned.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {unalignedRoadmaps.slice(0, 2).map((item) => (
                  <Link
                    key={item.id}
                    href={roadmapDetailPath(orgSlug, workspaceSlug, item.id)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-200/80 text-xs font-medium text-slate-700 hover:border-amber-400"
                  >
                    <span className="max-w-[160px] truncate">{item.name}</span>
                  </Link>
                ))}
                {unalignedRoadmaps.length > 2 && (
                  <span className="px-2 py-1 rounded-lg bg-white/80 border border-amber-200/80 text-xs text-slate-500">
                    +{unalignedRoadmaps.length - 2} more
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowUnalignedDrawer((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:text-amber-950 ml-1"
                >
                  Review for ARB
                  {showUnalignedDrawer ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {showUnalignedDrawer && (
              <div className="pt-2 border-t border-amber-200/70 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {unalignedRoadmaps.map((item) => (
                  <Link
                    key={item.id}
                    href={roadmapDetailPath(orgSlug, workspaceSlug, item.id)}
                    className="flex items-center justify-between gap-2 rounded-lg bg-white border border-amber-200/70 px-3 py-2 text-xs hover:border-indigo-300"
                  >
                    <span className="font-medium text-slate-800 truncate">{item.name}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Starter templates */}
        <section className="space-y-3 pb-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Starter templates</h2>
            <span className="text-xs text-slate-500">
              Default layers and roles — add or rename layers after you start
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {REF_ARCH_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                data-testid={`starter-template-${tpl.id}`}
                disabled={!canCreate || createPatternMutation.isPending || freeCapReached}
                title={freeCapReached ? FREE_REF_ARCH_CAP_TOOLTIP : undefined}
                onClick={() => handleStartTemplate(tpl)}
                className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white hover:border-indigo-300 hover:shadow-xs p-3.5 text-left transition-all disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:shadow-none"
              >
                <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <TemplateIcon icon={tpl.icon} className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {tpl.name}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{tpl.badge}</div>
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
