/** Distinct shapes used by the system architecture diagram and its PNG export. */

export type ConnectionShapeKind = "Flow" | "API" | "Event";

export const CONNECTION_SHAPES: Record<ConnectionShapeKind, { fill: string; stroke: string; icon: string; paths: string[] }> = {
  Flow: {
    fill: "#eff6ff",
    stroke: "#3b82f6",
    icon: "#1d4ed8",
    paths: ["M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"],
  },
  API: {
    fill: "#f5f3ff",
    stroke: "#8b5cf6",
    icon: "#6d28d9",
    paths: ["M8 4H7a2 2 0 0 0-2 2v3a3 3 0 0 1-2 3 3 3 0 0 1 2 3v3a2 2 0 0 0 2 2h1M16 4h1a2 2 0 0 1 2 2v3a3 3 0 0 0 2 3 3 3 0 0 0-2 3v3a2 2 0 0 1-2 2h-1"],
  },
  Event: {
    fill: "#fff7ed",
    stroke: "#f97316",
    icon: "#c2410c",
    paths: ["M13 2 5 13h6l-1 9 9-12h-6L13 2Z"],
  },
};

export const ENTITY_ICON_PATHS = ["M3 10h18M3 15h18M9 10v10"];
export const ENTITY_ROW_WIDTHS = [62, 44, 54, 38];

export function connectionShapeKind(value: string | undefined | null): ConnectionShapeKind {
  if (value === "API" || value === "api") return "API";
  if (value === "Event" || value === "event") return "Event";
  return "Flow";
}

export function splitConnectionLabel(label: string, kind: ConnectionShapeKind): string {
  const suffix = " · " + kind;
  return label.endsWith(suffix) ? label.slice(0, -suffix.length) : label;
}

export function cylinderRadius(h: number): number {
  return Math.max(4, Math.min(19, h / 5));
}

const n = (v: number) => Math.round(v * 100) / 100;

export function cylinderGeometry(x: number, y: number, w: number, h: number) {
  const ry = cylinderRadius(h);
  const x1 = x + 0.75;
  const x2 = x + w - 0.75;
  const top = y + ry;
  const bot = y + h - ry;
  const k = ((ry - 0.75) * 4) / 3;
  return {
    body: `M ${n(x1)} ${n(top)} V ${n(bot)} C ${n(x1)} ${n(bot + k)} ${n(x2)} ${n(bot + k)} ${n(x2)} ${n(bot)} V ${n(top)} Z`,
    cx: x + w / 2,
    cy: top,
    rx: Math.max(0, w / 2 - 0.75),
    ry: Math.max(0, ry - 0.75),
  };
}

/** Vertical distance from the bounding box to the curved top or bottom at a given x. */
export function cylinderCurveOffset(x: number, r: { x: number; w: number; h: number }): number {
  if (r.w <= 0) return 0;
  const ry = cylinderRadius(r.h);
  const unit = Math.max(-1, Math.min(1, (x - (r.x + r.w / 2)) / (r.w / 2)));
  return ry - ry * Math.sqrt(Math.max(0, 1 - unit * unit));
}

export function cylinderHit(x: number, y: number, w: number, h: number): boolean {
  if (x < 0 || y < 0 || x > w || y > h) return false;
  const off = cylinderCurveOffset(x, { x: 0, w, h });
  return y >= off && y <= h - off;
}

export function attachToCylinder(
  point: { x: number; y: number },
  neighbour: { x: number; y: number },
  r: { x: number; y: number; w: number; h: number }
): { x: number; y: number } {
  const p = { ...point };
  const vertical = Math.abs(point.x - neighbour.x) < 1.5;
  const horizontal = Math.abs(point.y - neighbour.y) < 1.5;
  if (vertical && Math.abs(point.y - r.y) <= 2) {
    p.y = r.y + cylinderCurveOffset(point.x, r);
  } else if (vertical && Math.abs(point.y - (r.y + r.h)) <= 2) {
    p.y = r.y + r.h - cylinderCurveOffset(point.x, r);
  } else if (horizontal && (Math.abs(point.x - r.x) <= 2 || Math.abs(point.x - (r.x + r.w)) <= 2)) {
    const ry = cylinderRadius(r.h);
    let unitY = 0;
    if (point.y < r.y + ry) unitY = (r.y + ry - point.y) / ry;
    else if (point.y > r.y + r.h - ry) unitY = (point.y - (r.y + r.h - ry)) / ry;
    const half = (r.w / 2) * Math.sqrt(Math.max(0, 1 - Math.min(1, unitY) ** 2));
    if (unitY > 0) p.x = Math.abs(point.x - r.x) <= 2 ? r.x + r.w / 2 - half : r.x + r.w / 2 + half;
  }
  return { x: n(p.x), y: n(p.y) };
}

export function chevronPoints(w: number, h: number, x = 0, y = 0): string {
  const p = Math.min(10, h / 2.4);
  const notch = Math.min(8, h / 3);
  return [
    [1, 1],
    [w - p, 1],
    [w - 1, h / 2],
    [w - p, h - 1],
    [1, h - 1],
    [notch, h / 2],
  ]
    .map(([px, py]) => `${n(x + px!)},${n(y + py!)}`)
    .join(" ");
}

/** Width reserved for a connection tag drawn as a line label. */
export function connectionLabelWidth(label: string, exported = false): number {
  return Math.ceil(label.length * (exported ? 6.0 : 6.1) + 46);
}

export function entityCardWidth(name: string): number {
  return Math.max(88, Math.ceil(name.length * 6.4 + 38));
}
