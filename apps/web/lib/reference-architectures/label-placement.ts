import { pathPoints, type Point } from "./flow-routing";

export interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelPlacementInput {
  d: string;
  labelX: number;
  labelY: number;
  /** Omit to leave an unlabelled edge in place (its line is still considered). */
  label?: { w: number; h: number };
}

export interface LabelPlacementOptions {
  cards: readonly LabelRect[];
  headers: readonly LabelRect[];
  bounds?: LabelRect;
}

export function labelRectsOverlap(a: LabelRect, b: LabelRect, pad = 0): boolean {
  return (
    a.x < b.x + b.w + pad - 0.01 &&
    b.x < a.x + a.w + pad - 0.01 &&
    a.y < b.y + b.h + pad - 0.01 &&
    b.y < a.y + a.h + pad - 0.01
  );
}

function distanceToPath(x: number, y: number, pts: readonly Point[]): number {
  if (!pts.length) return 0;
  if (pts.length === 1) return Math.hypot(x - pts[0]!.x, y - pts[0]!.y);
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0;
    const d = Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
    if (d < best) best = d;
  }
  return best;
}

function pathHitsRect(pts: readonly Point[], r: LabelRect): boolean {
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    if (
      Math.max(a.x, b.x) >= r.x &&
      Math.min(a.x, b.x) <= r.x + r.w &&
      Math.max(a.y, b.y) >= r.y &&
      Math.min(a.y, b.y) <= r.y + r.h
    ) {
      if (Math.abs(a.x - b.x) < 0.6 || Math.abs(a.y - b.y) < 0.6) return true;
      // Liang-Barsky clipping for the uncommon diagonal segment.
      let t0 = 0;
      let t1 = 1;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      let inside = true;
      for (const [p, q] of [
        [-dx, a.x - r.x],
        [dx, r.x + r.w - a.x],
        [-dy, a.y - r.y],
        [dy, r.y + r.h - a.y],
      ] as const) {
        if (p === 0) {
          if (q < 0) {
            inside = false;
            break;
          }
        } else {
          const t = q / p;
          if (p < 0) t0 = Math.max(t0, t);
          else t1 = Math.min(t1, t);
          if (t0 > t1) {
            inside = false;
            break;
          }
        }
      }
      if (inside) return true;
    }
  }
  return false;
}

/**
 * Place system architecture edge labels without covering other labels, cards or
 * layer header bands. Shared by the live diagram and PNG export; fully deterministic.
 */
export function placeSystemLabels(
  flows: readonly LabelPlacementInput[],
  opts: LabelPlacementOptions
): { labelX: number; labelY: number }[] {
  const paths = flows.map((f) => pathPoints(f.d));
  const blocked = [...opts.cards, ...opts.headers];
  const labelled = flows.flatMap((f, i) => (f.label ? [i] : []));
  const gap = 3;

  const rectAt = (i: number, x: number, y: number): LabelRect => {
    const { w, h } = flows[i]!.label!;
    return { x: x - w / 2, y: y - h / 2, w, h };
  };

  const run = (order: readonly number[]) => {
    const result = flows.map((f) => ({ labelX: f.labelX, labelY: f.labelY }));
    const placed: LabelRect[] = [];
    const failed: number[] = [];

    for (const i of order) {
      const f = flows[i]!;
      const { w, h } = f.label!;
      const pts = paths[i]!;
      const free = (x: number, y: number): boolean => {
        const r = rectAt(i, x, y);
        const b = opts.bounds;
        if (b && (r.x < b.x || r.y < b.y || r.x + r.w > b.x + b.w || r.y + r.h > b.y + b.h)) return false;
        for (const o of placed) if (labelRectsOverlap(r, o, gap)) return false;
        for (const o of blocked) if (labelRectsOverlap(r, o, 1)) return false;
        return true;
      };

      const candidates: { x: number; y: number; cost: number }[] = [];
      const seen = new Set<string>();
      const add = (rawX: number, rawY: number) => {
        const x = Math.round(rawX * 10) / 10;
        const y = Math.round(rawY * 10) / 10;
        const key = x + "," + y;
        if (seen.has(key)) return;
        seen.add(key);
        const d = distanceToPath(x, y, pts);
        // Labels sit best on their own edge; displaced labels should stay close to it.
        const cost = d * 2.2 + (d > 1 ? 12 : 0) + Math.hypot(x - f.labelX, y - f.labelY) * 0.12;
        candidates.push({ x, y, cost });
      };

      add(f.labelX, f.labelY);
      const anchors: Point[] = [{ x: f.labelX, y: f.labelY }];
      for (let s = 0; s + 1 < pts.length; s++) {
        const p = pts[s]!;
        const q = pts[s + 1]!;
        const len = Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
        const steps = Math.max(2, Math.min(40, Math.ceil(len / 16)));
        for (let k = 0; k <= steps; k++) {
          anchors.push({ x: p.x + ((q.x - p.x) * k) / steps, y: p.y + ((q.y - p.y) * k) / steps });
        }
      }

      for (const a of anchors) {
        add(a.x, a.y);
        for (const level of [1, 2, 3]) {
          const dy = level * (h + gap + 1);
          add(a.x, a.y - dy);
          add(a.x, a.y + dy);
        }
        for (const dx of [w / 4, w / 2, w / 2 + gap + 1]) {
          add(a.x - dx, a.y);
          add(a.x + dx, a.y);
          add(a.x - dx, a.y - h - gap - 1);
          add(a.x + dx, a.y - h - gap - 1);
          add(a.x - dx, a.y + h + gap + 1);
          add(a.x + dx, a.y + h + gap + 1);
        }
      }

      // Snap beside nearby obstacles and already placed labels, which finds narrow free spaces.
      const nearby = [...blocked, ...placed].filter((o) => {
        const xs = pts.length ? pts.map((p) => p.x) : [f.labelX];
        const ys = pts.length ? pts.map((p) => p.y) : [f.labelY];
        return (
          o.x < Math.max(...xs) + w * 1.5 &&
          o.x + o.w > Math.min(...xs) - w * 1.5 &&
          o.y < Math.max(...ys) + h * 5 &&
          o.y + o.h > Math.min(...ys) - h * 5
        );
      });
      const stride = Math.max(1, Math.ceil(anchors.length / 24));
      const snapAnchors = anchors.filter((_, k) => k % stride === 0);
      for (const o of nearby) {
        for (const a of snapAnchors) {
          add(a.x, o.y - h / 2 - gap - 0.2);
          add(a.x, o.y + o.h + h / 2 + gap + 0.2);
          add(o.x - w / 2 - gap - 0.2, a.y);
          add(o.x + o.w + w / 2 + gap + 0.2, a.y);
        }
        for (const p of placed) {
          // Corners between two adjacent blockers.
          const x1 = p.x - w / 2 - gap - 0.2;
          const x2 = p.x + p.w + w / 2 + gap + 0.2;
          const y1 = o.y - h / 2 - gap - 0.2;
          const y2 = o.y + o.h + h / 2 + gap + 0.2;
          for (const x of [x1, x2]) {
            for (const y of [y1, y2]) {
              if (distanceToPath(x, y, pts) <= 100) add(x, y);
            }
          }
        }
      }

      candidates.sort((a, b) => a.cost - b.cost || a.y - b.y || a.x - b.x);
      let best: { x: number; y: number; cost: number } | null = null;
      let checked = 0;
      for (const c of candidates) {
        if (best && c.cost >= best.cost) break;
        if (!free(c.x, c.y)) continue;
        const r = rectAt(i, c.x, c.y);
        let crossings = 0;
        for (let j = 0; j < paths.length; j++) {
          if (j !== i && pathHitsRect(paths[j]!, r)) crossings++;
        }
        const cost = c.cost + crossings * 28;
        if (!best || cost < best.cost) best = { x: c.x, y: c.y, cost };
        checked++;
        if (crossings === 0 || checked >= 40) break;
      }

      if (!best) {
        // Last resort: search a wider area of the diagram for the nearest free position.
        const b = opts.bounds;
        let nearest = Infinity;
        const minX = b ? b.x + w / 2 : f.labelX - 900;
        const maxX = b ? b.x + b.w - w / 2 : f.labelX + 900;
        const minY = b ? b.y + h / 2 : f.labelY - 900;
        const maxY = b ? b.y + b.h - h / 2 : f.labelY + 900;
        const stepX = Math.max(16, (maxX - minX) / 120);
        const stepY = Math.max(12, (maxY - minY) / 160);
        for (let y = minY; y <= maxY; y += stepY) {
          for (let x = minX; x <= maxX; x += stepX) {
            const d = Math.hypot(x - f.labelX, y - f.labelY);
            if (d >= nearest) continue;
            const rx = Math.round(x);
            const ry = Math.round(y);
            if (!free(rx, ry)) continue;
            best = { x: rx, y: ry, cost: d };
            nearest = d;
          }
        }
      }

      if (best) result[i] = { labelX: best.x, labelY: best.y };
      else failed.push(i);
      placed.push(rectAt(i, result[i]!.labelX, result[i]!.labelY));
    }
    return { result, failed };
  };

  const initial = [...labelled].sort(
    (a, b) => flows[b]!.label!.w * flows[b]!.label!.h - flows[a]!.label!.w * flows[a]!.label!.h || a - b
  );
  let best = run(initial);
  if (best.failed.length) {
    // Retry with the labels that ran out of space placed first.
    const retry = [...best.failed, ...initial.filter((i) => !best!.failed.includes(i))];
    const next = run(retry);
    if (next.failed.length < best.failed.length) best = next;
  }
  return best.result;
}
