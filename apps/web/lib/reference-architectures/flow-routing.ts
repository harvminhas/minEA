/**
 * Shared flow routing + gap sizing for Reference Architecture diagrams.
 *
 * Used by the PNG export (computed layout) and the live canvas (measured DOM rects)
 * so arrows and label pills land in the same places in both.
 *
 * Rules:
 *  - Side-by-side roles (same row): straight horizontal arrow, label centred in the gap.
 *  - Cross-pillar flows: always leave/enter through the SIDE edges (pillar role right edge
 *    <-> layer role left edge). Straight horizontal when the cards share a vertical band,
 *    otherwise a clean orthogonal jog whose vertical segment stays inside the gap.
 *  - Cross-layer flows: orthogonal route through the gutter between layers; the vertical
 *    segment entering the top of a card is nudged clear of that layer's heading.
 */

export interface FlowRect {
  x: number;
  y: number;
  w: number;
  h: number;
  isPillar: boolean;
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
