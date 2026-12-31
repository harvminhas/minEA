"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Download,
  Loader2,
  Plus,
  Save,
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
import { downloadPatternPng } from "@/lib/reference-architectures/export-png";
import {
  collapseSharedSignIn,
  formatLifecycleLabel,
  type SystemDiagramDepth,
  type SystemDiagramFlowLink,
  type SystemDiagramResult,
} from "@/lib/reference-architectures/system-diagram";
import type { RefArchFlow, RefArchRoleGap } from "@/lib/reference-architectures/types";

/** Minimum card width that keeps every word and every chip on one line. */
function minimumCardWidth(card: HTMLElement, scale: number): number {
  let widest = 0;
  const cs = getComputedStyle(card);
  const padding =
    parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) +
    parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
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
      if (link && getComputedStyle(gapRow!).display === "flex" && node.parentElement?.parentElement === card.firstElementChild) {
        width += link.getBoundingClientRect().width / scale + 8;
      }
      widest = Math.max(widest, width);
    }
  }
  return Math.ceil(widest + padding + 2);
}

interface Props {
  result: SystemDiagramResult;
  depth: SystemDiagramDepth;
  orgName?: string | null;
  objectsById: ReadonlyMap<string, MinEAObject>;
  canCreate: boolean;
  canEdit: boolean;
  freeCapReached: boolean;
  saving: boolean;
  onChangeSystem: () => void;
  onChangeDepth: (depth: SystemDiagramDepth) => void;
  onSaveSnapshot: () => void;
  onRelationshipCreated: () => void;
  /** Remove one map relationship (existing relationshipsApi.delete). Omit on read-only views. */
  onRemoveRelationship?: (relationshipId: string) => Promise<void>;
  relationships?: readonly Relationship[];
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

export function SystemDiagramPreview({
  result,
  depth,
  orgName,
  objectsById,
  canCreate,
  canEdit,
  freeCapReached,
  saving,
  onChangeSystem,
  onChangeDepth,
  onSaveSnapshot,
  onRelationshipCreated,
  onRemoveRelationship,
  relationships = [],
  compact = false,
  fullViewHref,
}: Props) {
  const { spec, selectedObject, summary } = result;
  const [exporting, setExporting] = useState(false);
  const [hoveredRoleId, setHoveredRoleId] = useState<string | null>(null);
  const [linkingGap, setLinkingGap] = useState<RefArchRoleGap | null>(null);
  /** A clicked system box: the standard Add Relationship form opens with it as the source. */
  const [linkingFromId, setLinkingFromId] = useState<string | null>(null);
  /** An edge (or SSO badge) click: the map relationships that edge stands for. */
  const [edgeFlowIds, setEdgeFlowIds] = useState<string[] | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<{ id: string; text: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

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

  const canvasRef = useRef<HTMLDivElement>(null);
  const roleRefs = useRef<Map<string, HTMLDivElement>>(new Map());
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

  const pillars = useMemo(
    () => spec.layers.filter((l) => l.kind === "pillar"),
    [spec.layers]
  );
  const hLayers = useMemo(
    () => spec.layers.filter((l) => l.kind !== "pillar"),
    [spec.layers]
  );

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
    // getBoundingClientRect includes CSS transforms; routing uses the unscaled layout coordinates.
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
      rectMap.set(roleId, { ...box(r), isPillar: pillarRoleIds.has(roleId) });
    }

    const avoidZones: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const el of layerHeadingRefs.current.values()) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        avoidZones.push(box(r));
      }
    }
    for (const el of layerBadgeRefs.current.values()) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        avoidZones.push(box(r));
      }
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
        labelWidth: flow.label ? Math.max(44, flow.label.length * 6.6 + 16) : 12,
      })),
      {
        obstacles: [...rectMap.values()],
        avoid: avoidZones,
      }
    );

    const next: MeasuredFlow[] = drawable.map((flow, i) => {
      const a = rectMap.get(flow.from_role_id)!;
      const b = rectMap.get(flow.to_role_id)!;
      const routed = laidOut[i]!;
      return {
        flow,
        d: routed.d,
        labelX: routed.labelX,
        labelY: routed.labelY,
        isPillar: a.isPillar || b.isPillar,
      };
    });
    setMeasuredFlows(next);
  }, [visibleFlows, pillarRoleIds]);

  useLayoutEffect(() => {
    recomputeFlows();
    const container = canvasRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => recomputeFlows());
    ro.observe(container);
    const t = window.setTimeout(recomputeFlows, 60);
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, [recomputeFlows, spec.layers]);

  const handleExportPng = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await downloadPatternPng({
        name: selectedObject.name + " architecture",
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

  const linkingSourceObj = linkingGap ? objectsById.get(linkingGap.for_object_id) ?? null : null;
  const linkingFromObj = linkingFromId ? objectsById.get(linkingFromId) ?? null : null;
  const canChangeLinks = canEdit && Boolean(onRemoveRelationship);

  const boxClickProps = (obj: MinEAObject) =>
    canEdit
      ? {
          role: "button" as const,
          tabIndex: 0,
          title: "Add a relationship from " + obj.name,
          onClick: () => setLinkingFromId(obj.id),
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

  // One relationship on the edge: go straight to the standard "Remove relationship" confirmation.
  // Several (merged parallel links, or one SSO badge): list them, each with the same Remove.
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
  }, [compact, spec, objectsById, pGap, colGap, canEdit]);

  useLayoutEffect(() => {
    recomputeFlows();
  }, [fit.width, fit.scale, recomputeFlows]);

  const fitted = fit.width !== null;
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

  return (
    <div className="w-full min-w-0 space-y-3" data-testid="system-diagram-preview">
      {compact && (
        <div className="flex flex-wrap items-center justify-between gap-2" data-testid="system-compact-toolbar">
          {depthToggle}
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
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-emerald-50 text-emerald-700 border-emerald-200">
              Current state
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500" data-testid="system-diagram-summary">
            {summary.itemCount} {summary.itemCount === 1 ? "item" : "items"} drawn from your map ·{" "}
            {summary.connectionCount}{" "}
            {summary.connectionCount === 1 ? "connection" : "connections"}
            {summary.gapCount > 0
              ? " · " + summary.gapCount + " missing " + (summary.gapCount === 1 ? "link" : "links")
              : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="system-export-png-btn"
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
          {canCreate && (
            <button
              type="button"
              data-testid="system-save-blueprint-btn"
              onClick={onSaveSnapshot}
              disabled={saving || freeCapReached}
              title={freeCapReached ? "Free plan includes 1 reference architecture" : "Save a read-only copy under Reference architectures"}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#5b4ce6] hover:bg-[#4c3ed4] text-white text-xs font-semibold shadow-xs disabled:opacity-60 transition-colors"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {saving ? "Saving…" : "Save a copy"}
            </button>
          )}
        </div>
      </div>

      )}

      {/* Scope & legend toolbar */}
      {!compact && (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            data-testid="system-change-btn"
            onClick={onChangeSystem}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Change system
          </button>

          {depthToggle}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500">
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
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-[3px] border border-dashed border-amber-500 bg-amber-50" />
            Not mapped yet
          </span>
        </div>
      </div>

      )}

      {/* Layered diagram card */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        {!compact && (
        <div className="px-5 pt-4 pb-2 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {selectedObject.name} architecture
            </h2>
            <p className="text-[11px] text-slate-500">
              Live · redrawn from your map
            </p>
          </div>
        </div>
        )}

        <div className={compact ? "p-3" : "px-5 pb-5 pt-2"}>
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
              return (
                <div
                  key={pillar.id}
                  data-testid={"sys-layer-" + pillar.id}
                  className={cn("relative shrink-0 rounded-xl border p-3 flex flex-col gap-2.5", compact ? "w-[180px]" : "w-[205px]")}
                  style={{
                    backgroundColor: PILLAR_SURFACE.fill,
                    borderColor: PILLAR_SURFACE.border,
                    borderTopWidth: PILLAR_SURFACE.topBar,
                    borderTopColor: PILLAR_ACCENT.accent,
                  }}
                >
                  <div>
                    <div
                      className="text-[9.5px] font-bold uppercase tracking-wider"
                      style={{ color: PILLAR_SURFACE.eyebrow }}
                    >
                      Cross-cutting
                    </div>
                    <div
                      className="text-sm font-bold leading-snug mt-0.5"
                      style={{ color: PILLAR_SURFACE.title }}
                    >
                      {pillar.name}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {linkedCount} linked{missingCount > 0 ? " · " + missingCount + " missing" : ""}
                    </div>
                  </div>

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
                      return (
                        <div
                          key={role.id}
                          ref={(el) => {
                            if (el) roleRefs.current.set(role.id, el);
                            else roleRefs.current.delete(role.id);
                          }}
                          data-testid={"sys-node-" + obj.id}
                          onMouseEnter={() => setHoveredRoleId(role.id)}
                          onMouseLeave={() => setHoveredRoleId(null)}
                          {...boxClickProps(obj)}
                          className={cn(
                            "relative z-10 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-xs",
                            canEdit && "cursor-pointer hover:border-indigo-300"
                          )}
                          style={{
                            borderTopWidth: LAYER_SURFACE.roleTopBar,
                            borderTopColor: PILLAR_ACCENT.accent,
                          }}
                        >
                          <div className="text-[13px] font-semibold text-slate-900 leading-snug">
                            {obj.name}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span
                              data-diagram-chip
                              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium"
                              style={{
                                backgroundColor: PILLAR_ACCENT.chipBg,
                                borderColor: PILLAR_ACCENT.chipBorder,
                                color: PILLAR_ACCENT.chipText,
                              }}
                            >
                              {uiTypeLabel(obj.type, true)}
                              {lifecycle ? " · " + lifecycle : ""}
                            </span>
                            {ssoBadge(role.id)}
                          </div>
                        </div>
                      );
                    })}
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
                return (
                  <div
                    key={layer.id}
                    data-testid={"sys-layer-" + layer.id}
                    className="relative rounded-2xl border pl-4 pr-3.5 py-3 space-y-3"
                    style={{
                      backgroundColor: LAYER_SURFACE.fill,
                      borderColor: LAYER_SURFACE.border,
                    }}
                  >
                    <span
                      aria-hidden
                      className="pointer-events-none absolute left-0 top-0 bottom-0 rounded-l-2xl"
                      style={{ width: LAYER_SURFACE.stripe, backgroundColor: acc.accent }}
                    />
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        ref={(el) => {
                          if (el) layerBadgeRefs.current.set(layer.id, el);
                          else layerBadgeRefs.current.delete(layer.id);
                        }}
                        className="inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider"
                        style={{ backgroundColor: acc.badgeBg, color: acc.badgeText }}
                      >
                        Layer {idx + 1}
                      </span>
                      <div
                        ref={(el) => {
                          if (el) layerHeadingRefs.current.set(layer.id, el);
                          else layerHeadingRefs.current.delete(layer.id);
                        }}
                        className="text-[11px] font-semibold text-slate-700"
                      >
                        {layer.name}
                        <span className="font-normal text-slate-500">
                          {" "}
                          · {linkedCount} linked
                          {missingCount > 0 ? " · " + missingCount + " missing" : ""}
                        </span>
                      </div>
                    </div>

                    <div
                      data-diagram-grid className="grid"
                      style={{
                        gridTemplateColumns: "repeat(" + Math.max(1, layer.roles.length) + ", minmax(0, 1fr))",
                        gap: (layer.roles.length >= 4 ? Math.min(colGap, 68) : colGap) + "px",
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
                        const lifecycle = formatLifecycleLabel(obj);
                        const isRetiring = lifecycle === "Retiring";
                        const category =
                          typeof obj.properties?.category === "string" && obj.properties.category.trim()
                            ? obj.properties.category.trim()
                            : uiTypeLabel(obj.type, true);

                        return (
                          <div
                            key={role.id}
                            ref={(el) => {
                              if (el) roleRefs.current.set(role.id, el);
                              else roleRefs.current.delete(role.id);
                            }}
                            data-testid={"sys-node-" + obj.id}
                            data-selected={isSelected ? "true" : undefined}
                            onMouseEnter={() => setHoveredRoleId(role.id)}
                            onMouseLeave={() => setHoveredRoleId(null)}
                            {...boxClickProps(obj)}
                            className={cn(
                              "relative z-10 rounded-xl border bg-white px-3 py-2.5 shadow-xs transition-shadow",
                              canEdit && "cursor-pointer hover:border-indigo-300",
                              isSelected
                                ? "border-[#5b4ce6] ring-2 ring-[#5b4ce6]/25"
                                : "border-slate-200"
                            )}
                            style={{
                              borderTopWidth: LAYER_SURFACE.roleTopBar,
                              borderTopColor: isSelected ? "#5b4ce6" : acc.accent,
                            }}
                          >
                            <div className="text-[13px] font-semibold text-slate-900 leading-snug break-normal">
                              {obj.name}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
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
                              {ssoBadge(role.id)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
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
                    orient="auto"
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
                    orient="auto"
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
                        markerEnd={markerEnd}
                      />
                      {canChangeLinks && linkByFlowId.has(flow.id) && (
                        <path
                          d={d}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={14}
                          style={{ pointerEvents: "stroke", cursor: "pointer" }}
                          data-testid={"sys-edge-hit-" + flow.id}
                          onClick={() => setEdgeFlowIds([flow.id])}
                        >
                          <title>{(flow.label ?? "Connection") + " (click to remove this relationship)"}</title>
                        </path>
                      )}
                      {flow.label && (
                        <g>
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

        {compact && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-3 text-[11px] text-slate-500">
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
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-[3px] border border-dashed border-amber-500 bg-amber-50" />
              Not mapped yet
            </span>
          </div>
        )}

        {/* Branded footer */}
        <div
          data-testid="system-diagram-footer"
          className="flex items-center justify-between px-5 py-2.5 border-t border-slate-100 text-[11px] text-slate-400"
        >
          <span>{orgName ? orgName + " · Current state" : "Current state"}</span>
          <span className="font-semibold text-slate-500">BuboMap · Architecture</span>
        </div>
      </div>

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
                    <li key={relId} className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 px-3 py-2">
                      <span className="text-xs text-slate-700">{text}</span>
                      {canChangeLinks && (
                        <button
                          type="button"
                          data-testid={"sys-edge-remove-" + relId}
                          aria-label="Remove relationship"
                          onClick={() => setConfirmRemove({ id: relId, text })}
                          className="text-xs font-semibold text-red-600 hover:text-red-700"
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
