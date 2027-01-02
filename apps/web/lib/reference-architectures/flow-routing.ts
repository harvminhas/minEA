import { attachToCylinder } from "./diagram-shapes";
/**
 * Shared flow routing + gap sizing for Reference Architecture diagrams.
 *
 * Used by the PNG export (computed layout) and the live canvas (measured DOM rects)
 * so arrows and label pills land in the same places in both.
 *
 * Rules:
 *  - Side-by-side roles (same row): straight horizontal arrow, label centred in the gap.
 *  - Cross-pillar flows: leave/enter the pillar through its right edge. Straight horizontal
 *    to the first card when the cards share a vertical band; otherwise through the pillar
 *    corridor and the gutters between layers.
 *  - Cross-layer flows: orthogonal route through the gutter between layers; the vertical
 *    segment entering the top of a card is nudged clear of that layer's heading.
 */

export interface FlowRect {
  x: number;
  y: number;
  w: number;
  h: number;
  isPillar: boolean;
  /** Data store drawn as a cylinder; lines meet its curved top and bottom. */
  cylinder?: boolean;
}

export interface RoutedFlow {
  d: string;
  labelX: number;
  labelY: number;
  kind: "horizontal" | "cross-pillar" | "vertical";
}

/** Default horizontal gap between role cards in a layer. */
export const ROLE_COL_GAP_DEFAULT = 72;
/** Default horizontal gap between the cross-cutting pillar and the layer stack. */
export const PILLAR_GAP_DEFAULT = 24;
/** Horizontal gap between role cards when a labelled flow runs between them. */
export const ROLE_COL_GAP_WITH_FLOW = 120;
/** Pillar gap when a cross-pillar flow exists (unlabelled). */
export const PILLAR_GAP_WITH_FLOW = 96;

/** Estimated width of a flow label pill (export: 9.5px; live: 10px — slightly generous). */
export function flowLabelPillWidth(label: string | undefined | null): number {
  if (!label) return 12;
  return Math.max(36, label.length * 6.4 + 14);
}

export interface GapFlow {
  from_role_id: string;
  to_role_id: string;
  label?: string;
}

/**
 * Horizontal gap between adjacent role cards in horizontal layers.
 * Widens to fit the longest label of a flow that runs between two roles of the same layer.
 */
export function roleColumnGap(
  flows: readonly GapFlow[],
  /** role id -> id of the horizontal layer that contains it (pillar roles omitted). */
  layerOfRole: ReadonlyMap<string, string>,
  showFlows = true
): number {
  let gap = ROLE_COL_GAP_DEFAULT;
  if (!showFlows) return gap;
  for (const f of flows) {
    const la = layerOfRole.get(f.from_role_id);
    const lb = layerOfRole.get(f.to_role_id);
    if (!la || !lb || la !== lb) continue;
    if (!f.label) continue;
    gap = Math.max(gap, ROLE_COL_GAP_WITH_FLOW, Math.ceil(flowLabelPillWidth(f.label) + 28));
  }
  return gap;
}

/**
 * Gap between the cross-cutting pillar and the horizontal layers.
 * Widens when any flow crosses between a pillar role and a layer role so its label
 * sits fully inside the gap.
 */
export function pillarGap(
  flows: readonly GapFlow[],
  pillarRoleIds: ReadonlySet<string>,
  showFlows = true
): number {
  let gap = PILLAR_GAP_DEFAULT;
  if (!showFlows || pillarRoleIds.size === 0) return gap;
  for (const f of flows) {
    const a = pillarRoleIds.has(f.from_role_id);
    const b = pillarRoleIds.has(f.to_role_id);
    if (a === b) continue;
    gap = Math.max(gap, PILLAR_GAP_WITH_FLOW, Math.ceil(flowLabelPillWidth(f.label) + 36));
  }
  return gap;
}

export interface RouteOptions {
  /**
   * Given a card whose top edge receives a vertical segment, the y-range of that segment,
   * and the preferred x, return an x that avoids the layer heading.
   */
  clearTopX?: (card: FlowRect, preferred: number, yA: number, yB: number) => number;
  /**
   * All role cards. When a side-by-side arrow skips over a card in between (e.g. A -> C
   * with B between them), the label moves into the widest clear stretch of the arrow
   * instead of sitting on top of the middle card.
   */
  obstacles?: readonly FlowRect[];
  /** Width of this flow's label pill. */
  labelWidth?: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function routeFlow(a: FlowRect, b: FlowRect, opts: RouteOptions = {}): RoutedFlow {
  const crossPillar = a.isPillar !== b.isPillar;

  if (crossPillar) {
    const pillar = a.isPillar ? a : b;
    const layer = a.isPillar ? b : a;
    const px = pillar.x + pillar.w; // right edge of the pillar role
    const lx = layer.x; // left edge of the layer role
    const py = pillar.y + pillar.h / 2;
    const ly = layer.y + layer.h / 2;
    const overlapTop = Math.max(pillar.y, layer.y);
    const overlapBottom = Math.min(pillar.y + pillar.h, layer.y + layer.h);
    const midX = (px + lx) / 2;
    if (overlapBottom - overlapTop >= 18 || Math.abs(py - ly) < 14) {
      // Straight horizontal line through the shared vertical band (or near-aligned centres).
      const y =
        overlapBottom - overlapTop >= 18 ? (overlapTop + overlapBottom) / 2 : (py + ly) / 2;
      const d = a.isPillar
        ? `M ${r1(px)} ${r1(y)} L ${r1(lx)} ${r1(y)}`
        : `M ${r1(lx)} ${r1(y)} L ${r1(px)} ${r1(y)}`;
      return { d, labelX: midX, labelY: y, kind: "cross-pillar" };
    }
    // Orthogonal jog entirely inside the gap between pillar and layers.
    const d = a.isPillar
      ? `M ${r1(px)} ${r1(py)} L ${r1(midX)} ${r1(py)} L ${r1(midX)} ${r1(ly)} L ${r1(lx)} ${r1(ly)}`
      : `M ${r1(lx)} ${r1(ly)} L ${r1(midX)} ${r1(ly)} L ${r1(midX)} ${r1(py)} L ${r1(px)} ${r1(py)}`;
    return { d, labelX: midX, labelY: (py + ly) / 2, kind: "cross-pillar" };
  }

  const overlapTop = Math.max(a.y, b.y);
  const overlapBottom = Math.min(a.y + a.h, b.y + b.h);
  const sideBySide =
    overlapBottom - overlapTop > 16 && (a.x + a.w <= b.x + 4 || b.x + b.w <= a.x + 4);
  if (sideBySide) {
    const leftToRight = a.x < b.x;
    const x1 = leftToRight ? a.x + a.w : a.x;
    const x2 = leftToRight ? b.x : b.x + b.w;
    const y = (overlapTop + overlapBottom) / 2;
    const labelX = clearLabelX(Math.min(x1, x2), Math.max(x1, x2), y, a, b, opts);
    return {
      d: `M ${r1(x1)} ${r1(y)} L ${r1(x2)} ${r1(y)}`,
      labelX,
      labelY: y,
      kind: "horizontal",
    };
  }

  // Vertical orthogonal route through the gutter between layers / rows.
  const goingDown = a.y + a.h / 2 < b.y + b.h / 2;
  let x1 = a.x + a.w / 2;
  let x2 = b.x + b.w / 2;
  const y1 = goingDown ? a.y + a.h : a.y;
  const y2 = goingDown ? b.y : b.y + b.h;
  const midY = (y1 + y2) / 2;
  if (opts.clearTopX) {
    if (goingDown) x2 = opts.clearTopX(b, x2, midY, y2);
    else x1 = opts.clearTopX(a, x1, y1, midY);
  }
  return {
    d: `M ${r1(x1)} ${r1(y1)} L ${r1(x1)} ${r1(midY)} L ${r1(x2)} ${r1(midY)} L ${r1(x2)} ${r1(y2)}`,
    labelX: (x1 + x2) / 2,
    labelY: midY,
    kind: "vertical",
  };
}

function sameRect(p: FlowRect, q: FlowRect): boolean {
  return (
    Math.abs(p.x - q.x) < 0.5 &&
    Math.abs(p.y - q.y) < 0.5 &&
    Math.abs(p.w - q.w) < 0.5 &&
    Math.abs(p.h - q.h) < 0.5
  );
}

function clearLabelX(
  left: number,
  right: number,
  y: number,
  a: FlowRect,
  b: FlowRect,
  opts: RouteOptions
): number {
  const mid = (left + right) / 2;
  const obstacles = opts.obstacles;
  if (!obstacles || obstacles.length === 0) return mid;
  const half = (opts.labelWidth ?? 36) / 2;
  // Cards that the horizontal arrow passes through (excluding the two endpoints).
  const blockers = obstacles
    .filter((o) => !sameRect(o, a) && !sameRect(o, b))
    .filter((o) => y > o.y - 2 && y < o.y + o.h + 2 && o.x + o.w > left && o.x < right)
    .map((o) => [o.x - 4, o.x + o.w + 4] as const)
    .sort((p, q) => p[0] - q[0]);
  if (blockers.length === 0) return mid;
  // Clear stretches of the arrow between blockers.
  const stretches: [number, number][] = [];
  let cursor = left;
  for (const [bs, be] of blockers) {
    if (bs > cursor) stretches.push([cursor, Math.min(bs, right)]);
    cursor = Math.max(cursor, be);
  }
  if (cursor < right) stretches.push([cursor, right]);
  let best: { x: number; score: number } | null = null;
  for (const [s0, s1] of stretches) {
    if (s1 - s0 < half * 2 + 4) continue;
    const x = Math.min(Math.max(mid, s0 + half + 2), s1 - half - 2);
    const score = Math.abs(x - mid);
    if (!best || score < best.score) best = { x, score };
  }
  return best ? best.x : mid;
}

// ---------------------------------------------------------------------------
// Diagram-wide layout: route cross-cutting flows around cards, then place labels
// so no label sits on another label, another flow's line, or a role card.
// ---------------------------------------------------------------------------

export interface Point {
  x: number;
  y: number;
}

export interface LayoutFlowInput {
  id: string;
  from: FlowRect;
  to: FlowRect;
  label?: string | null;
  /** Rendered width of the label pill (including padding). */
  labelWidth?: number;
}

export interface LaidOutFlow extends RoutedFlow {
  id: string;
}

export interface LayoutFlowsOptions {
  clearTopX?: RouteOptions["clearTopX"];
  /** All role cards on the diagram. */
  obstacles: readonly FlowRect[];
  /** Height of a label pill. */
  labelHeight?: number;
  /** Layer headings and badges that flows and labels should avoid. */
  avoid?: readonly AvoidBox[];
}

const LABEL_H_DEFAULT = 18;

/** Points of an orthogonal M/L path. */
export function pathPoints(d: string): Point[] {
  const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const pts: Point[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i]!, y: nums[i + 1]! });
  return pts;
}

function pointsToPath(pts: readonly Point[]): string {
  const clean: Point[] = [];
  for (const p of pts) {
    const last = clean[clean.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.05 && Math.abs(last.y - p.y) < 0.05) continue;
    clean.push(p);
  }
  // Drop collinear middle points.
  const out: Point[] = [];
  for (let i = 0; i < clean.length; i++) {
    const p = clean[i]!;
    const a = out[out.length - 1];
    const b = clean[i + 1];
    if (
      a &&
      b &&
      ((Math.abs(a.x - p.x) < 0.05 && Math.abs(p.x - b.x) < 0.05) ||
        (Math.abs(a.y - p.y) < 0.05 && Math.abs(p.y - b.y) < 0.05))
    ) {
      continue;
    }
    out.push(p);
  }
  return out.map((p, i) => `${i === 0 ? "M" : "L"} ${r1(p.x)} ${r1(p.y)}`).join(" ");
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function rectBox(r: FlowRect, pad = 0): Box {
  return { left: r.x - pad, right: r.x + r.w + pad, top: r.y - pad, bottom: r.y + r.h + pad };
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** True when an orthogonal segment passes through the interior of a box. */
function segmentHitsBox(p: Point, q: Point, box: Box): boolean {
  if (Math.abs(p.y - q.y) < 0.6) {
    if (p.y <= box.top || p.y >= box.bottom) return false;
    return Math.max(p.x, q.x) > box.left && Math.min(p.x, q.x) < box.right;
  }
  if (Math.abs(p.x - q.x) < 0.6) {
    if (p.x <= box.left || p.x >= box.right) return false;
    return Math.max(p.y, q.y) > box.top && Math.min(p.y, q.y) < box.bottom;
  }
  return false;
}

export interface AvoidBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Seg {
  p: Point;
  q: Point;
  horizontal: boolean;
}

function segmentsOf(pts: readonly Point[]): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[i + 1]!;
    if (Math.abs(p.x - q.x) < 0.05 && Math.abs(p.y - q.y) < 0.05) continue;
    out.push({ p, q, horizontal: Math.abs(p.y - q.y) < 0.6 });
  }
  return out;
}

/** Length of the stretch where two orthogonal segments run on top of each other (or nearly so). */
function parallelOverlap(a: Seg, b: Seg, tolerance: number): number {
  if (a.horizontal !== b.horizontal) return -Infinity;
  if (a.horizontal) {
    if (Math.abs(a.p.y - b.p.y) > tolerance) return -Infinity;
    return Math.min(Math.max(a.p.x, a.q.x), Math.max(b.p.x, b.q.x)) -
      Math.max(Math.min(a.p.x, a.q.x), Math.min(b.p.x, b.q.x));
  }
  if (Math.abs(a.p.x - b.p.x) > tolerance) return -Infinity;
  return Math.min(Math.max(a.p.y, a.q.y), Math.max(b.p.y, b.q.y)) -
    Math.max(Math.min(a.p.y, a.q.y), Math.min(b.p.y, b.q.y));
}

/** True when two paths have collinear segments that overlap or continue one into the other. */
export function pathsShareCollinearSegment(a: string, b: string): boolean {
  const sa = segmentsOf(pathPoints(a));
  const sb = segmentsOf(pathPoints(b));
  return sa.some((p) => sb.some((q) => parallelOverlap(p, q, 1) >= -0.5));
}

function pointOnSeg(pt: Point, s: Seg, tolerance = 3): boolean {
  const left = Math.min(s.p.x, s.q.x) - tolerance;
  const right = Math.max(s.p.x, s.q.x) + tolerance;
  const top = Math.min(s.p.y, s.q.y) - tolerance;
  const bottom = Math.max(s.p.y, s.q.y) + tolerance;
  return pt.x >= left && pt.x <= right && pt.y >= top && pt.y <= bottom;
}

function perpendicularCrossing(a: Seg, b: Seg): boolean {
  if (a.horizontal === b.horizontal) return false;
  const h = a.horizontal ? a : b;
  const v = a.horizontal ? b : a;
  return (
    v.p.x >= Math.min(h.p.x, h.q.x) - 0.1 &&
    v.p.x <= Math.max(h.p.x, h.q.x) + 0.1 &&
    h.p.y >= Math.min(v.p.y, v.q.y) - 0.1 &&
    h.p.y <= Math.max(v.p.y, v.q.y) + 0.1
  );
}

function inRow(a: FlowRect, b: FlowRect): boolean {
  return Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 16;
}

function uniqueSorted(values: number[]): number[] {
  const sorted = values.map(r1).sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (out.length === 0 || v - out[out.length - 1]! > 0.4) out.push(v);
  }
  return out;
}

/** Lanes spread across a free interval, starting at its centre. */
function lanes(lo: number, hi: number, spacing: number, maxEachSide = 3): number[] {
  if (hi - lo < 6) return [];
  const mid = (lo + hi) / 2;
  const out = [mid];
  for (let k = 1; k <= maxEachSide; k++) {
    for (const sign of [-1, 1]) {
      const v = mid + sign * k * spacing;
      if (v >= lo + 5 && v <= hi - 5) out.push(v);
    }
  }
  return out;
}

interface RowBand {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

function rowBands(cards: readonly FlowRect[]): RowBand[] {
  const sorted = cards.filter((c) => !c.isPillar).slice().sort((a, b) => a.y - b.y);
  const rows: RowBand[] = [];
  for (const c of sorted) {
    const row = rows.find((r) => Math.min(r.bottom, c.y + c.h) - Math.max(r.top, c.y) > 16);
    if (row) {
      row.top = Math.min(row.top, c.y);
      row.bottom = Math.max(row.bottom, c.y + c.h);
      row.left = Math.min(row.left, c.x);
      row.right = Math.max(row.right, c.x + c.w);
    } else {
      rows.push({ top: c.y, bottom: c.y + c.h, left: c.x, right: c.x + c.w });
    }
  }
  return rows.sort((a, b) => a.top - b.top);
}

type Side = "top" | "bottom" | "left" | "right";

interface ExistingRoute {
  pts: Point[];
  segs: Seg[];
}

function existingRoute(pts: Point[]): ExistingRoute {
  return { pts, segs: segmentsOf(pts) };
}

/** Cost of conflicts between one candidate segment and already routed flows. Infinity = unusable. */
function segmentConflict(s: Seg, existing: readonly ExistingRoute[], relaxed = false): number {
  let cost = 0;
  for (const e of existing) {
    for (const o of e.segs) {
      if (s.horizontal === o.horizontal) {
        const overlap = parallelOverlap(s, o, 3);
        if (overlap >= -0.5) {
          if (!relaxed) return Infinity;
          cost += 2000;
        } else if (parallelOverlap(s, o, 7) > 2) {
          cost += 80;
        }
      } else if (perpendicularCrossing(s, o)) {
        cost += 110;
      }
    }
  }
  return cost;
}

/** An edge must visibly leave its own card, not appear to start or end on another edge. */
function endpointConflict(pts: readonly Point[], existing: readonly ExistingRoute[]): boolean {
  if (pts.length < 2) return true;
  const ends = [pts[0]!, pts[pts.length - 1]!];
  for (const e of existing) {
    for (const end of ends) {
      for (const s of e.segs) if (pointOnSeg(end, s, 4)) return true;
      for (const other of [e.pts[0]!, e.pts[e.pts.length - 1]!]) {
        if (Math.abs(end.x - other.x) + Math.abs(end.y - other.y) < 12) return true;
      }
    }
    for (const other of [e.pts[0]!, e.pts[e.pts.length - 1]!]) {
      for (const s of segmentsOf(pts)) if (pointOnSeg(other, s, 4)) return true;
    }
  }
  return false;
}

function crossesAnyCard(pts: readonly Point[], cards: readonly FlowRect[]): boolean {
  for (const s of segmentsOf(pts)) {
    for (const c of cards) {
      if (segmentHitsBox(s.p, s.q, rectBox(c, -0.5))) return true;
    }
  }
  return false;
}

/** Inter-layer horizontal runs should stay in the gutters between rows. */
function rowInteriorCost(s: Seg, f: LayoutFlowInput, rows: readonly RowBand[]): number {
  if (!s.horizontal) return 0;
  const a = f.from;
  const b = f.to;
  for (const row of rows) {
    if (s.p.y <= row.top - 1 || s.p.y >= row.bottom + 1) continue;
    const left = Math.min(s.p.x, s.q.x);
    const right = Math.max(s.p.x, s.q.x);
    if (right <= row.left - 1 || left >= row.right + 1) continue;
    if (!a.isPillar && !b.isPillar && inRow(a, b) && s.p.y >= a.y - 1 && s.p.y <= a.y + a.h + 1) {
      continue;
    }
    if (a.isPillar !== b.isPillar) {
      // A cross-cutting flow may enter the left side of a card directly from the pillar corridor.
      const layer = a.isPillar ? b : a;
      if (s.p.y >= layer.y && s.p.y <= layer.y + layer.h && right <= layer.x + 0.5 && Math.abs(layer.x - row.left) < 2) {
        continue;
      }
    }
    return 500 + Math.abs(right - left);
  }
  return 0;
}

function headingHits(s: Seg, avoid: readonly AvoidBox[]): boolean {
  return avoid.some((h) => segmentHitsBox(s.p, s.q, { left: h.x - 2, right: h.x + h.w + 2, top: h.y, bottom: h.y + h.h }));
}

function routeUsable(
  pts: readonly Point[],
  f: LayoutFlowInput,
  cards: readonly FlowRect[],
  rows: readonly RowBand[],
  existing: readonly ExistingRoute[],
  avoid: readonly AvoidBox[]
): boolean {
  if (pts.length < 2 || crossesAnyCard(pts, cards) || endpointConflict(pts, existing)) return false;
  for (const s of segmentsOf(pts)) {
    if (!Number.isFinite(segmentConflict(s, existing))) return false;
    if (rowInteriorCost(s, f, rows) > 0) return false;
    if (headingHits(s, avoid)) return false;
  }
  return true;
}

class RouterHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size(): number {
    return this.ids.length;
  }
  push(id: number, key: number): void {
    let i = this.ids.length;
    this.ids.push(id);
    this.keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.ids[i] = this.ids[p]!;
      this.keys[i] = this.keys[p]!;
      i = p;
    }
    this.ids[i] = id;
    this.keys[i] = key;
  }
  pop(): number {
    const top = this.ids[0]!;
    const id = this.ids.pop()!;
    const key = this.keys.pop()!;
    if (this.ids.length > 0) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        if (l >= this.ids.length) break;
        const c = r < this.ids.length && this.keys[r]! < this.keys[l]! ? r : l;
        if (this.keys[c]! >= key) break;
        this.ids[i] = this.ids[c]!;
        this.keys[i] = this.keys[c]!;
        i = c;
      }
      this.ids[i] = id;
      this.keys[i] = key;
    }
    return top;
  }
}

const SIDE_STEP: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

// 0 = right, 1 = left, 2 = down, 3 = up
const DIR_VECTOR: Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

function sideDirection(side: Side): number {
  return side === "right" ? 0 : side === "left" ? 1 : side === "bottom" ? 2 : 3;
}

function preferredSides(card: FlowRect, other: FlowRect): Side[] {
  if (card.isPillar && !other.isPillar) return ["right"];
  if (!card.isPillar && other.isPillar) {
    return other.y + other.h / 2 < card.y + card.h / 2
      ? ["top", "left", "bottom"]
      : ["bottom", "left", "top"];
  }
  if (inRow(card, other)) {
    return other.x >= card.x ? ["right", "top", "bottom"] : ["left", "top", "bottom"];
  }
  return other.y >= card.y ? ["bottom"] : ["top"];
}

function sidePenalty(card: FlowRect, other: FlowRect, side: Side): number {
  if (!card.isPillar && other.isPillar) {
    const above = other.y + other.h / 2 < card.y + card.h / 2;
    if (side === "top") return above ? 0 : 80;
    if (side === "bottom") return above ? 80 : 0;
    if (side === "left") return 110;
    return 250;
  }
  const preferred = preferredSides(card, other);
  const idx = preferred.indexOf(side);
  if (idx >= 0) return idx === 0 ? 0 : 35;
  if (card.isPillar && !other.isPillar) return side === "left" ? 1000 : 300;
  return 350;
}

function clampInset(lo: number, hi: number, v: number): number {
  const inset = Math.min(14, (hi - lo) / 4);
  return Math.max(lo + inset, Math.min(hi - inset, v));
}

interface VerticalChannel {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface RouterGrid {
  xs: number[];
  ys: number[];
  rows: RowBand[];
  channels: VerticalChannel[];
}

function buildRouterGrid(cards: readonly FlowRect[], avoid: readonly AvoidBox[]): RouterGrid {
  const rows = rowBands(cards);
  const xs: number[] = [];
  const ys: number[] = [];
  const channels: VerticalChannel[] = [];
  if (cards.length === 0) return { xs, ys, rows, channels };

  for (const c of cards) {
    xs.push(c.x + c.w / 2, c.x + c.w * 0.3, c.x + c.w * 0.7);
    ys.push(c.y + c.h / 2);
  }

  // Horizontal channels between rows (and above / below the stack).
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (i + 1 < rows.length) {
      const next = rows[i + 1]!;
      ys.push(...lanes(row.bottom, next.top, 14, 2));
    }
  }
  if (rows.length) {
    ys.push(rows[0]!.top - 12, rows[0]!.top - 22);
    const last = rows[rows.length - 1]!;
    ys.push(last.bottom + 12, last.bottom + 22);
  }

  // Vertical channels between cards in each row.
  for (const row of rows) {
    const inThis = cards
      .filter((c) => !c.isPillar && Math.min(row.bottom, c.y + c.h) - Math.max(row.top, c.y) > 16)
      .sort((a, b) => a.x - b.x);
    for (let i = 0; i + 1 < inThis.length; i++) {
      xs.push(...lanes(inThis[i]!.x + inThis[i]!.w, inThis[i + 1]!.x, 22, 2));
      channels.push({ left: inThis[i]!.x + inThis[i]!.w, right: inThis[i + 1]!.x, top: row.top - 20, bottom: row.bottom + 20 });
    }
  }

  const pillars = cards.filter((c) => c.isPillar);
  const stack = cards.filter((c) => !c.isPillar);
  if (pillars.length && stack.length) {
    const pillarRight = Math.max(...pillars.map((p) => p.x + p.w));
    const stackLeft = Math.min(...stack.map((s) => s.x));
    xs.push(...lanes(pillarRight, stackLeft, 22, 2));
    channels.push({
      left: pillarRight,
      right: stackLeft,
      top: Math.min(...cards.map((c) => c.y)) - 30,
      bottom: Math.max(...cards.map((c) => c.y + c.h)) + 30,
    });
  }
  const minX = Math.min(...cards.map((c) => c.x));
  const maxX = Math.max(...cards.map((c) => c.x + c.w));
  xs.push(minX - 10, maxX + 10, maxX + 20);
  if (stack.length) {
    const stackLeft = Math.min(...stack.map((s) => s.x));
    xs.push(stackLeft - 8);
  }

  // Channels between stacked pillar cards.
  const sortedPillars = pillars.slice().sort((a, b) => a.y - b.y);
  for (let i = 0; i + 1 < sortedPillars.length; i++) {
    const a = sortedPillars[i]!;
    const b = sortedPillars[i + 1]!;
    ys.push(...lanes(a.y + a.h, b.y, 8, 1));
  }

  for (const h of avoid) {
    xs.push(h.x - 8, h.x + h.w + 8);
  }

  return { xs: uniqueSorted(xs), ys: uniqueSorted(ys), rows, channels };
}

function nearestIndex(values: readonly number[], value: number): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    if (Math.abs(values[i]! - value) < Math.abs(values[best]! - value)) best = i;
  }
  return best;
}

/** Orthogonal visibility-grid A*: avoids cards and keeps each flow on its own segments. */
function findOrthogonalRoute(
  f: LayoutFlowInput,
  cards: readonly FlowRect[],
  grid: RouterGrid,
  existing: readonly ExistingRoute[],
  avoid: readonly AvoidBox[],
  relaxed = false
): RoutedFlow | null {
  const a = f.from;
  const b = f.to;
  const xsSet = grid.xs.slice();
  const ysSet = grid.ys.slice();

  // Extra port positions so a wide card can connect straight to another card's centre.
  const extraX: number[] = [];
  const extraY: number[] = [];
  for (const [c, o] of [[a, b], [b, a]] as const) {
    const ox = o.x + o.w / 2;
    const oy = o.y + o.h / 2;
    if (ox > c.x + 12 && ox < c.x + c.w - 12) extraX.push(ox);
    if (oy > c.y + 12 && oy < c.y + c.h - 12) extraY.push(oy);
  }

  const baseXs = uniqueSorted(xsSet.concat(extraX));
  const baseYs = uniqueSorted(ysSet.concat(extraY));

  interface PortSpec {
    at: Point;
    outer: Point;
    side: Side;
    penalty: number;
  }

  const makePorts = (c: FlowRect, o: FlowRect): PortSpec[] => {
    const ports: PortSpec[] = [];
    const sides: Side[] = ["top", "bottom", "left", "right"];
    for (const side of sides) {
      const verticalSide = side === "top" || side === "bottom";
      const lo = verticalSide ? c.x : c.y;
      const hi = verticalSide ? c.x + c.w : c.y + c.h;
      const centre = (lo + hi) / 2;
      const positions: number[] = [centre];
      const offset = Math.min((hi - lo) * 0.22, 70);
      positions.push(centre - offset, centre + offset, centre - offset / 2, centre + offset / 2);

      if (verticalSide) {
        const otherCentre = o.x + o.w / 2;
        if (otherCentre > lo + 12 && otherCentre < hi - 12) positions.push(otherCentre);
        // Channel positions inside a wide card let an edge run straight into a gap
        // between cards in the next row.
        for (const ch of grid.channels) {
          const x = (ch.left + ch.right) / 2;
          if (x > lo + 14 && x < hi - 14) positions.push(x);
        }
      } else {
        const otherCentre = o.y + o.h / 2;
        if (otherCentre > lo + 12 && otherCentre < hi - 12) positions.push(otherCentre);
      }

      let chosen = uniqueSorted(positions.map((v) => clampInset(lo, hi, v)));
      if (verticalSide && side === "top") {
        for (const v of chosen.slice()) {
          const stubY = side === "top" ? c.y - 30 : c.y + c.h;
          const blocked = avoid.some(
            (h) => v >= h.x - 4 && v <= h.x + h.w + 4 && h.y + h.h >= stubY - 20 && h.y <= c.y
          );
          if (blocked) {
            for (const h of avoid) {
              if (v >= h.x - 4 && v <= h.x + h.w + 4) {
                chosen.push(clampInset(lo, hi, h.x - 8));
                chosen.push(clampInset(lo, hi, h.x + h.w + 8));
              }
            }
          }
        }
        chosen = uniqueSorted(chosen);
      }

      for (const v of chosen) {
        const at: Point =
          side === "top"
            ? { x: r1(v), y: r1(c.y) }
            : side === "bottom"
              ? { x: r1(v), y: r1(c.y + c.h) }
              : side === "left"
                ? { x: r1(c.x), y: r1(v) }
                : { x: r1(c.x + c.w), y: r1(v) };
        const step = SIDE_STEP[side];

        // Stub length: stop before the next card in that direction.
        let stub = verticalSide ? 20 : 16;
        for (const k of cards) {
          if (sameRect(k, c)) continue;
          if (side === "bottom" && at.x > k.x && at.x < k.x + k.w && k.y >= at.y) {
            stub = Math.min(stub, (k.y - at.y) / 2);
          } else if (side === "top" && at.x > k.x && at.x < k.x + k.w && k.y + k.h <= at.y) {
            stub = Math.min(stub, (at.y - (k.y + k.h)) / 2);
          } else if (side === "right" && at.y > k.y && at.y < k.y + k.h && k.x >= at.x) {
            stub = Math.min(stub, (k.x - at.x) / 2);
          } else if (side === "left" && at.y > k.y && at.y < k.y + k.h && k.x + k.w <= at.x) {
            stub = Math.min(stub, (at.x - (k.x + k.w)) / 2);
          }
        }
        if (stub < 2) continue;
        const outer = { x: r1(at.x + step.x * stub), y: r1(at.y + step.y * stub) };
        const penalty = sidePenalty(c, o, side) + Math.abs(v - centre) * 1.4;
        ports.push({ at, outer, side, penalty });
      }
    }
    return ports;
  };

  const terminalSeg = (p: PortSpec): Seg => ({
    p: p.at,
    q: p.outer,
    horizontal: p.side === "left" || p.side === "right",
  });

  const portAvailable = (p: PortSpec): boolean => {
    const s = terminalSeg(p);
    if (crossesAnyCard([p.at, p.outer], cards)) return false;
    if (relaxed) return true;
    if (!Number.isFinite(segmentConflict(s, existing))) return false;
    for (const e of existing) {
      if (e.segs.some((o) => pointOnSeg(p.at, o, 4))) return false;
      for (const other of [e.pts[0]!, e.pts[e.pts.length - 1]!]) {
        if (Math.abs(p.at.x - other.x) + Math.abs(p.at.y - other.y) < 12) return false;
      }
    }
    return true;
  };

  const starts = makePorts(a, b).filter(portAvailable);
  const ends = makePorts(b, a).filter(portAvailable);
  if (starts.length === 0 || ends.length === 0) return null;

  // Keep the number of port stubs manageable: use the best ports, plus alternatives.
  const limitPorts = (ports: PortSpec[]): PortSpec[] => {
    const out: PortSpec[] = [];
    for (const side of ["top", "bottom", "left", "right"] as Side[]) {
      const list = ports.filter((p) => p.side === side).sort((p, q) => p.penalty - q.penalty);
      out.push(...list.slice(0, 8));
    }
    return out;
  };
  const srcPorts = limitPorts(starts);
  const dstPorts = limitPorts(ends);

  const xs = uniqueSorted(baseXs.concat(srcPorts.map((p) => p.outer.x), dstPorts.map((p) => p.outer.x)));
  const ys = uniqueSorted(baseYs.concat(srcPorts.map((p) => p.outer.y), dstPorts.map((p) => p.outer.y)));
  const nx = xs.length;
  const ny = ys.length;


  const insideCard = new Uint8Array(nx * ny);
  for (let yi = 0; yi < ny; yi++) {
    for (let xi = 0; xi < nx; xi++) {
      const x = xs[xi]!;
      const y = ys[yi]!;
      for (const c of cards) {
        if (x > c.x - 1 && x < c.x + c.w + 1 && y > c.y - 1 && y < c.y + c.h + 1) {
          insideCard[yi * nx + xi] = 1;
          break;
        }
      }
    }
  }

  // Cached transition costs for horizontal (rightward) and vertical (downward) grid edges.
  const hCost = new Float64Array(nx * ny).fill(NaN);
  const vCost = new Float64Array(nx * ny).fill(NaN);
  const minX = Math.min(...cards.map((c) => c.x));
  const maxX = Math.max(...cards.map((c) => c.x + c.w));
  const minY = Math.min(...cards.map((c) => c.y));
  const maxY = Math.max(...cards.map((c) => c.y + c.h));

  const edgeCost = (xi: number, yi: number, dir: number): number => {
    let hx = xi;
    let hy = yi;
    if (dir === 1) hx = xi - 1;
    if (dir === 3) hy = yi - 1;
    const horizontal = dir < 2;
    const cache = horizontal ? hCost : vCost;
    const idx = hy * nx + hx;
    const cached = cache[idx]!;
    if (!Number.isNaN(cached)) return cached;
    const p = { x: xs[hx]!, y: ys[hy]! };
    const q = horizontal ? { x: xs[hx + 1]!, y: ys[hy]! } : { x: xs[hx]!, y: ys[hy + 1]! };
    const s: Seg = { p, q, horizontal };
    let cost = Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
    const mx = (p.x + q.x) / 2;
    const my = (p.y + q.y) / 2;
    if (
      crossesAnyCard([p, q], cards) ||
      cards.some((c) => horizontal
        ? (Math.abs(p.y - c.y) < 1 || Math.abs(p.y - c.y - c.h) < 1) && mx > c.x && mx < c.x + c.w
        : (Math.abs(p.x - c.x) < 1 || Math.abs(p.x - c.x - c.w) < 1) && my > c.y && my < c.y + c.h)
    ) {
      cost = Infinity;
    } else {
      cost += rowInteriorCost(s, f, grid.rows);
      if (headingHits(s, avoid)) cost += 400;
      // Keep parallel runs away from card borders and inside the gutters.
      const len = Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
      let near = false;
      for (const c of cards) {
        if (horizontal) {
          const overlap = Math.min(Math.max(p.x, q.x), c.x + c.w) - Math.max(Math.min(p.x, q.x), c.x);
          if (overlap > 1 && (Math.abs(p.y - c.y) < 18 || Math.abs(p.y - (c.y + c.h)) < 18)) near = true;
        } else {
          const overlap = Math.min(Math.max(p.y, q.y), c.y + c.h) - Math.max(Math.min(p.y, q.y), c.y);
          if (overlap > 1 && (Math.abs(p.x - c.x) < 16 || Math.abs(p.x - (c.x + c.w)) < 16)) near = true;
        }
        if (near) break;
      }
      if (near) cost += len * 1.2;
      if (horizontal) {
        for (let ri = 0; ri + 1 < grid.rows.length; ri++) {
          const upper = grid.rows[ri]!;
          const lower = grid.rows[ri + 1]!;
          if (p.y > upper.bottom && p.y < lower.top) {
            const mid = (upper.bottom + lower.top) / 2;
            cost += len * Math.abs(p.y - mid) / 60;
            break;
          }
        }
      }
      if (!horizontal) {
        for (const ch of grid.channels) {
          if (p.x > ch.left && p.x < ch.right && my >= ch.top && my <= ch.bottom) {
            const mid = (ch.left + ch.right) / 2;
            cost += len * Math.min(1.5, Math.abs(p.x - mid) / 55);
            break;
          }
        }
      }
      const conflict = segmentConflict(s, existing, relaxed);
      cost += conflict;
      for (const e of existing) {
        for (const end of [e.pts[0]!, e.pts[e.pts.length - 1]!]) {
          if (pointOnSeg(end, s, 3)) cost += 600;
        }
      }
      // Prefer staying within the diagram.
      if (mx < minX || mx > maxX || my < minY || my > maxY) {
        cost += (Math.abs(p.x - q.x) + Math.abs(p.y - q.y)) * 1.5 + 20;
      }
    }
    cache[idx] = cost;
    return cost;
  };

  const stateCount = nx * ny * 4;
  const dist = new Float64Array(stateCount).fill(Infinity);
  const prev = new Int32Array(stateCount).fill(-1);
  const startOf = new Int32Array(stateCount).fill(-1);
  const heap = new RouterHeap();
  const bendCost = 85;

  const heuristic = (xi: number, yi: number): number => {
    const x = xs[xi]!;
    const y = ys[yi]!;
    const dx = Math.max(b.x - x, 0, x - (b.x + b.w));
    const dy = Math.max(b.y - y, 0, y - (b.y + b.h));
    return dx + dy;
  };

  srcPorts.forEach((p, pi) => {
    const xi = nearestIndex(xs, p.outer.x);
    const yi = nearestIndex(ys, p.outer.y);
    const dir = sideDirection(p.side);
    const state = (yi * nx + xi) * 4 + dir;
    const s = terminalSeg(p);
    const conflict = segmentConflict(s, existing, relaxed);
    const cost =
      p.penalty +
      Math.abs(p.at.x - p.outer.x) +
      Math.abs(p.at.y - p.outer.y) +
      conflict +
      (headingHits(s, avoid) ? 400 : 0);
    if (cost < dist[state]!) {
      dist[state] = cost;
      startOf[state] = pi;
      heap.push(state, cost + heuristic(xi, yi));
    }
  });

  const targets = new Map<number, number[]>();
  dstPorts.forEach((p, pi) => {
    const xi = nearestIndex(xs, p.outer.x);
    const yi = nearestIndex(ys, p.outer.y);
    const key = yi * nx + xi;
    const list = targets.get(key);
    if (list) list.push(pi);
    else targets.set(key, [pi]);
  });

  let bestCost = Infinity;
  let bestState = -1;
  let bestTarget = -1;

  while (heap.size > 0) {
    const state = heap.pop();
    const node = state >> 2;
    const dir = state & 3;
    const current = dist[state]!;
    if (current >= bestCost) continue;
    const xi = node % nx;
    const yi = (node - xi) / nx;

    const targetList = targets.get(node);
    if (targetList) {
      for (const ti of targetList) {
        const p = dstPorts[ti]!;
        const into = sideDirection(p.side) ^ 1;
        let turn = 0;
        if (dir === (into ^ 1)) turn = bendCost * 2;
        else if (dir !== into) turn = bendCost;
        const s = terminalSeg(p);
        const total =
          current +
          turn +
          p.penalty +
          Math.abs(p.at.x - p.outer.x) +
          Math.abs(p.at.y - p.outer.y) +
          segmentConflict(s, existing, relaxed) +
          (headingHits(s, avoid) ? 400 : 0);
        if (total < bestCost) {
          bestCost = total;
          bestState = state;
          bestTarget = ti;
        }
      }
    }

    for (let nd = 0; nd < 4; nd++) {
      if (nd === (dir ^ 1)) continue;
      const vec = DIR_VECTOR[nd]!;
      const tx = xi + vec.x;
      const ty = yi + vec.y;
      if (tx < 0 || ty < 0 || tx >= nx || ty >= ny) continue;
      if (insideCard[ty * nx + tx]) continue;
      const ec = edgeCost(xi, yi, nd);
      if (!Number.isFinite(ec)) continue;
      const next = (ty * nx + tx) * 4 + nd;
      const nc = current + ec + (nd === dir ? 0 : bendCost);
      if (nc + 1e-6 < dist[next]!) {
        dist[next] = nc;
        prev[next] = state;
        startOf[next] = startOf[state]!;
        heap.push(next, nc + heuristic(tx, ty));
      }
    }
  }

  if (bestState < 0) return null;
  const reversed: Point[] = [];
  let cur = bestState;
  while (cur >= 0) {
    const node = cur >> 2;
    const xi = node % nx;
    const yi = (node - xi) / nx;
    reversed.push({ x: xs[xi]!, y: ys[yi]! });
    cur = prev[cur]!;
  }
  reversed.reverse();
  const start = srcPorts[startOf[bestState]!]!;
  const end = dstPorts[bestTarget]!;
  const pts = [start.at, ...reversed, end.at];
  const d = pointsToPath(pts);
  const clean = pathPoints(d);
  const segs = segmentsOf(clean);

  // Prefer a horizontal segment for the label; otherwise the longest segment.
  let labelSeg = segs[0]!;
  let labelScore = -Infinity;
  const lw = f.labelWidth ?? (f.label ? flowLabelPillWidth(f.label) : 12);
  for (const s of segs) {
    const len = Math.abs(s.p.x - s.q.x) + Math.abs(s.p.y - s.q.y);
    const score = s.horizontal ? len + (len >= lw ? 200 : 0) : len;
    if (score > labelScore) {
      labelScore = score;
      labelSeg = s;
    }
  }
  return {
    d,
    labelX: (labelSeg.p.x + labelSeg.q.x) / 2,
    labelY: (labelSeg.p.y + labelSeg.q.y) / 2,
    kind: routeFlow(a, b).kind,
  };
}

interface LabelItem {
  index: number;
  w: number;
  h: number;
  x: number;
  y: number;
  pts: Point[];
}

function labelBox(x: number, y: number, w: number, h: number, pad = 0): Box {
  return { left: x - w / 2 - pad, right: x + w / 2 + pad, top: y - h / 2 - pad, bottom: y + h / 2 + pad };
}

function placeLabels(items: LabelItem[], allPaths: Point[][], cards: readonly FlowRect[], labelH: number): void {
  const placed: Box[] = [];
  const order = [...items].sort((p, q) => q.w - p.w);
  for (const item of order) {
    const candidates: { x: number; y: number; penalty: number }[] = [];
    const push = (x: number, y: number, penalty: number) => candidates.push({ x, y, penalty });
    push(item.x, item.y, 0);
    const segs: { p: Point; q: Point; len: number }[] = [];
    for (let i = 0; i + 1 < item.pts.length; i++) {
      const p = item.pts[i]!;
      const q = item.pts[i + 1]!;
      segs.push({ p, q, len: Math.abs(p.x - q.x) + Math.abs(p.y - q.y) });
    }
    const longest = Math.max(0, ...segs.map((s) => s.len));
    for (const s of segs) {
      const horizontal = Math.abs(s.p.y - s.q.y) < 0.6;
      const vertical = Math.abs(s.p.x - s.q.x) < 0.6;
      if (!horizontal && !vertical) continue;
      const shortPenalty = s.len < longest ? 6 : 0;
      if (horizontal) {
        const left = Math.min(s.p.x, s.q.x);
        const right = Math.max(s.p.x, s.q.x);
        const fits = right - left >= item.w + 6;
        const ts = fits ? [0.5, 0.38, 0.62, 0.26, 0.74, 0.15, 0.85] : [0.5];
        for (const t of ts) {
          let x = left + (right - left) * t;
          if (fits) x = Math.min(Math.max(x, left + item.w / 2 + 3), right - item.w / 2 - 3);
          const base = shortPenalty + Math.abs(t - 0.5) * 10;
          push(x, s.p.y, base);
          for (const off of [labelH + 3, -(labelH + 3), 2 * labelH + 4, -(2 * labelH + 4)]) {
            push(x, s.p.y + off, base + 40 + Math.abs(off) / 4);
          }
        }
      } else {
        const top = Math.min(s.p.y, s.q.y);
        const bottom = Math.max(s.p.y, s.q.y);
        const fits = bottom - top >= labelH + 4;
        const ts = fits ? [0.5, 0.3, 0.7, 0.15, 0.85] : [0.5];
        for (const t of ts) {
          let y = top + (bottom - top) * t;
          if (fits) y = Math.min(Math.max(y, top + labelH / 2 + 2), bottom - labelH / 2 - 2);
          const base = shortPenalty + Math.abs(t - 0.5) * 10 + 2;
          push(s.p.x, y, base);
          for (const off of [item.w / 2 + 5, -(item.w / 2 + 5)]) {
            push(s.p.x + off, y, base + 40);
          }
        }
      }
    }

    let best: { x: number; y: number; cost: number } | null = null;
    for (const c of candidates) {
      const box = labelBox(c.x, c.y, item.w, item.h);
      let cost = c.penalty;
      for (const other of placed) if (boxesOverlap(labelBox(c.x, c.y, item.w, item.h, 3), other)) cost += 1000;
      for (const card of cards) if (boxesOverlap(box, rectBox(card, 1))) cost += 600;
      allPaths.forEach((pts, pi) => {
        if (pi === item.index) return;
        for (let i = 0; i + 1 < pts.length; i++) {
          if (segmentHitsBox(pts[i]!, pts[i + 1]!, labelBox(c.x, c.y, item.w, item.h, 2))) {
            cost += 300;
            break;
          }
        }
      });
      if (!best || cost < best.cost - 1e-6) best = { x: c.x, y: c.y, cost };
      if (best.cost === 0 && c.penalty === 0) break;
    }
    if (best) {
      item.x = best.x;
      item.y = best.y;
    }
    placed.push(labelBox(item.x, item.y, item.w, item.h));
  }
}

/**
 * Route every flow of a diagram together. Adjacent cards in the same row get a straight
 * horizontal arrow. Other flows keep their simple route when it is clear; otherwise an
 * orthogonal search routes them around cards, through the gutters between layers, on
 * lanes that no other flow occupies. Labels avoid other labels, other flows and cards.
 * Shared by the live canvas and the PNG export.
 */
export function layoutFlows(flows: readonly LayoutFlowInput[], opts: LayoutFlowsOptions): LaidOutFlow[] {
  const cards: FlowRect[] = opts.obstacles.slice();
  for (const f of flows) {
    for (const c of [f.from, f.to]) {
      if (!cards.some((k) => sameRect(k, c))) cards.push(c);
    }
  }
  const avoid = opts.avoid ?? [];
  const labelH = opts.labelHeight ?? LABEL_H_DEFAULT;
  const grid = buildRouterGrid(cards, avoid);
  const existing: ExistingRoute[] = [];
  const routed: LaidOutFlow[] = new Array(flows.length);

  const defaults = flows.map((f) =>
    routeFlow(f.from, f.to, {
      clearTopX: opts.clearTopX,
      obstacles: cards,
      labelWidth: f.labelWidth ?? (f.label ? flowLabelPillWidth(f.label) : 12),
    })
  );

  const priority = (i: number): number => {
    const f = flows[i]!;
    const d = defaults[i]!;
    if (d.kind === "horizontal" && !crossesAnyCard(pathPoints(d.d), cards)) return 0;
    if (d.kind === "cross-pillar" && pathPoints(d.d).length === 2 && routeUsable(pathPoints(d.d), f, cards, grid.rows, [], avoid)) return 1;
    return 2;
  };
  const order = flows.map((_, i) => i).sort((i, j) => priority(i) - priority(j) || i - j);

  for (const i of order) {
    const f = flows[i]!;
    let r = defaults[i]!;
    if (!sameRect(f.from, f.to)) {
      const pts = pathPoints(r.d);
      if (!routeUsable(pts, f, cards, grid.rows, existing, avoid)) {
        let alternative: RoutedFlow | null = null;

        // Bidirectional or conflicting adjacent connections stay straight, on a parallel lane.
        if (r.kind === "horizontal" && !crossesAnyCard(pts, cards)) {
          const top = Math.max(f.from.y, f.to.y);
          const bottom = Math.min(f.from.y + f.from.h, f.to.y + f.to.h);
          const mid = (top + bottom) / 2;
          for (const off of [-14, 14, -24, 24, -8, 8]) {
            const y = mid + off;
            if (y < top + 6 || y > bottom - 6) continue;
            const candidate = [{ x: pts[0]!.x, y }, { x: pts[pts.length - 1]!.x, y }];
            if (routeUsable(candidate, f, cards, grid.rows, existing, avoid)) {
              alternative = { ...r, d: pointsToPath(candidate), labelY: y };
              break;
            }
          }
        }

        if (!alternative) alternative = findOrthogonalRoute(f, cards, grid, existing, avoid, false);
        if (!alternative) alternative = findOrthogonalRoute(f, cards, grid, existing, avoid, true);
        if (alternative) r = alternative;
      }
    }
    existing.push(existingRoute(pathPoints(r.d)));
    routed[i] = { ...r, id: f.id };
  }

  flows.forEach((f, i) => {
    if (!f.from.cylinder && !f.to.cylinder) return;
    const pts = pathPoints(routed[i]!.d);
    if (pts.length < 2) return;
    if (f.from.cylinder) pts[0] = attachToCylinder(pts[0]!, pts[1]!, f.from);
    const last = pts.length - 1;
    if (f.to.cylinder) pts[last] = attachToCylinder(pts[last]!, pts[last - 1]!, f.to);
    routed[i]!.d = pts.map((p, j) => `${j === 0 ? "M" : "L"} ${r1(p.x)} ${r1(p.y)}`).join(" ");
  });

  const allPaths = routed.map((r) => pathPoints(r.d));
  const items: LabelItem[] = [];
  flows.forEach((f, i) => {
    if (!f.label) return;
    const w = f.labelWidth ?? flowLabelPillWidth(f.label);
    items.push({ index: i, w, h: labelH, x: routed[i]!.labelX, y: routed[i]!.labelY, pts: allPaths[i]! });
  });
  const labelObstacles: FlowRect[] = cards.concat(avoid.map((h) => ({ ...h, isPillar: false })));
  placeLabels(items, allPaths, labelObstacles, labelH);
  for (const it of items) {
    routed[it.index]!.labelX = r1(it.x);
    routed[it.index]!.labelY = r1(it.y);
  }
  return routed;
}
