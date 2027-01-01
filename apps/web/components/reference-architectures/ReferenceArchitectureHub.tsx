"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AppWindow,
  ArrowRight,
  Blocks,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Network,
  Search,
  Command,
  CornerDownLeft,
  Database,
  LayoutGrid,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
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
  BLUEPRINT_LIFECYCLE_META,
  countBlueprintFamilies,
  formatBlueprintVersionBadge,
  groupBlueprintFamilies,
  readBlueprintVersionMeta,
} from "@/lib/reference-architectures/versioning";
import {
  FREE_REF_ARCH_CAP_TOOLTIP,
  freeRefArchCapDescription,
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
import { uiTypeLabel } from "@/lib/ui-type-labels";
import {
  DRAWABLE_SYSTEM_TYPES,
  formatLifecycleLabel,
  liveSystemDiagramPath,
  type SystemDiagramDepth,
} from "@/lib/reference-architectures/system-diagram";
import { loadDrawnSystems, type DrawnSystemDiagram } from "@/lib/reference-architectures/system-diagram-list";
import {
  findLegacyOrphanSystemCopies,
  groupSystemArchitectureLayouts,
  parseSystemArchitectureLayout,
} from "@/lib/reference-architectures/system-layout";

const QUICK_CHIPS = [
  "Enterprise AI platform",
  "Event-driven integration",
  "Zero-trust identity",
  "Modern data platform",
] as const;

const TEMPLATE_PILL_LABELS: Record<string, string> = {
  "event-driven-integration": "Event-driven",
  "enterprise-ai-platform": "Enterprise AI",
  "zero-trust-identity": "Zero-trust",
  "modern-data-platform": "Modern data",
  "blank-pattern": "Blank reference architecture",
};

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

export function ReferenceArchitectureHub({ section = "reference" }: { section?: "reference" | "systems" } = {}) {
  const router = useRouter();
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const { canCreate, canEdit } = usePermissions();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled();

  // Each Architecture page has its own entry: Reference architectures draws targets,
  // System architecture draws live current-state diagrams.
  const drawMode: "target" | "system" = section === "systems" ? "system" : "target";
  const [systemSearch, setSystemSearch] = useState("");
  const [selectedSystemId, setSelectedSystemId] = useState<string | null>(null);
  const [systemDepth, setSystemDepth] = useState<SystemDiagramDepth>(1);

  const [prompt, setPrompt] = useState("");
  const [aiPreview, setAiPreview] = useState<SuggestedRefArchPattern | null>(null);
  const [aiWarning, setAiWarning] = useState<string | null>(null);
  // Step 2 (AI draft preview open): the prompt card collapses to a summary strip.
  const reviewingDraft = aiPreview !== null;
  const focusPromptOnReturnRef = useRef(false);

  const returnToPrompt = (focus: boolean) => {
    focusPromptOnReturnRef.current = focus;
    setAiPreview(null);
    setAiWarning(null);
  };

  // Sidebar "Draw with AI" opens the hub with ?draw=1: focus the prompt once it is known to be usable.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const wantsDraw = searchParams?.get("draw") === "1";

  const { data: drawnSystems = [] } = useQuery({
    queryKey: ["setup", orgSlug, workspaceSlug, "system-diagrams"],
    queryFn: async () => {
      const token = await getToken();
      return loadDrawnSystems(orgSlug, workspaceSlug, token!);
    },
    enabled: enabled && !!orgSlug && !!workspaceSlug,
  });
  const drawInputRef = useRef<HTMLTextAreaElement>(null);
  // Show ⌘ on Apple keyboards, Ctrl elsewhere (decided after mount to keep SSR markup stable).
  const [isApple, setIsApple] = useState(true);
  useEffect(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent;
    setIsApple(/mac|iphone|ipad|ipod/i.test(platform));
  }, []);
  const [showUnalignedDrawer, setShowUnalignedDrawer] = useState(false);

  const patternsQueryKey = ["objects", orgSlug, workspaceSlug, "reference_architecture"] as const;
  const roadmapsQueryKey = ["objects", orgSlug, workspaceSlug, "roadmap_item"] as const;
  const allObjectsQueryKey = ["objects", orgSlug, workspaceSlug, "all-for-ref-arch"] as const;
  const alignsToQueryKey = ["relationships", orgSlug, workspaceSlug, "aligns_to"] as const;

  const { data: patternsData, isLoading: patternsLoading } = useQuery({
    queryKey: patternsQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.listAll(orgSlug, workspaceSlug, { type: "reference_architecture" }, token!);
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
      return objectsApi.listAll(orgSlug, workspaceSlug, {}, token!);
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

  const allRelationshipsQueryKey = useMemo(
    () => ["relationships", orgSlug, workspaceSlug, "all-for-system-draw"],
    [orgSlug, workspaceSlug]
  );

  const { data: allRelationships = [] } = useQuery({
    queryKey: allRelationshipsQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, {}, token!);
    },
    enabled: enabled && drawMode === "system",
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
  // Free plan includes 1 reference architecture. Existing cards stay fully usable.
  const freeCapReached =
    org !== undefined &&
    patternsLoaded &&
    isFreeRefArchCapReached(org.plan, countBlueprintFamilies(patterns));
  const canCreateNew = canCreate && !freeCapReached;
  const drawStateKnown = org !== undefined && patternsLoaded;
  useEffect(() => {
    if (!wantsDraw || !drawStateKnown) return;
    if (!freeCapReached) drawInputRef.current?.focus();
    // Drop ?draw=1 so a later reload or back navigation doesn't refocus.
    router.replace(pathname, { scroll: false });
  }, [wantsDraw, drawStateKnown, freeCapReached, pathname, router]);
  useEffect(() => {
    if (reviewingDraft || !focusPromptOnReturnRef.current) return;
    focusPromptOnReturnRef.current = false;
    const el = drawInputRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [reviewingDraft]);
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
            status: input.spec.status === "current" ? "current" : "draft",
            ...(input.spec.selected_system_id
              ? { selected_system_id: input.spec.selected_system_id }
              : {}),
            ...(input.spec.source_depth ? { source_depth: input.spec.source_depth } : {}),
            layers: input.spec.layers,
            flows: input.spec.flows,
            version: 1,
            lifecycle_status: "draft",
          },
        },
        token
      );
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: patternsQueryKey });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
      router.push(`${basePath}/architecture/reference/${created.id}`);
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
      setAiWarning(err.message || "Could not generate reference architecture right now.");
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

  // Hub summary metrics — one clean card per Blueprint family
  const blueprintFamilies = useMemo(() => groupBlueprintFamilies(patterns), [patterns]);
  const patternCards = useMemo(() => {
    return blueprintFamilies.map((family) => {
      const obj = family.primary;
      const spec = parseRefArchSpec(obj.properties, obj.description);
      const stats = computePatternStats(spec, validObjectIds.size > 0 ? validObjectIds : undefined);
      const alignedIds = alignedRoadmapIdsForPattern(alignsToRels, obj.id);
      const alignedRoadmaps = alignedIds
        .map((id) => roadmapById.get(id))
        .filter((r): r is MinEAObject => Boolean(r));
      const meta = readBlueprintVersionMeta(obj);
      const newerDraftVersion =
        family.latestDraft && family.latestDraft.id !== obj.id
          ? readBlueprintVersionMeta(family.latestDraft).version
          : null;
      return { family, obj, spec, stats, alignedRoadmaps, meta, newerDraftVersion };
    });
  }, [blueprintFamilies, validObjectIds, alignsToRels, roadmapById]);

  const unalignedRoadmaps = useMemo(
    () => computeUnalignedRoadmapItems(roadmaps, alignsToRels),
    [roadmaps, alignsToRels]
  );

  const allObjects = useMemo(() => allObjectsData?.items ?? [], [allObjectsData?.items]);
  const objectsById = useMemo(
    () => new Map(allObjects.map((o) => [o.id, o])),
    [allObjects]
  );

  const drawableSystems = useMemo(() => {
    return allObjects
      .filter((o) => DRAWABLE_SYSTEM_TYPES.has(o.type))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allObjects]);

  const filteredSystems = useMemo(() => {
    const q = systemSearch.trim().toLowerCase();
    if (!q) return drawableSystems;
    return drawableSystems.filter((o) => {
      const vendor = typeof o.properties?.vendor === "string" ? o.properties.vendor.toLowerCase() : "";
      return o.name.toLowerCase().includes(q) || vendor.includes(q);
    });
  }, [drawableSystems, systemSearch]);

  const effectiveSelectedSystemId = useMemo(() => {
    if (selectedSystemId && objectsById.has(selectedSystemId)) return selectedSystemId;
    return drawableSystems[0]?.id ?? null;
  }, [selectedSystemId, objectsById, drawableSystems]);

  const savedSystemLayouts = useMemo(() => {
    return groupSystemArchitectureLayouts(patterns).filter((fam) => objectsById.has(fam.systemId));
  }, [patterns, objectsById]);

  const savedSystemIds = useMemo(
    () => new Set(savedSystemLayouts.map((f) => f.systemId)),
    [savedSystemLayouts]
  );

  const recentlyViewedSystems = useMemo(
    () => drawnSystems.filter((d: DrawnSystemDiagram) => objectsById.has(d.systemId) && !savedSystemIds.has(d.systemId)),
    [drawnSystems, objectsById, savedSystemIds]
  );

  const legacyOrphanCopies = useMemo(
    () => findLegacyOrphanSystemCopies(patterns),
    [patterns]
  );

  return (
    <div className="flex flex-col h-full overflow-y-auto bg-[#f8f9fb]">
      <div className="max-w-[1024px] w-full mx-auto px-4 sm:px-8 pt-4 pb-10 flex flex-col items-center">
        <nav className="w-full flex items-center gap-1.5 text-xs text-slate-500 mb-4">
          <span>Business</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <span>Architecture</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-slate-800 font-medium">{section === "systems" ? "System architecture" : "Reference architectures"}</span>
        </nav>

        {/* Draw with AI hero studio */}
        <section className="w-full max-w-[760px] flex flex-col items-center" data-testid="draw-with-ai-hero">
          {section === "systems" ? (
            <>
              <h1 className="mt-2.5 text-[28px] leading-9 font-semibold tracking-tight text-slate-900 text-center">
                System architecture
              </h1>
              <p className="mt-1.5 text-[13.5px] leading-5 text-slate-500 text-center">
                Pick an application to draw its current-state architecture from the relationships in your map.
              </p>
            </>
          ) : (
          <>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-100 text-indigo-600 text-[11.5px] font-semibold tracking-wide">
            <Sparkles className="w-3.5 h-3.5" />
            AI Reference Architecture Studio
          </span>
          <h1 className="mt-2.5 text-[28px] leading-9 font-semibold tracking-tight text-slate-900 text-center">
            {reviewingDraft ? "Review your reference architecture" : "Draw a reference architecture with AI"}
          </h1>
          <p className="mt-1.5 text-[13.5px] leading-5 text-slate-500 text-center">
            {reviewingDraft
              ? "Check the AI draft below, then save it to open and map it to your real systems."
              : "Describe your target architecture — BuboMap draws the layers, components, and flows, ready to map to your real systems."}
          </p>
          </>
          )}

          {/* System picker card when Draw a system I have is selected */}
          {!reviewingDraft && drawMode === "system" && (
            <div
              data-testid="draw-system-picker-card"
              className="mt-4 w-full rounded-2xl bg-white border border-indigo-200/80 p-5 shadow-[0_0_0_4px_rgba(99,102,241,0.06),0_8px_24px_-8px_rgba(79,70,229,0.12)] space-y-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">Application</span>
                  <span className="text-slate-400">Search by application or vendor</span>
                </div>
                <div className="rounded-lg border border-indigo-200 overflow-hidden bg-white">
                  <div className="flex items-center gap-2 px-3 py-2 bg-slate-50/70 border-b border-slate-200">
                    <Search className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={systemSearch}
                      onChange={(e) => setSystemSearch(e.target.value)}
                      placeholder="Search applications…"
                      aria-label="Search applications"
                      data-testid="draw-system-search"
                      className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    />
                    {systemSearch && (
                      <button
                        type="button"
                        aria-label="Clear search"
                        onClick={() => setSystemSearch("")}
                        className="text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div role="listbox" aria-label="Applications" className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                    {filteredSystems.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-slate-400">
                        {drawableSystems.length === 0
                          ? "No applications in your map yet. Add an application under Technology first."
                          : `No applications matching "${systemSearch}"`}
                      </div>
                    ) : (
                      filteredSystems.map((app) => {
                        const selected = app.id === effectiveSelectedSystemId;
                        const vendor = typeof app.properties?.vendor === "string" ? app.properties.vendor : "";
                        const lifecycle = formatLifecycleLabel(app);
                        const isRetiring = lifecycle === "Retiring";
                        return (
                          <button
                            key={app.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            data-testid={`draw-system-option-${app.id}`}
                            onClick={() => setSelectedSystemId(app.id)}
                            className={cn(
                              "w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs transition-colors",
                              selected ? "bg-[#f0edff]" : "hover:bg-slate-50"
                            )}
                          >
                            <span
                              className={cn(
                                "w-6 h-6 rounded-md flex items-center justify-center shrink-0",
                                selected ? "bg-[#e3dfff] text-[#5b4ce6]" : "bg-slate-100 text-slate-500"
                              )}
                            >
                              <AppWindow className="w-3.5 h-3.5" />
                            </span>
                            <span
                              className={cn(
                                "font-medium truncate",
                                selected ? "text-[#4c3ed4] font-semibold" : "text-slate-800"
                              )}
                            >
                              {app.name}
                            </span>
                            {vendor && (
                              <span className="text-slate-400 truncate text-[11px]">{vendor}</span>
                            )}
                            {lifecycle && (
                              <span
                                className={cn(
                                  "ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                                  isRetiring
                                    ? "bg-orange-50 text-orange-800"
                                    : "bg-emerald-50 text-emerald-700"
                                )}
                              >
                                {lifecycle}
                              </span>
                            )}
                            <span className="w-4 shrink-0 flex items-center justify-center text-[#5b4ce6]">
                              {selected && <Check className="w-3.5 h-3.5" />}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
                {effectiveSelectedSystemId && objectsById.get(effectiveSelectedSystemId) && (() => {
                  const selObj = objectsById.get(effectiveSelectedSystemId)!;
                  const connCount = allRelationships.filter((r) => r.from_object_id === selObj.id || r.to_object_id === selObj.id).length;
                  return (
                    <div className="flex items-center gap-1.5 text-xs text-slate-600 pt-0.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>
                        <strong className="font-semibold text-slate-900">
                          {selObj.name}
                        </strong>{" "}
                        selected · {connCount} direct{" "}
                        {connCount === 1 ? "connection" : "connections"}
                      </span>
                    </div>
                  );
                })()}
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-800">How much to show</div>
                <div
                  role="radiogroup"
                  aria-label="How much to show"
                  className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 gap-1"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={systemDepth === 1}
                    data-testid="picker-depth-1"
                    onClick={() => setSystemDepth(1)}
                    className={cn(
                      "py-2 px-3 rounded-md text-xs font-medium transition-colors",
                      systemDepth === 1
                        ? "bg-white text-[#5b4ce6] font-semibold shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    Direct connections
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={systemDepth === 2}
                    data-testid="picker-depth-2"
                    onClick={() => setSystemDepth(2)}
                    className={cn(
                      "py-2 px-3 rounded-md text-xs font-medium transition-colors",
                      systemDepth === 2
                        ? "bg-white text-[#5b4ce6] font-semibold shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    Two steps out
                  </button>
                </div>
                <p className="text-[11.5px] text-slate-500">
                  {systemDepth === 1
                    ? "Shows only items directly connected to the selected application."
                    : "Includes direct connections plus one step further (stops at shared hosting and identity platforms)."}
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <span className="text-[11.5px] text-slate-400">
                  The live diagram always reflects your map.
                </span>
                <button
                  type="button"
                  data-testid="draw-system-submit"
                  disabled={!effectiveSelectedSystemId}
                  onClick={() => {
                    if (!effectiveSelectedSystemId) return;
                    router.push(liveSystemDiagramPath(basePath, effectiveSelectedSystemId, systemDepth));
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#5b4ce6] hover:bg-[#4c3ed4] text-white text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors"
                >
                  Draw system
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Free-plan cap: standout upgrade callout */}
          {freeCapReached && (
            <div
              data-testid="free-ref-arch-cap-notice"
              role="status"
              className="mt-5 w-full flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 rounded-xl border border-amber-300 bg-gradient-to-r from-amber-50 via-amber-50/90 to-indigo-50/70 shadow-sm px-4 py-3.5"
            >
              <div className="flex items-start gap-3 flex-1 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900">Free plan includes 1 reference architecture</div>
                  <p className="text-xs text-slate-600 mt-0.5">{freeRefArchCapDescription(patterns.length)}</p>
                </div>
              </div>
              <Link
                href={"/orgs/" + orgSlug + "/settings?tab=billing"}
                data-testid="free-ref-arch-upgrade"
                className="inline-flex items-center justify-center gap-1.5 bg-[#5b4ce6] hover:bg-[#4c3ed4] text-white text-sm font-semibold px-4 py-2 rounded-lg shadow-sm whitespace-nowrap transition-colors shrink-0 self-start sm:self-auto"
              >
                Upgrade
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          )}

          {/* Step 2: compact prompt summary strip */}
          {reviewingDraft && (
            <div
              data-testid="ai-prompt-summary"
              className="mt-5 w-full flex items-start gap-3 rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2.5"
            >
              <Sparkles className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-baseline gap-x-2.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 shrink-0">
                  Prompt
                </span>
                <p className="text-sm leading-5 text-slate-700 line-clamp-2 break-words" title={prompt}>
                  {prompt}
                </p>
              </div>
              <button
                type="button"
                data-testid="ai-edit-prompt"
                onClick={() => returnToPrompt(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700 transition-colors shrink-0"
              >
                <Pencil className="w-3 h-3" />
                Edit prompt
              </button>
            </div>
          )}

          {/* Elevated AI prompt card */}
          {!reviewingDraft && drawMode === "target" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleDrawSubmit();
            }}
            className={cn(
              "w-full rounded-2xl bg-white border border-indigo-200/80 px-4 pt-4 pb-3 transition-shadow",
              freeCapReached
                ? "mt-5 bg-slate-50/60"
                : "shadow-[0_0_0_4px_rgba(99,102,241,0.07),0_8px_24px_-8px_rgba(79,70,229,0.16),0_2px_6px_rgba(15,23,42,0.04)] focus-within:border-indigo-400 focus-within:shadow-[0_0_0_4px_rgba(99,102,241,0.14),0_8px_24px_-8px_rgba(79,70,229,0.2),0_2px_6px_rgba(15,23,42,0.04)]",
              freeCapReached ? "" : "mt-5"
            )}
          >
            <div className="flex gap-2.5 px-1">
              <Sparkles className="w-4 h-4 text-indigo-500 shrink-0 mt-1" />
              <textarea
                ref={drawInputRef}
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    handleDrawSubmit();
                  }
                }}
                data-testid="ai-draw-input"
                disabled={freeCapReached}
                aria-label="Describe the architecture you want to draw"
                placeholder="e.g. Enterprise AI harness with identity & guardrails, orchestration gateway, model router, vector store, and observability..."
                className="w-full min-h-[92px] resize-none bg-transparent text-[14.5px] leading-[23px] text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:cursor-not-allowed"
              />
            </div>
            <div className="mt-2.5 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 pl-1 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1">
                  Press
                  <kbd className="inline-flex items-center px-1.5 py-0.5 rounded-[5px] border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500 font-sans">
                    {isApple ? <Command className="w-3 h-3" aria-label="Command" /> : "Ctrl"}
                  </kbd>
                  <kbd className="inline-flex items-center px-1.5 py-0.5 rounded-[5px] border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500 font-sans">
                    <CornerDownLeft className="w-3 h-3" aria-label="Enter" />
                  </kbd>
                  to draw
                </span>
                <span className="text-slate-300">·</span>
                <span>Creates layers, roles &amp; data flows</span>
              </div>
              <button
                type="submit"
                data-testid="ai-draw-submit"
                disabled={!prompt.trim() || aiDrawMutation.isPending || freeCapReached}
                title={freeCapReached ? FREE_REF_ARCH_CAP_TOOLTIP : undefined}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#5b4ce6] text-white text-sm font-medium hover:bg-[#4c3ed4] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm shrink-0"
              >
                {aiDrawMutation.isPending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Drawing…
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    Draw with AI
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>
          )}

          {aiWarning && (
            <div className="mt-3 w-full flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800">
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
              className="mt-3 w-full rounded-xl border border-indigo-200 bg-indigo-50/30 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-600">
                    <Sparkles className="w-3.5 h-3.5" />
                    AI draft preview
                  </div>
                  <h3 className="text-lg font-semibold text-slate-900 mt-0.5">
                    {aiPreview.name}
                  </h3>
                  {aiPreview.summary && (
                    <p className="text-xs text-slate-600 mt-0.5">{aiPreview.summary}</p>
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
              {/* Bottom action bar: Save & open blueprint is the single primary action */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-indigo-100">
                <button
                  type="button"
                  data-testid="ai-preview-cancel"
                  onClick={() => returnToPrompt(false)}
                  className="px-3 py-2 -ml-3 rounded-lg text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-white/70 transition-colors"
                >
                  Cancel
                </button>
                <div className="flex flex-wrap items-center gap-2 ml-auto">
                  {aiPreview.flows.length > 0 && (
                    <span className="hidden sm:inline text-[11px] text-slate-500 mr-1">
                      {aiPreview.flows.length} auto-routed flows included
                    </span>
                  )}
                  <button
                    type="button"
                    data-testid="ai-preview-try-again"
                    onClick={() => handleDrawSubmit()}
                    disabled={aiDrawMutation.isPending}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-200 bg-white text-sm font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-60 transition-colors"
                  >
                    {aiDrawMutation.isPending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {aiDrawMutation.isPending ? "Redrawing…" : "Try again"}
                  </button>
                  {canCreate && (
                    <button
                      type="button"
                      data-testid="ai-preview-save"
                      onClick={handleSaveAiPreview}
                      disabled={createPatternMutation.isPending || aiDrawMutation.isPending}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#5b4ce6] text-white text-sm font-semibold hover:bg-[#4c3ed4] disabled:opacity-60 transition-colors shadow-sm"
                    >
                      {createPatternMutation.isPending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Check className="w-4 h-4" />
                      )}
                      Save &amp; open reference architecture
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Try chips */}
          {!reviewingDraft && drawMode === "target" && (
          <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2 text-xs">
            <span className="text-slate-400 font-medium mr-0.5">Try:</span>
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => handleDrawSubmit(chip)}
                disabled={aiDrawMutation.isPending || freeCapReached}
                title={freeCapReached ? FREE_REF_ARCH_CAP_TOOLTIP : undefined}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700 hover:bg-indigo-50/40 transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:text-slate-700 disabled:hover:bg-white"
              >
                <Sparkles className="w-3 h-3 text-indigo-400" />
                {chip}
              </button>
            ))}
          </div>
          )}

          {/* Starter templates */}
          {!reviewingDraft && drawMode === "target" && (
          <div className="mt-5 flex flex-col items-center w-full">
            <div className="flex items-center gap-3 text-xs font-medium text-slate-400">
              <span className="w-14 h-px bg-slate-200" aria-hidden="true" />
              Or start from a template
              <span className="w-14 h-px bg-slate-200" aria-hidden="true" />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
              {REF_ARCH_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  data-testid={"starter-template-" + tpl.id}
                  disabled={!canCreate || createPatternMutation.isPending || freeCapReached}
                  title={freeCapReached ? FREE_REF_ARCH_CAP_TOOLTIP : tpl.name}
                  onClick={() => handleStartTemplate(tpl)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-slate-200 bg-white text-[12.5px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700 hover:bg-indigo-50/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:text-slate-600 disabled:hover:bg-white"
                >
                  {createPatternMutation.isPending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />
                  ) : tpl.id === "blank-pattern" ? (
                    <Plus className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <TemplateIcon icon={tpl.icon} className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  {TEMPLATE_PILL_LABELS[tpl.id] ?? tpl.name}
                </button>
              ))}
            </div>
          </div>
          )}
        </section>

        {/* Saved system architectures: workspace-shared live layouts */}
        {section === "systems" && !reviewingDraft && savedSystemLayouts.length > 0 && (
          <section className="w-full max-w-[960px] mt-7 pt-4 border-t border-gray-200/80 space-y-3" data-testid="saved-system-architectures-section">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Saved system architectures{" "}
                <span className="text-slate-400 font-normal">· {savedSystemLayouts.length}</span>
              </h2>
              <span className="text-xs text-slate-400">Shared with this workspace</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
              {savedSystemLayouts.map((fam) => {
                const obj = objectsById.get(fam.systemId)!;
                const parsed = parseSystemArchitectureLayout(fam.primary);
                const layerCount = parsed?.layers.length ?? 0;
                const systemCount = parsed
                  ? new Set(parsed.layers.flatMap((l) => l.systemIds)).size
                  : 0;
                const vendor = typeof obj.properties?.vendor === "string" ? obj.properties.vendor.trim() : "";
                const updatedLabel = fam.primary.updated_at
                  ? "Edited " + new Date(fam.primary.updated_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })
                  : "Saved layout";
                return (
                  <div
                    key={fam.systemId}
                    data-testid={"saved-system-card-" + fam.systemId}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 border-t-4 border-t-[#5b4ce6] bg-white p-4 hover:border-indigo-300 hover:shadow-sm transition-all"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          href={liveSystemDiagramPath(basePath, fam.systemId, parsed?.source_depth ?? 1)}
                          className="text-sm font-semibold text-slate-900 hover:text-[#5b4ce6] truncate"
                        >
                          {obj.name}
                        </Link>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          Live
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 truncate">
                        {uiTypeLabel(obj.type, true)}{vendor ? " · " + vendor : ""}
                      </p>
                      <div className="my-3 flex gap-1">
                        {["#0284c7", "#4f46e5", "#0d9488", "#d97706", "#e11d48"].map((c) => (
                          <span key={c} className="h-1.5 flex-1 rounded-full" style={{ backgroundColor: c }} />
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-slate-600">
                        <span>
                          {systemCount > 0 ? `${systemCount} systems · ` : ""}{layerCount} {layerCount === 1 ? "layer" : "layers"}
                        </span>
                        <Link
                          href={liveSystemDiagramPath(basePath, fam.systemId, parsed?.source_depth ?? 1)}
                          className="font-semibold text-[#5b4ce6] hover:underline"
                        >
                          Open →
                        </Link>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>{updatedLabel}</span>
                        {fam.backups.length > 0 && (
                          <Link
                            href={`${basePath}/architecture/reference/${fam.backups[0]!.id}?backup=1`}
                            data-testid={"system-backup-link-" + fam.systemId}
                            className="text-slate-500 hover:text-indigo-600 hover:underline"
                            title="View older saved copy (read-only backup)"
                          >
                            {fam.backups.length === 1 ? "1 older copy" : `${fam.backups.length} older copies`}
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Recently viewed live systems without a saved layout yet */}
        {section === "systems" && !reviewingDraft && recentlyViewedSystems.length > 0 && (
          <section className="w-full max-w-[960px] mt-7 pt-4 border-t border-gray-200/80 space-y-3" data-testid="system-diagrams-section">
            <h2 className="text-sm font-semibold text-slate-900">
              Recently viewed{" "}
              <span className="text-slate-400 font-normal">· {recentlyViewedSystems.length}</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {recentlyViewedSystems.map((d) => {
                const obj = objectsById.get(d.systemId)!;
                return (
                  <Link
                    key={d.systemId}
                    href={liveSystemDiagramPath(basePath, d.systemId, d.depth)}
                    data-testid={"system-diagram-link-" + d.systemId}
                    className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3 hover:border-indigo-300 hover:shadow-sm transition-all"
                  >
                    <span className="w-7 h-7 rounded-md bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                      <Network className="w-3.5 h-3.5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-slate-900">{obj.name}</span>
                      <span className="block text-[11px] text-slate-500">
                        Live · {d.depth === 1 ? "Direct connections" : "Two steps out"}
                      </span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Legacy copies without a system link — kept accessible as read-only backups */}
        {section === "systems" && !reviewingDraft && legacyOrphanCopies.length > 0 && (
          <section className="w-full max-w-[960px] mt-7 pt-4 border-t border-gray-200/80 space-y-2.5" data-testid="legacy-system-backups-section">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Older saved copies · {legacyOrphanCopies.length}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {legacyOrphanCopies.map((copy) => (
                <Link
                  key={copy.id}
                  href={`${basePath}/architecture/reference/${copy.id}?backup=1`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs hover:border-indigo-300"
                >
                  <span className="font-medium text-slate-800 truncate">{copy.name}</span>
                  <span className="text-slate-400 shrink-0">Read-only</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Your blueprints */}
        {section === "reference" && !reviewingDraft && patternCards.length > 0 && (
          <section className="w-full max-w-[960px] mt-7 pt-4 border-t border-gray-200/80 space-y-3" data-testid="your-blueprints">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Your reference architectures{" "}
                <span className="text-slate-400 font-normal">· {patternCards.length}</span>
              </h2>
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
                {patternCards.map(({ obj, spec, stats, alignedRoadmaps, meta, newerDraftVersion }) => {
                  const isComplete = stats.totalRoles > 0 && stats.gapRoles === 0;
                  return (
                    <Link
                      key={obj.id}
                      href={`${basePath}/architecture/reference/${obj.id}`}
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
                          <div className="shrink-0 flex items-center gap-1.5">
                            {spec.status === "current" && (
                              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold border bg-emerald-50 text-emerald-700 border-emerald-200">
                                Current state
                              </span>
                            )}
                            <span
                              className={cn(
                                "px-2 py-0.5 rounded-full text-[11px] font-semibold border",
                                BLUEPRINT_LIFECYCLE_META[meta.lifecycleStatus].badgeClass
                              )}
                            >
                              {formatBlueprintVersionBadge(obj)}
                            </span>
                            {newerDraftVersion != null && (
                              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200">
                                v{newerDraftVersion} draft
                              </span>
                            )}
                          </div>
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
                            {stats.filledRoles} of {stats.totalRoles} components filled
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
            </div>
          )}
          </section>
        )}

        {/* ARB Alignment Callout */}
        {!reviewingDraft && unalignedRoadmaps.length > 0 && (
          <div
            data-testid="arb-alignment-callout"
            className="mt-6 w-full max-w-[960px] rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
                  <AlertCircle className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {unalignedRoadmaps.length} roadmap{" "}
                    {unalignedRoadmaps.length === 1 ? "item isn't" : "items aren't"} aligned to a reference architecture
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
      </div>
    </div>
  );
}
