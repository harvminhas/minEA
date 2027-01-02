"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  GripVertical,
  Loader2,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import type { MinEAObject, Relationship } from "@minea/types";
import { RelationshipForm } from "@/components/objects/RelationshipForm";
import { ConfirmDeleteDialog } from "@/components/ui/ConfirmDeleteDialog";
import { uiTypeLabel } from "@/lib/ui-type-labels";
import { cn } from "@/lib/utils";
import {
  FLOW_COLORS,
  LAYER_SURFACE,
  PILLAR_ACCENT,
  PILLAR_SURFACE,
  layerAccent,
} from "@/lib/reference-architectures/layer-palette";
import {
  layoutFlows,
  pillarGap,
  roleColumnGap,
  type FlowRect,
} from "@/lib/reference-architectures/flow-routing";
import { downloadPatternPng, type MeasuredDiagramLayout } from "@/lib/reference-architectures/export-png";
import { placeSystemLabels } from "@/lib/reference-architectures/label-placement";
import {
  collapseSharedSignIn,
  formatLifecycleLabel,
  isArchitecturalObject,
  isArchitecturalRelationship,
  type SystemDiagramDepth,
  type SystemDiagramFlowLink,
} from "@/lib/reference-architectures/system-diagram";
import {
  addLayerToLayout,
  deleteLayerFromLayout,
  countSystemGaps,
  filterSystemGaps,
  setShowGapsInLayout,
  hideSystemInLayout,
  insertLayerInLayout,
  moveHorizontalLayerStep,
  moveSystemInLayout,
  placeAddedRoleSystemInLayout,
  renameLayerInLayout,
  resizeBoxInLayout,
  resizeLayerInLayout,
  reorderHorizontalLayersInLayout,
  restoreHiddenSystemInLayout,
  hideItemInLayout,
  restoreItemInLayout,
  showItemInLayout,
  type MergedSystemDiagramResult,
  type SystemArchitectureLayout,
} from "@/lib/reference-architectures/system-layout";
import type { RefArchFlow, RefArchRoleGap } from "@/lib/reference-architectures/types";
import {
  ConnectionLegendIcon,
  ConnectionLineLabel,
  ConnectionTag,
  ConnectionTypeIcon,
  CylinderShape,
  EntityCardContent,
  EntityIcon,
  EntityRows,
  ShapeLegendIcon,
} from "./DiagramShapes";
import { connectionLabelWidth, connectionShapeKind, cylinderHit } from "@/lib/reference-architectures/diagram-shapes";
import {
  connectionInvolves,
  connectionKindLabel,
  isConnectionObject,
  resolveConnection,
  type EntityStoreLink,
} from "@/lib/reference-architectures/system-connections";

/** Minimum card width that keeps every word and every chip on one line. */
function minimumCardWidth(card: HTMLElement, scale: number): number {
  let widest = 0;
  const cs = getComputedStyle(card);
  const padding =
    parseFloat(cs.paddingLeft) +
    parseFloat(cs.paddingRight) +
    parseFloat(cs.borderLeftWidth) +
    parseFloat(cs.borderRightWidth);
  const chips = Array.from(card.querySelectorAll<HTMLElement>("[data-diagram-chip]"));
  for (const chip of chips) {
    widest = Math.max(widest, chip.getBoundingClientRect().width / scale);
  }
  const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.parentElement?.closest("[data-diagram-chip]")) continue;
    const text = node.textContent ?? "";
    for (const match of text.matchAll(/\S+/g)) {
      const start = match.index ?? 0;
      range.setStart(node, start);
      range.setEnd(node, start + match[0].length);
      let width = range.getBoundingClientRect().width / scale;
      const gapRow = node.parentElement?.parentElement;
      const link = gapRow?.querySelector<HTMLElement>(':scope > [data-testid^="sys-gap-link-"]');
      if (
        link &&
        getComputedStyle(gapRow!).display === "flex" &&
        node.parentElement?.parentElement === card.firstElementChild
      ) {
        width += link.getBoundingClientRect().width / scale + 8;
      }
      widest = Math.max(widest, width);
    }
  }
  return Math.ceil(widest + padding + 2);
}

interface Props {
  result: MergedSystemDiagramResult;
  depth: SystemDiagramDepth;
  orgName?: string | null;
  objectsById: ReadonlyMap<string, MinEAObject>;
  allObjects?: readonly MinEAObject[];
  canEdit: boolean;
  savingLayout?: boolean;
  hasSavedLayout?: boolean;
  backupHref?: string;
  backupCount?: number;
  onChangeSystem: () => void;
  onChangeDepth: (depth: SystemDiagramDepth) => void;
  onSaveLayout?: (next: SystemArchitectureLayout) => void;
  onRelationshipCreated: () => void;
  /** Remove one map relationship (existing relationshipsApi.delete). Omit on read-only views. */
  onRemoveRelationship?: (relationshipId: string) => Promise<void>;
  relationships?: readonly Relationship[];
  /** Entity-to-store links from the data model (read-only). */
  entityStoreLinks?: readonly EntityStoreLink[];
  /** Compact variant inside an application record: slim toolbar and a diagram fitted to the width. */
  compact?: boolean;
  fullViewHref?: string;
}

interface MeasuredFlow {
  flow: RefArchFlow;
  d: string;
  labelX: number;
  labelY: number;
  isPillar: boolean;
}

interface CardDragState {
  systemId: string;
  startX: number;
  startY: number;
  moved: boolean;
  targetLayerId: string | null;
  beforeSystemId: string | null;
}

interface LayerDragState {
  layerId: string;
  startY: number;
  moved: boolean;
  beforeLayerId: string | null;
}


/** Kind shown on a diagram box chip. Integration tools say "Integration", as on Platforms & cloud. */
function diagramKindLabel(obj: MinEAObject, preferCategory = false): string {
  const cat =
    typeof obj.properties?.category === "string" && obj.properties.category.trim()
      ? obj.properties.category.trim()
      : "";
  if (obj.type === "tool" || /^integration infra(structure)?$/i.test(cat)) return "Integration";
  if (preferCategory && cat) return cat;
  return uiTypeLabel(obj.type, true);
}

export function SystemDiagramPreview({
  result,
  depth,
  orgName,
  objectsById,
  allObjects = [],
  canEdit,
  savingLayout = false,
  hasSavedLayout = false,
  backupHref,
  backupCount = 0,
  onChangeSystem: _onChangeSystem,
  onChangeDepth,
  onSaveLayout,
  onRelationshipCreated,
  onRemoveRelationship,
  relationships = [],
  entityStoreLinks = [],
  compact = false,
  fullViewHref,
}: Props) {
  const { spec, selectedObject, summary, newSystemIds, hiddenNodes, roleLabels, customLayerIds, effectiveLayout, autoLayerByObjId } =
    result;
  const editable = canEdit && !compact && Boolean(onSaveLayout);

  const [exporting, setExporting] = useState(false);
  const [hoveredRoleId, setHoveredRoleId] = useState<string | null>(null);
  const [resizePreview, setResizePreview] = useState<
    | { kind: "box"; systemId: string; width_px?: number; min_height?: number }
    | { kind: "layer"; layerId: string; width_px?: number; min_height?: number }
    | null
  >(null);
  const resizePreviewRef = useRef<typeof resizePreview>(null);
  const [linkingGap, setLinkingGap] = useState<RefArchRoleGap | null>(null);
  /** A clicked system box: the standard Add Relationship form opens with it as the source. */
  const [linkingFromId, setLinkingFromId] = useState<string | null>(null);
  /** An edge (or SSO badge) click: the map relationships that edge stands for. */
  const [edgeFlowIds, setEdgeFlowIds] = useState<string[] | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<{ id: string; text: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  // Layer inline rename
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [layerNameDraft, setLayerNameDraft] = useState("");
  const cancelRenameRef = useRef(false);

  // Add role -> Pick a system -> standard RelationshipForm
  const [addingRoleLayerId, setAddingRoleLayerId] = useState<string | null>(null);
  const [newRoleName, setNewRoleName] = useState("");
  const [addSearchIndex, setAddSearchIndex] = useState(0);
  // "+ Add connection" / "+ Add data entity" inline search
  const [extraSearch, setExtraSearch] = useState<{ layerId: string; kind: "connection" | "entity" } | null>(null);
  const [extraQuery, setExtraQuery] = useState("");
  const [extraIndex, setExtraIndex] = useState(0);
  const [openConnectionId, setOpenConnectionId] = useState<string | null>(null);
  const [openEntityId, setOpenEntityId] = useState<string | null>(null);
  const [pendingRoleRel, setPendingRoleRel] = useState<{
    layerId: string;
    roleName: string;
    target: MinEAObject;
  } | null>(null);

  // Remove box dialog (Hide from this diagram vs Remove relationship)
  const [removingBox, setRemovingBox] = useState<MinEAObject | null>(null);
  const [removeBoxMode, setRemoveBoxMode] = useState<"hide" | "rels">("hide");
  const [selectedRelIdsToRemove, setSelectedRelIdsToRemove] = useState<Set<string>>(new Set());
  const [removeBoxBusy, setRemoveBoxBusy] = useState(false);
  const [removeBoxError, setRemoveBoxError] = useState<string | null>(null);

  // Hidden systems restore dialog
  const [showHiddenDialog, setShowHiddenDialog] = useState(false);

  // Pointer drag state for cards and horizontal layers
  const [cardDrag, setCardDrag] = useState<CardDragState | null>(null);
  const cardDragRef = useRef<CardDragState | null>(null);
  const [layerDrag, setLayerDrag] = useState<LayerDragState | null>(null);
  const layerDragRef = useRef<LayerDragState | null>(null);
  const suppressClickRef = useRef(false);
  const layoutRef = useRef(effectiveLayout);
  layoutRef.current = effectiveLayout;

  const signIn = useMemo(() => collapseSharedSignIn(spec), [spec]);
  const visibleFlows = useMemo(
    () => spec.flows.filter((f) => !signIn.hiddenFlowIds.has(f.id)),
    [spec.flows, signIn]
  );
  const linkByFlowId = useMemo(() => {
    const m = new Map<string, SystemDiagramFlowLink>();
    for (const link of result.flowLinks ?? []) m.set(link.flowId, link);
    return m;
  }, [result.flowLinks]);
  const relationshipsById = useMemo(() => new Map(relationships.map((r) => [r.id, r])), [relationships]);
  const visibleNodeIds = useMemo(() => new Set(result.nodes.map((n) => n.id)), [result.nodes]);

  const canvasRef = useRef<HTMLDivElement>(null);
  const roleRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const layerBoxRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const layerHeadingRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const layerBadgeRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const [measuredFlows, setMeasuredFlows] = useState<MeasuredFlow[]>([]);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  const fitRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ width: number | null; scale: number; height: number }>({
    width: null,
    scale: 1,
    height: 0,
  });

  const [localGaps, setLocalGaps] = useState<{ systemId: string; show: boolean } | null>(null);
  const showGaps =
    !editable && localGaps?.systemId === selectedObject.id ? localGaps.show : effectiveLayout.showGaps === true;
  const gapCount = useMemo(() => countSystemGaps(spec.layers), [spec.layers]);
  const displayedLayers = useMemo(() => filterSystemGaps(spec.layers, showGaps), [spec.layers, showGaps]);
  const pillars = useMemo(() => displayedLayers.filter((l) => l.kind === "pillar"), [displayedLayers]);
  const hLayers = useMemo(() => displayedLayers.filter((l) => l.kind !== "pillar"), [displayedLayers]);
  const toggleGaps = () => {
    const next = !showGaps;
    if (editable && onSaveLayout) onSaveLayout(setShowGapsInLayout(layoutRef.current, next));
    else setLocalGaps({ systemId: selectedObject.id, show: next });
  };

  const pillarRoleIds = useMemo(() => {
    const s = new Set<string>();
    for (const p of pillars) {
      for (const r of p.roles) s.add(r.id);
    }
    return s;
  }, [pillars]);

  const layerOfRole = useMemo(() => {
    const m = new Map<string, string>();
    hLayers.forEach((layer) => {
      for (const r of layer.roles) m.set(r.id, layer.id);
    });
    return m;
  }, [hLayers]);

  const recomputeFlows = useCallback(() => {
    const container = canvasRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    const cs = getComputedStyle(container);
    const layoutW = parseFloat(cs.width);
    const layoutH = parseFloat(cs.height);
    const transformed = cs.transform !== "none" && cs.transform !== "";
    const sx = transformed && layoutW > 0 && cRect.width > 0 ? cRect.width / layoutW : 1;
    const sy = transformed && layoutH > 0 && cRect.height > 0 ? cRect.height / layoutH : 1;
    const box = (r: DOMRect) => ({
      x: (r.left - cRect.left) / sx,
      y: (r.top - cRect.top) / sy,
      w: r.width / sx,
      h: r.height / sy,
    });
    setCanvasSize({
      w: transformed && layoutW > 0 ? layoutW : cRect.width,
      h: transformed && layoutH > 0 ? layoutH : cRect.height,
    });

    if (visibleFlows.length === 0) {
      setMeasuredFlows([]);
      return;
    }

    const rectMap = new Map<string, FlowRect>();
    for (const [roleId, el] of roleRefs.current.entries()) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      rectMap.set(roleId, { ...box(r), isPillar: pillarRoleIds.has(roleId), cylinder: el.dataset.shape === "cylinder" });
    }

    const avoidZones: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const el of layerHeadingRefs.current.values()) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) avoidZones.push(box(r));
    }
    for (const el of layerBadgeRefs.current.values()) {
      const r = (el.querySelector<HTMLElement>("[data-layer-name-text]") ?? el).getBoundingClientRect();
      if (r.width > 0 && r.height > 0) avoidZones.push(box(r));
    }

    const drawable = visibleFlows.filter(
      (f) => rectMap.has(f.from_role_id) && rectMap.has(f.to_role_id)
    );
    const laidOut = layoutFlows(
      drawable.map((flow) => ({
        id: flow.id,
        from: rectMap.get(flow.from_role_id)!,
        to: rectMap.get(flow.to_role_id)!,
        label: flow.label,
        labelWidth: flow.label
          ? flow.connection_kind
            ? connectionLabelWidth(flow.label)
            : Math.max(44, flow.label.length * 6.6 + 16)
          : 12,
      })),
      {
        obstacles: [...rectMap.values()],
        avoid: avoidZones,
      }
    );

    const headers = Array.from(container.querySelectorAll<HTMLElement>("[data-diagram-layer-header]")).flatMap((el) => {
      const layer = el.closest<HTMLElement>('[data-testid^="sys-layer-"]');
      const h = el.getBoundingClientRect();
      if (!layer || h.width === 0 || h.height === 0) return [];
      const l = box(layer.getBoundingClientRect());
      const hr = box(h);
      return [{ x: l.x, y: l.y, w: l.w, h: hr.y + hr.h + 2 - l.y }];
    });
    const placedLabels = placeSystemLabels(
      drawable.map((flow, i) => ({
        d: laidOut[i]!.d,
        labelX: laidOut[i]!.labelX,
        labelY: laidOut[i]!.labelY,
        label: flow.label
          ? flow.connection_kind
            ? { w: connectionLabelWidth(flow.label), h: 24 }
            : { w: Math.max(44, flow.label.length * 6.6 + 16), h: 18 }
          : undefined,
      })),
      {
        cards: [...rectMap.values()],
        headers,
        bounds: {
          x: 0,
          y: 0,
          w: transformed && layoutW > 0 ? layoutW : cRect.width,
          h: transformed && layoutH > 0 ? layoutH : cRect.height,
        },
      }
    );

    const next: MeasuredFlow[] = drawable.map((flow, i) => {
      const a = rectMap.get(flow.from_role_id)!;
      const b = rectMap.get(flow.to_role_id)!;
      const routed = laidOut[i]!;
      return {
        flow,
        d: routed.d,
        labelX: placedLabels[i]!.labelX,
        labelY: placedLabels[i]!.labelY,
        isPillar: a.isPillar || b.isPillar,
      };
    });
    setMeasuredFlows(next);
  }, [visibleFlows, pillarRoleIds, showGaps]);

  useLayoutEffect(() => {
    recomputeFlows();
    const container = canvasRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => recomputeFlows());
    ro.observe(container);
    for (const el of roleRefs.current.values()) ro.observe(el);
    for (const el of layerBoxRefs.current.values()) ro.observe(el);
    const t = window.setTimeout(recomputeFlows, 60);
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, [recomputeFlows, spec.layers, resizePreview, effectiveLayout.boxSizes]);

  /** Geometry of the live canvas, in canvas CSS px, so the PNG matches the screen. */
  const measureDiagramLayout = (): MeasuredDiagramLayout | undefined => {
    const container = canvasRef.current;
    if (!container) return undefined;
    const cRect = container.getBoundingClientRect();
    const layoutW = parseFloat(getComputedStyle(container).width) || container.offsetWidth;
    const scale = layoutW > 0 && cRect.width > 0 ? cRect.width / layoutW : 1;
    const rectOf = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return {
        x: (r.left - cRect.left) / scale,
        y: (r.top - cRect.top) / scale,
        w: r.width / scale,
        h: r.height / scale,
      };
    };
    const layers: MeasuredDiagramLayout["layers"] = {};
    for (const [id, el] of layerBoxRefs.current) layers[id] = rectOf(el);
    const roles: MeasuredDiagramLayout["roles"] = {};
    for (const [id, el] of roleRefs.current) roles[id] = rectOf(el);
    return { width: layoutW, height: container.offsetHeight, layers, roles };
  };

  const handleExportPng = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadPatternPng({
        name: selectedObject.name + " architecture",
        systemArchitecture: true,
        measuredLayout: measureDiagramLayout(),
        spec,
        objectById: objectsById,
        alignedCount: 0,
        orgName: orgName ?? undefined,
        showFlows: true,
      });
    } finally {
      setExporting(false);
    }
  };

  // ─── Layer actions ──────────────────────────────────────────────────────────
  const handleAddLayer = (kind: "layer" | "pillar" = "layer") => {
    if (!editable || !onSaveLayout) return;
    const id = "sys-custom-" + crypto.randomUUID().slice(0, 8);
    const defaultName = kind === "pillar" ? "Cross-cutting layer" : "New layer";
    const next = addLayerToLayout(layoutRef.current, kind, id, defaultName);
    onSaveLayout(next);
    setEditingLayerId(id);
    setLayerNameDraft(defaultName);
  };

  const handleInsertLayerAt = (horizontalIndex: number) => {
    if (!editable || !onSaveLayout) return;
    const id = "sys-custom-" + crypto.randomUUID().slice(0, 8);
    const defaultName = "New layer";
    const next = insertLayerInLayout(layoutRef.current, horizontalIndex, id, defaultName);
    onSaveLayout(next);
    setEditingLayerId(id);
    setLayerNameDraft(defaultName);
  };

  const handleMoveLayerStep = (layerId: string, direction: "up" | "down") => {
    if (!editable || !onSaveLayout) return;
    const next = moveHorizontalLayerStep(layoutRef.current, layerId, direction);
    if (next !== layoutRef.current) onSaveLayout(next);
  };

  const commitLayerRename = (layerId: string) => {
    const cancelled = cancelRenameRef.current;
    cancelRenameRef.current = false;
    setEditingLayerId(null);
    if (cancelled || !editable || !onSaveLayout) return;
    const trimmed = layerNameDraft.trim();
    if (!trimmed) return;
    const cur = layoutRef.current.layers.find((l) => l.id === layerId);
    if (cur && cur.name === trimmed) return;
    onSaveLayout(renameLayerInLayout(layoutRef.current, layerId, trimmed));
  };

  const handleDeleteLayer = (layerId: string) => {
    if (!editable || !onSaveLayout) return;
    onSaveLayout(deleteLayerFromLayout(layoutRef.current, layerId, autoLayerByObjId));
  };

  // ─── Pointer drag: system cards ─────────────────────────────────────────────
  const hitTestCardDrop = (clientX: number, clientY: number, draggedSystemId: string) => {
    let targetLayerId: string | null = null;
    for (const [layerId, el] of layerBoxRefs.current.entries()) {
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        targetLayerId = layerId;
        break;
      }
    }
    if (!targetLayerId) return { targetLayerId: null, beforeSystemId: null };

    const targetLayer = spec.layers.find((l) => l.id === targetLayerId);
    if (!targetLayer) return { targetLayerId, beforeSystemId: null };

    const siblings = targetLayer.roles
      .filter((r) => !r.gap && r.object_ids[0] && r.object_ids[0] !== draggedSystemId)
      .map((r) => ({ systemId: r.object_ids[0]!, roleId: r.id }));

    let beforeSystemId: string | null = null;
    const isPillar = targetLayer.kind === "pillar";
    for (const sib of siblings) {
      const el = roleRefs.current.get(sib.roleId);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const mid = isPillar ? r.top + r.height / 2 : r.left + r.width / 2;
      if ((isPillar ? clientY : clientX) < mid) {
        beforeSystemId = sib.systemId;
        break;
      }
    }
    return { targetLayerId, beforeSystemId };
  };


  const canvasScale = () => {
    const container = canvasRef.current;
    if (!container) return 1;
    const layoutW = parseFloat(getComputedStyle(container).width);
    const rectW = container.getBoundingClientRect().width;
    return layoutW > 0 && rectW > 0 ? rectW / layoutW : 1;
  };

  const startBoxResize = (
    e: React.PointerEvent,
    systemId: string,
    mode: "width" | "height" | "both"
  ) => {
    if (!editable || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const cardEl = roleRefs.current.get("sys-" + systemId);
    if (!cardEl) return;
    const scale = canvasScale() || 1;
    const rect = cardEl.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = rect.width / scale;
    const startH = rect.height / scale;
    let moved = false;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    document.body.style.cursor = mode === "width" ? "ew-resize" : mode === "height" ? "ns-resize" : "nwse-resize";

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      ev.preventDefault();
      const next: { kind: "box"; systemId: string; width_px?: number; min_height?: number } = { kind: "box", systemId };
      if (mode === "width" || mode === "both") next.width_px = Math.round(Math.min(1800, Math.max(96, startW + dx)));
      if (mode === "height" || mode === "both") next.min_height = Math.round(Math.min(480, Math.max(48, startH + dy)));
      resizePreviewRef.current = next;
      setResizePreview(next);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = "";
    };
    const onCancel = () => {
      cleanup();
      resizePreviewRef.current = null;
      setResizePreview(null);
    };
    const onUp = () => {
      const preview = resizePreviewRef.current;
      cleanup();
      resizePreviewRef.current = null;
      setResizePreview(null);
      if (!moved || !preview || preview.kind !== "box" || !onSaveLayout) return;
      suppressClickRef.current = true;
      window.setTimeout(() => (suppressClickRef.current = false), 0);
      onSaveLayout(
        resizeBoxInLayout(layoutRef.current, systemId, {
          ...(preview.width_px !== undefined ? { width_px: preview.width_px } : {}),
          ...(preview.min_height !== undefined ? { min_height: preview.min_height } : {}),
        })
      );
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const startLayerSizeResize = (e: React.PointerEvent, layerId: string, mode: "width" | "height") => {
    if (!editable || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const el = layerBoxRefs.current.get(layerId);
    if (!el) return;
    const scale = canvasScale() || 1;
    const rect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = rect.width / scale;
    const startH = rect.height / scale;
    let moved = false;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    document.body.style.cursor = mode === "width" ? "ew-resize" : "ns-resize";
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      ev.preventDefault();
      const next =
        mode === "width"
          ? { kind: "layer" as const, layerId, width_px: Math.round(Math.min(520, Math.max(140, startW + dx))) }
          : { kind: "layer" as const, layerId, min_height: Math.round(Math.min(900, Math.max(80, startH + dy))) };
      resizePreviewRef.current = next;
      setResizePreview(next);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = "";
    };
    const onCancel = () => {
      cleanup();
      resizePreviewRef.current = null;
      setResizePreview(null);
    };
    const onUp = () => {
      const preview = resizePreviewRef.current;
      cleanup();
      resizePreviewRef.current = null;
      setResizePreview(null);
      if (!moved || !preview || preview.kind !== "layer" || !onSaveLayout) return;
      suppressClickRef.current = true;
      window.setTimeout(() => (suppressClickRef.current = false), 0);
      onSaveLayout(
        resizeLayerInLayout(layoutRef.current, layerId, {
          ...(preview.width_px !== undefined ? { width_px: preview.width_px } : {}),
          ...(preview.min_height !== undefined ? { min_height: preview.min_height } : {}),
        })
      );
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const boxSizeOf = (systemId: string) => {
    const saved = effectiveLayout.boxSizes?.[systemId];
    if (resizePreview?.kind === "box" && resizePreview.systemId === systemId) {
      return {
        width_px: resizePreview.width_px ?? saved?.width_px,
        min_height: resizePreview.min_height ?? saved?.min_height,
      };
    }
    return saved;
  };

  const renderBoxResizeHandles = (systemId: string, name: string, pillar: boolean) => {
    if (!editable) return null;
    const cylinder = objectsById.get(systemId)?.type === "data_store";
    const show = hoveredRoleId === "sys-" + systemId || (resizePreview?.kind === "box" && resizePreview.systemId === systemId);
    const vis = show ? (cylinder ? "opacity-100 pointer-events-auto" : "opacity-100") : "opacity-0 pointer-events-none";
    return (
      <>
        {!pillar && (
          <span
            data-resize-handle="box-width"
            data-testid={"sys-resize-w-" + systemId}
            role="separator"
            aria-orientation="vertical"
            aria-label={"Resize width of " + name}
            title="Drag to resize width (double-click to reset)"
            onPointerDown={(e) => startBoxResize(e, systemId, "width")}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (onSaveLayout) onSaveLayout(resizeBoxInLayout(layoutRef.current, systemId, { width_px: null }));
            }}
            style={{ touchAction: "none" }}
            className={cn(
              "absolute z-20 -right-[3px] w-[7px] flex items-center justify-center cursor-ew-resize",
              cylinder ? "top-[calc(50%-14px)] h-[28px]" : "top-[calc(50%+8px)] bottom-[16px]",
              vis
            )}
          >
            <span className="w-[3px] h-full max-h-[24px] rounded-full bg-slate-300/90" />
          </span>
        )}
        <span
          data-resize-handle="box-height"
          data-testid={"sys-resize-h-" + systemId}
          role="separator"
          aria-orientation="horizontal"
          aria-label={"Resize height of " + name}
          title="Drag to resize height (double-click to reset)"
          onPointerDown={(e) => startBoxResize(e, systemId, "height")}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (onSaveLayout) onSaveLayout(resizeBoxInLayout(layoutRef.current, systemId, { min_height: null }));
          }}
          style={{ touchAction: "none" }}
          className={cn(
            cylinder
              ? "absolute z-20 -bottom-[3px] left-[38%] right-[38%] h-[7px] flex items-center justify-center cursor-ns-resize"
              : "absolute z-20 -bottom-[3px] left-[14px] right-[calc(50%+10px)] h-[7px] flex items-center justify-center cursor-ns-resize",
            vis
          )}
        >
          <span className="h-[3px] w-full max-w-[36px] rounded-full bg-slate-300/90" />
        </span>
        <span
          data-resize-handle="box-corner"
          data-testid={"sys-resize-corner-" + systemId}
          role="button"
          aria-label={"Resize " + name}
          title={pillar ? "Drag to resize height (double-click to reset)" : "Drag to resize width and height (double-click to reset)"}
          onPointerDown={(e) => startBoxResize(e, systemId, pillar ? "height" : "both")}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (onSaveLayout) {
              onSaveLayout(
                resizeBoxInLayout(layoutRef.current, systemId, pillar ? { min_height: null } : { width_px: null, min_height: null })
              );
            }
          }}
          style={{ touchAction: "none" }}
          className={cn(
            "absolute z-30 w-[14px] h-[14px] flex items-end justify-end",
            cylinder ? "right-[8px] bottom-[12px] rounded-sm bg-white/90 text-amber-700" : "right-[2px] bottom-[2px]",
            pillar ? "cursor-ns-resize" : "cursor-nwse-resize",
            vis
          )}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </span>
      </>
    );
  };

  const startCardDrag = (e: React.PointerEvent, systemId: string) => {
    if (!editable || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, textarea, [data-resize-handle]")) return;
    const card = e.currentTarget as HTMLElement;
    if (card.dataset.shape === "cylinder") {
      const rect = card.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / (rect.width || 1)) * card.offsetWidth;
      const y = ((e.clientY - rect.top) / (rect.height || 1)) * card.offsetHeight;
      if (!cylinderHit(x, y, card.offsetWidth, card.offsetHeight)) return;
    }
    e.preventDefault();
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    const initial: CardDragState = {
      systemId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      targetLayerId: null,
      beforeSystemId: null,
    };
    cardDragRef.current = initial;

    const onMove = (ev: PointerEvent) => {
      const cur = cardDragRef.current;
      if (!cur) return;
      const dist = Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY);
      const moved = cur.moved || dist > 5;
      if (!moved) return;
      const hit = hitTestCardDrop(ev.clientX, ev.clientY, cur.systemId);
      const next: CardDragState = {
        ...cur,
        moved: true,
        targetLayerId: hit.targetLayerId,
        beforeSystemId: hit.beforeSystemId,
      };
      cardDragRef.current = next;
      setCardDrag(next);
    };

    const onUp = () => {
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      const cur = cardDragRef.current;
      cardDragRef.current = null;
      setCardDrag(null);
      if (!cur || !cur.moved) return;
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      if (cur.targetLayerId && onSaveLayout) {
        const next = moveSystemInLayout(
          layoutRef.current,
          cur.systemId,
          cur.targetLayerId,
          cur.beforeSystemId
        );
        if (next !== layoutRef.current) onSaveLayout(next);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // ─── Pointer drag: horizontal layer reorder ─────────────────────────────────
  const startLayerDrag = (e: React.PointerEvent, layerId: string) => {
    if (!editable || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    const initial: LayerDragState = {
      layerId,
      startY: e.clientY,
      moved: false,
      beforeLayerId: null,
    };
    layerDragRef.current = initial;

    const onMove = (ev: PointerEvent) => {
      const cur = layerDragRef.current;
      if (!cur) return;
      const moved = cur.moved || Math.abs(ev.clientY - cur.startY) > 5;
      if (!moved) return;
      const others = hLayers.filter((l) => l.id !== cur.layerId);
      let beforeLayerId: string | null = null;
      for (const l of others) {
        const el = layerBoxRefs.current.get(l.id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (ev.clientY < r.top + r.height / 2) {
          beforeLayerId = l.id;
          break;
        }
      }
      const next: LayerDragState = { ...cur, moved: true, beforeLayerId };
      layerDragRef.current = next;
      setLayerDrag(next);
    };

    const onUp = () => {
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      const cur = layerDragRef.current;
      layerDragRef.current = null;
      setLayerDrag(null);
      if (!cur || !cur.moved || !onSaveLayout) return;
      const next = reorderHorizontalLayersInLayout(layoutRef.current, cur.layerId, cur.beforeLayerId);
      if (next !== layoutRef.current) onSaveLayout(next);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };


  const chooseSystemForLayer = (layerId: string, target: MinEAObject) => {
    setPendingRoleRel({ layerId, roleName: "", target });
    setAddingRoleLayerId(null);
    setNewRoleName("");
    setAddSearchIndex(0);
  };

  // ─── Picker choices for Add Role ────────────────────────────────────────────
  const pickableSystems = useMemo(() => {
    const source = allObjects.length > 0 ? allObjects : Array.from(objectsById.values());
    const q = newRoleName.trim().toLowerCase();
    return source
      .filter((o) => o.id !== selectedObject.id && isArchitecturalObject(o) && !isConnectionObject(o))
      .filter((o) => {
        if (!q) return true;
        const vendor = typeof o.properties?.vendor === "string" ? o.properties.vendor.toLowerCase() : "";
        return o.name.toLowerCase().includes(q) || vendor.includes(q) || uiTypeLabel(o.type, true).toLowerCase().includes(q);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allObjects, objectsById, selectedObject.id, newRoleName]);

  const extraResults = useMemo(() => {
    if (!extraSearch) return [];
    const source = allObjects.length > 0 ? allObjects : Array.from(objectsById.values());
    const q = extraQuery.trim().toLowerCase();
    const layout = effectiveLayout;
    if (extraSearch.kind === "connection") {
      const shown = new Set(layout.shownConnectionIds ?? []);
      const hidden = new Set(layout.hiddenConnectionIds ?? []);
      return source
        .filter((o) => isConnectionObject(o))
        .map((o) => {
          const conn = resolveConnection(o, relationships, objectsById)!;
          const ends = [...conn.fromIds, ...conn.toIds].map((id) => objectsById.get(id)?.name).filter(Boolean);
          const route = conn.fromIds.length && conn.toIds.length
            ? (objectsById.get(conn.fromIds[0]!)?.name ?? "") + " → " + (objectsById.get(conn.toIds[0]!)?.name ?? "")
            : ends.join(", ");
          const via = conn.viaId ? objectsById.get(conn.viaId)?.name ?? conn.viaName : conn.viaName;
          return {
            id: o.id,
            name: o.name,
            detail: [connectionKindLabel(o.type), route, via ? "via " + via : ""].filter(Boolean).join(" · "),
            involves: connectionInvolves(conn, selectedObject.id),
            shown: shown.has(o.id) && !hidden.has(o.id),
          };
        })
        .filter((item) => !q || item.name.toLowerCase().includes(q) || item.detail.toLowerCase().includes(q))
        .sort((a, b) => Number(b.involves) - Number(a.involves) || a.name.localeCompare(b.name));
    }
    const shown = new Set(layout.shownEntityIds ?? []);
    const hidden = new Set(layout.hiddenEntityIds ?? []);
    return source
      .filter((o) => o.type === "data_object")
      .map((o) => {
        const stores = entityStoreLinks.filter((l) => l.entityId === o.id).map((l) => objectsById.get(l.storeId)?.name).filter(Boolean);
        const owners = Array.isArray(o.properties?.owner_system_ids) ? (o.properties!.owner_system_ids as unknown[]) : [];
        const owner = typeof o.properties?.owner_system_id === "string" ? o.properties.owner_system_id : null;
        const linked = relationships.some(
          (r) =>
            (r.from_object_id === o.id && r.to_object_id === selectedObject.id) ||
            (r.to_object_id === o.id && r.from_object_id === selectedObject.id)
        );
        return {
          id: o.id,
          name: o.name,
          detail: stores.length > 0 ? "Stored in " + stores.join(", ") : "No data store",
          involves: linked || owner === selectedObject.id || owners.includes(selectedObject.id),
          shown: shown.has(o.id) && !hidden.has(o.id),
        };
      })
      .filter((item) => !q || item.name.toLowerCase().includes(q) || item.detail.toLowerCase().includes(q))
      .sort((a, b) => Number(b.involves) - Number(a.involves) || a.name.localeCompare(b.name));
  }, [extraSearch, extraQuery, allObjects, objectsById, relationships, effectiveLayout, selectedObject.id, entityStoreLinks]);

  const chooseExtra = (id: string) => {
    if (!extraSearch || !onSaveLayout) return;
    onSaveLayout(showItemInLayout(layoutRef.current, extraSearch.kind, id));
    setExtraSearch(null);
    setExtraQuery("");
    setExtraIndex(0);
  };

  // ─── Relationships for the Remove Box dialog ────────────────────────────────
  const removingBoxRelationships = useMemo(() => {
    if (!removingBox) return [];
    return relationships.filter(
      (r) =>
        isArchitecturalRelationship(r, objectsById) &&
        ((r.from_object_id === removingBox.id && visibleNodeIds.has(r.to_object_id)) ||
          (r.to_object_id === removingBox.id && visibleNodeIds.has(r.from_object_id)))
    );
  }, [removingBox, relationships, objectsById, visibleNodeIds]);

  const openRemoveBoxDialog = (obj: MinEAObject) => {
    setRemovingBox(obj);
    setRemoveBoxMode("hide");
    setSelectedRelIdsToRemove(new Set());
    setRemoveBoxError(null);
  };

  const confirmRemoveBox = async () => {
    if (!removingBox) return;
    if (removeBoxMode === "hide") {
      if (onSaveLayout) {
        onSaveLayout(hideSystemInLayout(layoutRef.current, removingBox.id));
      }
      setRemovingBox(null);
      return;
    }
    if (!onRemoveRelationship || selectedRelIdsToRemove.size === 0) return;
    setRemoveBoxBusy(true);
    setRemoveBoxError(null);
    try {
      for (const relId of Array.from(selectedRelIdsToRemove)) {
        await onRemoveRelationship(relId);
      }
      setRemovingBox(null);
    } catch (err) {
      setRemoveBoxError(err instanceof Error ? err.message : "Could not remove relationship");
    } finally {
      setRemoveBoxBusy(false);
    }
  };

  // ─── Box & edge clicks ──────────────────────────────────────────────────────
  const linkingSourceObj = linkingGap ? objectsById.get(linkingGap.for_object_id) ?? null : null;
  const linkingFromObj = linkingFromId ? objectsById.get(linkingFromId) ?? null : null;

  const hiddenExtras = useMemo(() => {
    const out: { id: string; name: string; kind: "connection" | "entity"; detail: string }[] = [];
    for (const id of effectiveLayout.hiddenConnectionIds ?? []) {
      if (!(effectiveLayout.shownConnectionIds ?? []).includes(id)) continue;
      const o = objectsById.get(id);
      if (o) out.push({ id, name: o.name, kind: "connection", detail: connectionKindLabel(o.type) });
    }
    for (const id of effectiveLayout.hiddenEntityIds ?? []) {
      if (!(effectiveLayout.shownEntityIds ?? []).includes(id)) continue;
      const o = objectsById.get(id);
      if (o) out.push({ id, name: o.name, kind: "entity", detail: "Data entity" });
    }
    return out;
  }, [effectiveLayout, objectsById]);
  const hiddenCount = hiddenNodes.length + hiddenExtras.length;

  const canChangeLinks = canEdit && Boolean(onRemoveRelationship);

  const boxClickProps = (obj: MinEAObject) =>
    canEdit
      ? {
          role: "button" as const,
          tabIndex: 0,
          title: editable
            ? "Drag to arrange · Click to add a relationship from " + obj.name
            : "Add a relationship from " + obj.name,
          onClick: () => {
            if (suppressClickRef.current) return;
            setLinkingFromId(obj.id);
          },
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setLinkingFromId(obj.id);
            }
          },
        }
      : {};

  const edgeLinks = (edgeFlowIds ?? [])
    .map((id) => linkByFlowId.get(id))
    .filter((l): l is SystemDiagramFlowLink => Boolean(l));
  const edgeRelationshipCount = edgeLinks.reduce((n, link) => n + link.relationshipIds.length, 0);

  useEffect(() => {
    if (!edgeFlowIds || edgeRelationshipCount !== 1 || confirmRemove) return;
    const link = edgeLinks.find((l) => l.relationshipIds.length === 1);
    if (!link) return;
    const relId = link.relationshipIds[0]!;
    setConfirmRemove({ id: relId, text: relationshipText(link, relId) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edgeFlowIds, edgeRelationshipCount]);

  const relationshipText = (link: SystemDiagramFlowLink, relId: string) => {
    const rel = relationshipsById.get(relId);
    const from = objectsById.get(rel?.from_object_id ?? link.fromObjectId)?.name ?? "Unknown";
    const to = objectsById.get(rel?.to_object_id ?? link.toObjectId)?.name ?? "Unknown";
    return from + " → " + to + (link.label ? " · " + link.label : "");
  };

  const ssoBadge = (roleId: string) => {
    const text = signIn.badges.get(roleId);
    if (!text) return null;
    const flowIds = signIn.badgeFlowIds.get(roleId) ?? [];
    return (
      <button
        type="button"
        data-diagram-chip
        data-testid="sys-sso-badge"
        title={canChangeLinks ? text + " (click to see or remove this sign-in)" : text}
        onClick={(e) => {
          e.stopPropagation();
          if (canChangeLinks) setEdgeFlowIds(flowIds);
        }}
        className="inline-flex shrink-0 whitespace-nowrap items-center rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10.5px] font-semibold text-violet-700"
      >
        {text}
      </button>
    );
  };

  const pGap = pillarGap(spec.flows, pillarRoleIds, true);
  const colGap = roleColumnGap(spec.flows, layerOfRole, true);

  // Lay out the diagram at a comfortable width first, then scale the whole canvas to fit.
  useLayoutEffect(() => {
    const outer = fitRef.current;
    const inner = canvasRef.current;
    if (!outer || !inner) return;
    const update = () => {
      const available = outer.clientWidth;
      if (available <= 0) return;
      const innerCs = getComputedStyle(inner);
      const innerW = parseFloat(innerCs.width) || inner.offsetWidth;
      const rectW = inner.getBoundingClientRect().width;
      const currentScale = innerW > 0 && rectW > 0 ? rectW / innerW : 1;

      let required = compact ? 1000 : 880;
      for (const grid of Array.from(inner.querySelectorAll<HTMLElement>("[data-diagram-grid]"))) {
        const cards = Array.from(grid.children) as HTMLElement[];
        if (cards.length === 0) continue;
        const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
        let cardMin = compact ? 125 : 140;
        for (const card of cards) cardMin = Math.max(cardMin, minimumCardWidth(card, currentScale));
        const gridW = parseFloat(getComputedStyle(grid).width) || grid.offsetWidth;
        const needed = innerW - gridW + cards.length * cardMin + (cards.length - 1) * gap;
        required = Math.max(required, needed);
      }
      required = Math.ceil(required);
      const scaled = compact || available < required;
      const width = compact ? required : scaled ? required : null;
      const scale = scaled ? Math.min(1, available / required) : 1;
      const innerH = parseFloat(innerCs.height) || inner.offsetHeight;
      const next = {
        width,
        scale,
        height: scaled ? innerH * scale : 0,
      };
      setFit((prev) =>
        prev.width === next.width &&
        Math.abs(prev.scale - next.scale) < 0.0001 &&
        Math.abs(prev.height - next.height) < 0.5
          ? prev
          : next
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(outer);
    ro.observe(inner);
    let active = true;
    void document.fonts?.ready.then(() => {
      if (active) update();
    });
    return () => {
      active = false;
      ro.disconnect();
    };
  }, [compact, spec, objectsById, pGap, colGap, canEdit, addingRoleLayerId, showGaps]);

  useLayoutEffect(() => {
    recomputeFlows();
  }, [fit.width, fit.scale, recomputeFlows]);

  const fitted = fit.width !== null;
  const gapsToggle = gapCount > 0 ? (
    <button
      type="button"
      data-testid="sys-show-gaps"
      aria-pressed={showGaps}
      title={showGaps ? "Hide unmapped links" : "Show unmapped links"}
      onClick={toggleGaps}
      className={cn(
        "px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap",
        showGaps
          ? "border-amber-300 bg-amber-50 text-amber-800"
          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
      )}
    >
      Show gaps ({gapCount})
    </button>
  ) : null;
  const depthToggle = (
    <div
      role="radiogroup"
      aria-label="How much to show"
      className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5"
    >
      <button
        type="button"
        role="radio"
        aria-checked={depth === 1}
        data-testid="system-depth-1"
        onClick={() => onChangeDepth(1)}
        className={cn(
          "px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
          depth === 1
            ? "bg-white text-[#5b4ce6] font-semibold shadow-xs"
            : "text-slate-600 hover:text-slate-900"
        )}
      >
        Direct connections
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={depth === 2}
        data-testid="system-depth-2"
        onClick={() => onChangeDepth(2)}
        className={cn(
          "px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap",
          depth === 2
            ? "bg-white text-[#5b4ce6] font-semibold shadow-xs"
            : "text-slate-600 hover:text-slate-900"
        )}
      >
        Two steps out
      </button>
    </div>
  );

  const renderLayerName = (layerId: string, name: string, className: string, style?: React.CSSProperties) => {
    if (editable && editingLayerId === layerId) {
      return (
        <input
          type="text"
          autoFocus
          data-testid={"sys-layer-name-input-" + layerId}
          value={layerNameDraft}
          onChange={(e) => setLayerNameDraft(e.target.value)}
          onBlur={() => commitLayerRename(layerId)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitLayerRename(layerId);
            if (e.key === "Escape") {
              cancelRenameRef.current = true;
              setEditingLayerId(null);
            }
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="rounded border border-indigo-300 bg-white px-1.5 py-0.5 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-100"
        />
      );
    }
    if (!editable) {
      return (
        <span data-layer-name-text="" className={cn("min-w-0 break-words", className, "uppercase tracking-[0.06em]")} style={style}>
          {name}
        </span>
      );
    }
    return (
      <button
        type="button"
        data-testid={"sys-layer-name-" + layerId}
        title="Click to rename layer"
        onClick={(e) => {
          e.stopPropagation();
          cancelRenameRef.current = false;
          setLayerNameDraft(name);
          setEditingLayerId(layerId);
        }}
        className={cn(
          "group/lname inline-flex min-w-0 max-w-full items-center gap-1 rounded px-1 -mx-1 hover:bg-slate-200/60 transition-colors",
          className
        )}
        style={style}
      >
        <span data-layer-name-text="" className="min-w-0 whitespace-normal break-words uppercase tracking-[0.06em]">{name}</span>
        <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover/lname:opacity-100 transition-opacity" aria-hidden />
      </button>
    );
  };

  return (
    <div className="w-full min-w-0 space-y-3" data-testid="system-diagram-preview">
      {compact && (
        <div className="flex flex-wrap items-center justify-between gap-2" data-testid="system-compact-toolbar">
          <div className="flex items-center gap-2">
            {depthToggle}
            {gapsToggle}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-testid="system-export-png-btn"
              onClick={handleExportPng}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              Export PNG
            </button>
            {fullViewHref && (
              <Link
                href={fullViewHref}
                data-testid="open-full-view-link"
                className="text-xs font-semibold text-[#5b4ce6] hover:underline whitespace-nowrap"
              >
                Open full view
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Header row */}
      {!compact && (
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                {selectedObject.name}
              </h1>
              <span
                data-testid="system-live-badge"
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-emerald-50 text-emerald-700 border-emerald-200"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
                Live from your map
              </span>
              {!canEdit && (
                <span
                  data-testid="system-view-only-badge"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-slate-100 text-slate-600 border-slate-200"
                >
                  <Eye className="w-3 h-3" />
                  View only
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500" data-testid="system-diagram-summary">
              {summary.itemCount} {summary.itemCount === 1 ? "system" : "systems"} ·{" "}
              {summary.connectionCount}{" "}
              {summary.connectionCount === 1 ? "connection" : "connections"}
              {showGaps && summary.gapCount > 0
                ? " · " + summary.gapCount + " missing " + (summary.gapCount === 1 ? "link" : "links")
                : ""}
              {editable && (
                <>
                  {" · "}
                  {savingLayout
                    ? "Saving layout…"
                    : hasSavedLayout
                      ? "Layout saved automatically"
                      : "Arrange to save layout"}
                </>
              )}
              {backupHref && backupCount > 0 && (
                <>
                  {" · "}
                  <Link href={backupHref} className="text-[#5b4ce6] hover:underline">
                    {backupCount === 1 ? "1 older copy" : `${backupCount} older copies`}
                  </Link>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {editable && hiddenCount > 0 && (
              <button
                type="button"
                data-testid="sys-hidden-systems-btn"
                onClick={() => setShowHiddenDialog(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                Hidden systems ({hiddenCount})
              </button>
            )}
            <button
              type="button"
              data-testid="system-export-png-btn"
              onClick={handleExportPng}
              disabled={exporting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
            >
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              Export PNG
            </button>
            {editable && (
              <button
                type="button"
                data-testid="sys-add-layer-header"
                onClick={() => handleAddLayer("layer")}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#5b4ce6] hover:bg-[#4c3ed4] text-white text-xs font-semibold shadow-xs transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add layer
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scope & hint toolbar */}
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2" data-testid="system-toolbar">
          {!editable ? (
            <p className="text-xs text-slate-500 inline-flex items-center gap-1.5" data-testid="system-view-only-note">
              <Eye className="w-3.5 h-3.5 text-slate-400" />
              View only · Ask a workspace editor to arrange or connect systems
            </p>
          ) : (
            <span />
          )}
            <div className="ml-auto flex items-center gap-2">
            {gapsToggle}
            {depthToggle}
          </div>
        </div>
      )}

      {/* Layered diagram card */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className={compact ? "p-3" : "px-5 pb-5 pt-4"}>
          <div
            ref={fitRef}
            data-testid="system-diagram-fit"
            data-scale={fit.scale}
            className={fitted ? "relative w-full overflow-hidden" : "w-full overflow-x-auto"}
            style={fitted ? { height: fit.height } : undefined}
          >
            <div
              ref={canvasRef}
              data-testid="system-diagram-canvas"
              className={fitted ? "absolute left-0 top-0 flex items-stretch" : "relative flex items-stretch min-w-[880px]"}
              style={{
                gap: pGap + "px",
                wordBreak: "normal",
                overflowWrap: "normal",
                hyphens: "none",
                paddingRight: 88,
                ...(fitted
                  ? {
                      width: fit.width!,
                      transform: "scale(" + fit.scale + ")",
                      transformOrigin: "top left",
                    }
                  : {}),
              }}
            >
              {/* Cross-cutting left pillar (Identity & security) */}
              {pillars.map((pillar) => {
                const linkedCount = pillar.roles.filter((r) => !r.gap && r.object_ids.length > 0).length;
                const missingCount = pillar.roles.length - linkedCount;
                const isDropTarget = cardDrag?.moved && cardDrag.targetLayerId === pillar.id;
                return (
                  <div
                    key={pillar.id}
                    ref={(el) => {
                      if (el) layerBoxRefs.current.set(pillar.id, el);
                      else layerBoxRefs.current.delete(pillar.id);
                    }}
                    data-testid={"sys-layer-" + pillar.id}
                    className={cn(
                      "relative shrink-0 rounded-xl border p-3 flex flex-col gap-2.5 transition-colors",
                      compact ? "w-[180px]" : "w-[205px]",
                      isDropTarget && "ring-2 ring-indigo-400 bg-indigo-50/50"
                    )}
                    style={{
                      backgroundColor: isDropTarget ? undefined : PILLAR_SURFACE.fill,
                      borderColor: PILLAR_SURFACE.border,
                      borderTopWidth: PILLAR_SURFACE.topBar,
                      borderTopColor: PILLAR_ACCENT.accent,
                      ...(() => {
                        const w =
                          resizePreview?.kind === "layer" && resizePreview.layerId === pillar.id && resizePreview.width_px !== undefined
                            ? resizePreview.width_px
                            : pillar.width_px;
                        return w ? { width: w } : {};
                      })(),
                    }}
                  >
                    <div data-diagram-layer-header className="flex items-start justify-between gap-1">
                      <div className="flex-1 min-w-0">
                        <div
                          className="text-[9.5px] font-bold uppercase tracking-wider"
                          style={{ color: PILLAR_SURFACE.eyebrow }}
                        >
                          Cross-cutting
                        </div>
                        <div className="mt-0.5">
                          {renderLayerName(pillar.id, pillar.name, "text-sm font-bold leading-snug", {
                            color: PILLAR_SURFACE.title,
                          })}
                        </div>
                        {missingCount > 0 && (
                          <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                            {missingCount} missing
                          </div>
                        )}
                      </div>
                      {editable && customLayerIds.has(pillar.id) && (
                        <button
                          type="button"
                          data-testid={"sys-delete-layer-" + pillar.id}
                          title="Delete layer (systems move back to automatic layers)"
                          onClick={() => handleDeleteLayer(pillar.id)}
                          className="p-0.5 rounded text-slate-400 hover:text-red-500 hover:bg-red-50"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>


                    {editable && (
                      <span
                        data-resize-handle="pillar-width"
                        data-testid={"sys-pillar-resize-" + pillar.id}
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={"Resize width of " + pillar.name}
                        title="Drag to resize width (double-click to reset)"
                        onPointerDown={(e) => startLayerSizeResize(e, pillar.id, "width")}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (onSaveLayout) onSaveLayout(resizeLayerInLayout(layoutRef.current, pillar.id, { width_px: null }));
                        }}
                        style={{ touchAction: "none" }}
                        className="absolute z-20 -right-[5px] top-6 bottom-6 w-[10px] flex items-center justify-center cursor-ew-resize"
                      >
                        <span className="w-[3px] h-8 rounded-full bg-slate-300" />
                      </span>
                    )}
                    <div className="flex flex-col gap-2.5 mt-1">
                      {pillar.roles.map((role) => {
                        const obj = role.object_ids[0] ? objectsById.get(role.object_ids[0]) : undefined;
                        if (role.gap || !obj) {
                          return (
                            <div
                              key={role.id}
                              ref={(el) => {
                                if (el) roleRefs.current.set(role.id, el);
                                else roleRefs.current.delete(role.id);
                              }}
                              data-testid={"sys-gap-" + (role.gap?.kind ?? role.id)}
                              className="relative z-10 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-2.5 space-y-1.5"
                            >
                              <div className="text-xs font-semibold text-stone-700">{role.name}</div>
                              <p className="text-[11px] text-stone-500 leading-snug">
                                {role.gap?.hint ?? role.description}
                              </p>
                              {canEdit && role.gap && (
                                <button
                                  type="button"
                                  data-testid={"sys-gap-link-" + role.gap.kind}
                                  onClick={() => setLinkingGap(role.gap!)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-semibold text-[#5b4ce6] hover:border-indigo-300 hover:bg-indigo-50/40 transition-colors"
                                >
                                  <Plus className="w-3 h-3" />
                                  Link
                                </button>
                              )}
                            </div>
                          );
                        }
                        const lifecycle = formatLifecycleLabel(obj);
                        const isNew = newSystemIds.has(obj.id);
                        const isDraggingThis = cardDrag?.moved && cardDrag.systemId === obj.id;
                        const roleLabel = roleLabels[obj.id];
                        return (
                          <div
                            key={role.id}
                            ref={(el) => {
                              if (el) roleRefs.current.set(role.id, el);
                              else roleRefs.current.delete(role.id);
                            }}
                            data-testid={"sys-node-" + obj.id}
                            data-shape={obj.type === "data_store" ? "cylinder" : obj.type === "data_object" ? "entity" : undefined}
                            onPointerDown={(e) => startCardDrag(e, obj.id)}
                            onMouseEnter={() => setHoveredRoleId(role.id)}
                            onMouseLeave={() => setHoveredRoleId(null)}
                            {...boxClickProps(obj)}
                            style={{
                              borderTopWidth: LAYER_SURFACE.roleTopBar,
                              borderTopColor: PILLAR_ACCENT.accent,
                              ...(obj.type === "data_store"
                                ? { borderWidth: 0, borderTopWidth: 0, padding: "43px 14px 25px", background: "transparent", boxShadow: "none", pointerEvents: "none" as const }
                                : {}),
                              ...(obj.type === "data_object" ? { borderTopWidth: 1, borderTopColor: "#d4a85f", borderColor: "#d4a85f" } : {}),
                              ...(editable ? { touchAction: "none" } : {}),
                              ...(boxSizeOf(obj.id)?.min_height ? { minHeight: boxSizeOf(obj.id)!.min_height } : {}),
                            }}
                            className={cn(
                              "relative z-10 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-xs transition-all",
                              editable ? "cursor-grab active:cursor-grabbing hover:border-indigo-300" : canEdit && "cursor-pointer hover:border-indigo-300",
                              isDraggingThis && "opacity-40"
                            )}
                          >
                            {obj.type === "data_store" && <CylinderShape selected={obj.id === selectedObject.id} />}
                            <div className={cn("relative flex items-start justify-between gap-1.5", obj.type === "data_store" && "pointer-events-auto")}>
                              <div className="text-[13px] font-semibold text-slate-900 leading-snug break-normal flex items-center gap-1.5 flex-wrap">
                                <span>{obj.name}</span>
                                {isNew && (
                                  <span
                                    data-testid={"sys-new-badge-" + obj.id}
                                    data-diagram-chip
                                    className="inline-flex shrink-0 items-center rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0 text-[10px] font-semibold text-emerald-700"
                                  >
                                    New
                                  </span>
                                )}
                              </div>
                              {editable && (
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <GripVertical className="w-3.5 h-3.5 text-slate-300" aria-hidden />
                                  {obj.id !== selectedObject.id && (
                                    <button
                                      type="button"
                                      data-testid={"sys-remove-node-" + obj.id}
                                      title={"Remove " + obj.name + " from diagram"}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openRemoveBoxDialog(obj);
                                      }}
                                      className="p-0.5 rounded text-slate-300 hover:text-red-500 hover:bg-red-50"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className={cn("relative mt-1.5 flex flex-wrap items-center gap-1.5", obj.type === "data_store" && "pointer-events-auto")}>
                              <span
                                data-diagram-chip
                                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium"
                                style={{
                                  backgroundColor: PILLAR_ACCENT.chipBg,
                                  borderColor: PILLAR_ACCENT.chipBorder,
                                  color: PILLAR_ACCENT.chipText,
                                }}
                              >
                                {diagramKindLabel(obj)}
                                {lifecycle ? " · " + lifecycle : ""}
                              </span>
                              {roleLabel && (
                                <span data-diagram-chip className="whitespace-nowrap text-[10.5px] text-slate-500">
                                  {roleLabel}
                                </span>
                              )}
                              {ssoBadge(role.id)}
                            </div>
                            {renderBoxResizeHandles(obj.id, obj.name, true)}
                          </div>
                        );
                      })}

                      {editable && addingRoleLayerId === pillar.id && (
                            <div
                              data-testid="sys-add-role-inline"
                              className="relative z-30 rounded-xl border border-indigo-300 bg-white p-2.5 flex flex-col gap-2 shadow-xs"
                            >
                              <input
                                type="search"
                                autoFocus
                                role="combobox"
                                aria-expanded="true"
                                aria-label="Search systems in your map"
                                data-testid="sys-add-role-input"
                                value={newRoleName}
                                onChange={(e) => {
                                  setNewRoleName(e.target.value);
                                  setAddSearchIndex(0);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowDown") {
                                    e.preventDefault();
                                    setAddSearchIndex((i) => Math.min(i + 1, Math.max(0, pickableSystems.length - 1)));
                                  } else if (e.key === "ArrowUp") {
                                    e.preventDefault();
                                    setAddSearchIndex((i) => Math.max(0, i - 1));
                                  } else if (e.key === "Enter") {
                                    e.preventDefault();
                                    const pick = pickableSystems[addSearchIndex] ?? pickableSystems[0];
                                    if (pick) chooseSystemForLayer(pillar.id, pick);
                                  } else if (e.key === "Escape") {
                                    setAddingRoleLayerId(null);
                                    setNewRoleName("");
                                  }
                                }}
                                placeholder="Search systems…"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-400"
                              />
                              <div
                                role="listbox"
                                data-testid="sys-add-role-results"
                                className="max-h-48 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200"
                              >
                                {pickableSystems.length === 0 ? (
                                  <p className="px-3 py-3 text-center text-xs text-slate-400">
                                    No matching systems found in your map.
                                  </p>
                                ) : (
                                  pickableSystems.slice(0, 12).map((sys, idx) => {
                                    const alreadyHere = visibleNodeIds.has(sys.id);
                                    const lifecycle = formatLifecycleLabel(sys);
                                    return (
                                      <button
                                        key={sys.id}
                                        type="button"
                                        role="option"
                                        aria-selected={idx === addSearchIndex}
                                        data-testid={"sys-add-role-option-" + sys.id}
                                        onClick={() => chooseSystemForLayer(pillar.id, sys)}
                                        className={cn(
                                          "w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition-colors",
                                          idx === addSearchIndex ? "bg-indigo-50 text-indigo-900" : "hover:bg-slate-50 text-slate-800"
                                        )}
                                      >
                                        <span className="min-w-0">
                                          <span className="block font-semibold truncate">{sys.name}</span>
                                          <span className="block text-[11px] text-slate-500">
                                            {diagramKindLabel(sys)}
                                            {lifecycle ? " · " + lifecycle : ""}
                                            {alreadyHere ? " · Already on this diagram" : ""}
                                          </span>
                                        </span>
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingRoleLayerId(null);
                                  setNewRoleName("");
                                }}
                                className="self-start px-1.5 py-0.5 text-[11px] text-slate-500 hover:text-slate-800"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                    </div>
                  </div>
                );
              })}

              {/* Stacked horizontal layers */}
              <div className="flex-1 min-w-0 flex flex-col gap-10">
                {hLayers.map((layer, idx) => {
                  const acc = layerAccent(idx);
                  const linkedCount = layer.roles.filter((r) => !r.gap && r.object_ids.length > 0).length;
                  const missingCount = layer.roles.length - linkedCount;
                  const isCustom = customLayerIds.has(layer.id);
                  const isDropTarget = cardDrag?.moved && cardDrag.targetLayerId === layer.id;
                  const isLayerDropBefore = layerDrag?.moved && layerDrag.beforeLayerId === layer.id;
                  const colCount = Math.max(1, layer.roles.length + (editable && addingRoleLayerId === layer.id ? 1 : 0));
                  return (
                    <div key={layer.id} className="relative">
                      {editable && idx > 0 && (
                        <div className="group/ins absolute -top-7 left-0 right-0 h-5 flex items-center justify-center z-30">
                          <div className="w-full border-t border-dashed border-transparent group-hover/ins:border-indigo-300 transition-colors" />
                          <button
                            type="button"
                            data-testid={"sys-insert-layer-" + idx}
                            onClick={() => handleInsertLayerAt(idx)}
                            className="absolute inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[10.5px] font-semibold text-[#5b4ce6] shadow-xs opacity-0 group-hover/ins:opacity-100 focus:opacity-100 hover:bg-indigo-50 transition-opacity"
                          >
                            <Plus className="w-3 h-3" />
                            Add layer here
                          </button>
                        </div>
                      )}
                    <div
                      ref={(el) => {
                        if (el) layerBoxRefs.current.set(layer.id, el);
                        else layerBoxRefs.current.delete(layer.id);
                      }}
                      data-testid={"sys-layer-" + layer.id}
                      className={cn(
                        "relative rounded-2xl border pl-4 pr-3.5 py-3 space-y-3 transition-colors",
                        isDropTarget && "border-indigo-400 bg-indigo-50/40 ring-2 ring-indigo-200",
                        layerDrag?.moved && layerDrag.layerId === layer.id && "opacity-50"
                      )}
                      style={{
                        backgroundColor: isDropTarget ? undefined : LAYER_SURFACE.fill,
                        borderColor: isDropTarget ? undefined : LAYER_SURFACE.border,
                        ...(() => {
                          const h =
                            resizePreview?.kind === "layer" && resizePreview.layerId === layer.id && resizePreview.min_height !== undefined
                              ? resizePreview.min_height
                              : layer.min_height;
                          return h ? { minHeight: h } : {};
                        })(),
                      }}
                    >
                      {isLayerDropBefore && (
                        <span className="pointer-events-none absolute left-2 right-2 -top-4 h-[3px] rounded-full bg-indigo-500 z-30" />
                      )}
                      <span
                        aria-hidden
                        className="pointer-events-none absolute left-0 top-0 bottom-0 rounded-l-2xl"
                        style={{ width: LAYER_SURFACE.stripe, backgroundColor: acc.accent }}
                      />
                      {editable && (
                        <span
                          data-resize-handle="layer-height"
                          data-testid={"sys-layer-resize-" + layer.id}
                          role="separator"
                          aria-orientation="horizontal"
                          aria-label={"Resize height of " + layer.name}
                          title="Drag to resize height (double-click to reset)"
                          onPointerDown={(e) => startLayerSizeResize(e, layer.id, "height")}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            if (onSaveLayout) onSaveLayout(resizeLayerInLayout(layoutRef.current, layer.id, { min_height: null }));
                          }}
                          style={{ touchAction: "none" }}
                          className="absolute z-20 left-8 right-8 -bottom-[4px] h-[8px] flex items-center justify-center cursor-ns-resize"
                        >
                          <span className="h-[3px] w-10 rounded-full bg-slate-300" />
                        </span>
                      )}

                      <div data-diagram-layer-header className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex flex-1 items-center gap-1.5 min-w-0">
                          {editable && (
                            <span
                              role="button"
                              data-testid={"sys-layer-grip-" + layer.id}
                              aria-label={"Drag to reorder " + layer.name}
                              title="Drag to reorder layer"
                              onPointerDown={(e) => startLayerDrag(e, layer.id)}
                              style={{ touchAction: "none" }}
                              className="-ml-1 p-0.5 rounded text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 cursor-grab active:cursor-grabbing select-none"
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <span
                            ref={(el) => {
                              if (el) layerBadgeRefs.current.set(layer.id, el);
                              else layerBadgeRefs.current.delete(layer.id);
                            }}
                            className="flex flex-1 items-center min-w-0"
                          >
                            {renderLayerName(layer.id, layer.name, "text-[13px] font-bold tracking-tight", {
                              color: acc.badgeText,
                            })}
                          </span>
                          {isCustom && (
                            <span
                              data-testid={"sys-custom-layer-badge-" + layer.id}
                              className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border border-amber-200 bg-amber-50 text-amber-800"
                            >
                              Custom layer
                            </span>
                          )}
                        </div>
                        <div
                          ref={(el) => {
                            if (el) layerHeadingRefs.current.set(layer.id, el);
                            else layerHeadingRefs.current.delete(layer.id);
                          }}
                          className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 shrink-0"
                        >
                          {missingCount > 0 && (
                            <span className="font-medium text-amber-700 whitespace-nowrap mr-1">
                              {missingCount} missing
                            </span>
                          )}
                          {editable && (
                            <>
                              <button
                                type="button"
                                data-testid={"sys-layer-move-up-" + layer.id}
                                title="Move layer up"
                                aria-label={"Move " + layer.name + " up"}
                                disabled={idx === 0}
                                onClick={() => handleMoveLayerStep(layer.id, "up")}
                                className="p-0.5 rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 disabled:opacity-30 disabled:pointer-events-none"
                              >
                                <ChevronUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                data-testid={"sys-layer-move-down-" + layer.id}
                                title="Move layer down"
                                aria-label={"Move " + layer.name + " down"}
                                disabled={idx === hLayers.length - 1}
                                onClick={() => handleMoveLayerStep(layer.id, "down")}
                                className="p-0.5 rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 disabled:opacity-30 disabled:pointer-events-none"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                data-testid={"sys-add-role-" + layer.id}
                                onClick={() => {
                                  setAddingRoleLayerId(addingRoleLayerId === layer.id ? null : layer.id);
                                  setNewRoleName("");
                                }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                              >
                                <Plus className="w-3 h-3" />
                                Add system
                              </button>
                              {(layer.id === "sys-layer-integration" || layer.id === "sys-layer-data") && (
                                <button
                                  type="button"
                                  data-testid={layer.id === "sys-layer-integration" ? "sys-add-connection-" + layer.id : "sys-add-entity-" + layer.id}
                                  onClick={() => {
                                    const kind = layer.id === "sys-layer-integration" ? "connection" : "entity";
                                    setExtraSearch(
                                      extraSearch && extraSearch.layerId === layer.id && extraSearch.kind === kind
                                        ? null
                                        : { layerId: layer.id, kind }
                                    );
                                    setExtraQuery("");
                                    setExtraIndex(0);
                                    setAddingRoleLayerId(null);
                                  }}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                                >
                                  <Plus className="w-3 h-3" />
                                  {layer.id === "sys-layer-integration" ? "Add connection" : "Add data entity"}
                                </button>
                              )}
                              <button
                                type="button"
                                data-testid={"sys-delete-layer-" + layer.id}
                                title="Delete layer (systems move back to automatic layers)"
                                onClick={() => handleDeleteLayer(layer.id)}
                                className="p-0.5 rounded text-slate-300 hover:text-red-500 hover:bg-red-50"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {layer.roles.length === 0 && !(editable && addingRoleLayerId === layer.id) ? (
                        <div className="rounded-xl border border-dashed border-slate-200 bg-white/60 px-4 py-4 text-center text-xs text-slate-400">
                          {isDropTarget
                            ? "Drop system here"
                            : editable
                              ? "Drag a system here or click + Add system"
                              : "No systems in this layer"}
                        </div>
                      ) : (
                        <div
                          data-diagram-grid
                          className="flex flex-wrap items-stretch"
                          style={{
                            gap: (colCount >= 4 ? Math.min(colGap, 68) : colGap) + "px",
                          }}
                        >
                          {layer.roles.map((role) => {
                            const obj = role.object_ids[0] ? objectsById.get(role.object_ids[0]) : undefined;
                            if (role.gap || !obj) {
                              return (
                                <div
                                  key={role.id}
                                  ref={(el) => {
                                    if (el) roleRefs.current.set(role.id, el);
                                    else roleRefs.current.delete(role.id);
                                  }}
                                  data-testid={"sys-gap-" + (role.gap?.kind ?? role.id)}
                                  className="relative z-10 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 px-3 py-2.5 flex flex-col justify-between gap-1.5"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="text-xs font-semibold text-stone-700">{role.name}</div>
                                    {canEdit && role.gap && (
                                      <button
                                        type="button"
                                        data-testid={"sys-gap-link-" + role.gap.kind}
                                        onClick={() => setLinkingGap(role.gap!)}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-white text-[11px] font-semibold text-[#5b4ce6] hover:border-indigo-300 hover:bg-indigo-50/40 shrink-0 transition-colors"
                                      >
                                        <Plus className="w-3 h-3" />
                                        Link
                                      </button>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-stone-500 leading-snug">
                                    {role.gap?.hint ?? role.description}
                                  </p>
                                </div>
                              );
                            }

                            const isSelected = obj.id === selectedObject.id;
                            const isNew = newSystemIds.has(obj.id);
                            const isDraggingThis = cardDrag?.moved && cardDrag.systemId === obj.id;
                            const roleLabel = roleLabels[obj.id];
                            const lifecycle = formatLifecycleLabel(obj);
                            const isRetiring = lifecycle === "Retiring";
                            const category = diagramKindLabel(obj, true);
                            const isStore = obj.type === "data_store";
                            const isEntity = obj.type === "data_object";

                            return (
                              <div
                                key={role.id}
                                ref={(el) => {
                                  if (el) roleRefs.current.set(role.id, el);
                                  else roleRefs.current.delete(role.id);
                                }}
                                data-testid={"sys-node-" + obj.id}
                                data-selected={isSelected ? "true" : undefined}
                                data-shape={isStore ? "cylinder" : isEntity ? "entity" : undefined}
                                onPointerDown={(e) => startCardDrag(e, obj.id)}
                                onMouseEnter={() => setHoveredRoleId(role.id)}
                                onMouseLeave={() => setHoveredRoleId(null)}
                                {...boxClickProps(obj)}
                                className={cn(
                                  "relative z-10 rounded-xl border bg-white px-3 py-2.5 shadow-xs transition-all",
                                  isStore && "!rounded-none !border-0 !bg-transparent !shadow-none",
                                  isEntity && "!rounded-[5px] !border-[#d4a85f] !p-0 flex flex-col",
                                  isEntity && !boxSizeOf(obj.id)?.min_height && "self-start",
                                  editable
                                    ? "cursor-grab active:cursor-grabbing hover:border-indigo-300"
                                    : canEdit && "cursor-pointer hover:border-indigo-300",
                                  isSelected
                                    ? isStore
                                      ? "border-[#5b4ce6]"
                                      : "border-[#5b4ce6] ring-2 ring-[#5b4ce6]/25"
                                    : "border-slate-200",
                                  isDraggingThis && "opacity-40"
                                )}
                                style={{
                                  borderTopWidth: LAYER_SURFACE.roleTopBar,
                                  borderTopColor: isSelected ? "#5b4ce6" : acc.accent,
                                  ...(isStore
                                    ? {
                                        borderWidth: 0,
                                        borderTopWidth: 0,
                                        padding: "43px 20px 25px",
                                        pointerEvents: "none" as const,
                                      }
                                    : {}),
                                  ...(isEntity
                                    ? {
                                        borderTopWidth: 1,
                                        borderTopColor: isSelected ? "#5b4ce6" : "#d4a85f",
                                      }
                                    : {}),
                                  ...(editable ? { touchAction: "none" } : {}),
                                  ...(boxSizeOf(obj.id)?.width_px
                                    ? { width: boxSizeOf(obj.id)!.width_px, flex: "0 0 auto" }
                                    : isEntity
                                      ? { flex: "0 1 230px", width: 230, minWidth: 140 }
                                      : isStore
                                      ? { flex: "1 1 0", minWidth: 140, maxWidth: 440 }
                                      : { flex: "1 1 0", minWidth: 140 }),
                                  ...(boxSizeOf(obj.id)?.min_height ? { minHeight: boxSizeOf(obj.id)!.min_height } : {}),
                                }}
                              >
                                {isStore && <CylinderShape selected={isSelected} />}
                                <div
                                  className={isEntity
                                    ? "relative flex items-start justify-between gap-1.5 rounded-t-[4px] border-b border-[#e8cf9f] bg-[#fcd995] px-2.5 py-1.5 text-[#78350f]"
                                    : isStore ? "relative flex items-start justify-between gap-1.5 pointer-events-auto" : "flex items-start justify-between gap-1.5"}
                                >
                                  <div className={cn("text-[13px] font-semibold leading-snug break-normal flex items-center gap-1.5 flex-wrap min-w-0", isEntity ? "text-[#78350f] flex-1" : "text-slate-900")}>
                                    {isEntity && <EntityIcon size={14} />}
                                    <span>{obj.name}</span>
                                    {isNew && (
                                      <span
                                        data-testid={"sys-new-badge-" + obj.id}
                                        data-diagram-chip
                                        className="inline-flex shrink-0 items-center rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0 text-[10px] font-semibold text-emerald-700"
                                      >
                                        New
                                      </span>
                                    )}
                                  </div>
                                  <div className={cn("ml-auto flex items-center gap-1 shrink-0", isEntity && "[&_svg]:text-[#92400e]")}>
                                  {isEntity && <span data-diagram-chip className="whitespace-nowrap text-[10.5px] font-medium text-[#92400e]">Data entity</span>}
                                  {editable && (
                                    <div className="flex items-center gap-0.5 shrink-0">
                                      <GripVertical className="w-3.5 h-3.5 text-slate-300" aria-hidden />
                                      {!isSelected && (
                                        <button
                                          type="button"
                                          data-testid={"sys-remove-node-" + obj.id}
                                          title={"Remove " + obj.name + " from diagram"}
                                          onPointerDown={(e) => e.stopPropagation()}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            if (obj.type === "data_object") {
                                              setOpenEntityId(obj.id);
                                              return;
                                            }
                                            openRemoveBoxDialog(obj);
                                          }}
                                          className="p-0.5 rounded text-slate-300 hover:text-red-500 hover:bg-red-50"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  )}

                                  </div>
                                </div>
                                {isEntity ? (
                                  <>
                                    {(isSelected || roleLabel || signIn.badges.get(role.id)) && (
                                    <div className="flex items-center gap-1.5 border-b border-[#ece5d9] bg-[#fffbeb] px-2.5 py-0.5 text-[10.5px] font-medium text-[#92400e]">
                                      {isSelected && <span className="font-semibold text-[#5b4ce6]">Selected</span>}
                                      {roleLabel && <span className="text-slate-500">{roleLabel}</span>}
                                      {ssoBadge(role.id)}
                                    </div>
                                    )}
                                    <EntityRows standalone />
                                  </>
                                ) : (
                                <div className={cn("mt-1.5 flex flex-wrap items-center gap-1.5", isStore && "relative pointer-events-auto")}>
                                  <span
                                    data-diagram-chip
                                    className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium"
                                    style={
                                      isRetiring
                                        ? {
                                            backgroundColor: "#fff7ed",
                                            borderColor: "#fed7aa",
                                            color: "#9a3412",
                                          }
                                        : {
                                            backgroundColor: acc.chipBg,
                                            borderColor: acc.chipBorder,
                                            color: acc.chipText,
                                          }
                                    }
                                  >
                                    {category}
                                    {lifecycle ? " · " + lifecycle : ""}
                                  </span>
                                  {isSelected && (
                                    <span data-diagram-chip className="whitespace-nowrap text-[10.5px] font-semibold text-[#5b4ce6]">
                                      Selected
                                    </span>
                                  )}
                                  {roleLabel && (
                                    <span data-diagram-chip className="whitespace-nowrap text-[10.5px] text-slate-500">
                                      {roleLabel}
                                    </span>
                                  )}
                                  {ssoBadge(role.id)}
                                </div>
                                )}
                                {role.interfaces && role.interfaces.length > 0 && (
                                  <div className="relative mt-2 pt-2 border-t border-slate-100 flex flex-wrap gap-1.5 pointer-events-auto" data-testid={"sys-interfaces-" + obj.id}>
                                    {role.interfaces.map((iface) => (
                                      <button
                                        key={iface.id}
                                        type="button"
                                        title={iface.name + " · " + iface.kind}
                                        data-testid={"sys-interface-" + iface.id}
                                        onPointerDown={(e) => e.stopPropagation()}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setOpenConnectionId(iface.id);
                                        }}
                                        className="max-w-full rounded text-left hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
                                      >
                                        <ConnectionTag name={iface.name} kind={iface.kind} />
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {role.entity_chips && role.entity_chips.length > 0 && (
                                  <div className="relative mt-3 flex flex-wrap gap-1.5 pointer-events-auto" data-testid={"sys-entity-chips-" + obj.id}>
                                    {role.entity_chips.map((chip) => (
                                      <button
                                        key={chip.id}
                                        type="button"
                                        title={chip.name}
                                        data-testid={"sys-entity-chip-" + chip.id}
                                        onPointerDown={(e) => e.stopPropagation()}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setOpenEntityId(chip.id);
                                        }}
                                        className="inline-flex max-w-full min-w-[88px] flex-col rounded-[5px] border border-[#d6b98c] bg-white text-left shadow-xs hover:border-amber-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
                                      >
                                        <EntityCardContent name={chip.name} />
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {renderBoxResizeHandles(obj.id, obj.name, false)}
                              </div>
                            );
                          })}

                          {editable && extraSearch && extraSearch.layerId === layer.id && (
                            <div
                              data-testid={extraSearch.kind === "connection" ? "sys-add-connection-inline" : "sys-add-entity-inline"}
                              className="relative z-30 rounded-xl border border-indigo-300 bg-white p-2.5 flex flex-col gap-2 shadow-xs mb-3"
                            >
                              <input
                                type="search"
                                autoFocus
                                role="combobox"
                                aria-expanded="true"
                                aria-label={extraSearch.kind === "connection" ? "Search connections" : "Search data entities"}
                                data-testid="sys-extra-search-input"
                                value={extraQuery}
                                onChange={(e) => {
                                  setExtraQuery(e.target.value);
                                  setExtraIndex(0);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowDown") {
                                    e.preventDefault();
                                    setExtraIndex((i) => Math.min(i + 1, Math.max(0, extraResults.length - 1)));
                                  } else if (e.key === "ArrowUp") {
                                    e.preventDefault();
                                    setExtraIndex((i) => Math.max(0, i - 1));
                                  } else if (e.key === "Enter") {
                                    e.preventDefault();
                                    const pick = extraResults[extraIndex] ?? extraResults[0];
                                    if (pick) chooseExtra(pick.id);
                                  } else if (e.key === "Escape") {
                                    setExtraSearch(null);
                                    setExtraQuery("");
                                  }
                                }}
                                placeholder={extraSearch.kind === "connection" ? "Search connections…" : "Search data entities…"}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-400"
                              />
                              <div
                                role="listbox"
                                data-testid="sys-extra-search-results"
                                className="max-h-48 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200"
                              >
                                {extraResults.length === 0 ? (
                                  <p className="px-3 py-3 text-center text-xs text-slate-400">
                                    {extraSearch.kind === "connection" ? "No matching connections in your map." : "No matching data entities in your map."}
                                  </p>
                                ) : (
                                  extraResults.slice(0, 12).map((item, idx) => (
                                    <button
                                      key={item.id}
                                      type="button"
                                      role="option"
                                      aria-selected={idx === extraIndex}
                                      data-testid={"sys-extra-option-" + item.id}
                                      onClick={() => chooseExtra(item.id)}
                                      className={cn(
                                        "w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition-colors",
                                        idx === extraIndex ? "bg-indigo-50 text-indigo-900" : "hover:bg-slate-50 text-slate-800"
                                      )}
                                    >
                                      <span className="min-w-0">
                                        <span className="block font-semibold truncate">{item.name}</span>
                                        <span className="block text-[11px] text-slate-500">{item.detail}</span>
                                      </span>
                                      {item.shown && <span className="text-[11px] text-slate-400 shrink-0">Already shown</span>}
                                    </button>
                                  ))
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setExtraSearch(null);
                                  setExtraQuery("");
                                }}
                                className="self-start px-1.5 py-0.5 text-[11px] text-slate-500 hover:text-slate-800"
                              >
                                Cancel
                              </button>
                            </div>
                          )}

                          {editable && addingRoleLayerId === layer.id && (
                            <div
                              data-testid="sys-add-role-inline"
                              className="relative z-30 rounded-xl border border-indigo-300 bg-white p-2.5 flex flex-col gap-2 shadow-xs"
                            >
                              <input
                                type="search"
                                autoFocus
                                role="combobox"
                                aria-expanded="true"
                                aria-label="Search systems in your map"
                                data-testid="sys-add-role-input"
                                value={newRoleName}
                                onChange={(e) => {
                                  setNewRoleName(e.target.value);
                                  setAddSearchIndex(0);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowDown") {
                                    e.preventDefault();
                                    setAddSearchIndex((i) => Math.min(i + 1, Math.max(0, pickableSystems.length - 1)));
                                  } else if (e.key === "ArrowUp") {
                                    e.preventDefault();
                                    setAddSearchIndex((i) => Math.max(0, i - 1));
                                  } else if (e.key === "Enter") {
                                    e.preventDefault();
                                    const pick = pickableSystems[addSearchIndex] ?? pickableSystems[0];
                                    if (pick) chooseSystemForLayer(layer.id, pick);
                                  } else if (e.key === "Escape") {
                                    setAddingRoleLayerId(null);
                                    setNewRoleName("");
                                  }
                                }}
                                placeholder="Search systems…"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-indigo-400"
                              />
                              <div
                                role="listbox"
                                data-testid="sys-add-role-results"
                                className="max-h-48 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200"
                              >
                                {pickableSystems.length === 0 ? (
                                  <p className="px-3 py-3 text-center text-xs text-slate-400">
                                    No matching systems found in your map.
                                  </p>
                                ) : (
                                  pickableSystems.slice(0, 12).map((sys, idx) => {
                                    const alreadyHere = visibleNodeIds.has(sys.id);
                                    const lifecycle = formatLifecycleLabel(sys);
                                    return (
                                      <button
                                        key={sys.id}
                                        type="button"
                                        role="option"
                                        aria-selected={idx === addSearchIndex}
                                        data-testid={"sys-add-role-option-" + sys.id}
                                        onClick={() => chooseSystemForLayer(layer.id, sys)}
                                        className={cn(
                                          "w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition-colors",
                                          idx === addSearchIndex ? "bg-indigo-50 text-indigo-900" : "hover:bg-slate-50 text-slate-800"
                                        )}
                                      >
                                        <span className="min-w-0">
                                          <span className="block font-semibold truncate">{sys.name}</span>
                                          <span className="block text-[11px] text-slate-500">
                                            {diagramKindLabel(sys)}
                                            {lifecycle ? " · " + lifecycle : ""}
                                            {alreadyHere ? " · Already on this diagram" : ""}
                                          </span>
                                        </span>
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingRoleLayerId(null);
                                  setNewRoleName("");
                                }}
                                className="self-start px-1.5 py-0.5 text-[11px] text-slate-500 hover:text-slate-800"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    </div>
                  );
                })}

                {editable && (
                  <button
                    type="button"
                    data-testid="sys-add-layer-bottom"
                    onClick={() => handleAddLayer("layer")}
                    className="w-full py-2.5 rounded-2xl border border-dashed border-indigo-200 text-xs font-semibold text-[#5b4ce6] hover:bg-indigo-50/70 transition-colors inline-flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add layer
                  </button>
                )}
              </div>

              {/* Shared layoutFlows SVG overlay */}
              {measuredFlows.length > 0 && canvasSize.w > 0 && canvasSize.h > 0 && (
                <svg
                  aria-hidden
                  width={canvasSize.w}
                  height={canvasSize.h}
                  className="pointer-events-none absolute inset-0 z-20 overflow-visible"
                >
                  <defs>
                    <marker
                      id="sys-arrow-slate"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6.5"
                      markerHeight="6.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 9 5 L 0 9 z" fill={FLOW_COLORS.normal} />
                    </marker>
                    <marker
                      id="sys-arrow-indigo"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6.5"
                      markerHeight="6.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 9 5 L 0 9 z" fill={FLOW_COLORS.pillar} />
                    </marker>
                  </defs>
                  {measuredFlows.map(({ flow, d, labelX, labelY, isPillar }) => {
                    const isHighlighted =
                      hoveredRoleId !== null &&
                      (flow.from_role_id === hoveredRoleId || flow.to_role_id === hoveredRoleId);
                    const isDimmed = hoveredRoleId !== null && !isHighlighted;
                    const stroke = isPillar ? FLOW_COLORS.pillar : FLOW_COLORS.normal;
                    const markerEnd = isPillar ? "url(#sys-arrow-indigo)" : "url(#sys-arrow-slate)";
                    const dashed = isPillar || flow.dashed;
                    const clickable = canChangeLinks && linkByFlowId.has(flow.id);
                    return (
                      <g
                        key={flow.id}
                        data-testid={"sys-edge-" + flow.id}
                        style={{ opacity: isDimmed ? 0.22 : 1, transition: "opacity 150ms" }}
                      >
                        <path
                          d={d}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={isHighlighted ? 2.2 : 1.5}
                          strokeDasharray={dashed ? "5 3" : undefined}
                          markerStart={flow.bidirectional ? markerEnd : undefined}
                          markerEnd={markerEnd}
                        />
                        {clickable && (
                          <path
                            d={d}
                            fill="none"
                            stroke="transparent"
                            strokeWidth={8}
                            strokeLinecap="butt"
                            style={{ pointerEvents: "stroke", cursor: "pointer" }}
                            data-testid={"sys-edge-hit-" + flow.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              (() => { const cid = linkByFlowId.get(flow.id)?.connectionId; if (cid) setOpenConnectionId(cid); else setEdgeFlowIds([flow.id]); })();
                            }}
                          >
                            <title>{(flow.label ?? "Connection") + " (click to see or remove relationship)"}</title>
                          </path>
                        )}
                        {flow.label && (
                          <g
                            data-testid={"sys-edge-label-" + flow.id}
                            style={clickable ? { pointerEvents: "all", cursor: "pointer" } : undefined}
                            onClick={
                              clickable
                                ? (e) => {
                                    e.stopPropagation();
                                    (() => { const cid = linkByFlowId.get(flow.id)?.connectionId; if (cid) setOpenConnectionId(cid); else setEdgeFlowIds([flow.id]); })();
                                  }
                                : undefined
                            }
                          >
                            {flow.connection_kind ? (
                              <ConnectionLineLabel label={flow.label} kind={connectionShapeKind(flow.connection_kind)} x={labelX} y={labelY} highlighted={isHighlighted} />
                            ) : (
                            <>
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
                              fontSize="9.5"
                              fontWeight="600"
                              fill={stroke}
                            >
                              {flow.label}
                            </text>
                            </>
                            )}
                            </g>
                        )}
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
          </div>
        </div>

        <div data-testid="system-diagram-legend" className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500", compact ? "px-3 pb-3" : "px-5 pb-3")}>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-[3px] border-2 border-[#5b4ce6] bg-white" />
            Selected system
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-[1.5px] border-slate-600" />
            Connection
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-[1.5px] border-dashed border-violet-600" />
            Sign-in
          </span>
          {showGaps && (<span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-[3px] border border-dashed border-amber-500 bg-amber-50" />
            Not mapped yet
          </span>)}
          <span className="inline-flex items-center gap-1.5"><ShapeLegendIcon shape="store" />Data store</span>
          <span className="inline-flex items-center gap-1.5"><ShapeLegendIcon shape="entity" />Data entity</span>
          <span className="inline-flex items-center gap-1.5"><ShapeLegendIcon shape="platform" />Integration platform</span>
          <span className="inline-flex items-center gap-1.5">
            <ConnectionLegendIcon />
            <ConnectionTypeIcon kind="Flow" size={12} />Flow
            <ConnectionTypeIcon kind="API" size={12} />API
            <ConnectionTypeIcon kind="Event" size={12} />Event
          </span>
        </div>

        {/* Branded footer */}
        <div
          data-testid="system-diagram-footer"
          className="flex items-center justify-between px-5 py-2.5 border-t border-slate-100 text-[11px] text-slate-400"
        >
          <span>{orgName ? orgName + " · Current state" : "Current state"}</span>
          <span className="font-semibold text-slate-500">BuboMap · Architecture</span>
        </div>
      </div>

      {/* Add role Step 3: Standard Add Relationship form pre-filled with the picked system */}
      {pendingRoleRel && (
        <RelationshipForm
          fromObject={selectedObject}
          fromRecords={result.nodes}
          initialTarget={pendingRoleRel.target}
          onClose={() => setPendingRoleRel(null)}
          onSuccess={() => {
            if (onSaveLayout) {
              const next = placeAddedRoleSystemInLayout(
                layoutRef.current,
                pendingRoleRel.layerId,
                pendingRoleRel.target.id,
                pendingRoleRel.roleName
              );
              onSaveLayout(next);
            }
            setPendingRoleRel(null);
            onRelationshipCreated();
          }}
        />
      )}

      {/* Remove box dialog: Hide from this diagram vs Remove relationship */}
      {removingBox && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30 px-4"
          onClick={() => {
            if (!removeBoxBusy) setRemovingBox(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={"Remove " + removingBox.name + " from this diagram"}
            data-testid="sys-remove-box-dialog"
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-slate-900">
              Remove {removingBox.name} from this diagram?
            </h3>
            <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">
              Choose whether to change only this diagram or remove {removingBox.name}&apos;s connections from your map.
            </p>

            <div className="mt-4 space-y-2.5">
              <label
                data-testid="sys-remove-option-hide"
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors",
                  removeBoxMode === "hide"
                    ? "border-[#5b4ce6] bg-indigo-50/40 ring-1 ring-[#5b4ce6]"
                    : "border-slate-200 hover:border-slate-300"
                )}
              >
                <input
                  type="radio"
                  name="sys-remove-mode"
                  checked={removeBoxMode === "hide"}
                  onChange={() => setRemoveBoxMode("hide")}
                  className="mt-0.5 accent-[#5b4ce6]"
                />
                <div>
                  <div className="text-xs font-semibold text-slate-900">Hide from this diagram</div>
                  <p className="mt-0.5 text-[11.5px] text-slate-500 leading-snug">
                    {removingBox.name} and its relationships stay in your map. Restore it anytime from Hidden systems.
                  </p>
                </div>
              </label>

              <label
                data-testid="sys-remove-option-rels"
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors",
                  removeBoxMode === "rels"
                    ? "border-[#5b4ce6] bg-indigo-50/40 ring-1 ring-[#5b4ce6]"
                    : "border-slate-200 hover:border-slate-300"
                )}
              >
                <input
                  type="radio"
                  name="sys-remove-mode"
                  checked={removeBoxMode === "rels"}
                  onChange={() => setRemoveBoxMode("rels")}
                  className="mt-0.5 accent-[#5b4ce6]"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold text-slate-900">Remove relationship</div>
                  <p className="mt-0.5 text-[11.5px] text-slate-500 leading-snug">
                    Tick the relationships to remove from your map. {removingBox.name} remains as a system record.
                  </p>
                  {removingBoxRelationships.length === 0 ? (
                    <p className="mt-2 text-[11px] text-slate-400">No direct diagram relationships to remove.</p>
                  ) : (
                    <div className="mt-2 space-y-1.5">
                      {removingBoxRelationships.map((rel) => {
                        const from = objectsById.get(rel.from_object_id)?.name ?? "Unknown";
                        const to = objectsById.get(rel.to_object_id)?.name ?? "Unknown";
                        const checked = selectedRelIdsToRemove.has(rel.id);
                        return (
                          <label
                            key={rel.id}
                            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-700 cursor-pointer"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              data-testid={"sys-remove-rel-checkbox-" + rel.id}
                              checked={checked}
                              onChange={(e) => {
                                setRemoveBoxMode("rels");
                                const next = new Set(selectedRelIdsToRemove);
                                if (e.target.checked) next.add(rel.id);
                                else next.delete(rel.id);
                                setSelectedRelIdsToRemove(next);
                              }}
                              className="accent-red-600"
                            />
                            <span className="truncate">
                              {from} → {to} · {rel.type.replaceAll("_", " ")}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </label>
            </div>

            {removeBoxError && <p className="mt-3 text-xs text-red-600">{removeBoxError}</p>}

            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                disabled={removeBoxBusy}
                onClick={() => setRemovingBox(null)}
                className="flex-1 rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="sys-remove-box-confirm"
                disabled={removeBoxBusy || (removeBoxMode === "rels" && selectedRelIdsToRemove.size === 0)}
                onClick={confirmRemoveBox}
                className={cn(
                  "flex-1 rounded-lg py-2 text-xs font-semibold text-white disabled:opacity-50",
                  removeBoxMode === "rels"
                    ? "bg-red-600 hover:bg-red-700"
                    : "bg-[#5b4ce6] hover:bg-[#4c3ed4]"
                )}
              >
                {removeBoxBusy
                  ? "Removing…"
                  : removeBoxMode === "hide"
                    ? "Hide from this diagram"
                    : selectedRelIdsToRemove.size > 1
                      ? `Remove ${selectedRelIdsToRemove.size} relationships`
                      : "Remove relationship"}
              </button>
            </div>
          </div>
        </div>
      )}


      {openConnectionId && (() => {
        const connObj = objectsById.get(openConnectionId);
        if (!connObj) return null;
        const conn = resolveConnection(connObj, relationships, objectsById);
        const from = conn?.fromIds.map((id) => objectsById.get(id)?.name).filter(Boolean).join(", ") || "Unknown";
        const to = conn?.toIds.map((id) => objectsById.get(id)?.name).filter(Boolean).join(", ") || "Unknown";
        const via = conn?.viaId ? objectsById.get(conn.viaId)?.name ?? conn.viaName : conn?.viaName;
        return (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/20 px-4" onClick={() => setOpenConnectionId(null)}>
            <div role="dialog" aria-label="Connection" data-testid="sys-connection-panel" className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-4 shadow-lg" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">{connObj.name}</h3>
                <button type="button" aria-label="Close" onClick={() => setOpenConnectionId(null)} className="text-xs text-slate-500 hover:text-slate-800">Close</button>
              </div>
              <p className="mt-2 text-xs text-slate-600">
                {connectionKindLabel(connObj.type)} · {from} → {to}{via ? " · via " + via : ""}
              </p>
              {editable && onSaveLayout && (
                <button
                  type="button"
                  data-testid="sys-connection-hide"
                  onClick={() => {
                    onSaveLayout(hideItemInLayout(layoutRef.current, "connection", connObj.id));
                    setOpenConnectionId(null);
                  }}
                  className="mt-3 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Hide from this diagram
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {openEntityId && (() => {
        const entity = objectsById.get(openEntityId);
        if (!entity) return null;
        return (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/20 px-4" onClick={() => setOpenEntityId(null)}>
            <div role="dialog" aria-label="Data entity" data-testid="sys-entity-panel" className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-4 shadow-lg" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">{entity.name}</h3>
                <button type="button" aria-label="Close" onClick={() => setOpenEntityId(null)} className="text-xs text-slate-500 hover:text-slate-800">Close</button>
              </div>
              <p className="mt-2 text-xs text-slate-600">Data entity</p>
              {editable && onSaveLayout && (
                <button
                  type="button"
                  data-testid="sys-entity-hide"
                  onClick={() => {
                    onSaveLayout(hideItemInLayout(layoutRef.current, "entity", entity.id));
                    setOpenEntityId(null);
                  }}
                  className="mt-3 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Hide from this diagram
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Hidden systems restore dialog */}
      {showHiddenDialog && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30 px-4"
          onClick={() => setShowHiddenDialog(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Hidden systems"
            data-testid="sys-hidden-systems-dialog"
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Hidden systems ({hiddenCount})
              </h3>
              <button
                type="button"
                onClick={() => setShowHiddenDialog(false)}
                className="text-xs text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              These systems are still in your map and hidden only on this diagram.
            </p>
            <ul className="mt-3 space-y-2">
              {hiddenExtras.map((item) => (
                <li
                  key={item.kind + item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 truncate">{item.name}</div>
                    <div className="text-[11px] text-slate-500">{item.detail}</div>
                  </div>
                  <button
                    type="button"
                    data-testid={"sys-restore-node-" + item.id}
                    onClick={() => {
                      if (onSaveLayout) onSaveLayout(restoreItemInLayout(layoutRef.current, item.kind, item.id));
                      if (hiddenCount <= 1) setShowHiddenDialog(false);
                    }}
                    className="shrink-0 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-[#5b4ce6] hover:bg-indigo-100"
                  >
                    Restore
                  </button>
                </li>
              ))}
              {hiddenNodes.map((node) => (
                <li
                  key={node.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 truncate">{node.name}</div>
                    <div className="text-[11px] text-slate-500">{uiTypeLabel(node.type, true)}</div>
                  </div>
                  <button
                    type="button"
                    data-testid={"sys-restore-node-" + node.id}
                    onClick={() => {
                      if (onSaveLayout) {
                        onSaveLayout(restoreHiddenSystemInLayout(layoutRef.current, node.id));
                      }
                      if (hiddenNodes.length <= 1) setShowHiddenDialog(false);
                    }}
                    className="shrink-0 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-[#5b4ce6] hover:bg-indigo-100"
                  >
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Multi-relationship edge dialog */}
      {edgeFlowIds && edgeLinks.length > 0 && edgeRelationshipCount !== 1 && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/20 px-4"
          onClick={() => setEdgeFlowIds(null)}
        >
          <div
            role="dialog"
            aria-label="Relationship"
            data-testid="sys-edge-panel"
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-4 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Relationship</h3>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setEdgeFlowIds(null)}
                className="text-xs text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <ul className="mt-3 space-y-2">
              {edgeLinks.flatMap((link) =>
                link.relationshipIds.map((relId) => {
                  const text = relationshipText(link, relId);
                  return (
                    <li
                      key={relId}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-xs text-slate-700"
                    >
                      <span className="min-w-0 truncate">{text}</span>
                      {onRemoveRelationship && (
                        <button
                          type="button"
                          data-testid={"sys-edge-remove-" + relId}
                          onClick={() => setConfirmRemove({ id: relId, text })}
                          className="shrink-0 font-semibold text-red-600 hover:text-red-700"
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  );
                })
              )}
            </ul>
            {removeError && <p className="mt-2 text-xs text-red-600">{removeError}</p>}
          </div>
        </div>
      )}

      {confirmRemove && onRemoveRelationship && (
        <ConfirmDeleteDialog
          title="Remove relationship"
          message={"Remove this relationship? " + confirmRemove.text}
          confirmLabel="Remove"
          isPending={removing}
          onCancel={() => {
            setConfirmRemove(null);
            setEdgeFlowIds(null);
          }}
          onConfirm={async () => {
            setRemoving(true);
            setRemoveError(null);
            try {
              await onRemoveRelationship(confirmRemove.id);
              setConfirmRemove(null);
              setEdgeFlowIds(null);
            } catch (err) {
              setRemoveError(err instanceof Error ? err.message : "Could not remove");
              setConfirmRemove(null);
            } finally {
              setRemoving(false);
            }
          }}
        />
      )}

      {/* Clicking any system box opens the standard Add Relationship form with that system as the source. */}
      {linkingFromObj && (
        <RelationshipForm
          fromObject={linkingFromObj}
          onClose={() => setLinkingFromId(null)}
          onSuccess={() => {
            setLinkingFromId(null);
            onRelationshipCreated();
          }}
        />
      )}

      {/* Standard Add Relationship modal triggered by + Link on a gap card */}
      {linkingGap && linkingSourceObj && (
        <RelationshipForm
          fromObject={linkingSourceObj}
          initialTargetType={linkingGap.target_type}
          initialRelType={linkingGap.rel_type}
          onClose={() => setLinkingGap(null)}
          onSuccess={() => {
            setLinkingGap(null);
            onRelationshipCreated();
          }}
        />
      )}
    </div>
  );
}
