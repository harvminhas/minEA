"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useQueries } from "@tanstack/react-query";
import { objectsApi } from "@/lib/api-client";
import { useTenancy } from "@/lib/tenancy";
import { otherRelationshipObjectId } from "@/lib/relationship-display";
import {
  Handle,
  MarkerType,
  Position,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "reactflow";
import {
  Box,
  Database,
  Layers,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { DiagramSavingBar } from "@/components/shared/DiagramSavingBar";
import { DiagramFlowNode, DiagramLinkedObjectNode } from "@/components/shared/DiagramNodes";
import { EntityFlowCanvas, type NodeLayout } from "@/components/shared/EntityFlowCanvas";
import { diagramTypeLabel, flowDiagramNodeMeta } from "@/lib/diagram-node-styles";
import { APPLICATION_LAYER_COLOR } from "@/lib/component-utils";
import {
  extractSystemDiagramFlows,
  extractSystemDiagramLinks,
  mergeSystemDiagramLinks,
  mergedSystemDiagramEdgeLabel,
  systemDiagramFlowNodeId,
  systemDiagramNodeId,
  systemDiagramPeerNodeId,
  type MergedSystemDiagramLink,
  type SystemDiagramFlowLink,
} from "@/lib/system-relationship-utils";
import { flowUsesDashedConnector } from "@/lib/flow-utils";
import { OBJECT_TYPE_LABELS, type ApplicationProperties, type FlowMechanism, type MinEAObject, type ObjectType, type Relationship } from "@minea/types";
import { cn } from "@/lib/utils";
import {
  bottomGridPositions,
  COMPACT_GROUP_CAP,
  estimateNodeSize,
  GRID_THRESHOLD,
  gridPositions,
  isLegacyColumnLayout,
  nodeRect,
  polylineLabelPoint,
  routeTopEntry,
  type LayoutPoint,
  type Rect,
} from "@/lib/system-diagram-layout";
import { LANE_EDGE_TYPES, type LaneEdgeData } from "@/components/shared/LaneEdge";
import { expandSystemGraph, mapNeighbors, nodeObjectId, objectOpenHref, PER_NODE_CAP, expansionFitKey, initialExpanded, savableLayout, savedPositions, type MapNodeExtras } from "@/lib/map-expand";
import { uiTypeLabel } from "@/lib/ui-type-labels";

export type { NodeLayout };

function withEdgeLabel(
  label: string,
  compact?: boolean
): Pick<Edge, "label" | "labelStyle" | "labelBgStyle" | "labelBgPadding" | "labelBgBorderRadius"> {
  const maxLen = compact ? 10 : 56;
  return {
    label: compact && label.length > maxLen ? `${label.slice(0, maxLen - 1)}…` : label,
    labelStyle: { fill: "#64748b", fontSize: compact ? 7 : 10, fontWeight: 500 },
    labelBgStyle: { fill: "#f8fafc", fillOpacity: 0.92 },
    labelBgPadding: compact ? ([2, 1] as [number, number]) : ([4, 2] as [number, number]),
    labelBgBorderRadius: compact ? 2 : 4,
  };
}

function flowEdgeStyle(mechanism?: FlowMechanism, compact?: boolean) {
  return {
    stroke: "#64748b",
    strokeWidth: compact ? 1 : 1.5,
    ...(flowUsesDashedConnector(mechanism) ? { strokeDasharray: "6 4" } : {}),
  };
}

function SystemCenterNode({
  data,
  compact,
}: {
  data: { system: MinEAObject; subtitle: string; accentColor: string };
  compact?: boolean;
}) {
  const ai = data.system.type === "agent" || data.system.type === "ai_model";
  const CenterIcon = ai ? Sparkles : data.system.type === "data_object" ? Database : Layers;
  const centerIconClass =
    ai ? "text-violet-700 bg-violet-100" : data.system.type === "data_object" ? "text-violet-600 bg-violet-50" : "text-indigo-600 bg-indigo-50";

  if (compact) {
    return (
      <div
        className="bg-white border-2 rounded-md overflow-hidden min-w-[72px] max-w-[88px]"
        style={{ borderColor: data.accentColor }}
      >
        <Handle type="source" position={Position.Right} id="right" className="!opacity-0 !w-1 !h-1" />
        <Handle type="source" position={Position.Left} id="left" className="!opacity-0 !w-1 !h-1" />
        <Handle type="source" position={Position.Bottom} id="bottom" className="!opacity-0 !w-1 !h-1" />
        <Handle type="target" position={Position.Top} id="top" className="!opacity-0 !w-1 !h-1" />
        <Handle type="target" position={Position.Left} id="left-in" className="!opacity-0 !w-1 !h-1" />
        <div className="h-1" style={{ backgroundColor: data.accentColor }} />
        <p className="text-[8px] font-bold text-gray-900 px-1 py-1 truncate text-center">{data.system.name}</p>
      </div>
    );
  }

  return (
    <div
      className="bg-white rounded-xl shadow-xl border-2 overflow-hidden w-[220px]"
      style={{ borderColor: data.accentColor }}
    >
      <Handle type="source" position={Position.Right} id="right" style={{ background: data.accentColor }} />
      <Handle type="source" position={Position.Left} id="left" style={{ background: data.accentColor }} />
      <Handle type="source" position={Position.Bottom} id="bottom" style={{ background: data.accentColor }} />
      <Handle type="target" position={Position.Top} id="top" style={{ background: data.accentColor }} />
      <Handle type="target" position={Position.Left} id="left-in" style={{ background: data.accentColor }} />
      <div className="h-1" style={{ backgroundColor: data.accentColor }} />
      <div className="px-4 py-3 space-y-2">
        <div className="flex items-center gap-2">
          <div className={cn("h-6 w-6 rounded flex items-center justify-center flex-shrink-0", centerIconClass)}>
            <CenterIcon size={12} />
          </div>
          <p className="text-sm font-bold text-gray-900 truncate">{data.system.name}</p>
        </div>
        {data.subtitle && <p className="text-[10px] text-gray-400 truncate">{data.subtitle}</p>}
      </div>
    </div>
  );
}

/** "+N" (links still off the map) or "−" (expanded) on a node, and a dashed look for revealed nodes. */
function NodeExtras({ data, compact, children }: { data: MapNodeExtras; compact?: boolean; children: React.ReactNode }) {
  const badge = data.badge;
  return (
    <div
      className={cn(
        "relative rounded-lg",
        data.revealed && "[&>div]:!border-dashed [&>div]:!border-indigo-300",
        data.selected && "ring-4 ring-indigo-500/20"
      )}
      data-revealed={data.revealed ? "true" : undefined}
    >
      {children}
      {(data.expanded || (badge ?? 0) > 0) && (
        <span
          data-testid="map-badge"
          data-export-ignore
          className={cn(
            "pointer-events-none absolute rounded-full border-2 border-white font-semibold leading-none",
            compact ? "-right-1.5 -top-1.5 px-1 py-[1px] text-[6px]" : "-right-2.5 -top-2.5 px-1.5 py-[3px] text-[10.5px]",
            data.expanded ? "bg-white text-indigo-600 !border-indigo-500" : "bg-indigo-600 text-white"
          )}
        >
          {data.expanded ? "−" : `+${badge}`}
        </span>
      )}
    </div>
  );
}

function FlowLinkedNode({
  data,
  compact,
}: {
  data: { flow: MinEAObject } & MapNodeExtras;
  compact?: boolean;
}) {
  return (
    <NodeExtras data={data} compact={compact}>
      <DiagramFlowNode meta={flowDiagramNodeMeta(data.flow)} compact={compact} targetHandles={["left", "top"]} />
    </NodeExtras>
  );
}

function MoreNode({ data, compact }: { data: { count: number }; compact?: boolean }) {
  return (
    <div
      className={cn(
        "rounded-lg border border-dashed border-indigo-300 bg-indigo-50 font-medium text-indigo-700 whitespace-nowrap",
        compact ? "px-1.5 py-1 text-[8px]" : "px-3 py-1.5 text-xs"
      )}
      data-testid="map-more"
    >
      <Handle type="target" position={Position.Left} id="left" className="!opacity-0 !w-1 !h-1" />
      <Handle type="target" position={Position.Top} id="top" className="!opacity-0 !w-1 !h-1" />
      +{data.count} more
    </div>
  );
}

function LinkedObjectNode({
  data,
  compact,
}: {
  data: { link: MergedSystemDiagramLink } & MapNodeExtras;
  compact?: boolean;
}) {
  return (
    <NodeExtras data={data} compact={compact}>
      <DiagramLinkedObjectNode
        name={data.link.name}
        objectType={data.link.objectType}
        compact={compact}
        handleColor={APPLICATION_LAYER_COLOR}
        roleLabel={data.link.objectType === "data_object" ? "Business Object" : undefined}
        targetHandles={["left", "top"]}
        sourceHandles={["right", "top", "bottom"]}
      />
    </NodeExtras>
  );
}

const SystemCenterNodeFull = memo((props: NodeProps) => <SystemCenterNode data={props.data} />);
SystemCenterNodeFull.displayName = "SystemCenterNodeFull";
const SystemCenterNodeCompact = memo((props: NodeProps) => (
  <SystemCenterNode data={props.data} compact />
));
SystemCenterNodeCompact.displayName = "SystemCenterNodeCompact";
const LinkedObjectNodeFull = memo((props: NodeProps) => <LinkedObjectNode data={props.data} />);
LinkedObjectNodeFull.displayName = "LinkedObjectNodeFull";
const LinkedObjectNodeCompact = memo((props: NodeProps) => (
  <LinkedObjectNode data={props.data} compact />
));
LinkedObjectNodeCompact.displayName = "LinkedObjectNodeCompact";
const FlowLinkedNodeFull = memo((props: NodeProps) => <FlowLinkedNode data={props.data} />);
FlowLinkedNodeFull.displayName = "FlowLinkedNodeFull";
const FlowLinkedNodeCompact = memo((props: NodeProps) => (
  <FlowLinkedNode data={props.data} compact />
));
FlowLinkedNodeCompact.displayName = "FlowLinkedNodeCompact";

const MoreNodeFull = memo((props: NodeProps) => <MoreNode data={props.data} />);
MoreNodeFull.displayName = "MoreNodeFull";
const MoreNodeCompact = memo((props: NodeProps) => <MoreNode data={props.data} compact />);
MoreNodeCompact.displayName = "MoreNodeCompact";

export const SYSTEM_NODE_TYPES: NodeTypes = {
  systemCenterNode: SystemCenterNodeFull,
  systemLinkedNode: LinkedObjectNodeFull,
  systemFlowNode: FlowLinkedNodeFull,
  systemMoreNode: MoreNodeFull,
};

export const SYSTEM_NODE_TYPES_COMPACT: NodeTypes = {
  systemCenterNode: SystemCenterNodeCompact,
  systemLinkedNode: LinkedObjectNodeCompact,
  systemFlowNode: FlowLinkedNodeCompact,
  systemMoreNode: MoreNodeCompact,
};

function autoColumn(count: number, x: number, startY: number, step: number) {
  return Array.from({ length: Math.max(count, 0) }, (_, i) => ({
    x,
    y: startY + i * step,
  }));
}

const DATA_TECH_TYPES = new Set<ObjectType>([
  "data_object",
  "data_store",
  "data_domain",
  "cloud_service",
  "model",
  "tool",
  "message_broker",
]);

type RouteOptions = {
  compact: boolean;
  centerId: string;
  bottomGrid: boolean;
  rightGrid: boolean;
  inboundGrid: boolean;
};

function handlePoint(node: Node, side: "top" | "bottom" | "left" | "right", compact: boolean): LayoutPoint {
  const { w, h } = estimateNodeSize(node, compact);
  if (side === "top") return { x: node.position.x + w / 2, y: node.position.y };
  if (side === "bottom") return { x: node.position.x + w / 2, y: node.position.y + h };
  if (side === "left") return { x: node.position.x, y: node.position.y + h / 2 };
  return { x: node.position.x + w, y: node.position.y + h / 2 };
}

/** Group node tops into rows (tops within 12px count as one row). */
function rowTops(rects: Rect[]): number[] {
  const tops = [...new Set(rects.map((r) => Math.round(r.y)))].sort((a, b) => a - b);
  const rows: number[] = [];
  for (const t of tops) if (!rows.length || t - rows[rows.length - 1]! > 12) rows.push(t);
  return rows;
}

/**
 * Lanes for a grid: one in the gap above each row. A row's lane sits just above its cards, below the
 * previous row's cards; the first lane sits above the first row.
 */
function lanesAboveRows(rects: Rect[], allRects: Rect[], gap: number): { rows: number[]; lanes: number[] } {
  const rows = rowTops(rects);
  const lanes = rows.map((top, i) => {
    if (i === 0) return top - gap;
    const prevTop = rows[i - 1]!;
    const prevBottom = Math.max(...allRects.filter((r) => Math.abs(r.y - prevTop) <= 12 || (r.y > prevTop && r.y < top)).map((r) => r.y + r.h), prevTop);
    return prevBottom < top ? (prevBottom + top) / 2 : top - gap;
  });
  return { rows, lanes };
}

function laneForRow(rows: number[], lanes: number[], top: number, gap: number): number {
  let idx = 0;
  for (let i = 0; i < rows.length; i += 1) if (rows[i]! <= top + 12) idx = i;
  return lanes[idx] ?? top - gap;
}

function applyLaneRoute(
  edge: Edge,
  points: LayoutPoint[],
  source: LayoutPoint,
  target: LayoutPoint,
  labelAt?: LayoutPoint
) {
  const data: LaneEdgeData = { points, source, target, labelAt };
  edge.type = "lane";
  edge.data = { ...((edge.data as object) ?? {}), ...data };
}

/**
 * Route edges into multi-column grids through the TOP of each card, running along the gap above each
 * row, so arrows never pass through sibling cards (the old left-handle routing made e.g. a line from
 * JD Edwards to General Ledger look like it came from Vendor Master). Also draws ONE label per group
 * of 4+ edges that share the same label, on the shared trunk, instead of stamping it on every edge.
 * Edges whose nodes sit on a saved custom layout are routed the same way, around whatever is there.
 */
export function routeGridEdges(nodes: Node[], edges: Edge[], opts: RouteOptions) {
  const compact = opts.compact;
  const center = nodes.find((n) => n.id === opts.centerId);
  if (!center) return;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const gap = compact ? 9 : 24;
  const rectOf = (n: Node) => nodeRect(n, compact);
  const obstaclesExcept = (...ids: string[]) => nodes.filter((n) => !ids.includes(n.id)).map(rectOf);
  const groups: { edges: Edge[]; trunk: "bottom" | "right" | "top" }[] = [];

  // Bottom group: centre bottom → data / technology nodes below.
  const bottomEdges = edges.filter(
    (e) => e.source === opts.centerId && e.sourceHandle === "bottom" && byId.has(e.target)
  );
  if (bottomEdges.length) {
    const targets = bottomEdges.map((e) => byId.get(e.target)!);
    const rects = targets.map(rectOf);
    const multiRow = new Set(rowTops(rects)).size > 1 || opts.bottomGrid;
    void multiRow;
    const { rows, lanes } = lanesAboveRows(rects, nodes.map(rectOf), gap);
    const s = handlePoint(center, "bottom", compact);
    const gridLeft = Math.min(...rects.map((r) => r.x));
    const gridRight = Math.max(...rects.map((r) => r.x + r.w));
    for (const e of bottomEdges) {
      const t = byId.get(e.target)!;
      const tp = handlePoint(t, "top", compact);
      const preferred = laneForRow(rows, lanes, t.position.y, gap);
      const points = routeTopEntry({
        source: s,
        target: tp,
        lanes,
        preferredLane: preferred,
        obstacles: obstaclesExcept(center.id, t.id),
        compact,
        kind: "source-bottom",
        rails: [gridLeft - (compact ? 12 : 28), gridRight + (compact ? 12 : 28)],
      });
      e.targetHandle = "top";
      applyLaneRoute(e, points, s, tp);
    }
    groups.push({ edges: bottomEdges, trunk: "bottom" });
  }

  // Right group (outbound systems / flows) laid out as a grid.
  const rightEdges = edges.filter(
    (e) => e.source === opts.centerId && e.sourceHandle === "right" && byId.has(e.target) && !e.id.endsWith("-to-peer")
  );
  if (opts.rightGrid && rightEdges.length) {
    const targets = rightEdges.map((e) => byId.get(e.target)!);
    const rects = targets.map(rectOf);
    const { rows, lanes } = lanesAboveRows(rects, nodes.map(rectOf), gap);
    const s = handlePoint(center, "right", compact);
    const gridLeft = Math.min(...rects.map((r) => r.x));
    for (const e of rightEdges) {
      const t = byId.get(e.target)!;
      const tp = handlePoint(t, "top", compact);
      const points = routeTopEntry({
        source: s,
        target: tp,
        lanes,
        preferredLane: laneForRow(rows, lanes, t.position.y, gap),
        obstacles: obstaclesExcept(center.id, t.id),
        compact,
        kind: "source-right",
        rails: [(s.x + gridLeft) / 2, gridLeft - (compact ? 10 : 24)],
      });
      e.targetHandle = "top";
      applyLaneRoute(e, points, s, tp);
    }
    groups.push({ edges: rightEdges, trunk: "right" });
  }

  // Inbound group on the left, laid out as a grid: leave each node through its top.
  const inboundEdges = edges.filter((e) => e.target === opts.centerId && e.targetHandle === "top" && byId.has(e.source) && e.type !== "lane");
  if (opts.inboundGrid && inboundEdges.length) {
    const sources = inboundEdges.map((e) => byId.get(e.source)!);
    const rects = sources.map(rectOf);
    const { rows, lanes } = lanesAboveRows(rects, nodes.map(rectOf), gap);
    const t = handlePoint(center, "top", compact);
    const centerRect = rectOf(center);
    const approachY = Math.min(t.y - gap, ...lanes.filter((l) => l < t.y));
    const gridRight = Math.max(...rects.map((r) => r.x + r.w));
    for (const e of inboundEdges) {
      const src = byId.get(e.source)!;
      const sp = handlePoint(src, "top", compact);
      const points = routeTopEntry({
        source: sp,
        target: t,
        lanes,
        preferredLane: laneForRow(rows, lanes, src.position.y, gap),
        obstacles: obstaclesExcept(center.id, src.id),
        compact,
        kind: "source-top",
        approachY,
        rails: [(gridRight + centerRect.x) / 2, gridRight + (compact ? 10 : 24)],
      });
      e.sourceHandle = "top";
      applyLaneRoute(e, points, sp, t);
    }
    groups.push({ edges: inboundEdges, trunk: "top" });
  }

  for (const group of groups) declutterGroupLabels(group.edges, byId, center, compact, group.trunk);
}

/** 4+ edges in a group sharing one label → show that label once, on the shared trunk. */
export function declutterGroupLabels(
  groupEdges: Edge[],
  byId: Map<string, Node>,
  center: Node,
  compact: boolean,
  trunk: "bottom" | "right" | "top"
) {
  void byId;
  const byLabel = new Map<string, Edge[]>();
  for (const e of groupEdges) {
    const label = typeof e.label === "string" ? e.label : "";
    if (!label) continue;
    byLabel.set(label, [...(byLabel.get(label) ?? []), e]);
  }
  for (const [, list] of byLabel) {
    if (list.length < 4) {
      // Distinct labels: put each on the vertical drop into its own card so labels never collide.
      for (const e of list) {
        const d = e.data as LaneEdgeData | undefined;
        if (!d?.points || d.points.length < 2) continue;
        const a = d.points[d.points.length - 2]!;
        const b = d.points[d.points.length - 1]!;
        d.labelAt = { x: b.x, y: (a.y + b.y) / 2 };
      }
      continue;
    }
    const routed = list.filter((e) => (e.data as LaneEdgeData | undefined)?.points?.length);
    if (!routed.length) continue;
    const keep = routed[0]!;
    for (const e of routed) if (e !== keep) e.label = undefined;
    const d = keep.data as LaneEdgeData;
    const c = estimateNodeSize(center, compact);
    if (trunk === "bottom") {
      const firstLane = Math.min(...routed.map((e) => (e.data as LaneEdgeData).target.y)) - (compact ? 9 : 24);
      d.labelAt = { x: center.position.x + c.w / 2, y: (center.position.y + c.h + firstLane) / 2 };
    } else if (trunk === "right") {
      d.labelAt = { x: center.position.x + c.w + (compact ? 8 : 18), y: center.position.y + c.h / 2 - (compact ? 5 : 9) };
    } else {
      d.labelAt = { x: center.position.x + c.w / 2, y: center.position.y - (compact ? 6 : 12) };
    }
    void polylineLabelPoint;
  }
}

export function buildSystemGraph(
  system: MinEAObject,
  relationships: Relationship[],
  nameById: Record<string, string>,
  flows: MinEAObject[] = [],
  compact?: boolean,
  savedLayout?: NodeLayout,
  accentColor: string = APPLICATION_LAYER_COLOR
): { nodes: Node[]; edges: Edge[] } {
  const links = mergeSystemDiagramLinks(
    extractSystemDiagramLinks(system.id, relationships, nameById)
  );
  const flowLinks = extractSystemDiagramFlows(system.id, flows);
  const flowById = new Map(flows.map((flow) => [flow.id, flow]));

  const NODE_H = compact ? 32 : 68;
  const GAP = compact ? 10 : 22;
  const step = NODE_H + GAP;
  const CENTER_X = compact ? 96 : 300;
  const CENTER_Y = compact ? 48 : 0;
  const RIGHT_X = compact ? 210 : 560;
  const LEFT_X = compact ? -16 : 40;
  const PEER_X = compact ? 300 : 820;
  const FLOW_PEER_LEFT_X = compact ? 96 : 180;
  const BOTTOM_Y = compact ? 118 : 180;

  const legacyLayout = !compact && isLegacyColumnLayout(savedLayout);
  function pos(nodeId: string, objectId: string, auto: { x: number; y: number }) {
    if (compact || legacyLayout) return auto;
    if (savedLayout?.[nodeId]) return savedLayout[nodeId];
    // Support layouts saved before relationship labels were merged onto one node.
    if (savedLayout && !legacyLayout) {
      const legacyPrefix = `link-${objectId}-`;
      const legacy = Object.entries(savedLayout).find(([key]) => key.startsWith(legacyPrefix));
      if (legacy) return legacy[1];
    }
    return auto;
  }

  const props = (system.properties ?? {}) as ApplicationProperties;
  const subtitle =
    system.type === "agent" || system.type === "ai_model"
      ? diagramTypeLabel(system.type)
      : system.type === "data_object"
      ? "Business Object"
      : (props.platform?.platform_name ?? (OBJECT_TYPE_LABELS[system.type] ?? "System"));

  const nodes: Node[] = [
    {
      id: "system-center",
      type: "systemCenterNode",
      position: pos("system-center", system.id, { x: CENTER_X, y: CENTER_Y }),
      data: { system, subtitle, accentColor },
    },
  ];
  const edges: Edge[] = [];

  const marker = compact
    ? undefined
    : { type: MarkerType.ArrowClosed, color: accentColor, width: 12, height: 12 };

  const flowMarker = compact
    ? undefined
    : { type: MarkerType.ArrowClosed, color: "#64748b", width: 12, height: 12 };

  function findLinkedNodeId(objectId: string): string | null {
    const match = nodes.find(
      (node) => node.id === systemDiagramNodeId({ objectId, direction: "outbound" }) ||
        node.id === systemDiagramNodeId({ objectId, direction: "inbound" }) ||
        node.id === systemDiagramPeerNodeId(objectId)
    );
    return match?.id ?? null;
  }

  function ensurePeerNode(
    peer: NonNullable<SystemDiagramFlowLink["peer"]>,
    position: { x: number; y: number }
  ): string {
    const existing = findLinkedNodeId(peer.objectId);
    if (existing) return existing;

    const nodeId = systemDiagramPeerNodeId(peer.objectId);
    if (nodes.some((node) => node.id === nodeId)) return nodeId;

    nodes.push({
      id: nodeId,
      type: "systemLinkedNode",
      position: pos(nodeId, peer.objectId, position),
      data: {
        link: {
          objectId: peer.objectId,
          name: peer.name,
          objectType: peer.objectType,
          direction: "outbound",
          relationshipTypes: [],
        } satisfies MergedSystemDiagramLink,
      },
    });
    return nodeId;
  }

  function addLinkedNodes(
    group: MergedSystemDiagramLink[],
    positions: { x: number; y: number }[],
    sourceHandle: string,
    targetHandle: string,
    outbound: boolean
  ) {
    group.forEach((link, i) => {
      const nodeId = systemDiagramNodeId(link);
      const auto = positions[i] ?? positions[positions.length - 1] ?? { x: RIGHT_X, y: 0 };
      nodes.push({
        id: nodeId,
        type: "systemLinkedNode",
        position: pos(nodeId, link.objectId, auto),
        data: { link },
      });

      const edgeLabel = mergedSystemDiagramEdgeLabel(link, system.type);
      if (outbound) {
        edges.push({
          id: `e-${nodeId}-out`,
          source: "system-center",
          sourceHandle,
          target: nodeId,
          targetHandle: "left",
          type: "smoothstep",
          style: { stroke: accentColor, strokeWidth: compact ? 1 : 1.5 },
          markerEnd: marker,
          ...withEdgeLabel(edgeLabel, compact),
        });
      } else {
        edges.push({
          id: `e-${nodeId}-in`,
          source: nodeId,
          sourceHandle: "right",
          target: "system-center",
          targetHandle: "top",
          type: "smoothstep",
          style: { stroke: "#94a3b8", strokeWidth: compact ? 1 : 1.5 },
          markerEnd: marker,
          ...withEdgeLabel(edgeLabel, compact),
        });
      }
    });
  }

  const outboundAll = links.filter((l) => l.direction === "outbound");
  const inboundAll = links.filter((l) => l.direction === "inbound");
  const rightOutboundAll = outboundAll.filter((l) => !DATA_TECH_TYPES.has(l.objectType));
  const bottomOutboundAll = outboundAll.filter((l) => DATA_TECH_TYPES.has(l.objectType));

  // Compact preview: cap each group so nodes stay legible; the rest collapse into "+N more".
  const cap = (group: MergedSystemDiagramLink[]) =>
    compact && group.length > COMPACT_GROUP_CAP ? group.slice(0, COMPACT_GROUP_CAP) : group;
  const hiddenCount = (group: MergedSystemDiagramLink[]) =>
    compact && group.length > COMPACT_GROUP_CAP ? group.length - COMPACT_GROUP_CAP : 0;
  const rightOutbound = cap(rightOutboundAll);
  const bottomOutbound = cap(bottomOutboundAll);
  const inbound = cap(inboundAll);
  const hiddenRight = hiddenCount(rightOutboundAll);
  const hiddenBottom = hiddenCount(bottomOutboundAll);
  const hiddenInbound = hiddenCount(inboundAll);

  const COL_STEP = compact ? 94 : 240;
  const BOTTOM_COL_STEP = compact ? 94 : 230;
  // Multi-column grids get taller rows so a horizontal routing lane fits in the gap above each row.
  const GRID_ROW_STEP = compact ? step + 14 : step + 30;

  function addMoreNode(
    id: string,
    count: number,
    position: { x: number; y: number },
    outbound: boolean,
    sourceHandle: string
  ) {
    if (count <= 0) return;
    nodes.push({
      id,
      type: "systemMoreNode",
      position,
      data: { count, parentObjectId: system.id },
      selectable: false,
      draggable: false,
    });
    if (outbound) {
      edges.push({
        id: "e-" + id,
        source: "system-center",
        sourceHandle,
        target: id,
        targetHandle: "left",
        type: "smoothstep",
        style: { stroke: accentColor, strokeWidth: compact ? 1 : 1.5, strokeDasharray: "4 3" },
      });
    } else {
      edges.push({
        id: "e-" + id,
        source: id,
        sourceHandle: "right",
        target: "system-center",
        targetHandle: "top",
        type: "smoothstep",
        style: { stroke: "#94a3b8", strokeWidth: compact ? 1 : 1.5, strokeDasharray: "4 3" },
      });
    }
  }

  const fromFlows = flowLinks.filter((f) => f.centerRole === "from");
  const rightColumnCount = rightOutbound.length + fromFlows.length + (hiddenRight > 0 ? 1 : 0);
  const rightGrid = rightColumnCount > GRID_THRESHOLD;
  const rightPositions = rightGrid
    ? gridPositions(Math.max(rightColumnCount, 1), {
        anchorX: RIGHT_X,
        centerY: CENTER_Y,
        colStep: COL_STEP,
        rowStep: GRID_ROW_STEP,
        growRight: true,
      })
    : autoColumn(
        Math.max(rightColumnCount, 1),
        RIGHT_X,
        CENTER_Y - ((Math.max(rightColumnCount, 1) - 1) * step) / 2,
        step
      );

  addLinkedNodes(
    rightOutbound,
    rightPositions.slice(0, rightOutbound.length),
    "right",
    "left",
    true
  );
  const inboundSlots = inbound.length + (hiddenInbound > 0 ? 1 : 0);
  const inboundPositions =
    inboundSlots > GRID_THRESHOLD
      ? gridPositions(inboundSlots, {
          anchorX: LEFT_X,
          centerY: CENTER_Y,
          colStep: COL_STEP,
          rowStep: GRID_ROW_STEP,
          growRight: false,
        })
      : autoColumn(inboundSlots, LEFT_X, CENTER_Y - ((inboundSlots - 1) * step) / 2, step);
  addLinkedNodes(inbound, inboundPositions.slice(0, inbound.length), "left", "right", false);
  if (hiddenInbound > 0) {
    addMoreNode(
      "more-inbound",
      hiddenInbound,
      inboundPositions[inbound.length] ?? { x: LEFT_X, y: CENTER_Y },
      false,
      "left"
    );
  }

  // Data / technology objects sit below the centre. Lay them out as a horizontal row for small
  // groups and a balanced multi-column grid for large ones, so the map stays landscape-shaped.
  const bottomSlots = bottomOutbound.length + (hiddenBottom > 0 ? 1 : 0);
  const bottomPositions =
    bottomSlots > GRID_THRESHOLD
      ? bottomGridPositions(bottomSlots, {
          centerX: CENTER_X,
          startY: BOTTOM_Y,
          colStep: BOTTOM_COL_STEP,
          rowStep: GRID_ROW_STEP,
        })
      : Array.from({ length: bottomSlots }, (_, i) => ({
          x: CENTER_X + (i - (bottomSlots - 1) / 2) * BOTTOM_COL_STEP,
          y: BOTTOM_Y,
        }));
  addLinkedNodes(bottomOutbound, bottomPositions.slice(0, bottomOutbound.length), "bottom", "left", true);
  if (hiddenBottom > 0) {
    addMoreNode(
      "more-bottom",
      hiddenBottom,
      bottomPositions[bottomOutbound.length] ?? { x: CENTER_X, y: BOTTOM_Y },
      true,
      "bottom"
    );
  }

  let rightSlot = rightOutbound.length;
  if (hiddenRight > 0) {
    addMoreNode(
      "more-right",
      hiddenRight,
      rightPositions[rightSlot] ?? { x: RIGHT_X, y: CENTER_Y },
      true,
      "right"
    );
    rightSlot += 1;
  }

  for (const flowLink of fromFlows) {
    const flow = flowById.get(flowLink.flowId);
    if (!flow) continue;
    const nodeId = systemDiagramFlowNodeId(flowLink.flowId);
    const position = rightPositions[rightSlot] ?? rightPositions[rightPositions.length - 1] ?? { x: RIGHT_X, y: 0 };
    rightSlot += 1;

    nodes.push({
      id: nodeId,
      type: "systemFlowNode",
      position: pos(nodeId, flowLink.flowId, position),
      data: { flow },
    });

    const style = flowEdgeStyle(flowLink.mechanism, compact);
    edges.push({
      id: `e-${nodeId}-from-center`,
      source: "system-center",
      sourceHandle: "right",
      target: nodeId,
      targetHandle: "left",
      type: "smoothstep",
      style,
      markerEnd: flowMarker,
      ...withEdgeLabel("sends", compact),
    });

    if (flowLink.peer) {
      const peerNodeId = ensurePeerNode(flowLink.peer, {
        x: PEER_X,
        y: position.y,
      });
      edges.push({
        id: `e-${nodeId}-to-peer`,
        source: nodeId,
        sourceHandle: "right",
        target: peerNodeId,
        targetHandle: "left",
        type: "smoothstep",
        style,
        markerEnd: flowMarker,
        ...withEdgeLabel("updates", compact),
      });
    }
  }

  const inboundFlowCount = flowLinks.filter((f) => f.centerRole === "to").length;
  const leftFlowPositions = autoColumn(
    Math.max(inboundFlowCount, 1),
    FLOW_PEER_LEFT_X,
    CENTER_Y - ((Math.max(inboundFlowCount, 1) - 1) * step) / 2,
    step
  );

  flowLinks
    .filter((f) => f.centerRole === "to")
    .forEach((flowLink, i) => {
      const flow = flowById.get(flowLink.flowId);
      if (!flow) return;
      const nodeId = systemDiagramFlowNodeId(flowLink.flowId);
      const position = leftFlowPositions[i] ?? leftFlowPositions[leftFlowPositions.length - 1] ?? {
        x: FLOW_PEER_LEFT_X,
        y: 0,
      };

      nodes.push({
        id: nodeId,
        type: "systemFlowNode",
        position: pos(nodeId, flowLink.flowId, position),
        data: { flow },
      });

      const style = flowEdgeStyle(flowLink.mechanism, compact);

      if (flowLink.peer) {
        const peerNodeId = ensurePeerNode(flowLink.peer, {
          x: LEFT_X,
          y: position.y,
        });
        edges.push({
          id: `e-${peerNodeId}-to-${nodeId}`,
          source: peerNodeId,
          sourceHandle: "right",
          target: nodeId,
          targetHandle: "left",
          type: "smoothstep",
          style,
          markerEnd: flowMarker,
          ...withEdgeLabel("sends", compact),
        });
      }

      edges.push({
        id: `e-${nodeId}-to-center`,
        source: nodeId,
        sourceHandle: "right",
        target: "system-center",
        targetHandle: "left-in",
        type: "smoothstep",
        style,
        markerEnd: flowMarker,
        ...withEdgeLabel("updates", compact),
      });
    });

  routeGridEdges(nodes, edges, {
    compact: !!compact,
    centerId: "system-center",
    bottomGrid: bottomSlots > GRID_THRESHOLD,
    rightGrid,
    inboundGrid: inboundSlots > GRID_THRESHOLD,
  });

  return { nodes, edges };
}

interface GraphProps {
  system: MinEAObject;
  relationships: Relationship[];
  nameById: Record<string, string>;
  flows?: MinEAObject[];
  className?: string;
  compact?: boolean;
  accentColor?: string;
  onLayoutSave?: (layout: NodeLayout) => void;
  onResetLayout?: () => void;
  exportFilename?: string;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  /** Catalog records: turns on "+N" badges and one-hop expansion around `expanded`. */
  expansion?: { objects: MinEAObject[]; expanded?: string[]; selectedId?: string | null };
  /** A node was clicked: the record it stands for ("+N more" reports its parent), and the node. */
  onNodeClick?: (objectId: string | null, node: Node) => void;
}

export function SystemArchitectureGraph({
  system,
  relationships,
  nameById,
  flows = [],
  className,
  compact,
  accentColor = APPLICATION_LAYER_COLOR,
  onLayoutSave,
  onResetLayout,
  exportFilename,
  containerRef,
  expansion,
  onNodeClick,
}: GraphProps) {
  const props = (system.properties ?? {}) as ApplicationProperties;
  const storedLayout = useMemo(() => (props.node_layout ? savedPositions(props.node_layout) : undefined), [props.node_layout]);
  // Old single-column auto layouts saved before the grid are ignored so the expanded map uses the grid.
  const legacyLayout = useMemo(() => isLegacyColumnLayout(storedLayout), [storedLayout]);
  const savedLayout = legacyLayout ? undefined : storedLayout;
  const hasCustomLayout = !legacyLayout && !!(props.node_layout && Object.keys(props.node_layout).length > 0);

  const { nodes, edges } = useMemo(() => {
    const base = buildSystemGraph(
      system,
      relationships,
      nameById,
      flows,
      compact,
      compact ? undefined : savedLayout,
      accentColor
    );
    if (!expansion) return base;
    return expandSystemGraph(base, {
      expanded: compact ? [] : (expansion.expanded ?? []),
      relationships,
      objects: expansion.objects,
      selectedId: compact ? null : expansion.selectedId,
      savedLayout: compact ? undefined : savedLayout,
    });
  }, [system, relationships, nameById, flows, compact, savedLayout, accentColor, expansion]);

  return (
    <div className={cn("relative overflow-hidden", compact ? "h-[240px] min-h-[220px]" : "h-full", className)}>
      <EntityFlowCanvas
        nodes={nodes}
        edges={edges}
        nodeTypes={compact ? SYSTEM_NODE_TYPES_COMPACT : SYSTEM_NODE_TYPES}
        edgeTypes={LANE_EDGE_TYPES}
        mode={compact ? "thumbnail" : "full"}
        accentColor={accentColor}
        fitViewPadding={compact ? 0.12 : 0.2}
        fitKey={compact || !expansion ? undefined : expansionFitKey(expansion.expanded ?? [])}
        onLayoutSave={compact ? undefined : onLayoutSave}
        onResetLayout={compact ? undefined : onResetLayout}
        hasCustomLayout={hasCustomLayout}
        exportFilename={compact ? undefined : exportFilename}
        containerRef={containerRef}
        onNodeClick={
          onNodeClick
            ? (_event, node) =>
                onNodeClick(node.type === "systemMoreNode" ? String(node.data?.parentObjectId ?? "") || null : nodeObjectId(node), node)
            : undefined
        }
        emptyLabel="Add connections to see the relationship map"
        className={cn("h-full rounded-lg border border-gray-200", compact && "rounded-none border-0")}
      />
    </div>
  );
}

export function SystemDiagramModal({
  system,
  relationships,
  flows = [],
  onClose,
  onLayoutSave,
  onResetLayout,
  onAddConnection,
  accentColor = APPLICATION_LAYER_COLOR,
  heading = "System relationships",
  footerHint = "Drag nodes to rearrange — positions save automatically. Use Add connection to link systems, components, data objects, and technology.",
  objects,
  initialExpandedId,
}: {
  system: MinEAObject;
  relationships: Relationship[];
  flows?: MinEAObject[];
  onClose: () => void;
  onLayoutSave?: (layout: NodeLayout) => void | Promise<void>;
  onResetLayout?: () => void | Promise<void>;
  onAddConnection?: () => void;
  accentColor?: string;
  heading?: string;
  footerHint?: string;
  /** Catalog records: lets a click expand a node one hop and show its card. */
  objects?: MinEAObject[];
  /** Open with this record already expanded (a node clicked on the small map). */
  initialExpandedId?: string | null;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  // Saved expansions come back on open; a node clicked on the small map is added to them.
  const [expanded, setExpanded] = useState<string[]>(() =>
    initialExpanded((system.properties as ApplicationProperties | undefined)?.node_layout, initialExpandedId)
  );
  const [selectedId, setSelectedId] = useState<string | null>(initialExpandedId ?? null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [liveSystem, setLiveSystem] = useState(system);
  const [savingLayout, setSavingLayout] = useState(false);

  useEffect(() => {
    setLiveSystem(system);
  }, [system]);

  const relatedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const rel of relationships) {
      ids.add(otherRelationshipObjectId(rel, system.id));
    }
    return [...ids];
  }, [relationships, system.id]);

  const nameQueries = useQueries({
    queries: relatedIds.map((id) => ({
      queryKey: ["object", orgSlug, workspaceSlug, id],
      queryFn: async () => {
        const token = await getToken();
        return objectsApi.get(orgSlug, workspaceSlug, id, token!);
      },
    })),
  });

  const nameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const object of objects ?? []) map[object.id] = object.name;
    map[system.id] = system.name;
    for (const query of nameQueries) {
      if (query.data) map[query.data.id] = query.data.name;
    }
    return map;
  }, [nameQueries, system.id, system.name, objects]);

  const expansion = useMemo(
    () => (objects ? { objects, expanded, selectedId } : undefined),
    [objects, expanded, selectedId]
  );
  const handleNodeClick = (objectId: string | null, node: Node) => {
    if (!objectId) return;
    setSelectedId(objectId);
    if (node.type === "systemMoreNode" || objectId === system.id) return;
    setExpanded((prev) => (prev.includes(objectId) ? prev.filter((id) => id !== objectId) : [...prev, objectId]));
  };
  const toggle = (objectId: string) =>
    setExpanded((prev) => (prev.includes(objectId) ? prev.filter((id) => id !== objectId) : [...prev, objectId]));

  const props = (liveSystem.properties ?? {}) as ApplicationProperties;
  const legacyLayout = isLegacyColumnLayout(savedPositions(props.node_layout));
  const linkCount =
    extractSystemDiagramLinks(liveSystem.id, relationships, nameById).length +
    extractSystemDiagramFlows(liveSystem.id, flows).length;
  const hasCustomLayout = !legacyLayout && !!(props.node_layout && Object.keys(props.node_layout).length > 0);

  // Latest positions on the canvas (from the last drag), so an expansion save keeps them.
  const positionsRef = useRef<NodeLayout>(legacyLayout ? {} : savedPositions(props.node_layout));
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const expandSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipExpandSave = useRef(true);

  const persist = async (layout: NodeLayout) => {
    setLiveSystem((current) => ({
      ...current,
      properties: { ...((current.properties ?? {}) as ApplicationProperties), node_layout: layout },
    }));
    if (!onLayoutSave) return;
    setSavingLayout(true);
    try {
      await onLayoutSave(layout);
    } finally {
      setSavingLayout(false);
    }
  };

  const handleLayoutSave = async (all: NodeLayout) => {
    if (expandSaveTimer.current) clearTimeout(expandSaveTimer.current);
    positionsRef.current = savedPositions(all);
    await persist(savableLayout(all, expandedRef.current));
  };

  // Expanding or collapsing saves too (debounced; skipped for the opening state).
  useEffect(() => {
    if (skipExpandSave.current) {
      skipExpandSave.current = false;
      return;
    }
    if (expandSaveTimer.current) clearTimeout(expandSaveTimer.current);
    expandSaveTimer.current = setTimeout(() => {
      void persist(savableLayout(positionsRef.current, expandedRef.current));
    }, 600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);
  useEffect(() => () => {
    if (expandSaveTimer.current) clearTimeout(expandSaveTimer.current);
  }, []);

  const handleResetLayout = async () => {
    if (expandSaveTimer.current) clearTimeout(expandSaveTimer.current);
    positionsRef.current = {};
    skipExpandSave.current = expandedRef.current.length > 0;
    setExpanded([]);
    setLiveSystem((current) => ({
      ...current,
      properties: { ...((current.properties ?? {}) as ApplicationProperties), node_layout: undefined },
    }));
    if (!onResetLayout) return;
    setSavingLayout(true);
    try {
      await Promise.resolve(onResetLayout());
    } finally {
      setSavingLayout(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-[200] bg-black/40" onClick={onClose} />
      <div className="fixed inset-6 z-[210] bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        <DiagramSavingBar active={savingLayout} label="Saving layout…" />
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 flex-shrink-0">
          <div>
            <p
              className="text-[10px] font-semibold uppercase tracking-wider mb-0.5"
              style={{ color: accentColor }}
            >
              {heading}
            </p>
            <h2 className="text-base font-bold text-gray-900">{liveSystem.name}</h2>
            <p className="text-xs text-gray-500 mt-1">
              {liveSystem.type === "data_object" ? "Business Object" : (OBJECT_TYPE_LABELS[liveSystem.type] ?? "System")}
              {linkCount > 0 ? ` · ${linkCount} connection${linkCount !== 1 ? "s" : ""}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onAddConnection && (
              <button
                type="button"
                onClick={onAddConnection}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
                style={{ color: accentColor, backgroundColor: `${accentColor}14` }}
              >
                <Plus size={14} />
                Add connection
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-gray-100 text-gray-400"
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div ref={canvasRef} className="flex-1 relative min-h-0">
          <SystemArchitectureGraph
            system={liveSystem}
            relationships={relationships}
            nameById={nameById}
            flows={flows}
            accentColor={accentColor}
            onLayoutSave={handleLayoutSave}
            onResetLayout={handleResetLayout}
            exportFilename={liveSystem.name}
            containerRef={canvasRef}
            expansion={expansion}
            onNodeClick={objects ? handleNodeClick : undefined}
          />
          {objects && selectedId && selectedId !== system.id && (
            <MapNodeCard
              object={objects.find((item) => item.id === selectedId) ?? null}
              relationships={relationships}
              objects={objects}
              expanded={expanded.includes(selectedId)}
              onToggle={() => toggle(selectedId)}
              onClose={() => setSelectedId(null)}
              basePath={basePath}
            />
          )}
        </div>

        <div className="px-6 py-2.5 border-t border-gray-100 bg-gray-50/50 flex-shrink-0 flex items-center gap-4 flex-wrap">
          <p className="text-xs text-gray-400">{footerHint}</p>
          {hasCustomLayout && (
            <span className="text-[10px] font-medium ml-auto" style={{ color: accentColor }}>
              Layout saved ✓
            </span>
          )}
        </div>
      </div>
    </>
  );
}

/** The clicked record: what it links to (first few), Expand/Collapse in place, Open its page. */
export function MapNodeCard({
  object,
  relationships,
  objects,
  expanded,
  onToggle,
  onClose,
  basePath,
}: {
  object: MinEAObject | null;
  relationships: Relationship[];
  objects: MinEAObject[];
  expanded: boolean;
  onToggle: () => void;
  onClose: () => void;
  basePath: string;
}) {
  if (!object) return null;
  const neighbors = mapNeighbors(object.id, relationships, new Map(objects.map((item) => [item.id, item])));
  const href = objectOpenHref(basePath, object);
  const shown = neighbors.slice(0, PER_NODE_CAP);
  const more = neighbors.length - shown.length;
  return (
    <div data-testid="map-node-card" className="absolute left-3 top-14 z-10 w-64 rounded-xl border border-gray-200 bg-white p-3.5 shadow-lg">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-gray-900">{object.name}</p>
          <p className="text-[11px] text-gray-500">{object.type === "data_object" ? "Business Object" : uiTypeLabel(object.type, true)}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded p-0.5 text-gray-400 hover:bg-gray-100" aria-label="Close card">
          <X size={14} />
        </button>
      </div>
      <p className="mb-1 mt-3 text-[10px] font-semibold tracking-[0.12em] text-gray-400">CONNECTS TO</p>
      {neighbors.length === 0 ? (
        <p className="text-xs text-gray-500">No other links.</p>
      ) : (
        <ul className="space-y-0.5 text-xs text-gray-700">
          {shown.map((item) => (
            <li key={item.objectId} className="truncate">
              {item.name} <span className="text-gray-400">· {item.phrase.toLowerCase()}</span>
            </li>
          ))}
          {more > 0 && <li className="text-indigo-700">+{more} more</li>}
        </ul>
      )}
      <div className="mt-3 flex gap-2">
        {neighbors.length > 0 && (
          <button type="button" onClick={onToggle} className="rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-semibold text-gray-800 hover:bg-gray-50">
            {expanded ? "Collapse" : "Expand"}
          </button>
        )}
        {href && (
          <a href={href} className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700">
            Open
          </a>
        )}
      </div>
    </div>
  );
}
