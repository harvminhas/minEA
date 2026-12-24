/** Layout helpers for the system relationship map (multi-column grids for large groups). */

/** Compact preview: show at most this many nodes per relationship group, then a "+N more" pill. */
export const COMPACT_GROUP_CAP = 6;
/** Groups with more nodes than this wrap into a balanced multi-column grid instead of one tall column. */
export const GRID_THRESHOLD = 3;

/** Columns for a group of `count` nodes: 1 for small groups, up to 4 for large ones. */
export function gridColumnsFor(count: number, maxCols = 4): number {
  if (count <= GRID_THRESHOLD) return 1;
  return Math.max(2, Math.min(maxCols, Math.ceil(Math.sqrt(count * 1.6))));
}

/**
 * Balanced grid positions, filled row by row. Column `anchorX` is the x of the column nearest the
 * centre; extra columns grow away from the centre (to the right when growRight, else to the left).
 * The grid is vertically centred on centerY.
 */
export function gridPositions(
  count: number,
  opts: { anchorX: number; centerY: number; colStep: number; rowStep: number; growRight: boolean; maxCols?: number }
): { x: number; y: number }[] {
  const cols = gridColumnsFor(count, opts.maxCols ?? 4);
  const rows = Math.ceil(count / cols);
  return Array.from({ length: Math.max(count, 0) }, (_, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    // Centre the last (possibly short) row.
    const inRow = row === rows - 1 ? count - row * cols : cols;
    const offset = col + (cols - inRow) / 2;
    return {
      x: opts.growRight ? opts.anchorX + offset * opts.colStep : opts.anchorX - offset * opts.colStep,
      y: opts.centerY - ((rows - 1) * opts.rowStep) / 2 + row * opts.rowStep,
    };
  });
}

/** Grid laid out below the centre, horizontally centred on centerX. */
export function bottomGridPositions(
  count: number,
  opts: { centerX: number; startY: number; colStep: number; rowStep: number; maxCols?: number }
): { x: number; y: number }[] {
  const cols = gridColumnsFor(count, opts.maxCols ?? 4);
  const rows = Math.ceil(count / cols);
  return Array.from({ length: Math.max(count, 0) }, (_, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const inRow = row === rows - 1 ? count - row * cols : cols;
    return {
      x: opts.centerX + (col - (inRow - 1) / 2) * opts.colStep,
      y: opts.startY + row * opts.rowStep,
    };
  });
}

export type LayoutPoint = { x: number; y: number };

/**
 * True when a saved node_layout is a stale auto layout from before the multi-column grid: 4+ linked
 * nodes stacked in one tall column (nearly the same x, spanning several rows). Such layouts were saved
 * automatically (e.g. when an expansion was saved) and would bring back the old vertical stack in the
 * expanded map. Layouts a user arranged by hand (nodes at distinct x positions) return false and are kept.
 */
export function isLegacyColumnLayout(
  saved: Record<string, LayoutPoint> | undefined,
  opts: { minNodes?: number; xTolerance?: number; minSpan?: number } = {}
): boolean {
  if (!saved) return false;
  const minNodes = opts.minNodes ?? 4;
  const tol = opts.xTolerance ?? 8;
  const minSpan = opts.minSpan ?? 180;
  const pts = Object.entries(saved)
    .filter(([id, p]) => id !== "system-center" && id !== "expanded" && !!p && typeof p.x === "number" && typeof p.y === "number")
    .map(([, p]) => p);
  if (pts.length < minNodes) return false;
  for (const anchor of pts) {
    const column = pts.filter((p) => Math.abs(p.x - anchor.x) <= tol);
    if (column.length < minNodes) continue;
    if (column.length / pts.length < 0.5) continue;
    const ys = column.map((p) => p.y);
    if (Math.max(...ys) - Math.min(...ys) >= minSpan) return true;
  }
  return false;
}

export type Rect = { x: number; y: number; w: number; h: number };

/** Estimated rendered size of a map node (used to route edges around nodes before React Flow measures them). */
export function estimateNodeSize(node: { type?: string; data?: unknown }, compact?: boolean): { w: number; h: number } {
  if (compact) {
    if (node.type === "systemCenterNode") return { w: 88, h: 26 };
    if (node.type === "systemMoreNode") return { w: 52, h: 18 };
    return { w: 84, h: 24 };
  }
  if (node.type === "systemCenterNode") return { w: 220, h: 76 };
  if (node.type === "systemMoreNode") return { w: 84, h: 34 };
  const name = ((node.data as { link?: { name?: string }; flow?: { name?: string } } | undefined)?.link?.name ??
    (node.data as { flow?: { name?: string } } | undefined)?.flow?.name ??
    "") as string;
  const w = Math.min(236, Math.max(150, Math.round(name.length * 6.6) + 64));
  return { w, h: 64 };
}

export function nodeRect(node: { type?: string; data?: unknown; position: LayoutPoint }, compact?: boolean): Rect {
  const size = estimateNodeSize(node, compact);
  return { x: node.position.x, y: node.position.y, w: size.w, h: size.h };
}

const EPS = 1;

/** Whether the axis-aligned segment a→b passes through the inside of rect (touching the border is fine). */
export function segmentHitsRect(a: LayoutPoint, b: LayoutPoint, r: Rect, pad = 2): boolean {
  // Edges end on a card border (a handle), so the padding only grows the sides parallel to the segment.
  const horizontal = Math.abs(a.y - b.y) < EPS;
  const left = r.x - (horizontal ? 0 : pad);
  const right = r.x + r.w + (horizontal ? 0 : pad);
  const top = r.y - (horizontal ? pad : 0);
  const bottom = r.y + r.h + (horizontal ? pad : 0);
  if (Math.abs(a.y - b.y) < EPS) {
    if (a.y <= top || a.y >= bottom) return false;
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    return x1 > left + EPS && x0 < right - EPS;
  }
  if (Math.abs(a.x - b.x) < EPS) {
    if (a.x <= left || a.x >= right) return false;
    const y0 = Math.min(a.y, b.y);
    const y1 = Math.max(a.y, b.y);
    return y1 > top + EPS && y0 < bottom - EPS;
  }
  return false;
}

export function polylineHitsRects(points: LayoutPoint[], rects: Rect[]): boolean {
  for (let i = 1; i < points.length; i += 1) {
    for (const r of rects) if (segmentHitsRect(points[i - 1]!, points[i]!, r)) return true;
  }
  return false;
}

/** Drop consecutive duplicate points. */
export function simplifyPolyline(points: LayoutPoint[]): LayoutPoint[] {
  const out: LayoutPoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.abs(last.x - p.x) > EPS || Math.abs(last.y - p.y) > EPS) out.push(p);
  }
  return out;
}

export type LaneSide = "above" | "below";

export type LaneRouteInput = {
  source: LayoutPoint;
  target: LayoutPoint;
  /** Horizontal lanes the edge may run along (flow y), e.g. the gap above each grid row. */
  lanes: number[];
  /** Preferred lane for this target (usually the gap just above / below its row). */
  preferredLane: number;
  obstacles: Rect[];
  compact?: boolean;
  /** "source-bottom": centre bottom → node top. "source-right": node right → node top. "source-top": node top → centre top. */
  kind: "source-bottom" | "source-right" | "source-top";
  /** "source-top" only: y of the lane just above the centre node. */
  approachY?: number;
  /** Extra vertical rails to try (flow x), e.g. just outside the grid. */
  rails?: number[];
};

function dedupeSorted(values: number[]): number[] {
  const out: number[] = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    if (!out.length || Math.abs(out[out.length - 1]! - v) > 1) out.push(v);
  }
  return out;
}

/**
 * Orthogonal route that enters the target through its top handle and never runs through a node.
 * Tries the preferred lane and the fewest bends first; falls back to a rail outside all nodes.
 */
export function routeTopEntry(input: LaneRouteInput): LayoutPoint[] {
  const { source: s, target: t, obstacles } = input;
  const step = input.compact ? 12 : 28;
  const lanes = dedupeSorted([...input.lanes, input.preferredLane]);
  const laneOrder = [...lanes].sort(
    (a, b) => Math.abs(a - input.preferredLane) - Math.abs(b - input.preferredLane)
  );
  const xs = obstacles.flatMap((r) => [r.x, r.x + r.w]);
  const minX = Math.min(s.x, t.x, ...xs);
  const maxX = Math.max(s.x, t.x, ...xs);
  const rails = dedupeSorted([
    ...(input.rails ?? []),
    ...obstacles.flatMap((r) => [r.x - step, r.x + r.w + step]),
    (s.x + t.x) / 2,
    minX - step,
    maxX + step,
  ]);
  const candidates: { points: LayoutPoint[]; score: number }[] = [];
  const consider = (points: LayoutPoint[], lanePenalty: number) => {
    const pts = simplifyPolyline(points);
    if (polylineHitsRects(pts, obstacles)) return;
    let length = 0;
    for (let i = 1; i < pts.length; i += 1) length += Math.abs(pts[i]!.x - pts[i - 1]!.x) + Math.abs(pts[i]!.y - pts[i - 1]!.y);
    candidates.push({ points: pts, score: lanePenalty * 100000 + (pts.length - 2) * 1000 + length });
  };

  laneOrder.forEach((lane, li) => {
    if (input.kind === "source-bottom") {
      // down from the centre, across the lane, down into the node top
      consider([s, { x: s.x, y: lane }, { x: t.x, y: lane }, t], li);
      for (const rail of rails) {
        for (const lane2 of laneOrder) {
          consider(
            [s, { x: s.x, y: lane }, { x: rail, y: lane }, { x: rail, y: lane2 }, { x: t.x, y: lane2 }, t],
            li + (lane2 === input.preferredLane ? 0 : 0.5)
          );
        }
      }
    } else if (input.kind === "source-right") {
      // out of the parent's right side to a rail, along the rail to the lane, across, down into the top
      for (const rail of rails) {
        consider([s, { x: rail, y: s.y }, { x: rail, y: lane }, { x: t.x, y: lane }, t], li);
      }
      consider([s, { x: s.x, y: lane }, { x: t.x, y: lane }, t], li + 0.25);
      // Leave the parent's right side, step into the gap beside it, rise/drop to a lane there (the
      // parent's own row may be blocked by siblings), then cross on that lane.
      const exits = dedupeSorted([s.x + step / 2, s.x + step, ...rails.filter((r) => r > s.x && r < s.x + step * 4)]);
      for (const ex of exits) {
        for (const lane2 of laneOrder) {
          consider([s, { x: ex, y: s.y }, { x: ex, y: lane }, { x: t.x, y: lane }, t], li + 0.1);
          for (const rail of rails) {
            consider(
              [s, { x: ex, y: s.y }, { x: ex, y: lane }, { x: rail, y: lane }, { x: rail, y: lane2 }, { x: t.x, y: lane2 }, t],
              li + (lane2 === input.preferredLane ? 0.2 : 0.6)
            );
          }
        }
      }
    } else {
      const approach = input.approachY ?? t.y - step;
      // up out of the node top to its lane, across to a rail, along the rail, across above the centre, down into it
      for (const rail of rails) {
        consider([s, { x: s.x, y: lane }, { x: rail, y: lane }, { x: rail, y: approach }, { x: t.x, y: approach }, t], li);
      }
    }
  });

  if (candidates.length) {
    candidates.sort((a, b) => a.score - b.score);
    return candidates[0]!.points;
  }
  // Nothing clear: simple lane route (still enters the top).
  const lane = input.preferredLane;
  if (input.kind === "source-top") {
    const approach = input.approachY ?? t.y - step;
    const rail = maxX + step;
    return simplifyPolyline([s, { x: s.x, y: lane }, { x: rail, y: lane }, { x: rail, y: approach }, { x: t.x, y: approach }, t]);
  }
  return simplifyPolyline([s, { x: s.x, y: lane }, { x: t.x, y: lane }, t]);
}

/** Point halfway along a polyline (for a label), preferring a horizontal segment. */
export function polylineLabelPoint(points: LayoutPoint[], preferIndex?: number): LayoutPoint {
  if (points.length < 2) return points[0] ?? { x: 0, y: 0 };
  if (preferIndex !== undefined && preferIndex < points.length - 1) {
    const a = points[preferIndex]!;
    const b = points[preferIndex + 1]!;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  let best = { len: -1, horizontal: false, p: points[0]! };
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const horizontal = Math.abs(a.y - b.y) < EPS;
    const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    if ((horizontal && !best.horizontal) || (horizontal === best.horizontal && len > best.len)) {
      best = { len, horizontal, p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    }
  }
  return best.p;
}
