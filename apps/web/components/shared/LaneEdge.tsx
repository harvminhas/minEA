"use client";

import { memo } from "react";
import { BaseEdge, type EdgeProps } from "reactflow";

export type LaneEdgeData = {
  /** Orthogonal polyline in flow coordinates, from the source handle to the target handle. */
  points: { x: number; y: number }[];
  /** Source / target handle positions the route was built for (so the path follows dragged nodes). */
  source: { x: number; y: number };
  target: { x: number; y: number };
  labelAt?: { x: number; y: number };
  radius?: number;
};

function roundedPath(points: { x: number; y: number }[], radius: number): string {
  if (points.length === 0) return "";
  let d = `M ${points[0]!.x} ${points[0]!.y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const c = points[i + 1]!;
    const len1 = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    const len2 = Math.abs(c.x - b.x) + Math.abs(c.y - b.y);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    const p1 = { x: b.x - Math.sign(b.x - a.x) * r, y: b.y - Math.sign(b.y - a.y) * r };
    const p2 = { x: b.x + Math.sign(c.x - b.x) * r, y: b.y + Math.sign(c.y - b.y) * r };
    d += ` L ${p1.x} ${p1.y} Q ${b.x} ${b.y} ${p2.x} ${p2.y}`;
  }
  const last = points[points.length - 1]!;
  d += ` L ${last.x} ${last.y}`;
  return d;
}

/**
 * Edge drawn along a pre-computed orthogonal route (lanes between rows / rails beside grids), so arrows
 * never pass through sibling cards. Endpoints follow the handles when nodes are dragged.
 */
function LaneEdgeInner({
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  label,
  labelStyle,
  labelShowBg,
  labelBgStyle,
  labelBgPadding,
  labelBgBorderRadius,
  style,
  markerEnd,
  markerStart,
  interactionWidth,
}: EdgeProps<LaneEdgeData>) {
  if (!data || !data.points?.length) return null;
  const dsx = sourceX - data.source.x;
  const dsy = sourceY - data.source.y;
  const dtx = targetX - data.target.x;
  const dty = targetY - data.target.y;
  const pts = data.points.map((p) => ({ ...p }));
  pts[0] = { x: sourceX, y: sourceY };
  pts[pts.length - 1] = { x: targetX, y: targetY };
  if (pts.length > 2) {
    // Keep the first and last segments straight out of their handles.
    const second = pts[1]!;
    if (Math.abs(data.points[1]!.x - data.source.x) < 1) pts[1] = { x: second.x + dsx, y: second.y };
    else pts[1] = { x: second.x, y: second.y + dsy };
    const n = pts.length;
    const before = pts[n - 2]!;
    if (Math.abs(data.points[n - 2]!.x - data.target.x) < 1) pts[n - 2] = { x: before.x + dtx, y: before.y };
    else pts[n - 2] = { x: before.x, y: before.y + dty };
  }
  const path = roundedPath(pts, data.radius ?? 6);
  const labelAt = data.labelAt ?? pts[Math.floor(pts.length / 2)]!;
  return (
    <BaseEdge
      path={path}
      labelX={labelAt.x + (dtx + dsx) / 2}
      labelY={labelAt.y + (dty + dsy) / 2}
      label={label}
      labelStyle={labelStyle}
      labelShowBg={labelShowBg}
      labelBgStyle={labelBgStyle}
      labelBgPadding={labelBgPadding}
      labelBgBorderRadius={labelBgBorderRadius}
      style={style}
      markerEnd={markerEnd}
      markerStart={markerStart}
      interactionWidth={interactionWidth}
    />
  );
}

export const LaneEdge = memo(LaneEdgeInner);

export const LANE_EDGE_TYPES = { lane: LaneEdge };
