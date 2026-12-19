"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  GitBranch,
  Layers,
  Link2,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { MinEAObject, RoadmapItemProperties } from "@minea/types";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { useAppStore } from "@/lib/store";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { usePermissions } from "@/lib/use-permissions";
import { objectsApi, referenceArchitecturesApi, relationshipsApi } from "@/lib/api-client";
import { CreateRoadmapPanel } from "@/components/strategy/CreateRoadmapPanel";
import { INVESTMENT_CATEGORIES, resolveRoadmapSpend } from "@/lib/investment-pipeline";
import { formatRoadmapTimelineLabel, roadmapDetailPath } from "@/lib/roadmap-utils";
import { modelPath } from "@/lib/mvp-paths";
import {
  alignedRoadmapIdsForPattern,
  computePatternSpend,
  computePatternStats,
  formatCompactSpend,
  makeId,
  parseRefArchSpec,
  pruneInvalidFlows,
  REF_ARCH_STATUS_META,
  SLOTTED_OBJECT_TYPES,
  type RefArchFlow,
  type RefArchLayer,
  type RefArchRole,
  type RefArchStatus,
  type ReferenceArchitectureSpec,
} from "@/lib/reference-architectures/types";
import { downloadPatternPng } from "@/lib/reference-architectures/export-png";
import { uiTypeLabel } from "@/lib/ui-type-labels";
import { cn } from "@/lib/utils";

interface Props {
  patternId: string;
}

interface MeasuredFlow {
  flow: RefArchFlow;
  d: string;
  labelX: number;
  labelY: number;
  isGap: boolean;
  isPillar: boolean;
}

const SLOTTED_TYPE_SET = new Set<string>(SLOTTED_OBJECT_TYPES);
const EMPTY_OBJECTS: MinEAObject[] = [];

function objectDetailHref(basePath: string, obj: MinEAObject): string {
  switch (obj.type) {
    case "application":
    case "solution":
    case "technical_capability":
      return `${modelPath(basePath, "applications")}/${obj.id}`;
    case "cloud_service":
      return `${modelPath(basePath, "platforms")}/${obj.id}`;
    case "model":
      return `${modelPath(basePath, "servers")}/${obj.id}`;
    case "data_store":
      return `${basePath}/data/data_store`;
    default:
      return `${modelPath(basePath, "applications")}/${obj.id}`;
  }
}

export function ReferenceArchitectureDetail({ patternId }: Props) {
  const router = useRouter();
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const activeOrg = useAppStore((s) => s.activeOrg);
  const { canEdit, canCreate, canDelete } = usePermissions();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled();

  const [showFlows, setShowFlows] = useState(true);
  const [hoveredRoleId, setHoveredRoleId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiWarning, setAiWarning] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Interactive pickers / dialogs
  const [slottingRoleKey, setSlottingRoleKey] = useState<{ layerId: string; roleId: string } | null>(null);
  const [slotSearch, setSlotSearch] = useState("");
  const [addingLayer, setAddingLayer] = useState(false);
  const [newLayerName, setNewLayerName] = useState("");
  const [newLayerKind, setNewLayerKind] = useState<"layer" | "pillar">("layer");
  const [addingRoleLayerId, setAddingRoleLayerId] = useState<string | null>(null);
  const [newRoleName, setNewRoleName] = useState("");
  const [addingFlow, setAddingFlow] = useState(false);
  const [flowFrom, setFlowFrom] = useState("");
  const [flowTo, setFlowTo] = useState("");
  const [flowLabel, setFlowLabel] = useState("");
  const [showLinkRoadmap, setShowLinkRoadmap] = useState(false);
  const [createRoadmapForRole, setCreateRoadmapForRole] = useState<RefArchRole | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // SVG flow measurement refs
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const roleRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [measuredFlows, setMeasuredFlows] = useState<MeasuredFlow[]>([]);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const patternQueryKey = ["object", orgSlug, workspaceSlug, patternId] as const;
  const allObjectsQueryKey = ["objects", orgSlug, workspaceSlug, "all-for-ref-arch"] as const;
  const roadmapsQueryKey = ["objects", orgSlug, workspaceSlug, "roadmap_item"] as const;
  const alignsToQueryKey = ["relationships", orgSlug, workspaceSlug, "aligns_to"] as const;

  const { data: patternObj, isLoading } = useQuery({
    queryKey: patternQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.get(orgSlug, workspaceSlug, patternId, token!);
    },
    enabled: enabled && Boolean(patternId),
  });

  const { data: allObjectsData } = useQuery({
    queryKey: allObjectsQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.list(orgSlug, workspaceSlug, { page_size: 200 }, token!);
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

  const { data: alignsToRels = [] } = useQuery({
    queryKey: alignsToQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, { type: "aligns_to" }, token!);
    },
    enabled,
  });

  const allObjects = allObjectsData?.items ?? EMPTY_OBJECTS;
  const slottableObjects = useMemo(
    () =>
      allObjects
        .filter((o) => SLOTTED_TYPE_SET.has(o.type))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [allObjects]
  );
  const objectById = useMemo(() => new Map(allObjects.map((o) => [o.id, o])), [allObjects]);
  const validObjectIds = useMemo(() => new Set(allObjects.map((o) => o.id)), [allObjects]);

  const spec = useMemo(
    () => parseRefArchSpec(patternObj?.properties, patternObj?.description),
    [patternObj]
  );

  const pillars = useMemo(() => spec.layers.filter((l) => l.kind === "pillar"), [spec.layers]);
  const hLayers = useMemo(() => spec.layers.filter((l) => l.kind !== "pillar"), [spec.layers]);
  const allRoles = useMemo(
    () => spec.layers.flatMap((l) => l.roles.map((r) => ({ ...r, layerName: l.name, isPillar: l.kind === "pillar" }))),
    [spec.layers]
  );

  const stats = useMemo(
    () => computePatternStats(spec, validObjectIds.size > 0 ? validObjectIds : undefined),
    [spec, validObjectIds]
  );

  const roadmaps = roadmapsData?.items ?? EMPTY_OBJECTS;
  const alignedRoadmapIds = useMemo(
    () => alignedRoadmapIdsForPattern(alignsToRels, patternId),
    [alignsToRels, patternId]
  );
  const alignedRoadmapIdSet = useMemo(() => new Set(alignedRoadmapIds), [alignedRoadmapIds]);
  const alignedRoadmaps = useMemo(
    () => roadmaps.filter((r) => alignedRoadmapIdSet.has(r.id)),
    [roadmaps, alignedRoadmapIdSet]
  );
  const unlinkedRoadmaps = useMemo(
    () => roadmaps.filter((r) => !alignedRoadmapIdSet.has(r.id)),
    [roadmaps, alignedRoadmapIdSet]
  );
  const spend = useMemo(() => computePatternSpend(alignedRoadmaps), [alignedRoadmaps]);

  // Persist spec updates
  const updatePatternMutation = useMutation({
    mutationFn: async (patch: { name?: string; spec?: ReferenceArchitectureSpec }) => {
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      const nextSpec = patch.spec ?? spec;
      return objectsApi.update(
        orgSlug,
        workspaceSlug,
        patternId,
        {
          ...(patch.name ? { name: patch.name } : {}),
          ...(nextSpec.summary !== undefined ? { description: nextSpec.summary } : {}),
          properties: {
            ...(patternObj?.properties ?? {}),
            summary: nextSpec.summary ?? "",
            status: nextSpec.status ?? "target",
            layers: nextSpec.layers,
            flows: pruneInvalidFlows(nextSpec.layers, nextSpec.flows),
          },
        },
        token
      );
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(patternQueryKey, updated);
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "reference_architecture"] });
    },
  });

  const saveSpec = useCallback(
    (nextSpec: ReferenceArchitectureSpec, nextName?: string) => {
      updatePatternMutation.mutate({ name: nextName, spec: nextSpec });
    },
    [updatePatternMutation]
  );

  // Link / unlink roadmap item
  const linkRoadmapMutation = useMutation({
    mutationFn: async (roadmapId: string) => {
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      return relationshipsApi.create(
        orgSlug,
        workspaceSlug,
        {
          type: "aligns_to",
          from_object_id: roadmapId,
          from_type: "roadmap_item",
          to_object_id: patternId,
          to_type: "reference_architecture",
        },
        token
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: alignsToQueryKey });
      setShowLinkRoadmap(false);
    },
  });

  const unlinkRoadmapMutation = useMutation({
    mutationFn: async (roadmapId: string) => {
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      const rel = alignsToRels.find(
        (r) => r.type === "aligns_to" && r.from_object_id === roadmapId && r.to_object_id === patternId
      );
      if (!rel) return;
      await relationshipsApi.delete(orgSlug, workspaceSlug, rel.id, token);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: alignsToQueryKey });
    },
  });

  const deletePatternMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      await objectsApi.delete(orgSlug, workspaceSlug, patternId, token);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "reference_architecture"] });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
      router.push(`${basePath}/strategy/reference-architectures`);
    },
  });

  const aiEditMutation = useMutation({
    mutationFn: async (userPrompt: string) => {
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      return referenceArchitecturesApi.suggest(
        orgSlug,
        workspaceSlug,
        {
          prompt: userPrompt,
          current: {
            name: patternObj?.name,
            summary: spec.summary,
            layers: spec.layers,
            flows: spec.flows,
          },
        },
        token
      );
    },
    onSuccess: (res) => {
      setAiWarning(res.warning ?? null);
      if (res.pattern) {
        saveSpec(
          {
            summary: res.pattern.summary ?? spec.summary,
            status: spec.status,
            layers: res.pattern.layers,
            flows: res.pattern.flows,
          },
          res.pattern.name || patternObj?.name
        );
        setAiPrompt("");
      }
    },
    onError: (err: Error) => {
      setAiWarning(err.message || "Could not update pattern right now.");
    },
  });

  // Measure DOM rects for auto-routed SVG flows
  const recomputeFlows = useCallback(() => {
    const container = canvasRef.current;
    if (!container || !showFlows || spec.flows.length === 0) {
      setMeasuredFlows((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const cRect = container.getBoundingClientRect();
    setCanvasSize((prev) =>
      Math.abs(prev.w - cRect.width) < 0.5 && Math.abs(prev.h - cRect.height) < 0.5
        ? prev
        : { w: cRect.width, h: cRect.height }
    );

    const roleMeta = new Map(
      allRoles.map((r) => [
        r.id,
        {
          isPillar: r.isPillar,
          isGap:
            validObjectIds.size > 0
              ? !r.object_ids.some((id) => validObjectIds.has(id))
              : r.object_ids.length === 0,
        },
      ])
    );

    const out: MeasuredFlow[] = [];
    for (const flow of spec.flows) {
      const fromEl = roleRefs.current.get(flow.from_role_id);
      const toEl = roleRefs.current.get(flow.to_role_id);
      if (!fromEl || !toEl) continue;

      const fr = fromEl.getBoundingClientRect();
      const tr = toEl.getBoundingClientRect();
      const a = {
        x: fr.left - cRect.left,
        y: fr.top - cRect.top,
        w: fr.width,
        h: fr.height,
      };
      const b = {
        x: tr.left - cRect.left,
        y: tr.top - cRect.top,
        w: tr.width,
        h: tr.height,
      };

      const aMeta = roleMeta.get(flow.from_role_id);
      const bMeta = roleMeta.get(flow.to_role_id);
      const isGap = Boolean(aMeta?.isGap || bMeta?.isGap);
      const isPillar = Boolean(aMeta?.isPillar || bMeta?.isPillar);

      let d = "";
      let labelX = 0;
      let labelY = 0;

      const sameRow = Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < 36;
      if (sameRow && !(aMeta?.isPillar && !bMeta?.isPillar)) {
        const leftToRight = a.x < b.x;
        const x1 = leftToRight ? a.x + a.w : a.x;
        const y1 = a.y + a.h / 2;
        const x2 = leftToRight ? b.x : b.x + b.w;
        const y2 = b.y + b.h / 2;
        d = `M ${x1} ${y1} L ${x2} ${y2}`;
        labelX = (x1 + x2) / 2;
        labelY = (y1 + y2) / 2 - 11;
      } else if (aMeta?.isPillar && !bMeta?.isPillar) {
        const x1 = a.x + a.w;
        const y1 = a.y + a.h / 2;
        const x2 = b.x;
        const y2 = b.y + b.h / 2;
        const midX = x1 + (x2 - x1) * 0.5;
        d = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
        labelX = midX;
        labelY = (y1 + y2) / 2;
      } else {
        const goingDown = a.y < b.y;
        const x1 = a.x + a.w / 2;
        const y1 = goingDown ? a.y + a.h : a.y;
        const x2 = b.x + b.w / 2;
        const y2 = goingDown ? b.y : b.y + b.h;
        const midY = (y1 + y2) / 2;
        d = `M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}`;
        labelX = (x1 + x2) / 2;
        labelY = midY;
      }

      out.push({ flow, d, labelX, labelY, isGap, isPillar });
    }
    setMeasuredFlows((prev) => {
      if (
        prev.length === out.length &&
        prev.every(
          (p, i) =>
            p.flow.id === out[i]!.flow.id &&
            p.d === out[i]!.d &&
            p.isGap === out[i]!.isGap &&
            p.isPillar === out[i]!.isPillar
        )
      ) {
        return prev;
      }
      return out;
    });
  }, [showFlows, spec.flows, allRoles, validObjectIds]);

  useLayoutEffect(() => {
    recomputeFlows();
  }, [recomputeFlows, spec.layers]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => recomputeFlows());
    ro.observe(el);
    window.addEventListener("resize", recomputeFlows);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", recomputeFlows);
    };
  }, [recomputeFlows]);

  // Role & Layer mutation helpers
  const toggleSlotObject = (layerId: string, roleId: string, objectId: string) => {
    const nextLayers = spec.layers.map((l) => {
      if (l.id !== layerId) return l;
      return {
        ...l,
        roles: l.roles.map((r) => {
          if (r.id !== roleId) return r;
          const exists = r.object_ids.includes(objectId);
          return {
            ...r,
            object_ids: exists
              ? r.object_ids.filter((id) => id !== objectId)
              : [...r.object_ids, objectId],
          };
        }),
      };
    });
    saveSpec({ ...spec, layers: nextLayers });
  };

  const handleAddLayer = () => {
    const name = newLayerName.trim();
    if (!name) return;
    const nextLayer: RefArchLayer = {
      id: makeId("layer"),
      name,
      kind: newLayerKind,
      roles: [
        {
          id: makeId("role"),
          name: "New role",
          object_ids: [],
        },
      ],
    };
    saveSpec({ ...spec, layers: [...spec.layers, nextLayer] });
    setNewLayerName("");
    setAddingLayer(false);
  };

  const handleDeleteLayer = (layerId: string) => {
    const nextLayers = spec.layers.filter((l) => l.id !== layerId);
    saveSpec({
      ...spec,
      layers: nextLayers,
      flows: pruneInvalidFlows(nextLayers, spec.flows),
    });
  };

  const handleAddRole = (layerId: string) => {
    const name = newRoleName.trim();
    if (!name) return;
    const nextLayers = spec.layers.map((l) =>
      l.id === layerId
        ? { ...l, roles: [...l.roles, { id: makeId("role"), name, object_ids: [] }] }
        : l
    );
    saveSpec({ ...spec, layers: nextLayers });
    setNewRoleName("");
    setAddingRoleLayerId(null);
  };

  const handleDeleteRole = (layerId: string, roleId: string) => {
    const nextLayers = spec.layers.map((l) =>
      l.id === layerId ? { ...l, roles: l.roles.filter((r) => r.id !== roleId) } : l
    );
    saveSpec({
      ...spec,
      layers: nextLayers,
      flows: pruneInvalidFlows(nextLayers, spec.flows),
    });
  };

  const handleAddFlow = () => {
    if (!flowFrom || !flowTo || flowFrom === flowTo) return;
    const nextFlow: RefArchFlow = {
      id: makeId("flow"),
      from_role_id: flowFrom,
      to_role_id: flowTo,
      ...(flowLabel.trim() ? { label: flowLabel.trim() } : {}),
    };
    saveSpec({
      ...spec,
      flows: pruneInvalidFlows(spec.layers, [...spec.flows, nextFlow]),
    });
    setShowFlows(true);
    setAddingFlow(false);
    setFlowFrom("");
    setFlowTo("");
    setFlowLabel("");
  };

  const handleRemoveFlow = (flowId: string) => {
    saveSpec({ ...spec, flows: spec.flows.filter((f) => f.id !== flowId) });
  };

  const cycleStatus = () => {
    if (!canEdit) return;
    const order: RefArchStatus[] = ["draft", "target", "approved"];
    const next = order[(order.indexOf(spec.status ?? "target") + 1) % order.length]!;
    saveSpec({ ...spec, status: next });
  };

  const handleExportPng = async () => {
    if (!patternObj || exporting) return;
    setExporting(true);
    try {
      await downloadPatternPng({
        name: patternObj.name,
        orgName: activeOrg?.name,
        spec,
        objectById,
        showFlows,
        alignedCount: alignedRoadmaps.length,
        fundedSpend: spend.total,
      });
    } finally {
      setExporting(false);
    }
  };

  const renderRoleCard = (layer: RefArchLayer, role: RefArchRole) => {
    const slotted = role.object_ids
      .map((id) => objectById.get(id))
      .filter((o): o is MinEAObject => Boolean(o));
    const isGap = slotted.length === 0;
    const isPicking =
      slottingRoleKey?.layerId === layer.id && slottingRoleKey?.roleId === role.id;
    const filteredCandidates = slotSearch.trim()
      ? slottableObjects.filter((o) =>
          o.name.toLowerCase().includes(slotSearch.trim().toLowerCase())
        )
      : slottableObjects;

    return (
      <div
        key={role.id}
        ref={(el) => {
          if (el) roleRefs.current.set(role.id, el);
          else roleRefs.current.delete(role.id);
        }}
        data-testid={`role-card-${role.id}`}
        onMouseEnter={() => setHoveredRoleId(role.id)}
        onMouseLeave={() => setHoveredRoleId((cur) => (cur === role.id ? null : cur))}
        className={cn(
          "relative z-10 rounded-xl p-3 transition-all",
          isGap
            ? "border border-dashed border-amber-300 bg-amber-50/50 hover:border-amber-400"
            : "border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-indigo-300",
          hoveredRoleId === role.id && "ring-2 ring-indigo-200/80"
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-slate-900 leading-snug">
              {role.name}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isGap ? (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide bg-amber-100 text-amber-800">
                GAP
              </span>
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            )}
            {canEdit && (
              <button
                type="button"
                title="Delete role"
                onClick={() => handleDeleteRole(layer.id, role.id)}
                className="p-0.5 rounded text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {isGap ? (
          <div className="mt-2 space-y-2">
            <div className="text-[11px] text-amber-800/90">No system slotted</div>
            <div className="flex flex-wrap items-center gap-1.5">
              {canEdit && (
                <button
                  type="button"
                  data-testid={`slot-btn-${role.id}`}
                  onClick={() => {
                    setSlottingRoleKey(isPicking ? null : { layerId: layer.id, roleId: role.id });
                    setSlotSearch("");
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
                >
                  <Plus className="w-3 h-3" />
                  Slot system
                </button>
              )}
              {canCreate && (
                <button
                  type="button"
                  data-testid={`gap-roadmap-btn-${role.id}`}
                  onClick={() => setCreateRoadmapForRole(role)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-amber-300 bg-white text-[11px] font-semibold text-amber-800 hover:bg-amber-50"
                >
                  <Plus className="w-3 h-3" />
                  Add to roadmap
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {slotted.map((obj) => (
              <span
                key={obj.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50/90 border border-indigo-200/80 text-xs font-medium text-indigo-900"
              >
                <span className="w-4 h-4 rounded bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                  {obj.name.charAt(0).toUpperCase()}
                </span>
                <Link
                  href={objectDetailHref(basePath, obj)}
                  className="hover:underline truncate max-w-[140px]"
                >
                  {obj.name}
                </Link>
                {canEdit && (
                  <button
                    type="button"
                    aria-label={`Unslot ${obj.name}`}
                    onClick={() => toggleSlotObject(layer.id, role.id, obj.id)}
                    className="text-indigo-400 hover:text-indigo-800 ml-0.5"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}
            {canEdit && (
              <button
                type="button"
                data-testid={`slot-btn-${role.id}`}
                onClick={() => {
                  setSlottingRoleKey(isPicking ? null : { layerId: layer.id, roleId: role.id });
                  setSlotSearch("");
                }}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border border-dashed border-slate-300 text-[11px] text-slate-500 hover:border-indigo-300 hover:text-indigo-700"
              >
                <Plus className="w-3 h-3" />
                Slot
              </button>
            )}
          </div>
        )}

        {/* Inline searchable system picker */}
        {isPicking && (
          <div
            data-testid={`slot-picker-${role.id}`}
            className="mt-2.5 rounded-lg border border-indigo-200 bg-white shadow-lg p-2 space-y-2 z-30 relative"
          >
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-slate-50 border border-slate-200">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={slotSearch}
                onChange={(e) => setSlotSearch(e.target.value)}
                placeholder="Search workspace systems…"
                className="w-full text-xs bg-transparent focus:outline-none text-slate-800"
              />
              <button
                type="button"
                onClick={() => setSlottingRoleKey(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
              {filteredCandidates.length === 0 ? (
                <div className="py-2 text-center text-[11px] text-slate-400">
                  No matching systems found
                </div>
              ) : (
                filteredCandidates.slice(0, 30).map((obj) => {
                  const selected = role.object_ids.includes(obj.id);
                  return (
                    <button
                      key={obj.id}
                      type="button"
                      onClick={() => toggleSlotObject(layer.id, role.id, obj.id)}
                      className={cn(
                        "w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left text-xs hover:bg-indigo-50/60 transition-colors",
                        selected && "bg-indigo-50/70 font-medium text-indigo-900"
                      )}
                    >
                      <span className="truncate">{obj.name}</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] text-slate-400">
                          {uiTypeLabel(obj.type, true)}
                        </span>
                        {selected && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  if (!enabled || isLoading) {
    return (
      <div className="p-8 space-y-4">
        <div className="h-8 w-72 bg-slate-200 rounded animate-pulse" />
        <div className="h-[480px] bg-white rounded-2xl border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (!patternObj) {
    return (
      <div className="p-8 max-w-xl">
        <h1 className="text-lg font-semibold text-slate-900">Reference architecture not found</h1>
        <p className="text-sm text-slate-500 mt-1">
          This pattern may have been deleted or moved.
        </p>
        <Link
          href={`${basePath}/strategy/reference-architectures`}
          className="inline-flex items-center gap-1.5 mt-4 text-sm font-medium text-indigo-600 hover:text-indigo-800"
        >
          Back to Reference architectures
        </Link>
      </div>
    );
  }

  const statusMeta = REF_ARCH_STATUS_META[spec.status ?? "target"];

  return (
    <div className="flex flex-col h-full overflow-y-auto bg-[#f8f9fb]">
      <div className="max-w-[1380px] w-full mx-auto px-4 sm:px-8 py-5 space-y-5">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-1.5 text-xs text-slate-500">
          <span>Plan</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <Link
            href={`${basePath}/strategy/reference-architectures`}
            className="hover:text-indigo-600 transition-colors"
          >
            Reference architectures
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-slate-800 font-medium truncate">{patternObj.name}</span>
        </nav>

        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              {editingTitle && canEdit ? (
                <input
                  type="text"
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => {
                    const trimmed = titleDraft.trim();
                    if (trimmed && trimmed !== patternObj.name) {
                      saveSpec(spec, trimmed);
                    }
                    setEditingTitle(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    if (e.key === "Escape") setEditingTitle(false);
                  }}
                  className="text-2xl font-bold tracking-tight text-slate-900 bg-white border border-indigo-300 rounded-lg px-2 py-0.5 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              ) : (
                <h1
                  onClick={() => {
                    if (!canEdit) return;
                    setTitleDraft(patternObj.name);
                    setEditingTitle(true);
                  }}
                  title={canEdit ? "Click to rename pattern" : undefined}
                  className={cn(
                    "text-2xl font-bold tracking-tight text-slate-900",
                    canEdit && "cursor-pointer hover:text-indigo-700"
                  )}
                >
                  {patternObj.name}
                </h1>
              )}
              <button
                type="button"
                onClick={cycleStatus}
                title={canEdit ? "Click to change status" : undefined}
                className={cn(
                  "px-2.5 py-0.5 rounded-full text-xs font-semibold border transition-colors",
                  statusMeta.className,
                  canEdit && "hover:opacity-80 cursor-pointer"
                )}
              >
                {statusMeta.label}
              </button>
              {updatePatternMutation.isPending && (
                <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Saving…
                </span>
              )}
            </div>

            {/* Live pulse line */}
            <div data-testid="pattern-pulse-line" className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-900">
                {stats.filledRoles} of {stats.totalRoles} roles filled
              </span>
              <span>·</span>
              <span
                className={cn(
                  "font-semibold",
                  stats.gapRoles > 0 ? "text-amber-600" : "text-emerald-600"
                )}
              >
                {stats.gapRoles > 0
                  ? `${stats.gapRoles} ${stats.gapRoles === 1 ? "gap" : "gaps"}`
                  : "0 gaps"}
              </span>
              <span>·</span>
              <span>
                {alignedRoadmaps.length} aligned roadmap{" "}
                {alignedRoadmaps.length === 1 ? "item" : "items"}
              </span>
              {spend.total > 0 && (
                <>
                  <span>·</span>
                  <span className="font-semibold text-slate-900">
                    {formatCompactSpend(spend.total)} funded
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Top-right actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canEdit && (
              <button
                type="button"
                onClick={() => setAddingLayer((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add layer
              </button>
            )}
            <button
              type="button"
              data-testid="export-png-btn"
              onClick={handleExportPng}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Export PNG
            </button>
            {canDelete && (
              confirmDelete ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-xs">
                  <span className="text-red-700 font-medium">Delete?</span>
                  <button
                    type="button"
                    onClick={() => deletePatternMutation.mutate()}
                    className="px-2 py-0.5 rounded bg-red-600 text-white font-semibold hover:bg-red-700"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-1.5 py-0.5 text-slate-600 hover:text-slate-900"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  title="Delete pattern"
                  onClick={() => setConfirmDelete(true)}
                  className="p-2 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-red-600 hover:border-red-200 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )
            )}
          </div>
        </div>

        {/* Main 2-column grid */}
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start pb-8">
          {/* Left: Layered Visual Canvas */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
            {/* Canvas header bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-100">
              <div className="text-xs font-semibold text-slate-700">
                Target pattern · {stats.layerCount} {stats.layerCount === 1 ? "layer" : "layers"}
                {stats.pillarCount > 0 &&
                  ` + ${stats.pillarCount} ${stats.pillarCount === 1 ? "pillar" : "pillars"}`}{" "}
                · {stats.totalRoles} {stats.totalRoles === 1 ? "role" : "roles"}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button
                  type="button"
                  role="switch"
                  aria-checked={showFlows}
                  data-testid="toggle-flows-btn"
                  onClick={() => setShowFlows((v) => !v)}
                  className={cn(
                    "inline-flex items-center gap-2 px-2.5 py-1 rounded-full border text-xs font-medium transition-colors",
                    showFlows
                      ? "bg-indigo-50 border-indigo-200 text-indigo-700"
                      : "bg-slate-50 border-slate-200 text-slate-600"
                  )}
                >
                  <span
                    className={cn(
                      "w-6 h-3.5 rounded-full relative transition-colors",
                      showFlows ? "bg-indigo-600" : "bg-slate-300"
                    )}
                  >
                    <span
                      className={cn(
                        "w-2.5 h-2.5 rounded-full bg-white absolute top-0.5 transition-all",
                        showFlows ? "left-3" : "left-0.5"
                      )}
                    />
                  </span>
                  Show flows
                </button>

                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setAddingFlow((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                  >
                    <GitBranch className="w-3 h-3" />
                    Add flow
                  </button>
                )}

                <div className="hidden sm:flex items-center gap-3 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs border border-indigo-300 bg-indigo-50" />
                    Slotted system
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs border border-dashed border-amber-400 bg-amber-50" />
                    Gap
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3.5 h-0.5 bg-slate-400" />
                    Flow
                  </span>
                </div>
              </div>
            </div>

            {/* Inline Add Layer bar */}
            {addingLayer && (
              <div className="px-5 py-3 bg-indigo-50/40 border-b border-indigo-100 flex flex-wrap items-center gap-2.5">
                <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                <input
                  type="text"
                  autoFocus
                  value={newLayerName}
                  onChange={(e) => setNewLayerName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleAddLayer()}
                  placeholder="Layer name (e.g. Observability & Monitoring)"
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-indigo-400"
                />
                <select
                  value={newLayerKind}
                  onChange={(e) => setNewLayerKind(e.target.value as "layer" | "pillar")}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                >
                  <option value="layer">Horizontal layer</option>
                  <option value="pillar">Cross-cutting pillar</option>
                </select>
                <button
                  type="button"
                  onClick={handleAddLayer}
                  disabled={!newLayerName.trim()}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setAddingLayer(false)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Inline Add Flow bar */}
            {addingFlow && (
              <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
                <select
                  value={flowFrom}
                  onChange={(e) => setFlowFrom(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                >
                  <option value="">From role…</option>
                  {allRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.layerName})
                    </option>
                  ))}
                </select>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <select
                  value={flowTo}
                  onChange={(e) => setFlowTo(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                >
                  <option value="">To role…</option>
                  {allRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.layerName})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={flowLabel}
                  onChange={(e) => setFlowLabel(e.target.value)}
                  placeholder="Label (e.g. Events, HTTPS)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 w-40"
                />
                <button
                  type="button"
                  onClick={handleAddFlow}
                  disabled={!flowFrom || !flowTo || flowFrom === flowTo}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
                >
                  Add flow
                </button>
                <button
                  type="button"
                  onClick={() => setAddingFlow(false)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Diagram body */}
            <div ref={canvasRef} className="relative p-5">
              {/* Auto-routed SVG flows overlay */}
              {showFlows && measuredFlows.length > 0 && canvasSize.w > 0 && (
                <svg
                  data-testid="flows-svg-overlay"
                  width={canvasSize.w}
                  height={canvasSize.h}
                  className="pointer-events-none absolute inset-0 z-20 overflow-visible"
                >
                  <defs>
                    <marker
                      id="ra-arrow-slate"
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                    </marker>
                    <marker
                      id="ra-arrow-amber"
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#d97706" />
                    </marker>
                    <marker
                      id="ra-arrow-indigo"
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#6366f1" />
                    </marker>
                  </defs>
                  {measuredFlows.map(({ flow, d, labelX, labelY, isGap, isPillar }) => {
                    const isHighlighted =
                      hoveredRoleId !== null &&
                      (flow.from_role_id === hoveredRoleId || flow.to_role_id === hoveredRoleId);
                    const isDimmed = hoveredRoleId !== null && !isHighlighted;
                    const stroke = isGap ? "#d97706" : isPillar ? "#6366f1" : "#64748b";
                    const markerEnd = isGap
                      ? "url(#ra-arrow-amber)"
                      : isPillar
                        ? "url(#ra-arrow-indigo)"
                        : "url(#ra-arrow-slate)";
                    const dashed = isGap || isPillar || flow.dashed;
                    return (
                      <g
                        key={flow.id}
                        style={{ opacity: isDimmed ? 0.22 : 1, transition: "opacity 150ms" }}
                      >
                        <path
                          d={d}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={isHighlighted ? 2.4 : 1.5}
                          strokeDasharray={dashed ? "5 3" : undefined}
                          markerEnd={markerEnd}
                        />
                        {flow.label && (
                          <g
                            className={canEdit ? "pointer-events-auto cursor-pointer" : undefined}
                            onClick={() => canEdit && handleRemoveFlow(flow.id)}
                          >
                            <title>{canEdit ? `${flow.label} (click to remove flow)` : flow.label}</title>
                            <rect
                              x={labelX - Math.max(22, flow.label.length * 3.3 + 8)}
                              y={labelY - 9}
                              width={Math.max(44, flow.label.length * 6.6 + 16)}
                              height={18}
                              rx={9}
                              fill="#ffffff"
                              stroke={isHighlighted ? stroke : "#e2e8f0"}
                              strokeWidth={1}
                            />
                            <text
                              x={labelX}
                              y={labelY + 3.5}
                              textAnchor="middle"
                              fontSize={10}
                              fontWeight={600}
                              fill={stroke}
                            >
                              {flow.label}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })}
                </svg>
              )}

              {/* Pillar + Horizontal Layers stack */}
              <div className="flex flex-col lg:flex-row gap-6 items-stretch">
                {/* Left cross-cutting pillar(s) */}
                {pillars.length > 0 && (
                  <div className="w-full lg:w-[232px] shrink-0 flex flex-col gap-4">
                    {pillars.map((pillar) => {
                      const filledCount = pillar.roles.filter((r) =>
                        r.object_ids.some((id) => objectById.has(id))
                      ).length;
                      return (
                        <div
                          key={pillar.id}
                          data-testid={`pillar-${pillar.id}`}
                          className="flex-1 flex flex-col justify-between rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-3"
                        >
                          <div className="space-y-3">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-[10px] font-bold tracking-wider uppercase text-indigo-600">
                                  Cross-cutting
                                </div>
                                <div className="text-sm font-bold text-slate-900 mt-0.5">
                                  {pillar.name}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {filledCount} of {pillar.roles.length} filled
                                </div>
                              </div>
                              {canEdit && (
                                <button
                                  type="button"
                                  title="Delete pillar"
                                  onClick={() => handleDeleteLayer(pillar.id)}
                                  className="p-1 rounded text-slate-400 hover:text-red-500 hover:bg-red-50"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>

                            <div className="space-y-3">
                              {pillar.roles.map((role) => renderRoleCard(pillar, role))}
                            </div>
                          </div>

                          {canEdit && (
                            addingRoleLayerId === pillar.id ? (
                              <div className="flex items-center gap-1.5 pt-2">
                                <input
                                  type="text"
                                  autoFocus
                                  value={newRoleName}
                                  onChange={(e) => setNewRoleName(e.target.value)}
                                  onKeyDown={(e) => e.key === "Enter" && handleAddRole(pillar.id)}
                                  placeholder="Role name…"
                                  className="flex-1 min-w-0 px-2 py-1 rounded-md border border-indigo-300 bg-white text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleAddRole(pillar.id)}
                                  className="px-2 py-1 rounded-md bg-indigo-600 text-white text-xs font-medium"
                                >
                                  Add
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingRoleLayerId(pillar.id);
                                  setNewRoleName("");
                                }}
                                className="w-full py-2 rounded-xl border border-dashed border-indigo-200 text-xs font-medium text-indigo-600 hover:bg-indigo-50/70 transition-colors inline-flex items-center justify-center gap-1"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                Add role
                              </button>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Right horizontal layers stack */}
                <div className="flex-1 min-w-0 space-y-9">
                  {hLayers.map((layer, idx) => {
                    const filledCount = layer.roles.filter((r) =>
                      r.object_ids.some((id) => objectById.has(id))
                    ).length;
                    return (
                      <div
                        key={layer.id}
                        data-testid={`layer-${layer.id}`}
                        className="rounded-2xl border border-slate-200/90 bg-slate-50/70 p-3.5 space-y-3"
                      >
                        {/* Right-aligned layer header so vertical arrows never cross titles */}
                        <div className="flex items-center justify-end gap-2 text-xs">
                          <span className="text-[10px] font-bold tracking-wider uppercase text-slate-400">
                            Layer {idx + 1}
                          </span>
                          <span className="font-semibold text-slate-800">{layer.name}</span>
                          <span className="text-slate-400">·</span>
                          <span className="text-[11px] text-slate-500">
                            {filledCount} of {layer.roles.length} filled
                          </span>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                setAddingRoleLayerId(addingRoleLayerId === layer.id ? null : layer.id);
                                setNewRoleName("");
                              }}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                            >
                              <Plus className="w-3 h-3" />
                              Role
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              title="Delete layer"
                              onClick={() => handleDeleteLayer(layer.id)}
                              className="p-0.5 rounded text-slate-300 hover:text-red-500 hover:bg-red-50"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div
                          className={cn(
                            "grid gap-3",
                            layer.roles.length >= 3
                              ? "grid-cols-1 md:grid-cols-3"
                              : "grid-cols-1 md:grid-cols-2"
                          )}
                        >
                          {layer.roles.map((role) => renderRoleCard(layer, role))}

                          {canEdit && addingRoleLayerId === layer.id && (
                            <div className="rounded-xl border border-indigo-300 bg-white p-3 flex flex-col justify-center gap-2">
                              <input
                                type="text"
                                autoFocus
                                value={newRoleName}
                                onChange={(e) => setNewRoleName(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && handleAddRole(layer.id)}
                                placeholder="Role name…"
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-400"
                              />
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleAddRole(layer.id)}
                                  className="px-2.5 py-1 rounded-md bg-indigo-600 text-white text-xs font-medium"
                                >
                                  Add role
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAddingRoleLayerId(null)}
                                  className="px-2 py-1 text-xs text-slate-500 hover:text-slate-800"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Bottom AI edit bar */}
            {canEdit && (
              <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/40 space-y-2">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (aiPrompt.trim() && !aiEditMutation.isPending) {
                      setAiWarning(null);
                      aiEditMutation.mutate(aiPrompt.trim());
                    }
                  }}
                  className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
                >
                  <button
                    type="button"
                    onClick={() => setAddingLayer((v) => !v)}
                    className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add layer
                  </button>
                  <div className="flex-1 flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <input
                      type="text"
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder="Edit with AI… e.g. 'add an Observability layer with logging and tracing roles'"
                      className="w-full text-xs text-slate-800 placeholder:text-slate-400 bg-transparent focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!aiPrompt.trim() || aiEditMutation.isPending}
                    className="inline-flex items-center justify-center gap-1 px-3.5 py-2 rounded-lg text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 shrink-0"
                  >
                    {aiEditMutation.isPending ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Updating…
                      </>
                    ) : (
                      <>
                        Update pattern
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </form>

                {aiWarning && (
                  <div className="flex items-center justify-between gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <span className="flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      {aiWarning}
                    </span>
                    <button type="button" onClick={() => setAiWarning(null)}>
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Branded footer */}
            <div className="flex items-center justify-between px-5 py-2.5 border-t border-slate-100 text-[11px] text-slate-400">
              <span>{activeOrg?.name ? `${activeOrg.name} · Target state` : "Target state"}</span>
              <span className="font-semibold text-slate-500">BuboMap · Reference Architecture</span>
            </div>
          </div>

          {/* Right Rail */}
          <aside className="space-y-4">
            {/* Funded spend card */}
            <div
              data-testid="funded-spend-card"
              className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5 space-y-3"
            >
              <div className="text-xs font-semibold text-slate-600">Funded spend</div>
              <div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl font-bold tracking-tight text-slate-900">
                    {formatCompactSpend(spend.total)}
                  </span>
                  {spend.total > 0 && (
                    <span className="text-xs text-slate-400">
                      {spend.estimated ? "est." : "this year"}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Rolled up from aligned roadmap items
                </p>
              </div>

              {spend.total > 0 && (
                <>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden flex">
                    {INVESTMENT_CATEGORIES.map((cat) => {
                      const val = spend.byCategory[cat.value] ?? 0;
                      if (val <= 0) return null;
                      const pct = (val / spend.total) * 100;
                      return (
                        <div
                          key={cat.value}
                          style={{ width: `${pct}%`, backgroundColor: cat.color }}
                          title={`${cat.label}: ${formatCompactSpend(val)}`}
                        />
                      );
                    })}
                  </div>
                  <div className="space-y-1.5 pt-1">
                    {INVESTMENT_CATEGORIES.map((cat) => {
                      const val = spend.byCategory[cat.value] ?? 0;
                      if (val <= 0) return null;
                      return (
                        <div key={cat.value} className="flex items-center justify-between text-xs">
                          <span className="inline-flex items-center gap-1.5 text-slate-600">
                            <span
                              className="w-2 h-2 rounded-xs"
                              style={{ backgroundColor: cat.color }}
                            />
                            {cat.label}
                          </span>
                          <span className="font-semibold text-slate-800">
                            {formatCompactSpend(val)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Aligned roadmap items card */}
            <div
              data-testid="aligned-roadmaps-card"
              className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-900">Aligned roadmap items</div>
                <span className="text-xs text-slate-400">{alignedRoadmaps.length}</span>
              </div>

              {alignedRoadmaps.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No roadmap items aligned yet. Link existing initiatives or create one from a gap.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {alignedRoadmaps.map((item) => {
                    const props = (item.properties ?? {}) as RoadmapItemProperties;
                    const itemSpend = resolveRoadmapSpend(props);
                    const timeline = formatRoadmapTimelineLabel(props);
                    return (
                      <div key={item.id} className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            href={roadmapDetailPath(orgSlug, workspaceSlug, item.id)}
                            className="text-xs font-semibold text-slate-900 hover:text-indigo-700 line-clamp-2"
                          >
                            {item.name}
                          </Link>
                          <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                            {timeline && <span>{timeline}</span>}
                            {itemSpend.amount > 0 && (
                              <span className="font-semibold text-slate-700">
                                · {formatCompactSpend(itemSpend.amount)}
                              </span>
                            )}
                          </div>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            title="Unlink roadmap item"
                            onClick={() => unlinkRoadmapMutation.mutate(item.id)}
                            className="p-1 rounded text-slate-300 hover:text-red-500 hover:bg-red-50 shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {canEdit && (
                <div className="pt-1">
                  {showLinkRoadmap ? (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-2.5 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-indigo-800">
                        <span>Link existing roadmap item</span>
                        <button type="button" onClick={() => setShowLinkRoadmap(false)}>
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {unlinkedRoadmaps.length === 0 ? (
                        <div className="text-[11px] text-slate-500">
                          All workspace roadmap items are already aligned.
                        </div>
                      ) : (
                        <div className="max-h-40 overflow-y-auto space-y-1">
                          {unlinkedRoadmaps.map((rm) => {
                            const rmSpend = resolveRoadmapSpend((rm.properties ?? {}) as RoadmapItemProperties);
                            return (
                              <button
                                key={rm.id}
                                type="button"
                                data-testid={`link-roadmap-option-${rm.id}`}
                                disabled={linkRoadmapMutation.isPending}
                                onClick={() => linkRoadmapMutation.mutate(rm.id)}
                                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-indigo-300 text-left text-xs"
                              >
                                <span className="truncate font-medium text-slate-800">{rm.name}</span>
                                {rmSpend.amount > 0 && (
                                  <span className="text-[11px] font-semibold text-indigo-700 shrink-0">
                                    {formatCompactSpend(rmSpend.amount)}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-testid="link-roadmap-btn"
                      onClick={() => setShowLinkRoadmap(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      Link roadmap item
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Open gaps card */}
            <div
              data-testid="open-gaps-card"
              className="rounded-2xl border border-amber-200/90 bg-amber-50/40 p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-900">Open gaps</div>
                <span className="text-xs font-semibold text-amber-700">{stats.gapRoles}</span>
              </div>

              {stats.gaps.length === 0 ? (
                <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium">
                  <CheckCircle2 className="w-4 h-4" />
                  Every role in this pattern has a slotted system.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {stats.gaps.map(({ layerName, role }) => {
                    const addressing = alignedRoadmaps.find((rm) =>
                      rm.name.toLowerCase().includes(role.name.toLowerCase().split(" ")[0] ?? "")
                    );
                    return (
                      <div
                        key={role.id}
                        className="rounded-xl bg-white border border-amber-200/80 p-3 space-y-2"
                      >
                        <div>
                          <div className="text-xs font-semibold text-slate-900">{role.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {layerName} · Still empty
                          </div>
                        </div>
                        {addressing ? (
                          <Link
                            href={roadmapDetailPath(orgSlug, workspaceSlug, addressing.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50/50 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                          >
                            View roadmap item
                            <ArrowRight className="w-3 h-3" />
                          </Link>
                        ) : (
                          canCreate && (
                            <button
                              type="button"
                              onClick={() => setCreateRoadmapForRole(role)}
                              className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold hover:bg-indigo-700 transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Create roadmap item
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>

      {/* Create Roadmap Item modal pre-linked to this pattern */}
      {createRoadmapForRole && (
        <CreateRoadmapPanel
          initialTitle={`Close gap: ${createRoadmapForRole.name}`}
          initialAlignsTo={[patternId]}
          onClose={() => setCreateRoadmapForRole(null)}
          onSuccess={() => {
            setCreateRoadmapForRole(null);
            queryClient.invalidateQueries({ queryKey: roadmapsQueryKey });
            queryClient.invalidateQueries({ queryKey: alignsToQueryKey });
          }}
        />
      )}
    </div>
  );
}
