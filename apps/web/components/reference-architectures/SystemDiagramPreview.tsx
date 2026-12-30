"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Download,
  Loader2,
  Plus,
  Save,
} from "lucide-react";
import type { MinEAObject } from "@minea/types";
import { RelationshipForm } from "@/components/objects/RelationshipForm";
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
  formatLifecycleLabel,
  type SystemDiagramDepth,
  type SystemDiagramResult,
} from "@/lib/reference-architectures/system-diagram";
import type { RefArchFlow, RefArchRoleGap } from "@/lib/reference-architectures/types";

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
}: Props) {
  const { spec, selectedObject, summary } = result;
  const [exporting, setExporting] = useState(false);
  const [hoveredRoleId, setHoveredRoleId] = useState<string | null>(null);
  const [linkingGap, setLinkingGap] = useState<RefArchRoleGap | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const roleRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const layerHeadingRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const layerBadgeRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const [measuredFlows, setMeasuredFlows] = useState<MeasuredFlow[]>([]);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });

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
    setCanvasSize({ w: cRect.width, h: cRect.height });

    if (spec.flows.length === 0) {
      setMeasuredFlows([]);
      return;
    }

    const rectMap = new Map<string, FlowRect>();
    for (const [roleId, el] of roleRefs.current.entries()) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      rectMap.set(roleId, {
        x: r.left - cRect.left,
        y: r.top - cRect.top,
        w: r.width,
        h: r.height,
        isPillar: pillarRoleIds.has(roleId),
      });
    }

    const avoidZones: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const el of layerHeadingRefs.current.values()) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        avoidZones.push({
          x: r.left - cRect.left,
          y: r.top - cRect.top,
          w: r.width,
          h: r.height,
        });
      }
    }
    for (const el of layerBadgeRefs.current.values()) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        avoidZones.push({
          x: r.left - cRect.left,
          y: r.top - cRect.top,
          w: r.width,
          h: r.height,
        });
      }
    }

    const drawable = spec.flows.filter(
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
  }, [spec.flows, pillarRoleIds]);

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

  const pGap = pillarGap(spec.flows, pillarRoleIds, true);
  const colGap = roleColumnGap(spec.flows, layerOfRole, true);

  return (
    <div className="w-full space-y-3" data-testid="system-diagram-preview">
      {/* Header row */}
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
              title={freeCapReached ? "Free plan includes 1 blueprint" : "Save a snapshot under Blueprints"}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#5b4ce6] hover:bg-[#4c3ed4] text-white text-xs font-semibold shadow-xs disabled:opacity-60 transition-colors"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {saving ? "Saving…" : "Save as blueprint"}
            </button>
          )}
        </div>
      </div>

      {/* Scope & legend toolbar */}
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

      {/* Layered diagram card */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="px-5 pt-4 pb-2 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {selectedObject.name} architecture
            </h2>
            <p className="text-[11px] text-slate-500">
              Preview · Not saved yet
            </p>
          </div>
        </div>

        <div className="overflow-x-auto px-5 pb-5 pt-2">
          <div
            ref={canvasRef}
            className="relative flex items-stretch min-w-[880px]"
            style={{ gap: pGap + "px" }}
          >
            {/* Cross-cutting left pillar (Identity & security) */}
            {pillars.map((pillar) => {
              const linkedCount = pillar.roles.filter((r) => !r.gap && r.object_ids.length > 0).length;
              const missingCount = pillar.roles.length - linkedCount;
              return (
                <div
                  key={pillar.id}
                  data-testid={"sys-layer-" + pillar.id}
                  className="relative shrink-0 w-[205px] rounded-xl border p-3 flex flex-col gap-2.5"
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
                          className="relative z-10 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-xs"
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
                              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium"
                              style={{
                                backgroundColor: PILLAR_ACCENT.chipBg,
                                borderColor: PILLAR_ACCENT.chipBorder,
                                color: PILLAR_ACCENT.chipText,
                              }}
                            >
                              {uiTypeLabel(obj.type, true)}
                              {lifecycle ? " · " + lifecycle : ""}
                            </span>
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
                      className="grid"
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
                            className={cn(
                              "relative z-10 rounded-xl border bg-white px-3 py-2.5 shadow-xs transition-shadow",
                              isSelected
                                ? "border-[#5b4ce6] ring-2 ring-[#5b4ce6]/25"
                                : "border-slate-200"
                            )}
                            style={{
                              borderTopWidth: LAYER_SURFACE.roleTopBar,
                              borderTopColor: isSelected ? "#5b4ce6" : acc.accent,
                            }}
                          >
                            <div className="text-[13px] font-semibold text-slate-900 leading-snug break-words">
                              {obj.name}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <span
                                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium"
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
                                <span className="text-[10.5px] font-semibold text-[#5b4ce6]">
                                  Selected
                                </span>
                              )}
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

        {/* Branded footer */}
        <div
          data-testid="system-diagram-footer"
          className="flex items-center justify-between px-5 py-2.5 border-t border-slate-100 text-[11px] text-slate-400"
        >
          <span>{orgName ? orgName + " · Current state" : "Current state"}</span>
          <span className="font-semibold text-slate-500">BuboMap · Blueprints</span>
        </div>
      </div>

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
