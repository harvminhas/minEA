"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  GitBranch,
  GripVertical,
  Link2,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
  Bot,
  Lock,
  AlertTriangle,
  Pencil,
} from "lucide-react";
import type { MinEAObject, RoadmapItemProperties } from "@minea/types";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { useAppStore } from "@/lib/store";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { usePermissions } from "@/lib/use-permissions";
import { objectsApi, referenceArchitecturesApi, relationshipsApi } from "@/lib/api-client";
import {
  isSystemArchitectureObject,
  readSelectedSystemId,
} from "@/lib/reference-architectures/system-layout";
import {
  BLUEPRINT_LIFECYCLE_META,
  buildApproveProperties,
  buildNewVersionProperties,
  buildSupersedeProperties,
  findBlueprintFamily,
  formatBlueprintVersionBadge,
  isBlueprintLocked,
  readBlueprintVersionMeta,
} from "@/lib/reference-architectures/versioning";
import { computeAlignedInstances } from "@/lib/reference-architectures/slot-mapping";
import { formatRoadmapTimelineLabel, roadmapDetailPath } from "@/lib/roadmap-utils";
import { modelPath } from "@/lib/mvp-paths";
import {
  alignedRoadmapIdsForPattern,
  clampSizeValue,
  computePatternStats,
  LAYER_MIN_HEIGHT_MAX,
  LAYER_MIN_HEIGHT_MIN,
  makeId,
  parseRefArchSpec,
  PILLAR_WIDTH_DEFAULT,
  PILLAR_WIDTH_MAX,
  PILLAR_WIDTH_MIN,
  pruneInvalidFlows,
  REF_ARCH_STATUS_META,
  ROLE_MIN_HEIGHT_MAX,
  ROLE_MIN_HEIGHT_MIN,
  ROLE_WIDTH_WEIGHT_MAX,
  ROLE_WIDTH_WEIGHT_MIN,
  SLOTTED_OBJECT_TYPES,
  type RefArchFlow,
  type RefArchLayer,
  type RefArchRole,
  type RefArchStatus,
  type ReferenceArchitectureSpec,
} from "@/lib/reference-architectures/types";
import { downloadPatternPng } from "@/lib/reference-architectures/export-png";
import {
  inferSlotCreateType,
  isPlannedObject,
  QUICK_CREATE_SLOT_STATUS,
  QUICK_CREATE_SLOT_TYPES,
  type QuickCreateSlotType,
} from "@/lib/reference-architectures/slot-create";
import {
  LAYER_SURFACE,
  PILLAR_ACCENT,
  PILLAR_SURFACE,
  FLOW_COLORS,
  layerAccent,
  roleAccent,
} from "@/lib/reference-architectures/layer-palette";
import { layoutFlows, pillarGap, roleColumnGap, type FlowRect } from "@/lib/reference-architectures/flow-routing";
import {
  moveRoleInLayers,
  reorderHorizontalLayers,
  setFlowLabel as writeFlowLabel,
  setLayerSize,
  setRoleSize,
  upsertFlow,
  type LayerSizePatch,
  type RoleSizePatch,
} from "@/lib/reference-architectures/dnd";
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
  isPillar: boolean;
}

type PortSide = "top" | "right" | "bottom" | "left";

interface ConnectDragState {
  fromRoleId: string;
  side: PortSide;
  startX: number;
  startY: number;
  x: number;
  y: number;
  targetRoleId: string | null;
  moved: boolean;
}

interface RoleDragState {
  roleId: string;
  x: number;
  y: number;
  layerId: string | null;
  beforeRoleId: string | null;
}

interface LayerDragState {
  layerId: string;
  /** Layer the dragged layer lands before; null = end; equal to layerId = no target. */
  beforeLayerId: string | null;
}

type ResizePreview =
  | { kind: "role"; roleId: string; width_weight?: number; min_height?: number }
  | { kind: "pillar"; layerId: string; width_px: number }
  | { kind: "layer"; layerId: string; min_height: number };

const PORT_SIDES: PortSide[] = ["top", "right", "bottom", "left"];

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
  const searchParams = useSearchParams();
  const isBackupView = searchParams?.get("backup") === "1";
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const activeOrg = useAppStore((s) => s.activeOrg);
  const { canEdit: canEditPerm, canDelete } = usePermissions();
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
  // Inline "+ Add as Planned" inside the Set standard picker. A manual type pick
  // sticks while the picker stays open; otherwise the type is inferred.
  const [slotCreateTypeOverride, setSlotCreateTypeOverride] = useState<QuickCreateSlotType | null>(null);
  const [slotCreating, setSlotCreating] = useState(false);
  const [slotCreateError, setSlotCreateError] = useState<string | null>(null);
  const slotPickerRef = useRef<HTMLDivElement | null>(null);
  const [slotPickerPos, setSlotPickerPos] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [layerNameDraft, setLayerNameDraft] = useState("");
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleNameDraft, setRoleNameDraft] = useState("");
  const cancelRenameRef = useRef(false);
  const [addingRoleLayerId, setAddingRoleLayerId] = useState<string | null>(null);
  const [newRoleName, setNewRoleName] = useState("");
  const [addingFlow, setAddingFlow] = useState(false);
  const [flowFrom, setFlowFrom] = useState("");
  const [flowTo, setFlowTo] = useState("");
  const [flowLabel, setFlowLabel] = useState("");
  const [showLinkRoadmap, setShowLinkRoadmap] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Drag & drop: connect flows, move roles, reorder layers
  const [connectDrag, setConnectDrag] = useState<ConnectDragState | null>(null);
  const [roleDrag, setRoleDrag] = useState<RoleDragState | null>(null);
  const [layerDrag, setLayerDrag] = useState<LayerDragState | null>(null);
  const [flowEditor, setFlowEditor] = useState<{ flowId: string; draft: string; isNew: boolean } | null>(null);
  const [resizePreview, setResizePreview] = useState<ResizePreview | null>(null);
  const connectDragRef = useRef<ConnectDragState | null>(null);
  const roleDragRef = useRef<RoleDragState | null>(null);
  const layerDragRef = useRef<LayerDragState | null>(null);
  const resizePreviewRef = useRef<ResizePreview | null>(null);
  const specRef = useRef<ReferenceArchitectureSpec | null>(null);
  const suppressClickRef = useRef(false);

  // SVG flow measurement refs
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const roleRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const layerGridRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const layerBoxRefs = useRef<Map<string, HTMLDivElement>>(new Map());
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

  const { data: usesRels = [] } = useQuery({
    queryKey: ["relationships", orgSlug, workspaceSlug, "uses"],
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, { type: "uses" }, token!);
    },
    enabled,
  });

  const combinedRels = useMemo(() => [...alignsToRels, ...usesRels], [alignsToRels, usesRels]);

  const versionMeta = useMemo(
    () => (patternObj ? readBlueprintVersionMeta(patternObj) : null),
    [patternObj]
  );
  const isLocked = useMemo(
    () => (patternObj ? isBlueprintLocked(patternObj) : false),
    [patternObj]
  );
  const canEditBeforeSnapshot = canEditPerm && !isLocked;

  const blueprintFamily = useMemo(() => {
    const list = allObjectsData?.items ?? EMPTY_OBJECTS;
    const withCurrent = patternObj && !list.some((o) => o.id === patternObj.id) ? [...list, patternObj] : list;
    return findBlueprintFamily(withCurrent, patternId);
  }, [allObjectsData?.items, patternObj, patternId]);

  const alignedInstances = useMemo(() => {
    if (!patternObj) return [];
    const list = allObjectsData?.items ?? EMPTY_OBJECTS;
    return computeAlignedInstances(patternObj, list, combinedRels);
  }, [patternObj, allObjectsData?.items, combinedRels]);

  const approveVersionMutation = useMutation({
    mutationFn: async () => {
      if (!patternObj) throw new Error("Reference architecture not loaded");
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      const nowIso = new Date().toISOString();
      const updated = await objectsApi.update(
        orgSlug,
        workspaceSlug,
        patternObj.id,
        { properties: buildApproveProperties(patternObj, nowIso) },
        token
      );
      // Mark any earlier approved version in the same family as superseded
      const olderApproved = (blueprintFamily?.versions ?? []).filter(
        (v) => v.id !== patternObj.id && readBlueprintVersionMeta(v).lifecycleStatus === "approved"
      );
      for (const oldVer of olderApproved) {
        await objectsApi.update(
          orgSlug,
          workspaceSlug,
          oldVer.id,
          { properties: buildSupersedeProperties(oldVer) },
          token
        );
      }
      return updated;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(patternQueryKey, updated);
      queryClient.invalidateQueries({ queryKey: allObjectsQueryKey });
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "reference_architecture"] });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
    },
  });

  const createNewVersionMutation = useMutation({
    mutationFn: async () => {
      if (!patternObj) throw new Error("Reference architecture not loaded");
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      const familyVersions = blueprintFamily?.versions ?? [patternObj];
      const nextProps = buildNewVersionProperties(patternObj, familyVersions);
      return objectsApi.create(
        orgSlug,
        workspaceSlug,
        {
          type: "reference_architecture",
          name: patternObj.name,
          description: patternObj.description ?? undefined,
          status: "active",
          properties: nextProps,
        },
        token
      );
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: allObjectsQueryKey });
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "reference_architecture"] });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
      router.push(`${basePath}/architecture/reference/${created.id}`);
    },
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
  // A saved current-state diagram is a frozen copy of the map. It opens read-only: hand edits
  // would only change the copy and drift away from the map's relationships. The live diagram
  // (redrawn from the map) is where relationships are changed.
  const isCurrentStateCopy = isSystemArchitectureObject(patternObj) || spec.status === "current";
  const redirectSystemId = isCurrentStateCopy && !isBackupView ? readSelectedSystemId(patternObj) : null;
  useEffect(() => {
    if (!redirectSystemId || !basePath) return;
    router.replace(`${basePath}/architecture/systems/${encodeURIComponent(redirectSystemId)}`);
  }, [redirectSystemId, basePath, router]);
  const canEdit = canEditBeforeSnapshot && !isCurrentStateCopy;
  specRef.current = spec;

  const pillars = useMemo(() => spec.layers.filter((l) => l.kind === "pillar"), [spec.layers]);
  const pillarRoleIdSet = useMemo(
    () => new Set(spec.layers.filter((l) => l.kind === "pillar").flatMap((l) => l.roles.map((r) => r.id))),
    [spec.layers]
  );
  const layerOfRole = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of spec.layers) {
      if (l.kind === "pillar") continue;
      for (const r of l.roles) m.set(r.id, l.id);
    }
    return m;
  }, [spec.layers]);
  const livePillarGap = pillarGap(spec.flows, pillarRoleIdSet, showFlows);
  const liveColGap = roleColumnGap(spec.flows, layerOfRole, showFlows);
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

  // Place the Set standard picker with fixed positioning so narrow role cards
  // still get a readable picker and the canvas card (overflow-hidden) never
  // clips it; it opens upward when there is more room above the role card.
  useLayoutEffect(() => {
    if (!slottingRoleKey) {
      setSlotPickerPos(null);
      return;
    }
    const place = () => {
      const card = roleRefs.current.get(slottingRoleKey.roleId);
      if (!card) return;
      const r = card.getBoundingClientRect();
      const margin = 12;
      const gap = 6;
      const width = Math.min(Math.max(r.width, 280), window.innerWidth - margin * 2);
      let left = r.left;
      if (left + width > window.innerWidth - margin) left = window.innerWidth - margin - width;
      left = Math.max(margin, left);
      const below = window.innerHeight - r.bottom - gap - margin;
      const above = r.top - gap - margin;
      const next =
        below < 250 && above > below
          ? { left, bottom: window.innerHeight - r.top + gap, width, maxHeight: Math.max(160, above) }
          : { left, top: r.bottom + gap, width, maxHeight: Math.max(160, below) };
      setSlotPickerPos((cur) =>
        cur &&
        cur.left === next.left &&
        cur.top === next.top &&
        cur.bottom === next.bottom &&
        cur.width === next.width &&
        cur.maxHeight === next.maxHeight
          ? cur
          : next
      );
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [slottingRoleKey, spec, resizePreview]);

  useEffect(() => {
    if (!slottingRoleKey) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (slotPickerRef.current && t && slotPickerRef.current.contains(t)) return;
      if (t instanceof Element && t.closest("[data-slot-trigger]")) return;
      setSlottingRoleKey(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSlottingRoleKey(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [slottingRoleKey]);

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
    onMutate: async (patch) => {
      // Apply layout changes (drag moves, new flows) immediately so arrows re-route
      // before the server round trip finishes.
      await queryClient.cancelQueries({ queryKey: patternQueryKey });
      const previous = queryClient.getQueryData<MinEAObject>(patternQueryKey);
      if (previous && patch.spec) {
        const nextSpec = patch.spec;
        queryClient.setQueryData<MinEAObject>(patternQueryKey, {
          ...previous,
          ...(patch.name ? { name: patch.name } : {}),
          properties: {
            ...(previous.properties ?? {}),
            summary: nextSpec.summary ?? "",
            status: nextSpec.status ?? "target",
            layers: nextSpec.layers,
            flows: pruneInvalidFlows(nextSpec.layers, nextSpec.flows),
          },
        });
      }
      return { previous };
    },
    onError: (_err, _patch, context) => {
      if (context?.previous) queryClient.setQueryData(patternQueryKey, context.previous);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(patternQueryKey, updated);
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "reference_architecture"] });
      // Keep the sidebar's blueprint list (names, recent order) in step with renames and edits.
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
    },
  });

  const snapshotReadOnlyRef = useRef(false);
  snapshotReadOnlyRef.current = specRef.current?.status === "current";
  const saveSpec = useCallback(
    (nextSpec: ReferenceArchitectureSpec, nextName?: string) => {
      // Saved current-state copies never change; the live diagram is redrawn from the map instead.
      if (snapshotReadOnlyRef.current || nextSpec.status === "current" && specRef.current?.status === "current") return;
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
      router.push(`${basePath}/architecture/reference`);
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
      setAiWarning(err.message || "Could not update reference architecture right now.");
    },
  });

  // Measure DOM rects for auto-routed SVG flows
  const recomputeFlows = useCallback(() => {
    const container = canvasRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    if (!showFlows || spec.flows.length === 0) {
      setCanvasSize((prev) =>
        Math.abs(prev.w - cRect.width) < 0.5 && Math.abs(prev.h - cRect.height) < 0.5
          ? prev
          : { w: cRect.width, h: cRect.height }
      );
      setMeasuredFlows((prev) => (prev.length === 0 ? prev : []));
      return;
    }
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
        },
      ])
    );

    // Right-aligned layer headings: vertical flow segments entering a card's top edge
    // must not run through them (same rule as the PNG export).
    const headingZones = [...container.querySelectorAll<HTMLElement>("[data-layer-heading]")].map(
      (el) => {
        const hr = el.getBoundingClientRect();
        return {
          left: hr.left - cRect.left,
          right: hr.right - cRect.left,
          top: hr.top - cRect.top - 6,
          bottom: hr.bottom - cRect.top + 6,
        };
      }
    );
    const hitsHeading = (x: number, yA: number, yB: number) =>
      headingZones.some(
        (z) =>
          x >= z.left - 4 &&
          x <= z.right + 4 &&
          Math.max(yA, yB) >= z.top &&
          Math.min(yA, yB) <= z.bottom
      );
    const clearOfLayerHeading = (
      card: { x: number; w: number },
      preferred: number,
      yA: number,
      yB: number
    ) => {
      if (!hitsHeading(preferred, yA, yB)) return preferred;
      const minX = card.x + 18;
      const maxX = card.x + card.w - 18;
      let best: number | null = null;
      for (let x = minX; x <= maxX; x += 2) {
        if (hitsHeading(x, yA, yB)) continue;
        if (best === null || Math.abs(x - preferred) < Math.abs(best - preferred)) best = x;
      }
      return best ?? preferred;
    };

    const allRoleRects: { x: number; y: number; w: number; h: number; isPillar: boolean }[] = [];
    for (const r of allRoles) {
      const el = roleRefs.current.get(r.id);
      if (!el) continue;
      const rr = el.getBoundingClientRect();
      allRoleRects.push({
        x: rr.left - cRect.left,
        y: rr.top - cRect.top,
        w: rr.width,
        h: rr.height,
        isPillar: r.isPillar,
      });
    }

    // Collapse opposite-direction flows between the same pair into one double-headed arrow
    const collapsedFlows: typeof spec.flows = [];
    const consumedFlowIds = new Set<string>();
    for (const f of spec.flows) {
      if (consumedFlowIds.has(f.id)) continue;
      const rev = spec.flows.find(
        (o) =>
          !consumedFlowIds.has(o.id) &&
          o.id !== f.id &&
          o.from_role_id === f.to_role_id &&
          o.to_role_id === f.from_role_id
      );
      if (rev) {
        consumedFlowIds.add(f.id);
        consumedFlowIds.add(rev.id);
        const l1 = f.label?.trim() || "";
        const l2 = rev.label?.trim() || "";
        const combined =
          l1 && l2 ? (l1 === l2 ? l1 : `${l1} / ${l2}`) : l1 || l2 || undefined;
        collapsedFlows.push({ ...f, label: combined, bidirectional: true });
      } else {
        consumedFlowIds.add(f.id);
        collapsedFlows.push(f);
      }
    }

    const out: MeasuredFlow[] = [];
    const drawable: { flow: (typeof spec.flows)[number]; a: FlowRect; b: FlowRect; isPillar: boolean }[] = [];
    for (const flow of collapsedFlows) {
      const fromEl = roleRefs.current.get(flow.from_role_id);
      const toEl = roleRefs.current.get(flow.to_role_id);
      if (!fromEl || !toEl) continue;

      const fr = fromEl.getBoundingClientRect();
      const tr = toEl.getBoundingClientRect();
      const a: FlowRect = {
        isPillar: Boolean(roleMeta.get(flow.from_role_id)?.isPillar),
        x: fr.left - cRect.left,
        y: fr.top - cRect.top,
        w: fr.width,
        h: fr.height,
      };
      const bMeta = roleMeta.get(flow.to_role_id);
      const b: FlowRect = {
        isPillar: Boolean(bMeta?.isPillar),
        x: tr.left - cRect.left,
        y: tr.top - cRect.top,
        w: tr.width,
        h: tr.height,
      };
      const aMeta = roleMeta.get(flow.from_role_id);
      drawable.push({ flow, a, b, isPillar: Boolean(aMeta?.isPillar || bMeta?.isPillar) });
    }
    // Same shared layout as the PNG export: cross-cutting edges avoid other cards and
    // labels avoid other labels, other edges and cards.
    const laidOut = layoutFlows(
      drawable.map(({ flow, a, b }) => ({
        id: flow.id,
        from: a,
        to: b,
        label: flow.label,
        labelWidth: flow.label ? Math.max(44, flow.label.length * 6.6 + 16) : 12,
      })),
      {
          clearTopX: clearOfLayerHeading,
          obstacles: allRoleRects,
          avoid: [
            ...headingZones.map((z) => ({ x: z.left, y: z.top + 4, w: z.right - z.left, h: Math.max(1, z.bottom - z.top - 8) })),
            ...[...container.querySelectorAll<HTMLElement>('[data-testid^="layer-badge-"]')].map((el) => {
              const nameEl = el.querySelector("[data-layer-name-text]");
              const range = document.createRange();
              if (nameEl) range.selectNodeContents(nameEl);
              const br = nameEl ? range.getBoundingClientRect() : el.getBoundingClientRect();
              return { x: br.left - cRect.left, y: br.top - cRect.top, w: br.width, h: br.height };
            }),
          ],
        }
    );
    drawable.forEach(({ flow, isPillar }, i) => {
      const routed = laidOut[i]!;
      out.push({ flow, d: routed.d, labelX: routed.labelX, labelY: routed.labelY, isPillar });
    });
    setMeasuredFlows((prev) => {
      if (
        prev.length === out.length &&
        prev.every(
          (p, i) =>
            p.flow.id === out[i]!.flow.id &&
            p.d === out[i]!.d &&
            p.labelX === out[i]!.labelX &&
            p.labelY === out[i]!.labelY &&
            p.flow.label === out[i]!.flow.label &&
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
  }, [recomputeFlows, spec.layers, resizePreview]);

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
  const resetSlotCreate = () => {
    setSlotCreateTypeOverride(null);
    setSlotCreateError(null);
  };

  const openSlotPicker = (layerId: string, roleId: string, isPicking: boolean) => {
    setSlottingRoleKey(isPicking ? null : { layerId, roleId });
    setSlotSearch("");
    resetSlotCreate();
  };

  /**
   * Creates a workspace system with status "planned" from the typed name and
   * slots it into the role straight away. The new object is added to the local
   * objects cache before slotting so the pill renders without a flash.
   */
  const handleCreateAndSlotSystem = async (
    layerId: string,
    roleId: string,
    rawName: string,
    type: QuickCreateSlotType
  ) => {
    const name = rawName.trim();
    if (!name || slotCreating) return;
    setSlotCreating(true);
    setSlotCreateError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      const created = await objectsApi.create(
        orgSlug,
        workspaceSlug,
        { type, name, status: QUICK_CREATE_SLOT_STATUS },
        token
      );
      await queryClient.cancelQueries({ queryKey: allObjectsQueryKey });
      queryClient.setQueryData<{ items: MinEAObject[]; total: number }>(allObjectsQueryKey, (prev) => {
        if (!prev) return prev;
        if (prev.items.some((o) => o.id === created.id)) return prev;
        return { ...prev, items: [...prev.items, created], total: prev.total + 1 };
      });

      const curSpec = specRef.current ?? spec;
      const nextLayers = curSpec.layers.map((l) => {
        if (l.id !== layerId) return l;
        return {
          ...l,
          roles: l.roles.map((r) =>
            r.id !== roleId || r.object_ids.includes(created.id)
              ? r
              : { ...r, object_ids: [...r.object_ids, created.id] }
          ),
        };
      });
      saveSpec({ ...curSpec, layers: nextLayers });
      setSlottingRoleKey(null);
      setSlotSearch("");
      resetSlotCreate();
    } catch (err) {
      // apiFetch errors read "409 detail (/orgs/.../objects)"; keep status + detail only.
      const msg = (err instanceof Error ? err.message : "")
        .replace(new RegExp("\s*\(/[^)]*\)\s*$"), "")
        .trim();
      setSlotCreateError(
        msg ? `Could not add "${name}": ${msg}` : `Could not add "${name}". Please try again.`
      );
    } finally {
      setSlotCreating(false);
    }
  };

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

  /** "+ Add layer" under the stack: add a horizontal layer right away and focus its name for inline rename. */
  const handleQuickAddLayer = (kind: "layer" | "pillar" = "layer") => {
    const id = makeId("layer");
    const nextLayer: RefArchLayer = {
      id,
      name: kind === "pillar" ? "New cross-cutting layer" : "New layer",
      kind,
      roles: [{ id: makeId("role"), name: "New role", object_ids: [] }],
    };
    saveSpec({ ...spec, layers: [...spec.layers, nextLayer] });
    cancelRenameRef.current = false;
    setLayerNameDraft(nextLayer.name);
    setEditingLayerId(id);
  };

  const commitLayerName = (layerId: string) => {
    const cancelled = cancelRenameRef.current;
    cancelRenameRef.current = false;
    setEditingLayerId((cur) => (cur === layerId ? null : cur));
    if (cancelled) return;
    const name = layerNameDraft.trim();
    const layer = spec.layers.find((l) => l.id === layerId);
    if (!name || !layer || name === layer.name) return;
    saveSpec({
      ...spec,
      layers: spec.layers.map((l) => (l.id === layerId ? { ...l, name } : l)),
    });
  };

  const commitRoleName = (layerId: string, roleId: string) => {
    const cancelled = cancelRenameRef.current;
    cancelRenameRef.current = false;
    setEditingRoleId((cur) => (cur === roleId ? null : cur));
    if (cancelled) return;
    const name = roleNameDraft.trim();
    const role = spec.layers.find((l) => l.id === layerId)?.roles.find((r) => r.id === roleId);
    if (!name || !role || name === role.name) return;
    saveSpec({
      ...spec,
      layers: spec.layers.map((l) =>
        l.id === layerId
          ? { ...l, roles: l.roles.map((r) => (r.id === roleId ? { ...r, name } : r)) }
          : l
      ),
    });
  };

  const renderLayerName = (layer: RefArchLayer, className: string, style?: React.CSSProperties) => {
    const isPillar = layer.kind === "pillar";
    const displayClass = isPillar
      ? "line-clamp-2 w-full min-w-0 whitespace-normal break-words"
      : "min-w-0 truncate";
    if (canEdit && editingLayerId === layer.id) {
      return (
        <input
          type="text"
          autoFocus
          data-testid={"layer-name-input-" + layer.id}
          aria-label="Layer name"
          value={layerNameDraft}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setLayerNameDraft(e.target.value)}
          onBlur={() => commitLayerName(layer.id)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              cancelRenameRef.current = true;
              (e.target as HTMLInputElement).blur();
            }
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          style={style}
          className={cn(
            className,
            "min-w-0 w-44 max-w-full rounded-md border border-indigo-300 bg-white px-1.5 py-0.5 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          )}
        />
      );
    }
    if (!canEdit) {
      return (
        <span data-testid={"layer-name-" + layer.id} data-layer-name-text="" className={cn(className, isPillar ? "w-full" : "flex-1", displayClass, "uppercase tracking-[0.06em]")} style={style}>
          {layer.name}
        </span>
      );
    }
    return (
      <button
        type="button"
        data-testid={"layer-name-" + layer.id}
        title="Click to rename layer"
        onClick={(e) => {
          e.stopPropagation();
          cancelRenameRef.current = false;
          setLayerNameDraft(layer.name);
          setEditingLayerId(layer.id);
        }}
        style={style}
        className={cn(
          className,
          "group/rename inline-flex min-w-0 items-center gap-1 rounded-md px-1 -mx-1 py-0.5 text-left cursor-text hover:bg-slate-100/80 hover:underline hover:decoration-dotted hover:underline-offset-2 transition-colors",
          isPillar ? "w-full" : "flex-1"
        )}
      >
        <span data-layer-name-text="" className={cn(displayClass, "uppercase tracking-[0.06em]")}>{layer.name}</span>
        <Pencil className="w-3 h-3 shrink-0 text-slate-400 opacity-0 group-hover/rename:opacity-100 transition-opacity" aria-hidden />
      </button>
    );
  };

  const handleDeleteLayer = (layerId: string) => {
    const nextLayers = spec.layers.filter((l) => l.id !== layerId);
    saveSpec({
      ...spec,
      layers: nextLayers,
      flows: pruneInvalidFlows(nextLayers, spec.flows),
    });
  };

  const handleInsertLayerAt = (horizontalIndex: number) => {
    const pillarsList = spec.layers.filter((l) => l.kind === "pillar");
    const horizontals = spec.layers.filter((l) => l.kind !== "pillar");
    const clamped = Math.max(0, Math.min(horizontals.length, horizontalIndex));
    const newId = makeId("layer");
    const nextH = [...horizontals];
    nextH.splice(clamped, 0, {
      id: newId,
      name: "New layer",
      kind: "layer",
      roles: [],
    });
    saveSpec({ ...spec, layers: [...pillarsList, ...nextH] });
    setEditingLayerId(newId);
    setLayerNameDraft("New layer");
  };

  const handleMoveLayerStep = (layerId: string, direction: "up" | "down") => {
    const pillarsList = spec.layers.filter((l) => l.kind === "pillar");
    const horizontals = spec.layers.filter((l) => l.kind !== "pillar");
    const idx = horizontals.findIndex((l) => l.id === layerId);
    if (idx < 0) return;
    const targetIdx = direction === "up" ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= horizontals.length) return;
    const nextH = [...horizontals];
    const [moved] = nextH.splice(idx, 1);
    nextH.splice(targetIdx, 0, moved!);
    saveSpec({ ...spec, layers: [...pillarsList, ...nextH] });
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


  // ── Drag & drop ─────────────────────────────────────────────────────────
  const canvasPoint = (clientX: number, clientY: number) => {
    const c = canvasRef.current?.getBoundingClientRect();
    return { x: clientX - (c?.left ?? 0), y: clientY - (c?.top ?? 0) };
  };

  const roleAtPoint = (clientX: number, clientY: number): string | null => {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const card = el?.closest?.("[data-role-id]") as HTMLElement | null;
    if (card?.dataset.roleId) return card.dataset.roleId;
    // Ports and edges sit slightly outside the card: accept a small halo.
    for (const [id, node] of roleRefs.current) {
      const r = node.getBoundingClientRect();
      if (
        clientX >= r.left - 8 &&
        clientX <= r.right + 8 &&
        clientY >= r.top - 8 &&
        clientY <= r.bottom + 8
      )
        return id;
    }
    return null;
  };

  const openFlowEditor = (flowId: string, isNew: boolean) => {
    const flow = specRef.current?.flows.find((f) => f.id === flowId);
    setFlowEditor({ flowId, draft: flow?.label ?? "", isNew });
  };

  const startConnectDrag = (e: React.PointerEvent, roleId: string, side: PortSide) => {
    if (!canEdit || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const p = canvasPoint(e.clientX, e.clientY);
    const state: ConnectDragState = {
      fromRoleId: roleId,
      side,
      startX: e.clientX,
      startY: e.clientY,
      x: p.x,
      y: p.y,
      targetRoleId: null,
      moved: false,
    };
    connectDragRef.current = state;
    setConnectDrag(state);
    document.body.style.userSelect = "none";

    const onMove = (ev: PointerEvent) => {
      const cur = connectDragRef.current;
      if (!cur) return;
      const pt = canvasPoint(ev.clientX, ev.clientY);
      const moved =
        cur.moved || Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY) > 4;
      const hit = moved ? roleAtPoint(ev.clientX, ev.clientY) : null;
      const next = {
        ...cur,
        x: pt.x,
        y: pt.y,
        moved,
        targetRoleId: hit && hit !== cur.fromRoleId ? hit : null,
      };
      connectDragRef.current = next;
      setConnectDrag(next);
    };
    const finish = (ev: PointerEvent | null) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      document.body.style.userSelect = "";
      const cur = connectDragRef.current;
      connectDragRef.current = null;
      setConnectDrag(null);
      if (!cur || !ev || !cur.moved) return;
      const target = roleAtPoint(ev.clientX, ev.clientY);
      if (!target || target === cur.fromRoleId) return;
      const current = specRef.current;
      if (!current) return;
      const result = upsertFlow(current.flows, cur.fromRoleId, target, makeId("flow"));
      if (!result.flowId) return;
      if (result.created) {
        saveSpec({ ...current, flows: pruneInvalidFlows(current.layers, result.flows) });
        specRef.current = { ...current, flows: result.flows };
      }
      setShowFlows(true);
      const flowId = result.flowId;
      const created = result.created;
      window.setTimeout(() => openFlowEditor(flowId, created), 0);
    };
    const onUp = (ev: PointerEvent) => finish(ev);
    const onCancel = () => finish(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const computeRoleDrop = (
    clientX: number,
    clientY: number,
    roleId: string
  ): { layerId: string; beforeRoleId: string | null } | null => {
    const current = specRef.current;
    if (!current) return null;
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const layerEl = el?.closest?.("[data-layer-id]") as HTMLElement | null;
    if (!layerEl?.dataset.layerId) return null;
    const layerId = layerEl.dataset.layerId;
    const layer = current.layers.find((l) => l.id === layerId);
    if (!layer) return null;
    const vertical = layer.kind === "pillar";
    const cardEl = el?.closest?.("[data-role-id]") as HTMLElement | null;
    const others = layer.roles.filter((r) => r.id !== roleId);
    if (cardEl?.dataset.roleId) {
      const hoveredId = cardEl.dataset.roleId;
      if (hoveredId === roleId) {
        // Hovering itself: keep position (insert before the next sibling).
        const idx = layer.roles.findIndex((r) => r.id === roleId);
        return { layerId, beforeRoleId: layer.roles[idx + 1]?.id ?? null };
      }
      const r = cardEl.getBoundingClientRect();
      const after = vertical ? clientY > r.top + r.height / 2 : clientX > r.left + r.width / 2;
      if (!after) return { layerId, beforeRoleId: hoveredId };
      const i = others.findIndex((o) => o.id === hoveredId);
      return { layerId, beforeRoleId: others[i + 1]?.id ?? null };
    }
    // Empty area of the layer: insert before the first role whose centre is past the pointer,
    // otherwise append.
    for (const o of others) {
      const node = roleRefs.current.get(o.id);
      if (!node) continue;
      const r = node.getBoundingClientRect();
      if (vertical) {
        if (clientY < r.top + r.height / 2) return { layerId, beforeRoleId: o.id };
      } else {
        const sameRow = clientY >= r.top - 4 && clientY <= r.bottom + 4;
        if (clientY < r.top - 4) return { layerId, beforeRoleId: o.id };
        if (sameRow && clientX < r.left + r.width / 2) return { layerId, beforeRoleId: o.id };
      }
    }
    return { layerId, beforeRoleId: null };
  };

  const startRoleDrag = (e: React.PointerEvent, roleId: string) => {
    if (!canEdit || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, select, textarea, [data-connect-port], [data-resize-handle]")) return;
    e.preventDefault();
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    const startX = e.clientX;
    const startY = e.clientY;
    let active = false;

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        active = true;
        document.body.style.userSelect = "none";
        setSlottingRoleKey(null);
      }
      ev.preventDefault();
      const drop = computeRoleDrop(ev.clientX, ev.clientY, roleId);
      const next: RoleDragState = {
        roleId,
        x: ev.clientX,
        y: ev.clientY,
        layerId: drop?.layerId ?? null,
        beforeRoleId: drop?.beforeRoleId ?? null,
      };
      roleDragRef.current = next;
      setRoleDrag(next);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      document.body.style.userSelect = prevUserSelect;
      roleDragRef.current = null;
      setRoleDrag(null);
    };
    const onUp = (ev: PointerEvent) => {
      const cur = roleDragRef.current;
      cleanup();
      if (!active) return;
      suppressClickRef.current = true;
      window.setTimeout(() => (suppressClickRef.current = false), 0);
      const drop = computeRoleDrop(ev.clientX, ev.clientY, roleId) ?? (cur?.layerId ? cur : null);
      const current = specRef.current;
      if (!drop || !drop.layerId || !current) return;
      const nextLayers = moveRoleInLayers(current.layers, roleId, drop.layerId, drop.beforeRoleId);
      if (nextLayers !== current.layers) saveSpec({ ...current, layers: nextLayers });
    };
    const onCancel = () => cleanup();
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const computeLayerDrop = (clientY: number, layerId: string): string | null | undefined => {
    const current = specRef.current;
    if (!current) return undefined;
    const horizontal = current.layers.filter((l) => l.kind !== "pillar" && l.id !== layerId);
    for (const l of horizontal) {
      const node = document.querySelector(`[data-testid="layer-${CSS.escape(l.id)}"]`);
      if (!node) continue;
      const r = node.getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return l.id;
    }
    return null;
  };

  const startLayerDrag = (e: React.PointerEvent, layerId: string) => {
    if (!canEdit || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    const startY = e.clientY;
    let active = false;
    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.abs(ev.clientY - startY) < 5) return;
        active = true;
        document.body.style.userSelect = "none";
      }
      ev.preventDefault();
      const before = computeLayerDrop(ev.clientY, layerId);
      const next: LayerDragState = { layerId, beforeLayerId: before === undefined ? layerId : before };
      layerDragRef.current = next;
      setLayerDrag(next);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      document.body.style.userSelect = prevUserSelect;
      layerDragRef.current = null;
      setLayerDrag(null);
    };
    const onUp = (ev: PointerEvent) => {
      cleanup();
      if (!active) return;
      const before = computeLayerDrop(ev.clientY, layerId);
      const current = specRef.current;
      if (before === undefined || !current) return;
      const nextLayers = reorderHorizontalLayers(current.layers, layerId, before);
      if (nextLayers !== current.layers) saveSpec({ ...current, layers: nextLayers });
    };
    const onCancel = () => cleanup();
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const commitFlowEditor = (keepLabel: boolean) => {
    const editor = flowEditor;
    if (!editor) return;
    setFlowEditor(null);
    if (!keepLabel) return;
    const current = specRef.current;
    if (!current) return;
    const nextFlows = writeFlowLabel(current.flows, editor.flowId, editor.draft);
    if (nextFlows !== current.flows) saveSpec({ ...current, flows: nextFlows });
  };

  const deleteEditedFlow = () => {
    const editor = flowEditor;
    if (!editor) return;
    setFlowEditor(null);
    const current = specRef.current;
    if (!current) return;
    saveSpec({ ...current, flows: current.flows.filter((f) => f.id !== editor.flowId) });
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
      });
    } finally {
      setExporting(false);
    }
  };


  // Drag-to-resize handlers (role width/height/corner, pillar width, horizontal layer height)
  const resetRoleSize = (roleId: string, patch: RoleSizePatch) => {
    const curSpec = specRef.current;
    if (!curSpec) return;
    const nextLayers = setRoleSize(curSpec.layers, roleId, patch);
    if (nextLayers !== curSpec.layers) {
      saveSpec({ ...curSpec, layers: nextLayers });
    }
  };

  const resetLayerSize = (layerId: string, patch: LayerSizePatch) => {
    const curSpec = specRef.current;
    if (!curSpec) return;
    const nextLayers = setLayerSize(curSpec.layers, layerId, patch);
    if (nextLayers !== curSpec.layers) {
      saveSpec({ ...curSpec, layers: nextLayers });
    }
  };

  const startRoleResize = (
    e: React.PointerEvent,
    layer: RefArchLayer,
    role: RefArchRole,
    mode: "width" | "height" | "both"
  ) => {
    if (!canEdit || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const cardEl = roleRefs.current.get(role.id);
    if (!cardEl) return;
    const cardRect = cardEl.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startH = cardRect.height;
    const startW = cardRect.width;
    const startWeight = role.width_weight ?? 1;

    // Measure sibling row inner width for 1:1 cursor tracking of width_weight
    const gridEl = layerGridRefs.current.get(layer.id);
    const colCount = Math.max(2, Math.min(layer.roles.length, 3));
    const colIdx = layer.roles.findIndex((r) => r.id === role.id) % colCount;
    const colWeights = Array.from({ length: colCount }, (_, c) => layer.roles[c]?.width_weight ?? 1);
    const otherWeights = colWeights.reduce((acc, w, idx) => (idx === colIdx ? acc : acc + w), 0);
    const colGap = 72;
    const gridW = gridEl ? gridEl.getBoundingClientRect().width : startW * colCount + colGap * (colCount - 1);
    const rowInnerW = Math.max(160, gridW - colGap * (colCount - 1));

    let moved = false;
    let rafId: number | null = null;
    document.body.style.userSelect = "none";
    document.body.style.cursor =
      mode === "width" ? "ew-resize" : mode === "height" ? "ns-resize" : "nwse-resize";
    setSlottingRoleKey(null);
    setFlowEditor(null);

    const schedulePreview = (next: ResizePreview) => {
      resizePreviewRef.current = next;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (resizePreviewRef.current) {
          setResizePreview({ ...resizePreviewRef.current });
        }
      });
    };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      ev.preventDefault();

      let nextWeight: number | undefined;
      let nextHeight: number | undefined;

      if (mode === "width" || mode === "both") {
        const targetW = Math.min(rowInnerW - 80, Math.max(80, startW + dx));
        const rawWeight =
          otherWeights > 0
            ? (targetW * otherWeights) / Math.max(60, rowInnerW - targetW)
            : startWeight + dx / 200;
        nextWeight = clampSizeValue(rawWeight, ROLE_WIDTH_WEIGHT_MIN, ROLE_WIDTH_WEIGHT_MAX, 2);
      }

      if (mode === "height" || mode === "both") {
        nextHeight = clampSizeValue(startH + dy, ROLE_MIN_HEIGHT_MIN, ROLE_MIN_HEIGHT_MAX, 0);
      }

      schedulePreview({
        kind: "role",
        roleId: role.id,
        ...(nextWeight !== undefined ? { width_weight: nextWeight } : {}),
        ...(nextHeight !== undefined ? { min_height: nextHeight } : {}),
      });
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      resizePreviewRef.current = null;
      setResizePreview(null);
    };

    const onUp = () => {
      const preview = resizePreviewRef.current;
      cleanup();
      if (!moved || !preview || preview.kind !== "role") return;
      suppressClickRef.current = true;
      window.setTimeout(() => (suppressClickRef.current = false), 0);
      const curSpec = specRef.current;
      if (!curSpec) return;
      const patch: RoleSizePatch = {
        ...(preview.width_weight !== undefined ? { width_weight: preview.width_weight } : {}),
        ...(preview.min_height !== undefined ? { min_height: preview.min_height } : {}),
      };
      const nextLayers = setRoleSize(curSpec.layers, role.id, patch);
      if (nextLayers !== curSpec.layers) {
        saveSpec({ ...curSpec, layers: nextLayers });
      }
    };

    const onCancel = () => cleanup();

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const startPillarResize = (e: React.PointerEvent, pillar: RefArchLayer) => {
    if (!canEdit || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const boxEl = layerBoxRefs.current.get(pillar.id);
    const startW = boxEl ? boxEl.getBoundingClientRect().width : (pillar.width_px ?? PILLAR_WIDTH_DEFAULT);
    const startX = e.clientX;
    let moved = false;
    let rafId: number | null = null;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ew-resize";
    setSlottingRoleKey(null);
    setFlowEditor(null);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 2) return;
      moved = true;
      ev.preventDefault();
      const widthPx = clampSizeValue(startW + dx, PILLAR_WIDTH_MIN, PILLAR_WIDTH_MAX, 0)!;
      resizePreviewRef.current = { kind: "pillar", layerId: pillar.id, width_px: widthPx };
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (resizePreviewRef.current) setResizePreview({ ...resizePreviewRef.current });
        });
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      resizePreviewRef.current = null;
      setResizePreview(null);
    };

    const onUp = () => {
      const preview = resizePreviewRef.current;
      cleanup();
      if (!moved || !preview || preview.kind !== "pillar") return;
      suppressClickRef.current = true;
      window.setTimeout(() => (suppressClickRef.current = false), 0);
      const curSpec = specRef.current;
      if (!curSpec) return;
      const nextLayers = setLayerSize(curSpec.layers, pillar.id, { width_px: preview.width_px });
      if (nextLayers !== curSpec.layers) {
        saveSpec({ ...curSpec, layers: nextLayers });
      }
    };

    const onCancel = () => cleanup();

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const startLayerResize = (e: React.PointerEvent, layer: RefArchLayer) => {
    if (!canEdit || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const boxEl = layerBoxRefs.current.get(layer.id);
    const startH = boxEl ? boxEl.getBoundingClientRect().height : (layer.min_height ?? 140);
    const startY = e.clientY;
    let moved = false;
    let rafId: number | null = null;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ns-resize";
    setSlottingRoleKey(null);
    setFlowEditor(null);

    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      if (!moved && Math.abs(dy) < 2) return;
      moved = true;
      ev.preventDefault();
      const minH = clampSizeValue(startH + dy, LAYER_MIN_HEIGHT_MIN, LAYER_MIN_HEIGHT_MAX, 0)!;
      resizePreviewRef.current = { kind: "layer", layerId: layer.id, min_height: minH };
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (resizePreviewRef.current) setResizePreview({ ...resizePreviewRef.current });
        });
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      resizePreviewRef.current = null;
      setResizePreview(null);
    };

    const onUp = () => {
      const preview = resizePreviewRef.current;
      cleanup();
      if (!moved || !preview || preview.kind !== "layer") return;
      suppressClickRef.current = true;
      window.setTimeout(() => (suppressClickRef.current = false), 0);
      const curSpec = specRef.current;
      if (!curSpec) return;
      const nextLayers = setLayerSize(curSpec.layers, layer.id, { min_height: preview.min_height });
      if (nextLayers !== curSpec.layers) {
        saveSpec({ ...curSpec, layers: nextLayers });
      }
    };

    const onCancel = () => cleanup();

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const renderRoleCard = (layer: RefArchLayer, role: RefArchRole) => {
    const accent = roleAccent(
      hLayers.findIndex((l) => l.id === layer.id),
      layer.kind === "pillar"
    );
    const slotted = role.object_ids
      .map((id) => objectById.get(id))
      .filter((o): o is MinEAObject => Boolean(o));
    const isEmpty = slotted.length === 0;
    const isSelectedSystem = Boolean(
      spec.selected_system_id && role.object_ids.includes(spec.selected_system_id)
    );
    const isPicking =
      slottingRoleKey?.layerId === layer.id && slottingRoleKey?.roleId === role.id;
    const filteredCandidates = slotSearch.trim()
      ? slottableObjects.filter((o) =>
          o.name.toLowerCase().includes(slotSearch.trim().toLowerCase())
        )
      : slottableObjects;
    const slotCreateQuery = slotSearch.trim();
    const canCreateFromSlotSearch =
      canEdit &&
      slotCreateQuery.length > 0 &&
      !slottableObjects.some((o) => o.name.trim().toLowerCase() === slotCreateQuery.toLowerCase());
    const slotCreateType = slotCreateTypeOverride ?? inferSlotCreateType(role.name, slotCreateQuery);
    const isResizingThisRole = resizePreview?.kind === "role" && resizePreview.roleId === role.id;
    const effectiveMinH =
      isResizingThisRole && resizePreview.min_height !== undefined
        ? resizePreview.min_height
        : role.min_height;
    const showResizeHandles =
      canEdit && (hoveredRoleId === role.id || isResizingThisRole) && !connectDrag && !roleDrag;

    return (
      <div
        key={role.id}
        ref={(el) => {
          if (el) roleRefs.current.set(role.id, el);
          else roleRefs.current.delete(role.id);
        }}
        data-testid={`role-card-${role.id}`}
        data-role-id={role.id}
        onPointerDown={(e) => startRoleDrag(e, role.id)}
        onMouseEnter={() => setHoveredRoleId(role.id)}
        onMouseLeave={() => setHoveredRoleId((cur) => (cur === role.id ? null : cur))}
        className={cn(
          "relative z-10 rounded-xl px-3 py-2.5 overflow-visible",
          !resizePreview && "transition-all",
          isEmpty
            ? "border border-dashed border-slate-300 bg-white/60 hover:border-indigo-300"
            : isSelectedSystem
              ? "border border-[#5b4ce6] ring-2 ring-[#5b4ce6]/25 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              : "border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-indigo-300",
          (hoveredRoleId === role.id || isResizingThisRole) && !connectDrag && "ring-2 ring-indigo-200/80",
          canEdit && "cursor-grab active:cursor-grabbing",
          roleDrag?.roleId === role.id && "opacity-40",
          connectDrag?.moved &&
            connectDrag.fromRoleId !== role.id &&
            "ring-1 ring-indigo-200 hover:ring-2",
          connectDrag?.targetRoleId === role.id &&
            "ring-2 ring-indigo-500 bg-indigo-50/70 border-indigo-400"
        )}
        style={{
          ...(canEdit ? { touchAction: "none" } : {}),
          ...(effectiveMinH ? { minHeight: `${effectiveMinH}px` } : {}),
        }}
      >
        {!isEmpty && (
          <span
            aria-hidden
            data-testid={`role-accent-${role.id}`}
            className="pointer-events-none absolute inset-x-0 top-0 h-[3.5px] rounded-t-xl"
            style={{ backgroundColor: isSelectedSystem ? "#5b4ce6" : accent.accent }}
          />
        )}
        {canEdit && (
          <>
            {/* Right-edge width resize handle (horizontal layers only; clear of right-midpoint port and corner grip) */}
            {layer.kind !== "pillar" && (
              <span
                data-resize-handle="role-width"
                data-testid={`role-resize-w-${role.id}`}
                role="separator"
                aria-orientation="vertical"
                aria-label={`Resize width of ${role.name}`}
                title="Drag to resize width (double-click to reset)"
                onPointerDown={(e) => startRoleResize(e, layer, role, "width")}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  resetRoleSize(role.id, { width_weight: null });
                }}
                style={{ touchAction: "none" }}
                className={cn(
                  "group/rw absolute z-20 -right-[3px] top-[calc(50%+10px)] bottom-[18px] w-[7px] flex items-center justify-center cursor-ew-resize transition-opacity duration-100",
                  showResizeHandles ? "opacity-100" : "opacity-0 pointer-events-none"
                )}
              >
                <span
                  className={cn(
                    "w-[3px] h-full max-h-[24px] rounded-full transition-colors",
                    isResizingThisRole && resizePreview?.width_weight !== undefined
                      ? "bg-indigo-600"
                      : "bg-slate-300/90 group-hover/rw:bg-indigo-500"
                  )}
                />
              </span>
            )}
            {/* Bottom-edge height resize handle (left of bottom-midpoint port; clear of port and corner grip) */}
            <span
              data-resize-handle="role-height"
              data-testid={`role-resize-h-${role.id}`}
              role="separator"
              aria-orientation="horizontal"
              aria-label={`Resize height of ${role.name}`}
              title="Drag to resize height (double-click to reset)"
              onPointerDown={(e) => startRoleResize(e, layer, role, "height")}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                resetRoleSize(role.id, { min_height: null });
              }}
              style={{ touchAction: "none" }}
              className={cn(
                "group/rh absolute z-20 -bottom-[3px] left-[16px] right-[calc(50%+12px)] h-[7px] flex items-center justify-center cursor-ns-resize transition-opacity duration-100",
                showResizeHandles ? "opacity-100" : "opacity-0 pointer-events-none"
              )}
            >
              <span
                className={cn(
                  "h-[3px] w-full max-w-[36px] rounded-full transition-colors",
                  isResizingThisRole && resizePreview?.min_height !== undefined
                    ? "bg-indigo-600"
                    : "bg-slate-300/90 group-hover/rh:bg-indigo-500"
                )}
              />
            </span>
            {/* Bottom-right corner grip (resizes width + height on horizontal roles; height on pillar roles) */}
            <span
              data-resize-handle="role-corner"
              data-testid={`role-resize-corner-${role.id}`}
              role="button"
              aria-label={`Resize ${role.name}`}
              title={
                layer.kind === "pillar"
                  ? "Drag to resize height (double-click to reset)"
                  : "Drag to resize width & height (double-click to reset)"
              }
              onPointerDown={(e) =>
                startRoleResize(e, layer, role, layer.kind === "pillar" ? "height" : "both")
              }
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                resetRoleSize(
                  role.id,
                  layer.kind === "pillar"
                    ? { min_height: null }
                    : { width_weight: null, min_height: null }
                );
              }}
              style={{ touchAction: "none" }}
              className={cn(
                "absolute z-30 right-[2px] bottom-[2px] w-[14px] h-[14px] flex items-end justify-end p-[1px] transition-opacity duration-100",
                layer.kind === "pillar" ? "cursor-ns-resize" : "cursor-nwse-resize",
                isResizingThisRole ? "text-indigo-600" : "text-slate-400 hover:text-indigo-600",
                showResizeHandles ? "opacity-100" : "opacity-0 pointer-events-none"
              )}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </span>
          </>
        )}
        {canEdit && showFlows && (
          <>
            {PORT_SIDES.map((side) => {
              const visible =
                hoveredRoleId === role.id ||
                connectDrag?.fromRoleId === role.id ||
                connectDrag?.targetRoleId === role.id;
              const pos =
                side === "top"
                  ? "left-1/2 top-0 -translate-x-1/2 -translate-y-1/2"
                  : side === "bottom"
                    ? "left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2"
                    : side === "left"
                      ? "top-1/2 left-0 -translate-x-1/2 -translate-y-1/2"
                      : "top-1/2 right-0 translate-x-1/2 -translate-y-1/2";
              return (
                <span
                  key={side}
                  data-connect-port={side}
                  data-testid={`role-port-${role.id}-${side}`}
                  role="button"
                  aria-label={`Drag to connect ${role.name} (${side})`}
                  title="Drag to another box to add a flow"
                  onPointerDown={(e) => startConnectDrag(e, role.id, side)}
                  className={cn(
                    "absolute z-30 w-[11px] h-[11px] rounded-full border-2 border-indigo-500 bg-white shadow-sm cursor-crosshair transition-all duration-100 hover:scale-125 hover:bg-indigo-500",
                    pos,
                    visible ? "opacity-100" : "opacity-0 pointer-events-none"
                  )}
                />
              );
            })}
          </>
        )}

        {/* Drop indicator while a role is being dragged */}
        {roleDrag && roleDrag.layerId === layer.id && roleDrag.beforeRoleId === role.id && roleDrag.roleId !== role.id && (
          <span
            data-testid="role-drop-indicator"
            className={cn(
              "absolute z-30 rounded-full bg-indigo-500 pointer-events-none",
              layer.kind === "pillar"
                ? "left-0 right-0 -top-[8px] h-[3px]"
                : "top-0 bottom-0 -left-[37px] w-[3px]"
            )}
          />
        )}
        {roleDrag &&
          roleDrag.layerId === layer.id &&
          roleDrag.beforeRoleId === null &&
          layer.roles[layer.roles.length - 1]?.id === role.id &&
          roleDrag.roleId !== role.id && (
            <span
              data-testid="role-drop-indicator-end"
              className={cn(
                "absolute z-30 rounded-full bg-indigo-500 pointer-events-none",
                layer.kind === "pillar"
                  ? "left-0 right-0 -bottom-[8px] h-[3px]"
                  : "top-0 bottom-0 -right-[37px] w-[3px]"
              )}
            />
          )}

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex items-start gap-1">
            {canEdit && (
              <span
                data-testid={`role-grip-${role.id}`}
                title="Drag to move this box"
                aria-hidden
                className={cn(
                  "-ml-1.5 mt-[1px] shrink-0 text-slate-300 transition-opacity",
                  hoveredRoleId === role.id || roleDrag?.roleId === role.id ? "opacity-100" : "opacity-0"
                )}
              >
                <GripVertical className="w-3.5 h-3.5" />
              </span>
            )}
            {canEdit && editingRoleId === role.id ? (
              <input
                type="text"
                autoFocus
                data-testid={"role-name-input-" + role.id}
                aria-label="Component name"
                value={roleNameDraft}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setRoleNameDraft(e.target.value)}
                onBlur={() => commitRoleName(layer.id, role.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    (e.target as HTMLInputElement).blur();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    cancelRenameRef.current = true;
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="min-w-0 w-full rounded-md border border-indigo-300 bg-white px-1.5 py-0.5 text-[13px] font-semibold text-slate-900 leading-snug focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            ) : canEdit ? (
              <button
                type="button"
                data-testid={"role-name-" + role.id}
                title="Click to rename role"
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClickRef.current) return;
                  cancelRenameRef.current = false;
                  setRoleNameDraft(role.name);
                  setEditingRoleId(role.id);
                }}
                className="group/rename inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1 -mx-1 text-left text-[13px] font-semibold text-slate-900 leading-snug cursor-text hover:bg-slate-100/80 hover:underline hover:decoration-dotted hover:underline-offset-2 transition-colors"
              >
                <span className="min-w-0 break-normal [overflow-wrap:normal] [word-break:normal]">{role.name}</span>
                <Pencil className="w-3 h-3 shrink-0 text-slate-400 opacity-0 group-hover/rename:opacity-100 transition-opacity" aria-hidden />
              </button>
            ) : (
              <div data-testid={"role-name-" + role.id} className="text-[13px] font-semibold text-slate-900 leading-snug">
                {role.name}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {!isEmpty && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
            {canEdit && (
              <button
                type="button"
                title="Delete component"
                onClick={() => handleDeleteRole(layer.id, role.id)}
                className="p-0.5 rounded text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {isEmpty ? (
          <div className="mt-2 space-y-2">
            <div className="text-[11px] text-slate-400">No standard set</div>
            <div className="flex flex-wrap items-center gap-1.5">
              {canEdit && (
                <button
                  type="button"
                  data-testid={`slot-btn-${role.id}`}
                  data-slot-trigger
                  onClick={() => {
                    openSlotPicker(layer.id, role.id, isPicking);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
                >
                  <Plus className="w-3 h-3" />
                  Set standard
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {slotted.map((obj) => (
              <span
                key={obj.id}
                data-planned={isPlannedObject(obj) ? "true" : undefined}
                title={isPlannedObject(obj) ? `${obj.name} · Planned` : undefined}
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-xs font-medium max-w-full min-w-0",
                  isPlannedObject(obj) && "border-dashed flex-col items-start gap-0 py-1"
                )}
                style={{
                  backgroundColor: accent.chipBg,
                  borderColor: accent.chipBorder,
                  color: accent.chipText,
                }}
              >
                <span className="flex items-center gap-1 min-w-0 max-w-full">
                  <span
                    className="w-4 h-4 rounded text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                    style={{ backgroundColor: accent.accent }}
                  >
                    {obj.name.charAt(0).toUpperCase()}
                  </span>
                  <Link
                    href={objectDetailHref(basePath, obj)}
                    className={cn(
                      "hover:underline min-w-0",
                      "break-normal [overflow-wrap:normal] [word-break:normal]"
                    )}
                  >
                    {obj.name}
                  </Link>
                  {canEdit && (
                    <button
                      type="button"
                      aria-label={`Unslot ${obj.name}`}
                      onClick={() => toggleSlotObject(layer.id, role.id, obj.id)}
                      className="opacity-60 hover:opacity-100 ml-0.5 shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
                {isPlannedObject(obj) && (
                  <span
                    data-testid={`planned-tag-${obj.id}`}
                    className="pl-5 text-[9.5px] font-medium leading-tight text-slate-500"
                  >
                    Planned
                  </span>
                )}
              </span>
            ))}
            {canEdit && (
              <button
                type="button"
                data-testid={`slot-btn-${role.id}`}
                  data-slot-trigger
                onClick={() => {
                  openSlotPicker(layer.id, role.id, isPicking);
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
        {isPicking && slotPickerPos && typeof document !== "undefined" &&
          createPortal(
          <div
            ref={slotPickerRef}
            data-testid={`slot-picker-${role.id}`}
            onPointerDown={(e) => e.stopPropagation()}
            className="fixed rounded-lg border border-indigo-200 bg-white shadow-xl p-2 space-y-2 z-[60] overflow-y-auto cursor-default"
            style={{
              left: slotPickerPos.left,
              top: slotPickerPos.top,
              bottom: slotPickerPos.bottom,
              width: slotPickerPos.width,
              maxHeight: slotPickerPos.maxHeight,
            }}
          >
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-slate-50 border border-slate-200">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={slotSearch}
                onChange={(e) => {
                  setSlotSearch(e.target.value);
                  setSlotCreateError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || !canCreateFromSlotSearch || filteredCandidates.length > 0) return;
                  e.preventDefault();
                  void handleCreateAndSlotSystem(layer.id, role.id, slotCreateQuery, slotCreateType);
                }}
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
            {!(filteredCandidates.length === 0 && canCreateFromSlotSearch) && (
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
            )}
            {canCreateFromSlotSearch && (
              <div
                data-testid={`slot-create-${role.id}`}
                onPointerDown={(e) => e.stopPropagation()}
                className={cn(
                  "space-y-1.5",
                  filteredCandidates.length > 0 && "pt-2 border-t border-slate-100"
                )}
              >
                <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Type of new system">
                  {QUICK_CREATE_SLOT_TYPES.map((t) => {
                    const active = slotCreateType === t.type;
                    return (
                      <button
                        key={t.type}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={slotCreating}
                        onClick={() => setSlotCreateTypeOverride(t.type)}
                        className={cn(
                          "px-1.5 py-0.5 rounded-full border text-[10px] font-medium transition-colors",
                          active
                            ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                            : "border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-700"
                        )}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  data-testid={`slot-create-btn-${role.id}`}
                  disabled={slotCreating}
                  onClick={() => void handleCreateAndSlotSystem(layer.id, role.id, slotCreateQuery, slotCreateType)}
                  className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md border border-indigo-200 bg-indigo-50/60 text-left text-xs font-medium text-indigo-700 hover:bg-indigo-100/70 disabled:opacity-60 disabled:cursor-wait transition-colors"
                >
                  {slotCreating ? (
                    <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">
                    {slotCreating ? "Adding" : "Add"} &quot;{slotCreateQuery}&quot; as Planned
                  </span>
                </button>
                {slotCreateError && (
                  <div role="alert" className="flex items-start gap-1 text-[10.5px] text-red-600">
                    <AlertCircle className="w-3 h-3 mt-[1px] shrink-0" />
                    <span className="break-words">{slotCreateError}</span>
                  </div>
                )}
              </div>
            )}
          </div>,
          document.body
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
          This reference architecture may have been deleted or moved.
        </p>
        <Link
          href={`${basePath}/architecture/reference`}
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
      <div className="max-w-[1380px] w-full mx-auto px-4 sm:px-8 py-3 space-y-3">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-1.5 text-xs text-slate-500">
          <span>Business</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <span>Architecture</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <Link
            href={`${basePath}/architecture/reference`}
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
                  title={canEdit ? "Click to rename reference architecture" : undefined}
                  className={cn(
                    "text-2xl font-bold tracking-tight text-slate-900",
                    canEdit && "cursor-pointer hover:text-indigo-700"
                  )}
                >
                  {patternObj.name}
                </h1>
              )}
              {isCurrentStateCopy && (
                <span
                  data-testid="blueprint-current-state-pill"
                  className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-emerald-50 text-emerald-700 border-emerald-200"
                >
                  Current state
                </span>
              )}
              {versionMeta && (
                <span
                  data-testid="blueprint-version-pill"
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border",
                    BLUEPRINT_LIFECYCLE_META[versionMeta.lifecycleStatus].badgeClass
                  )}
                >
                  {isLocked && <Lock className="w-3 h-3" />}
                  {formatBlueprintVersionBadge(patternObj)}
                </span>
              )}
              {blueprintFamily && blueprintFamily.versions.length > 1 && (
                <div className="inline-flex items-center gap-1">
                  <GitBranch className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    data-testid="blueprint-version-switcher"
                    aria-label="Switch reference architecture version"
                    value={patternObj.id}
                    onChange={(e) => {
                      if (e.target.value && e.target.value !== patternObj.id) {
                        router.push(`${basePath}/architecture/reference/${e.target.value}`);
                      }
                    }}
                    className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:border-indigo-300 focus:outline-none focus:border-indigo-400"
                  >
                    {blueprintFamily.versions.map((ver) => (
                      <option key={ver.id} value={ver.id}>
                        {formatBlueprintVersionBadge(ver)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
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
                {stats.filledRoles} of {stats.totalRoles} components filled
              </span>
              <span>·</span>
              <span>
                {alignedRoadmaps.length} aligned roadmap{" "}
                {alignedRoadmaps.length === 1 ? "item" : "items"}
              </span>
            </div>
          </div>

          {isCurrentStateCopy && (
            <div
              data-testid="current-state-copy-banner"
              className="flex flex-wrap items-center gap-1.5 rounded-lg border border-emerald-100 bg-emerald-50/60 px-3 py-1.5 text-xs text-slate-600"
            >
              <span>
                Copy from{" "}
                {patternObj?.created_at
                  ? new Date(patternObj.created_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
                  : "an earlier date"}
              </span>
              <span aria-hidden>·</span>
              {spec.selected_system_id ? (
                <Link
                  href={
                    basePath +
                    "/architecture/systems/" +
                    encodeURIComponent(spec.selected_system_id) +
                    "?depth=" +
                    (spec.source_depth === 1 ? "direct" : "two")
                  }
                  data-testid="open-live-diagram-link"
                  className="font-semibold text-[#5b4ce6] hover:underline"
                >
                  Open live diagram
                </Link>
              ) : (
                <Link
                  href={basePath + "/architecture/systems"}
                  data-testid="open-live-diagram-link"
                  className="font-semibold text-[#5b4ce6] hover:underline"
                >
                  Open live diagram
                </Link>
              )}
              <span className="text-slate-400">· Read-only</span>
            </div>
          )}

          {/* Top-right actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canEditPerm && !isCurrentStateCopy && versionMeta?.lifecycleStatus === "draft" && (
              <button
                type="button"
                data-testid="approve-publish-blueprint-btn"
                onClick={() => approveVersionMutation.mutate()}
                disabled={approveVersionMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#5b4ce6] text-xs font-semibold text-white hover:bg-[#4c3ed4] disabled:opacity-60 transition-colors shadow-xs"
              >
                {approveVersionMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                Approve &amp; publish (v{versionMeta.version})
              </button>
            )}
            {canEditPerm && isLocked && !isCurrentStateCopy && (
              <button
                type="button"
                data-testid="new-version-blueprint-btn"
                onClick={() => createNewVersionMutation.mutate()}
                disabled={createNewVersionMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#5b4ce6] text-xs font-semibold text-white hover:bg-[#4c3ed4] disabled:opacity-60 transition-colors shadow-xs"
              >
                {createNewVersionMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <GitBranch className="w-3.5 h-3.5" />
                )}
                New version (v{(blueprintFamily?.maxVersion ?? versionMeta?.version ?? 1) + 1})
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
                  title="Delete reference architecture"
                  onClick={() => setConfirmDelete(true)}
                  className="p-2 rounded-lg border border-slate-200 bg-white text-slate-400 hover:text-red-600 hover:border-red-200 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )
            )}
          </div>
        </div>

        {/* Diagram (full content width) with aligned roadmap items below */}
        <div className="space-y-5 pb-8">
          {/* Left: Layered Visual Canvas */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
            {/* Canvas header bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 border-b border-slate-100">
              <div className="text-xs font-semibold text-slate-700">
                {spec.status === "current" ? "Current state" : "Target reference architecture"} · {stats.layerCount} {stats.layerCount === 1 ? "layer" : "layers"}
                {stats.pillarCount > 0 &&
                  ` + ${stats.pillarCount} ${stats.pillarCount === 1 ? "pillar" : "pillars"}`}{" "}
                · {stats.totalRoles} {stats.totalRoles === 1 ? "component" : "components"}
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
                    Standard set
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3.5 h-0.5 bg-slate-400" />
                    Flow
                  </span>
                </div>
              </div>
            </div>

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
            <div ref={canvasRef} className="relative px-5 py-3">
              {/* Auto-routed SVG flows overlay */}
              {((showFlows && measuredFlows.length > 0) || connectDrag?.moved) && canvasSize.w > 0 && (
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
                      <path d="M 0 1 L 10 5 L 0 9 z" fill={FLOW_COLORS.normal} />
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
                      <path d="M 0 1 L 10 5 L 0 9 z" fill={FLOW_COLORS.pillar} />
                    </marker>
                    <marker
                      id="ra-arrow-preview"
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#4f46e5" />
                    </marker>
                  </defs>
                  {measuredFlows.map(({ flow, d, labelX, labelY, isPillar }) => {
                    const isHighlighted =
                      hoveredRoleId !== null &&
                      (flow.from_role_id === hoveredRoleId || flow.to_role_id === hoveredRoleId);
                    const isDimmed = hoveredRoleId !== null && !isHighlighted;
                    const stroke = isPillar ? FLOW_COLORS.pillar : FLOW_COLORS.normal;
                    const markerEnd = isPillar ? "url(#ra-arrow-indigo)" : "url(#ra-arrow-slate)";
                    const dashed = isPillar || flow.dashed;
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
                          markerStart={flow.bidirectional ? markerEnd : undefined}
                          markerEnd={markerEnd}
                        />
                        {!flow.label && canEdit && (
                          <circle
                            data-testid={`flow-handle-${flow.id}`}
                            cx={labelX}
                            cy={labelY}
                            r={5}
                            fill="#ffffff"
                            stroke="#a5b4fc"
                            strokeWidth={1.5}
                            className="pointer-events-auto cursor-pointer"
                            onClick={() => openFlowEditor(flow.id, false)}
                          >
                            <title>Add a label or delete this flow</title>
                          </circle>
                        )}
                        {flow.label && (
                          <g
                            data-testid={`flow-label-${flow.id}`}
                            className={canEdit ? "pointer-events-auto cursor-pointer" : undefined}
                            onClick={() => canEdit && openFlowEditor(flow.id, false)}
                          >
                            <title>{canEdit ? `${flow.label} (click to edit or delete)` : flow.label}</title>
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
                  {connectDrag?.moved && (() => {
                    const fromEl = roleRefs.current.get(connectDrag.fromRoleId);
                    const c = canvasRef.current?.getBoundingClientRect();
                    if (!fromEl || !c) return null;
                    const fr = fromEl.getBoundingClientRect();
                    const a = { x: fr.left - c.left, y: fr.top - c.top, w: fr.width, h: fr.height };
                    const sx =
                      connectDrag.side === "left" ? a.x : connectDrag.side === "right" ? a.x + a.w : a.x + a.w / 2;
                    const sy =
                      connectDrag.side === "top" ? a.y : connectDrag.side === "bottom" ? a.y + a.h : a.y + a.h / 2;
                    let ex = connectDrag.x;
                    let ey = connectDrag.y;
                    const targetEl = connectDrag.targetRoleId
                      ? roleRefs.current.get(connectDrag.targetRoleId)
                      : null;
                    if (targetEl) {
                      const tr = targetEl.getBoundingClientRect();
                      const b = { x: tr.left - c.left, y: tr.top - c.top, w: tr.width, h: tr.height };
                      const mids = [
                        { x: b.x + b.w / 2, y: b.y },
                        { x: b.x + b.w, y: b.y + b.h / 2 },
                        { x: b.x + b.w / 2, y: b.y + b.h },
                        { x: b.x, y: b.y + b.h / 2 },
                      ];
                      const best = mids.reduce((p, q) =>
                        Math.hypot(q.x - sx, q.y - sy) < Math.hypot(p.x - sx, p.y - sy) ? q : p
                      );
                      ex = best.x;
                      ey = best.y;
                    }
                    const horizontal = Math.abs(ex - sx) >= Math.abs(ey - sy);
                    const d = horizontal
                      ? `M ${sx} ${sy} C ${(sx + ex) / 2} ${sy}, ${(sx + ex) / 2} ${ey}, ${ex} ${ey}`
                      : `M ${sx} ${sy} C ${sx} ${(sy + ey) / 2}, ${ex} ${(sy + ey) / 2}, ${ex} ${ey}`;
                    return (
                      <path
                        data-testid="flow-connect-preview"
                        d={d}
                        fill="none"
                        stroke="#4f46e5"
                        strokeWidth={2}
                        strokeDasharray="6 4"
                        markerEnd="url(#ra-arrow-preview)"
                      />
                    );
                  })()}
                </svg>
              )}

              {/* Inline flow label editor */}
              {flowEditor && canEdit && (() => {
                const m = measuredFlows.find((mf) => mf.flow.id === flowEditor.flowId);
                if (!m) return null;
                // Sit beside the flow's midpoint so the popover never covers the label or arrow.
                const preferRight = m.labelX + 22 + 240 <= canvasSize.w - 8;
                const left = preferRight
                  ? m.labelX + 22
                  : Math.max(8, m.labelX - 22 - 240);
                const top = Math.max(4, m.labelY - 30);
                const fromName = allRoles.find((r) => r.id === m.flow.from_role_id)?.name ?? "";
                const toName = allRoles.find((r) => r.id === m.flow.to_role_id)?.name ?? "";
                return (
                  <div
                    data-testid="flow-label-editor"
                    className="absolute z-40 w-[240px] rounded-lg border border-indigo-200 bg-white shadow-lg p-2 space-y-1.5"
                    style={{ left, top }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-1 text-[10px] text-slate-500 truncate">
                      <span className="truncate">{fromName}</span>
                      <ArrowRight className="w-3 h-3 shrink-0 text-slate-400" />
                      <span className="truncate">{toName}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        autoFocus
                        data-testid="flow-label-input"
                        value={flowEditor.draft}
                        onChange={(e) => setFlowEditor((cur) => (cur ? { ...cur, draft: e.target.value } : cur))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitFlowEditor(true);
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            commitFlowEditor(false);
                          }
                        }}
                        onBlur={() => commitFlowEditor(true)}
                        placeholder="Label (e.g. REST, Events)"
                        className="flex-1 min-w-0 px-2 py-1 rounded-md border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                      />
                      <button
                        type="button"
                        data-testid="flow-delete-btn"
                        title="Delete flow"
                        aria-label="Delete flow"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={deleteEditedFlow}
                        className="p-1 rounded text-slate-400 hover:text-red-500 hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Pillar + Horizontal Layers stack */}
              <div
                className="flex flex-col lg:flex-row gap-6 lg:gap-[var(--pillar-gap)] items-stretch"
                style={{ "--pillar-gap": `${livePillarGap}px` } as React.CSSProperties}
              >
                {/* Left cross-cutting pillar(s) */}
                {pillars.length > 0 && (() => {
                  const firstPillar = pillars[0]!;
                  const isResizingPillar =
                    resizePreview?.kind === "pillar" && resizePreview.layerId === firstPillar.id;
                  const effectivePillarW = isResizingPillar
                    ? resizePreview.width_px
                    : (firstPillar.width_px ?? PILLAR_WIDTH_DEFAULT);
                  return (
                  <div
                    className="w-full lg:w-[var(--pillar-w)] shrink-0 flex flex-col gap-4"
                    style={{ "--pillar-w": `${effectivePillarW}px` } as React.CSSProperties}
                  >
                    {pillars.map((pillar) => {
                      const filledCount = pillar.roles.filter((r) =>
                        r.object_ids.some((id) => objectById.has(id))
                      ).length;
                      const isThisPillarResizing =
                        resizePreview?.kind === "pillar" && resizePreview.layerId === pillar.id;
                      return (
                        <div
                          key={pillar.id}
                          ref={(el) => {
                            if (el) layerBoxRefs.current.set(pillar.id, el);
                            else layerBoxRefs.current.delete(pillar.id);
                          }}
                          data-testid={`pillar-${pillar.id}`}
                          data-layer-id={pillar.id}
                          style={{ backgroundColor: PILLAR_SURFACE.fill, borderColor: PILLAR_SURFACE.border }}
                          className={cn(
                            "group/pillar relative flex-1 flex flex-col justify-between rounded-2xl border p-3.5 pt-4 space-y-3 transition-colors",
                            roleDrag?.layerId === pillar.id && "ring-2 ring-violet-200",

                            isThisPillarResizing && "border-indigo-400 ring-2 ring-indigo-200/80"
                          )}
                        >
                          <span
                            aria-hidden
                            className="pointer-events-none absolute inset-x-0 top-0"
                            style={{
                              height: PILLAR_SURFACE.topBar,
                              backgroundColor: PILLAR_ACCENT.accent,
                              borderRadius: "15px 15px 0 0",
                            }}
                          />
                          {canEdit && (
                            <span
                              data-resize-handle="pillar-width"
                              data-testid={`pillar-resize-${pillar.id}`}
                              role="separator"
                              aria-orientation="vertical"
                              aria-label={`Resize width of ${pillar.name}`}
                              title="Drag to resize pillar width (double-click to reset)"
                              onPointerDown={(e) => startPillarResize(e, pillar)}
                              onClick={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                resetLayerSize(pillar.id, { width_px: null });
                              }}
                              style={{ touchAction: "none" }}
                              className="hidden lg:flex absolute z-20 -right-[5px] top-6 bottom-6 w-[10px] items-center justify-center cursor-ew-resize"
                            >
                              <span
                                className={cn(
                                  "w-[3px] h-12 rounded-full transition-all",
                                  isThisPillarResizing
                                    ? "bg-indigo-600 opacity-100 h-20"
                                    : "bg-indigo-400/70 opacity-0 group-hover/pillar:opacity-100 hover:bg-indigo-600"
                                )}
                              />
                            </span>
                          )}
                          <div className="space-y-3">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex-1 min-w-0">
                                <div
                                  className="text-[10px] font-bold tracking-wider uppercase"
                                  style={{ color: PILLAR_SURFACE.eyebrow }}
                                >
                                  Cross-cutting
                                </div>
                                <div className="text-sm font-bold mt-0.5">
                                  {renderLayerName(pillar, "text-sm font-bold", { color: PILLAR_SURFACE.title })}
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
                                  placeholder="Component name…"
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
                                Add component
                              </button>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                  );
                })()}

                {/* Right horizontal layers stack */}
                <div className="flex-1 min-w-0 space-y-8">
                  {hLayers.map((layer, idx) => {
                    const filledCount = layer.roles.filter((r) =>
                      r.object_ids.some((id) => objectById.has(id))
                    ).length;
                    const isThisLayerResizing =
                      resizePreview?.kind === "layer" && resizePreview.layerId === layer.id;
                    const effectiveLayerMinH = isThisLayerResizing
                      ? resizePreview.min_height
                      : layer.min_height;
                    const colCount = Math.max(2, Math.min(layer.roles.length, 3));
                    const colTrackList = Array.from({ length: colCount }, (_, cIdx) => {
                      const colRole = layer.roles[cIdx];
                      const liveW =
                        colRole &&
                        resizePreview?.kind === "role" &&
                        resizePreview.roleId === colRole.id &&
                        resizePreview.width_weight !== undefined
                          ? resizePreview.width_weight
                          : colRole?.width_weight ?? 1;
                      return `minmax(0, ${liveW}fr)`;
                    }).join(" ");
                    const hasCustomRoleHeight = layer.roles.some(
                      (r) =>
                        r.min_height !== undefined ||
                        (resizePreview?.kind === "role" &&
                          resizePreview.roleId === r.id &&
                          resizePreview.min_height !== undefined)
                    );
                    return (
                      <div
                        key={layer.id}
                        ref={(el) => {
                          if (el) layerBoxRefs.current.set(layer.id, el);
                          else layerBoxRefs.current.delete(layer.id);
                        }}
                        data-testid={`layer-${layer.id}`}
                        data-layer-id={layer.id}
                        style={{
                          ...(effectiveLayerMinH ? { minHeight: `${effectiveLayerMinH}px` } : {}),
                          backgroundColor: LAYER_SURFACE.fill,
                          borderColor: LAYER_SURFACE.border,
                        }}
                        className={cn(
                          "group/layer relative rounded-2xl border pl-4 pr-3.5 py-2.5 space-y-2.5 transition-colors",
                          roleDrag?.layerId === layer.id && "border-indigo-300 bg-indigo-50/40",
                          layerDrag?.layerId === layer.id && "opacity-50",
                          isThisLayerResizing && "border-indigo-300 ring-2 ring-indigo-200/70"
                        )}
                      >
                        {layerDrag && layerDrag.layerId !== layer.id && layerDrag.beforeLayerId === layer.id && (
                          <span
                            data-testid="layer-drop-indicator"
                            className="absolute left-2 right-2 -top-[16px] h-[3px] rounded-full bg-indigo-500 pointer-events-none z-30"
                          />
                        )}
                        {layerDrag &&
                          layerDrag.layerId !== layer.id &&
                          layerDrag.beforeLayerId === null &&
                          hLayers[hLayers.length - 1]?.id === layer.id && (
                            <span
                              data-testid="layer-drop-indicator-end"
                              className="absolute left-2 right-2 -bottom-[16px] h-[3px] rounded-full bg-indigo-500 pointer-events-none z-30"
                            />
                          )}
                        <span
                          aria-hidden
                          data-testid={`layer-stripe-${layer.id}`}
                          className="pointer-events-none absolute left-0 top-0 bottom-0 rounded-l-2xl"
                          style={{ width: LAYER_SURFACE.stripe, backgroundColor: layerAccent(idx).accent }}
                        />
                        {canEdit && idx > 0 && (
                          <div className="group/ins absolute -top-6 left-0 right-0 h-5 flex items-center justify-center z-30">
                            <div className="w-full border-t border-dashed border-transparent group-hover/ins:border-indigo-300 transition-colors" />
                            <button
                              type="button"
                              data-testid={`ref-insert-layer-${idx}`}
                              onClick={() => handleInsertLayerAt(idx)}
                              className="absolute inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[10.5px] font-semibold text-[#5b4ce6] shadow-xs opacity-0 group-hover/ins:opacity-100 focus:opacity-100 hover:bg-indigo-50 transition-opacity"
                            >
                              <Plus className="w-3 h-3" />
                              Add layer here
                            </button>
                          </div>
                        )}
                        {/* Layer header: bold coloured layer name left, filled count & controls right */}
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          {canEdit && (
                            <span
                              data-testid={`layer-grip-${layer.id}`}
                              role="button"
                              aria-label={`Drag to reorder ${layer.name}`}
                              title="Drag to reorder layer"
                              onPointerDown={(e) => startLayerDrag(e, layer.id)}
                              style={{ touchAction: "none" }}
                              className="-ml-1 p-0.5 rounded text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 cursor-grab active:cursor-grabbing select-none"
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <span
                            data-testid={`layer-badge-${layer.id}`}
                            className="flex flex-1 items-center min-w-0"
                          >
                            {renderLayerName(layer, "text-[13px] font-bold tracking-tight whitespace-nowrap", {
                              color: layerAccent(idx).badgeText,
                            })}
                          </span>
                          </div>
                          <div data-layer-heading="" className="flex items-center justify-end gap-1.5 shrink-0">
                          <span className="text-[11px] text-slate-500 whitespace-nowrap mr-0.5">
                            {filledCount} of {layer.roles.length} filled
                          </span>
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                data-testid={`ref-layer-move-up-${layer.id}`}
                                title="Move layer up"
                                aria-label={`Move ${layer.name} up`}
                                disabled={idx === 0}
                                onClick={() => handleMoveLayerStep(layer.id, "up")}
                                className="p-0.5 rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 disabled:opacity-30 disabled:pointer-events-none"
                              >
                                <ChevronUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                data-testid={`ref-layer-move-down-${layer.id}`}
                                title="Move layer down"
                                aria-label={`Move ${layer.name} down`}
                                disabled={idx === hLayers.length - 1}
                                onClick={() => handleMoveLayerStep(layer.id, "down")}
                                className="p-0.5 rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 disabled:opacity-30 disabled:pointer-events-none"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingRoleLayerId(addingRoleLayerId === layer.id ? null : layer.id);
                                  setNewRoleName("");
                                }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                              >
                                <Plus className="w-3 h-3" />
                                Component
                              </button>
                              <button
                                type="button"
                                title="Delete layer"
                                onClick={() => handleDeleteLayer(layer.id)}
                                className="p-0.5 rounded text-slate-300 hover:text-red-500 hover:bg-red-50"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          </div>
                        </div>

                        <div
                          ref={(el) => {
                            if (el) layerGridRefs.current.set(layer.id, el);
                            else layerGridRefs.current.delete(layer.id);
                          }}
                          style={
                            {
                              "--ref-layer-cols": colTrackList,
                              "--ref-col-gap": `${liveColGap}px`,
                            } as React.CSSProperties
                          }
                          className={cn(
                            "grid grid-cols-1 md:[grid-template-columns:var(--ref-layer-cols)] gap-y-3 gap-x-[var(--ref-col-gap)]",
                            hasCustomRoleHeight && "items-start"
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
                                placeholder="Component name…"
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-400"
                              />
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleAddRole(layer.id)}
                                  className="px-2.5 py-1 rounded-md bg-indigo-600 text-white text-xs font-medium"
                                >
                                  Add component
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
                        {canEdit && (
                          <span
                            data-resize-handle="layer-height"
                            data-testid={`layer-resize-${layer.id}`}
                            role="separator"
                            aria-orientation="horizontal"
                            aria-label={`Resize height of ${layer.name}`}
                            title="Drag to resize layer height (double-click to reset)"
                            onPointerDown={(e) => startLayerResize(e, layer)}
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              resetLayerSize(layer.id, { min_height: null });
                            }}
                            style={{ touchAction: "none" }}
                            className="absolute z-20 -bottom-[5px] left-8 right-8 h-[10px] flex items-center justify-center cursor-ns-resize"
                          >
                            <span
                              className={cn(
                                "h-[3px] w-14 rounded-full transition-all",
                                isThisLayerResizing
                                  ? "bg-indigo-600 opacity-100 w-24"
                                  : "bg-slate-300 opacity-0 group-hover/layer:opacity-100 hover:bg-indigo-500"
                              )}
                            />
                          </span>
                        )}
                      </div>
                    );
                  })}
                  {canEdit && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="add-layer-row">
                      <button
                        type="button"
                        data-testid="add-layer-below-stack"
                        onClick={() => handleQuickAddLayer("layer")}
                        className="w-full py-2.5 rounded-2xl border border-dashed border-indigo-200 text-xs font-medium text-indigo-600 hover:bg-indigo-50/70 transition-colors inline-flex items-center justify-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add layer
                      </button>
                      <button
                        type="button"
                        data-testid="add-cross-cutting-layer-below-stack"
                        onClick={() => handleQuickAddLayer("pillar")}
                        title="Add a vertical cross-cutting layer on the left rail"
                        className="w-full py-2.5 rounded-2xl border border-dashed border-indigo-200 text-xs font-medium text-indigo-600 hover:bg-indigo-50/70 transition-colors inline-flex items-center justify-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add cross-cutting layer
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom AI edit bar */}
            {canEdit && (
              <div className="px-5 py-2.5 border-t border-slate-100 bg-slate-50/40 space-y-2">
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
                  <div className="flex-1 flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <input
                      type="text"
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder="Edit with AI… e.g. 'add an Observability layer with logging and tracing components'"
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
                        Update reference architecture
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
            <div className="flex items-center justify-between px-5 py-2 border-t border-slate-100 text-[11px] text-slate-400">
              <span>{activeOrg?.name ? `${activeOrg.name} · ${spec.status === "current" ? "Current state" : "Target state"}` : (spec.status === "current" ? "Current state" : "Target state")}</span>
              <span className="font-semibold text-slate-500">BuboMap · Architecture</span>
            </div>
          </div>

          {/* Aligned AI Agents & Applications summary */}
          {isLocked && (
            <div
              data-testid="aligned-instances-card"
              className="bg-white rounded-2xl border border-slate-200/90 shadow-xs px-5 py-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bot className="w-4 h-4 text-[#5b4ce6]" />
                  <h2 className="text-xs font-semibold text-slate-900">
                    Aligned instances (v{versionMeta?.version})
                  </h2>
                  <span className="text-xs text-slate-400">· {alignedInstances.length}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 font-medium text-emerald-700">
                    <CheckCircle2 className="w-3 h-3" />
                    {alignedInstances.filter((x) => x.summary.driftStatus === "aligned").length} aligned
                  </span>
                  {alignedInstances.some((x) => x.summary.driftStatus !== "aligned") && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 font-medium text-amber-800">
                      <AlertTriangle className="w-3 h-3" />
                      {alignedInstances.filter((x) => x.summary.driftStatus !== "aligned").length} with slot drift
                    </span>
                  )}
                  {versionMeta?.lifecycleStatus === "superseded" && alignedInstances.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 font-semibold text-amber-900">
                      {alignedInstances.length} still need upgrade to latest
                    </span>
                  )}
                </div>
              </div>

              {alignedInstances.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No AI agents or applications are linked to v{versionMeta?.version} yet. Assign this reference architecture from any AI Agent or Application drawer.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {alignedInstances.map(({ object: inst, summary: instSum }) => {
                    const href =
                      inst.type === "agent"
                        ? `${modelPath(basePath, "agents")}?selected=${inst.id}`
                        : `${modelPath(basePath, "applications")}/${inst.id}`;
                    return (
                      <Link
                        key={inst.id}
                        href={href}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 hover:border-indigo-300 hover:bg-indigo-50/30 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">{inst.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {inst.type === "agent" ? "AI Agent" : "Application"} · {instSum.mappedCount}/{instSum.requiredCount} slots
                          </div>
                        </div>
                        <span
                          className={cn(
                            "shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold",
                            instSum.driftStatus === "aligned"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : instSum.driftStatus === "partial"
                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                : "bg-red-50 text-red-700 border-red-200"
                          )}
                        >
                          {instSum.driftStatus === "aligned"
                            ? "Aligned"
                            : instSum.driftStatus === "partial"
                              ? "Drift"
                              : "Off-pattern"}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Aligned roadmap items: horizontal strip below the diagram */}
          <div
            data-testid="aligned-roadmaps-card"
            className="bg-white rounded-2xl border border-slate-200/90 shadow-xs px-5 py-3.5 flex flex-col md:flex-row md:items-center gap-3 md:gap-5"
          >
            <div className="shrink-0 flex md:flex-col md:items-start items-baseline gap-1.5 md:gap-0">
              <div className="text-xs font-semibold text-slate-900">Aligned roadmap items</div>
              <span className="text-xs text-slate-400">{alignedRoadmaps.length}</span>
            </div>

              {alignedRoadmaps.length === 0 ? (
                <p className="flex-1 text-xs text-slate-500">
                  No roadmap items aligned yet. Link an existing roadmap item to this architecture.
                </p>
              ) : (
                <div className="flex-1 flex flex-col sm:flex-row sm:flex-wrap gap-3">
                  {alignedRoadmaps.map((item) => {
                    const props = (item.properties ?? {}) as RoadmapItemProperties;
                    const timelineLabel = formatRoadmapTimelineLabel(props);
                    const timeline = timelineLabel === "—" ? "" : timelineLabel;
                    return (
                      <div
                        key={item.id}
                        className="flex-1 min-w-[200px] flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <Link
                            href={roadmapDetailPath(orgSlug, workspaceSlug, item.id)}
                            className="text-xs font-semibold text-slate-900 hover:text-indigo-700 line-clamp-2"
                          >
                            {item.name}
                          </Link>
                          {timeline && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{timeline}</div>
                          )}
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
                <div className={cn("shrink-0", showLinkRoadmap && "w-full md:w-72")}>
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
                          {unlinkedRoadmaps.map((rm) => (
                            <button
                              key={rm.id}
                              type="button"
                              data-testid={`link-roadmap-option-${rm.id}`}
                              disabled={linkRoadmapMutation.isPending}
                              onClick={() => linkRoadmapMutation.mutate(rm.id)}
                              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-indigo-300 text-left text-xs"
                            >
                              <span className="truncate font-medium text-slate-800">{rm.name}</span>
                            </button>
                          ))}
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
        </div>
      </div>
    </div>
  );
}
