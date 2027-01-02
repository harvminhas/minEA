import { collapseSharedSignIn } from "./system-diagram";
import type { MinEAObject } from "@minea/types";
import { computePatternStats, type ReferenceArchitectureSpec } from "./types";
import {
  FLOW_COLORS,
  LAYER_SURFACE,
  PILLAR_ACCENT,
  PILLAR_SURFACE,
  layerAccent,
  type LayerAccent,
} from "./layer-palette";
import { isPlannedObject } from "./slot-create";
import { formatLifecycleLabel } from "./system-diagram";
import { layoutFlows, pillarGap as computePillarGap, roleColumnGap } from "./flow-routing";
import { placeSystemLabels } from "./label-placement";
import {
  CONNECTION_SHAPES,
  ENTITY_ICON_PATHS,
  ENTITY_ROW_WIDTHS,
  chevronPoints,
  connectionLabelWidth,
  connectionShapeKind,
  cylinderGeometry,
  entityCardWidth,
} from "./diagram-shapes";

/**
 * Estimated rendered width of a layer heading (10.5px, weight 600), used to keep
 * vertical flow segments out of the heading. Slightly generous.
 */
function estimateHeadingWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    if (ch === " ") w += 3.2;
    else if (ch === "·") w += 4.5;
    else if (/[0-9]/.test(ch)) w += 6.3;
    else if (/[A-Z]/.test(ch)) w += 7.8;
    else if (/[ijltfrI.,'’]/.test(ch)) w += 3.8;
    else if (/[mwMW]/.test(ch)) w += 9.2;
    else w += 6.4;
  }
  return w + 6;
}

/** Right-aligned layer heading text (layer name · filled count). */
export function layerHeadingText(name: string, filled: number, total: number): string {
  return `${name}  ·  ${filled} of ${total} filled`;
}

/**
 * Inline SVG of the official BuboMap mark (amber rounded square, eagle-owl face),
 * identical geometry to `BuboMapMark` in components/brand/BuboMapLogo.tsx.
 */
export function buboMapLogoSvg(x: number, y: number, size: number): string {
  return (
    `<svg x="${r2(x)}" y="${r2(y)}" width="${size}" height="${size}" viewBox="0 0 28 28" fill="none" aria-label="BuboMap">` +
    `<rect width="28" height="28" rx="6" fill="#b45309"/>` +
    `<path d="M8 9L10.5 5L13 9Z" fill="#fbbf24"/>` +
    `<path d="M15 9L17.5 5L20 9Z" fill="#fbbf24"/>` +
    `<circle cx="10" cy="16" r="4.5" fill="white"/>` +
    `<circle cx="18" cy="16" r="4.5" fill="white"/>` +
    `<circle cx="10" cy="16" r="2.5" fill="#1c1917"/>` +
    `<circle cx="18" cy="16" r="2.5" fill="#1c1917"/>` +
    `<circle cx="11" cy="14.8" r="0.75" fill="white" opacity="0.7"/>` +
    `<circle cx="19" cy="14.8" r="0.75" fill="white" opacity="0.7"/>` +
    `<path d="M12.5 20L14 22.5L15.5 20Z" fill="#fbbf24"/>` +
    `</svg>`
  );
}

/** Compact cue appended to planned slotted systems in the export. */
export const PLANNED_CUE_TEXT = "· Planned";
const PLANNED_CUE_WIDTH = 46;


/** Estimated rendered width of chip text (11px, weight 600). Slightly generous. */
function chipTextWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    if (ch === " ") w += 3.2;
    else if (/[ijltfrI.,'’]/.test(ch)) w += 3.9;
    else if (/[mwMW]/.test(ch)) w += 9.6;
    else if (/[A-Z0-9]/.test(ch)) w += 7.6;
    else w += 6.3;
  }
  return w;
}

/** Greedy word wrap for chip text; a single word wider than the line stays on its own line. */
function wrapChipName(name: string, maxWidth: number): string[] {
  const words = name.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word;
    if (!cur || chipTextWidth(next) <= maxWidth) cur = next;
    else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [name];
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function trunc(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const EXPORT_FONT = "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";

function layerNameWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) {
    if (ch === " ") w += 0.32;
    else if (/[MW@%]/.test(ch)) w += 0.95;
    else if (/[I.,'’:;!]/.test(ch)) w += 0.34;
    else if (/[JLT/-]/.test(ch)) w += 0.66;
    else if (/[0-9]/.test(ch)) w += 0.68;
    else w += 0.75;
  }
  return w * fontSize + Array.from(text).length * fontSize * 0.06;
}

/** Fit a layer name to the available width, cutting it only when it really doesn't fit. */
function fitLayerName(text: string, available: number, fontSize: number): string {
  if (layerNameWidth(text, fontSize) <= available) return text;
  const chars = Array.from(text);
  while (chars.length > 0 && layerNameWidth(chars.join("") + "…", fontSize) > available) chars.pop();
  return chars.join("").trimEnd() + "…";
}

function pillarNameLines(name: string, pillarWidth: number): string[] {
  const text = name.toUpperCase();
  const available = Math.max(20, pillarWidth - 28);
  if (layerNameWidth(text, 13) <= available) return [text];
  const words = text.split(/\s+/);
  let first = "";
  while (words.length > 0) {
    const next = first ? first + " " + words[0] : words[0]!;
    if (layerNameWidth(next, 13) > available) break;
    first = next;
    words.shift();
  }
  if (!first) {
    const chars = Array.from(text);
    let n = 1;
    while (n < chars.length && layerNameWidth(chars.slice(0, n + 1).join(""), 13) <= available) n++;
    return [chars.slice(0, n).join(""), fitLayerName(chars.slice(n).join(""), available, 13)];
  }
  return [first, fitLayerName(words.join(" "), available, 13)];
}

function iconSvg(paths: readonly string[], x: number, y: number, size: number, color: string, extra = ""): string {
  return '<g transform="translate(' + r2(x) + ' ' + r2(y) + ') scale(' + (size / 24) + ')" fill="none" stroke="' + color + '" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
    extra + paths.map((p) => '<path d="' + p + '"/>').join("") + '</g>';
}

function connectionTagSvg(label: string, rawKind: string, x: number, y: number, w: number, h: number, line = false): string {
  const kind = connectionShapeKind(rawKind);
  const c = CONNECTION_SHAPES[kind];
  // Estimate proportional character widths; shorten only when the card itself is too narrow.
  const charWidth = (ch: string) =>
    " ilIjtf.,:;'|!·".includes(ch) ? 3.1 : "mwMW@".includes(ch) ? 8.6 : /[A-Z0-9]/.test(ch) ? 7 : 5.6;
  const textWidth = (value: string) => Array.from(value).reduce((sum, ch) => sum + charWidth(ch), 0);
  const available = Math.max(10, w - 41);
  let text = label;
  if (textWidth(label) > available) {
    const chars = Array.from(label);
    while (chars.length > 1 && textWidth(chars.join("") + "…") > available) chars.pop();
    text = chars.join("").trimEnd() + "…";
  }
  return '<g data-connection-tag="' + kind + '">' +
    '<polygon points="' + chevronPoints(w, h, x, y) + '" fill="' + (line ? "#ffffff" : c.fill) + '" stroke="' + c.stroke + '" stroke-width="1.3" stroke-linejoin="round"/>' +
    iconSvg(c.paths, x + 13, y + (h - 13) / 2, 13, c.icon) +
    '<text x="' + r2((x + 30 + x + w - 11) / 2) + '" y="' + r2(y + h / 2 + 3.5) + '" text-anchor="middle" font-family="' + EXPORT_FONT + '" font-size="10" font-weight="600" fill="#334155">' + esc(text) + '</text>' +
    '</g>';
}

function entityTableSvg(name: string, x: number, y: number, w: number, h: number, standalone: boolean, selected = false): string {
  const head = standalone ? 30 : 22;
  const rows = standalone ? Math.max(4, Math.min(8, Math.floor((h - head) / 15))) : 3;
  const rowH = (h - head) / rows;
  const stroke = selected ? "#5b4ce6" : "#d4a85f";
  let out = '<g data-shape="' + (standalone ? "entity" : "entity-in-store") + '">';
  if (selected) out += '<rect x="' + r2(x - 3) + '" y="' + r2(y - 3) + '" width="' + r2(w + 6) + '" height="' + r2(h + 6) + '" rx="6" fill="none" stroke="#5b4ce6" stroke-opacity=".24" stroke-width="4"/>';
  out += '<rect x="' + r2(x) + '" y="' + r2(y) + '" width="' + r2(w) + '" height="' + r2(h) + '" rx="4" fill="#ffffff" stroke="' + stroke + '" stroke-width="' + (selected ? 1.8 : 1.1) + '"/>';
  out += '<path d="M ' + r2(x + 4) + ' ' + r2(y + .6) + ' H ' + r2(x + w - 4) + ' Q ' + r2(x + w - .6) + ' ' + r2(y + .6) + ' ' + r2(x + w - .6) + ' ' + r2(y + 4) + ' V ' + r2(y + head) + ' H ' + r2(x + .6) + ' V ' + r2(y + 4) + ' Q ' + r2(x + .6) + ' ' + r2(y + .6) + ' ' + r2(x + 4) + ' ' + r2(y + .6) + ' Z" fill="' + (standalone ? "#fcd995" : "#fde7b8") + '" stroke="#e8cf9f" stroke-width=".8"/>';
  out += iconSvg(ENTITY_ICON_PATHS, x + 7, y + (head - 12) / 2, 12, "#b45309", '<rect x="3" y="4" width="18" height="16" rx="2"/>');
  const showType = standalone && w >= 190;
  const chars = Math.max(5, Math.floor((w - 30 - (showType ? 58 : 0)) / 6.2));
  out += '<text x="' + r2(x + 23) + '" y="' + r2(y + head / 2 + 3.5) + '" font-family="' + EXPORT_FONT + '" font-size="' + (standalone ? 12 : 10.5) + '" font-weight="600" fill="#78350f">' + esc(trunc(name, chars)) + '</text>';
  if (standalone) {
    out += showType
      ? '<text x="' + r2(x + w - 8) + '" y="' + r2(y + head / 2 + 3) + '" text-anchor="end" font-family="' + EXPORT_FONT + '" font-size="9" fill="#92400e">Data entity</text>'
      : '';
  }
  for (let i = 0; i < rows; i++) {
    const ry = y + head + i * rowH;
    if (i > 0) out += '<line x1="' + r2(x + 1) + '" y1="' + r2(ry) + '" x2="' + r2(x + w - 1) + '" y2="' + r2(ry) + '" stroke="#ece5d9"/>';
    out += '<rect x="' + r2(x + 8) + '" y="' + r2(ry + rowH / 2 - 1.5) + '" width="8" height="3" rx="1.5" fill="#e7e1d7"/>';
    out += '<rect x="' + r2(x + w * .22 + 8) + '" y="' + r2(ry + rowH / 2 - 1.5) + '" width="' + r2(Math.max(4, (w * .78 - 18) * ENTITY_ROW_WIDTHS[i % ENTITY_ROW_WIDTHS.length]! / 100)) + '" height="3" rx="1.5" fill="#e7e1d7"/>';
  }
  out += '<line x1="' + r2(x + w * .22) + '" y1="' + r2(y + head) + '" x2="' + r2(x + w * .22) + '" y2="' + r2(y + h - 1) + '" stroke="#ece5d9"/>';
  return out + '</g>';
}

function packItems(widths: readonly number[], available: number, itemH: number, gap = 6) {
  let x = 0;
  let y = 0;
  const items = widths.map((raw) => {
    const w = Math.min(raw, Math.max(30, available));
    if (x > 0 && x + w > available + .5) {
      x = 0;
      y += itemH + gap;
    }
    const item = { x, y, w };
    x += w + gap;
    return item;
  });
  return { items, height: widths.length ? y + itemH : 0 };
}

export interface MeasuredDiagramRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MeasuredDiagramLayout {
  width: number;
  height: number;
  layers: Record<string, MeasuredDiagramRect>;
  roles: Record<string, MeasuredDiagramRect>;
}

export interface ExportPatternPngOptions {
  /** Use the distinct data store, data entity and connection shapes of system architecture. */
  systemArchitecture?: boolean;
  /**
   * System architecture: geometry measured from the live canvas (canvas-relative CSS px),
   * so the PNG matches resized boxes, moved boxes, pillar width and layer heights.
   */
  measuredLayout?: MeasuredDiagramLayout;
  name: string;
  orgName?: string;
  spec: ReferenceArchitectureSpec;
  objectById: ReadonlyMap<string, MinEAObject>;
  showFlows: boolean;
  alignedCount: number;
}

/**
 * Renders a crisp, publication-grade SVG of the Reference Architecture diagram
 * (including cross-cutting pillar, horizontal layers, slotted systems, unfilled roles,
 * routed flows, and subtle BuboMap branding footer) and downloads it as a 2x PNG.
 */
export function buildPatternExportSvg(
  opts: ExportPatternPngOptions,
  layout: BuildPatternExportLayout = {}
): {
  svg: string;
  width: number;
  height: number;
} {
  const { svg, width, height } = buildPatternExportParts(opts, layout);
  return { svg, width, height };
}

/**
 * Right-hand footer tagline, drawn as two runs so "bubomap.com" can be indigo.
 * The owl mark sits a fixed gap to the left of the tagline, so the tagline's
 * rendered width decides where the mark goes.
 */
export const FOOTER_TAGLINE_LEAD = "BuboMap · Draw & edit with AI at ";
export const FOOTER_TAGLINE_URL = "bubomap.com";
const FOOTER_LOGO_GAP = 7;
const FOOTER_LOGO_SIZE = 19;

export interface BuildPatternExportLayout {
  /**
   * Rendered advance width (CSS px) of the whole footer tagline, as measured in
   * the browser that rasterises the export. When omitted, a conservative
   * estimate is used (e.g. in non-browser tests).
   */
  footerTaglineWidth?: number;
  /** Leave the owl mark out (measurement pass). */
  omitFooterLogo?: boolean;
}

export interface FooterTaglineLayout {
  baseline: number;
  leadFont: string;
  urlFont: string;
  /** Right edge the tagline is anchored to (canvas content edge). */
  right: number;
  logoSize: number;
  logoGap: number;
}

function estimateFooterTaglineWidth(): number {
  // Per-character estimate tuned for 10.5px headings; scale to 11px and add a
  // small margin so the fallback never lets the mark touch the text.
  const text = FOOTER_TAGLINE_LEAD + FOOTER_TAGLINE_URL;
  return (estimateHeadingWidth(text) - 6) * (11 / 10.5) + 4;
}

function buildPatternExportParts(
  opts: ExportPatternPngOptions,
  layout: BuildPatternExportLayout
): {
  svg: string;
  width: number;
  height: number;
  footer: FooterTaglineLayout;
} {
  const { name, orgName, spec: sourceSpec, objectById, showFlows, alignedCount } = opts;
  const distinct = Boolean(opts.systemArchitecture);
  const shapeOf = (role: ReferenceArchitectureSpec["layers"][number]["roles"][number]): "cylinder" | "entity" | undefined => {
    if (!distinct || role.object_ids.length !== 1) return undefined;
    const type = objectById.get(role.object_ids[0]!)?.type;
    return type === "data_store" ? "cylinder" : type === "data_object" ? "entity" : undefined;
  };
  // System architecture exports never include unmapped placeholders, whatever the live toggle says.
  let spec: typeof sourceSpec = distinct
    ? {
        ...sourceSpec,
        layers: sourceSpec.layers.map((layer) => ({
          ...layer,
          roles: layer.roles.filter((role) => !role.gap && role.object_ids.some((id) => objectById.has(id))),
        })),
      }
    : sourceSpec;
  let pillars = spec.layers.filter((l) => l.kind === "pillar");
  let hLayers = spec.layers.filter((l) => l.kind !== "pillar");
  const stats = computePatternStats(spec, new Set(objectById.keys()));

  const pad = 28;
  const headerH = 74;
  const footerH = 40;
  const pillarW = pillars.length > 0 ? Math.round(pillars[0]!.width_px ?? 228) : 0;
  const pillarRoleIds = new Set(pillars.flatMap((l) => l.roles.map((r) => r.id)));
  const layerOfRole = new Map<string, string>();
  for (const l of hLayers) for (const r of l.roles) layerOfRole.set(r.id, l.id);
  const pillarGap =
    pillars.length > 0 ? computePillarGap(spec.flows, pillarRoleIds, showFlows) : 0;
  // Wide enough that a horizontal flow label sits on the arrow in the gap between two
  // role cards instead of overlapping either card (widens for longer labels).
  const colGap = roleColumnGap(spec.flows, layerOfRole, showFlows);
  const mainW = 860;
  let width = pad * 2 + pillarW + pillarGap + mainW + 88;

  const layerGap = 28;
  const layerPadX = 16;
  const layerHeaderH = 30;
  const roleCardH = 78;
  const layerBottomPad = 14;

  const packedContents = (role: ReferenceArchitectureSpec["layers"][number]["roles"][number], cardW: number) => ({
    connections: packItems(
      (role.interfaces ?? []).map((i) => connectionLabelWidth(i.name + " · " + i.kind, true)),
      cardW - (shapeOf(role) === "cylinder" ? 32 : 20),
      24
    ),
    entities: packItems(
      (role.entity_chips ?? []).map((c) => entityCardWidth(c.name)),
      cardW - (shapeOf(role) === "cylinder" ? 32 : 20),
      56
    ),
  });
  const shapedHeight = (role: ReferenceArchitectureSpec["layers"][number]["roles"][number], cardW: number): number => {
    const shape = shapeOf(role);
    const packed = packedContents(role, cardW);
    let h = 0;
    if (shape === "cylinder") h = 96 + packed.connections.height + (packed.connections.height ? 8 : 0) + packed.entities.height + 25;
    else if (shape === "entity") h = 90;
    else if (role.interfaces?.length) h = 68 + packed.connections.height + 10;
    return h;
  };
  if (distinct) {
    // Export cards grow to fit the curved edges, entity tables and wrapped connection tags.
    const resizeRole = (role: ReferenceArchitectureSpec["layers"][number]["roles"][number], cardW: number) => {
      if (!shapeOf(role) && !role.interfaces?.length) return role;
      const needed = Math.ceil(shapedHeight(role, cardW));
      return needed > (role.min_height ?? 0) ? { ...role, min_height: needed } : role;
    };
    spec = {
      ...spec,
      layers: spec.layers.map((layer) => {
        if (layer.kind === "pillar") {
          return { ...layer, roles: layer.roles.map((role) => resizeRole(role, pillarW - 28)) };
        }
        const roles = layer.roles;
        const cols = Math.max(1, Math.min(roles.length, 4));
        const availW = mainW - layerPadX * 2 - colGap * (cols - 1);
        return {
          ...layer,
          roles: roles.map((role, i) => {
            const row = roles.slice(Math.floor(i / cols) * cols, Math.floor(i / cols) * cols + cols);
            const total = row.reduce((sum, r) => sum + (r.width_weight ?? 1), 0) + Math.max(0, cols - row.length);
            return resizeRole(role, (availW * (role.width_weight ?? 1)) / total);
          }),
        };
      }),
    };
  }
  if (distinct) {
    hLayers = spec.layers.filter((l) => l.kind !== "pillar");
    pillars = spec.layers.filter((l) => l.kind === "pillar");
  }

  // Layout horizontal layers
  const roleRects = new Map<
    string,
    { x: number; y: number; w: number; h: number; isGap: boolean; isPillar: boolean; accent: LayerAccent; cylinder?: boolean }
  >();
  const layerBoxes: {
    layer: (typeof hLayers)[number];
    idx: number;
    x: number;
    y: number;
    w: number;
    h: number;
    filledCount: number;
  }[] = [];

  const mainX = pad + pillarW + pillarGap;
  let curY = pad + headerH;

  hLayers.forEach((layer, idx) => {
    const roles = layer.roles;
    const cols = Math.max(1, Math.min(roles.length, 4));
    const rowCount = Math.max(1, Math.ceil(roles.length / cols));
    const innerW = mainW - layerPadX * 2;
    const availW = innerW - colGap * (cols - 1);

    // Compute per-row heights and proportional widths using each role's optional width_weight & min_height.
    const rowHeights: number[] = [];
    for (let row = 0; row < rowCount; row++) {
      const rowRoles = roles.slice(row * cols, (row + 1) * cols);
      const maxH = rowRoles.reduce(
        (acc, r) => Math.max(acc, r.min_height ? Math.max(roleCardH, Math.round(r.min_height)) : roleCardH),
        roleCardH
      );
      rowHeights.push(maxH);
    }
    const naturalH =
      layerHeaderH +
      rowHeights.reduce((acc, rh) => acc + rh, 0) +
      (rowCount - 1) * 10 +
      layerBottomPad;
    const h = layer.min_height ? Math.max(naturalH, Math.round(layer.min_height)) : naturalH;

    const filledCount = roles.filter((r) => r.object_ids.some((id) => objectById.has(id))).length;
    layerBoxes.push({ layer, idx, x: mainX, y: curY, w: mainW, h, filledCount });

    let rowY = curY + layerHeaderH;
    for (let row = 0; row < rowCount; row++) {
      const rowRoles = roles.slice(row * cols, (row + 1) * cols);
      const weights = rowRoles.map((r) => r.width_weight ?? 1);
      // If a trailing row has fewer items than cols, pad with weight 1 so cards keep column proportion
      const totalWeight = weights.reduce((acc, w) => acc + w, 0) + Math.max(0, cols - rowRoles.length);
      let rx = mainX + layerPadX;
      rowRoles.forEach((role, cIdx) => {
        const cardW = totalWeight > 0 ? (availW * weights[cIdx]!) / totalWeight : availW / cols;
        const cardH = role.min_height ? Math.max(roleCardH, Math.round(role.min_height)) : roleCardH;
        const isGap = !role.object_ids.some((id) => objectById.has(id));
        roleRects.set(role.id, {
          x: rx,
          y: rowY,
          w: cardW,
          h: cardH,
          isGap,
          isPillar: false,
          accent: layerAccent(idx),
          cylinder: shapeOf(role) === "cylinder",
        });
        rx += cardW + colGap;
      });
      rowY += rowHeights[row]! + 10;
    }

    curY += h + layerGap;
  });

  const mainStackH = Math.max(220, curY - (pad + headerH) - (hLayers.length > 0 ? layerGap : 0));

  // Layout pillars on left
  let pillarStackH = 0;
  const pillarBoxes: {
    layer: (typeof pillars)[number];
    x: number;
    y: number;
    w: number;
    h: number;
    filledCount: number;
  }[] = [];

  if (pillars.length > 0) {
    const py = pad + headerH;
    const p = pillars[0]!;
    const pillarHeaderH = 54 + (pillarNameLines(p.name, pillarW).length - 1) * 16;
    const pillarContentH =
      pillarHeaderH +
      p.roles.reduce(
        (acc, r) => acc + (r.min_height ? Math.max(roleCardH, Math.round(r.min_height)) : roleCardH) + 14,
        0
      );
    const eachPillarH = Math.max(mainStackH, pillarContentH);
    const filledCount = p.roles.filter((r) => r.object_ids.some((id) => objectById.has(id))).length;
    pillarBoxes.push({ layer: p, x: pad, y: py, w: pillarW, h: eachPillarH, filledCount });
    let ry = py + pillarHeaderH;
    for (const role of p.roles) {
      const isGap = !role.object_ids.some((id) => objectById.has(id));
      const cardH = role.min_height ? Math.max(roleCardH, Math.round(role.min_height)) : roleCardH;
      roleRects.set(role.id, {
        x: pad + 14,
        y: ry,
        w: pillarW - 28,
        h: cardH,
        isGap,
        isPillar: true,
        accent: PILLAR_ACCENT,
        cylinder: shapeOf(role) === "cylinder",
      });
      ry += cardH + 14;
    }
    pillarStackH = eachPillarH;
  }

  let contentH = Math.max(mainStackH, pillarStackH);
  let measuredWidth: number | null = null;
  const measured = distinct ? opts.measuredLayout : undefined;
  if (measured && measured.width > 0 && measured.height > 0) {
    // Reuse the on-screen geometry instead of the export's own grid.
    const dx = pad;
    const dy = pad + headerH;
    for (const lb of layerBoxes) {
      const m = measured.layers[lb.layer.id];
      if (!m) continue;
      lb.x = m.x + dx;
      lb.y = m.y + dy;
      lb.w = m.w;
      lb.h = m.h;
    }
    for (const pb of pillarBoxes) {
      const m = measured.layers[pb.layer.id];
      if (!m) continue;
      pb.x = m.x + dx;
      pb.y = m.y + dy;
      pb.w = m.w;
      pb.h = m.h;
    }
    for (const [roleId, rect] of roleRects) {
      const m = measured.roles[roleId];
      if (!m) continue;
      rect.x = m.x + dx;
      rect.y = m.y + dy;
      rect.w = m.w;
      rect.h = m.h;
    }
    contentH = measured.height;
    measuredWidth = measured.width;
  }
  if (measuredWidth !== null) width = Math.ceil(pad * 2 + measuredWidth);
  const height = pad + headerH + contentH + 22 + footerH + (distinct ? 30 : 0);

  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<defs>
    <marker id="arr-slate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="${FLOW_COLORS.normal}"/>
    </marker>
    <marker id="arr-indigo" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="${FLOW_COLORS.pillar}"/>
    </marker>
    <filter id="ra-lbl-shadow" x="-20%" y="-40%" width="140%" height="200%">
      <feDropShadow dx="0" dy="1" stdDeviation="1.2" flood-color="#0f172a" flood-opacity="0.14"/>
    </filter>
    <filter id="ra-card-shadow" x="-10%" y="-10%" width="120%" height="140%">
      <feDropShadow dx="0" dy="1" stdDeviation="1.5" flood-color="#0f172a" flood-opacity="0.07"/>
    </filter>
  </defs>`);

  // Background
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" rx="16" fill="#ffffff"/>`);
  parts.push(`<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="15" fill="none" stroke="#e2e8f0" stroke-width="1"/>`);

  const isCurrentState = spec.status === "current";

  // Header
  const font = "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";
  parts.push(`<text x="${pad}" y="${pad + 22}" font-family="${font}" font-size="20" font-weight="700" fill="#0f172a">${esc(trunc(name, 64))}</text>`);
  const subtitle = [
    isCurrentState ? `${stats.filledRoles} ${stats.filledRoles === 1 ? "system" : "systems"}` : `${stats.filledRoles} of ${stats.totalRoles} components filled`,
    alignedCount > 0 ? `${alignedCount} aligned roadmap ${alignedCount === 1 ? "item" : "items"}` : null,
  ].filter(Boolean).join(" · ");
  parts.push(`<text x="${pad}" y="${pad + 44}" font-family="${font}" font-size="12.5" font-weight="500" fill="#475569">${esc(subtitle)}</text>`);

  // Pillars
  for (const pb of pillarBoxes) {
    parts.push(`<rect ${distinct ? 'data-export-header="' + [pb.x, pb.y, pb.w, 54 + (pillarNameLines(pb.layer.name, pb.w).length - 1) * 16].join(",") + '"' : ""} x="${pb.x}" y="${pb.y}" width="${pb.w}" height="${pb.h}" rx="12" fill="${PILLAR_SURFACE.fill}" stroke="${PILLAR_SURFACE.border}" stroke-width="1.2"/>`);
    // Bold violet top accent bar, clipped to the rounded pillar corners.
    parts.push(`<clipPath id="ra-clip-pillar"><rect x="${pb.x}" y="${pb.y}" width="${pb.w}" height="${pb.h}" rx="12"/></clipPath>`);
    parts.push(`<rect x="${pb.x}" y="${pb.y}" width="${pb.w}" height="${PILLAR_SURFACE.topBar}" fill="${PILLAR_ACCENT.accent}" clip-path="url(#ra-clip-pillar)"/>`);
    parts.push(`<text x="${pb.x + 14}" y="${pb.y + 20}" font-family="${font}" font-size="9.5" font-weight="700" letter-spacing="0.06em" fill="${PILLAR_SURFACE.eyebrow}">CROSS-CUTTING</text>`);
    const pillarLines = pillarNameLines(pb.layer.name, pb.w);
    const pillarExtra = (pillarLines.length - 1) * 16;
    pillarLines.forEach((line, i) => {
      parts.push(`<text x="${pb.x + 14}" y="${pb.y + 36 + i * 16}" font-family="${font}" font-size="13" font-weight="700" letter-spacing="0.06em" fill="${PILLAR_SURFACE.title}">${esc(line)}</text>`);
    });
    const pMissing = pb.layer.roles.length - pb.filledCount;
    const pCountText = isCurrentState
      ? (pMissing > 0 ? `${pMissing} missing` : "")
      : `${pb.filledCount} of ${pb.layer.roles.length} filled`;
    if (pCountText) {
      parts.push(`<text x="${pb.x + 14}" y="${pb.y + 49 + pillarExtra}" font-family="${font}" font-size="10.5" fill="#64748b">${pCountText}</text>`);
    }
  }

  // Horizontal layers
  for (const lb of layerBoxes) {
    const acc = layerAccent(lb.idx);
    parts.push(`<rect ${distinct ? 'data-export-header="' + [lb.x, lb.y, lb.w, layerHeaderH].join(",") + '"' : ""} x="${lb.x}" y="${lb.y}" width="${lb.w}" height="${lb.h}" rx="12" fill="${LAYER_SURFACE.fill}" stroke="${LAYER_SURFACE.border}" stroke-width="1.2"/>`);
    parts.push(`<clipPath id="ra-clip-layer-${lb.idx}"><rect x="${lb.x}" y="${lb.y}" width="${lb.w}" height="${lb.h}" rx="12"/></clipPath>`);
    parts.push(`<rect x="${lb.x}" y="${lb.y}" width="${LAYER_SURFACE.stripe}" height="${lb.h}" fill="${acc.accent}" clip-path="url(#ra-clip-layer-${lb.idx})"/>`);
    const missingCount = lb.layer.roles.length - lb.filledCount;
    const rightMeta = isCurrentState
      ? (missingCount > 0 ? `${missingCount} missing` : "")
      : `${lb.filledCount} of ${lb.layer.roles.length} filled`;
    const layerNameAvailable = lb.w - 16 - 14 - (rightMeta ? estimateHeadingWidth(rightMeta) + 12 : 0);
    parts.push(`<text x="${lb.x + 16}" y="${lb.y + 20}" font-family="${font}" font-size="12" font-weight="700" letter-spacing="0.06em" fill="${acc.badgeText}">${esc(fitLayerName(lb.layer.name.toUpperCase(), layerNameAvailable, 12))}</text>`);
    if (rightMeta) {
      parts.push(`<text x="${lb.x + lb.w - 14}" y="${lb.y + 19.5}" text-anchor="end" font-family="${font}" font-size="10.5" font-weight="500" fill="#64748b">${rightMeta}</text>`);
    }
  }

  const sharedSignIn = collapseSharedSignIn(spec);

  // Role cards
  let clipSeq = 0;
  for (const layer of spec.layers) {
    for (const role of layer.roles) {
      const rect = roleRects.get(role.id);
      if (!rect) continue;
      if (distinct) parts.push(`<g data-export-card="${rect.x},${rect.y},${rect.w},${rect.h}">`);
      const slotted = role.object_ids.map((id) => objectById.get(id)).filter((o): o is MinEAObject => Boolean(o));
      const maxTitleChars = Math.max(12, Math.floor((rect.w - 20) / 7.2));
      const acc = rect.accent;
      const isSelectedSystem = Boolean(
        spec.selected_system_id && role.object_ids.includes(spec.selected_system_id)
      );
      if (rect.isGap) {
        const gapFill = role.gap ? "#fffdf7" : "#ffffff";
        const gapStroke = role.gap ? "#d6b58a" : "#cbd5e1";
        const gapSub = role.gap?.hint ?? (role.description || "No system slotted");
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="9" fill="${gapFill}" fill-opacity="0.92" stroke="${gapStroke}" stroke-width="1.2" stroke-dasharray="4 3"/>`);
        parts.push(`<text x="${rect.x + 10}" y="${rect.y + 22}" font-family="${font}" font-size="12" font-weight="600" fill="${role.gap ? "#57534e" : "#0f172a"}">${esc(trunc(role.name, maxTitleChars))}</text>`);
        parts.push(`<text x="${rect.x + 10}" y="${rect.y + 44}" font-family="${font}" font-size="10.5" fill="#78716c">${esc(trunc(gapSub, maxTitleChars + 6))}</text>`);
      } else if (shapeOf(role) === "entity") {
        parts.push(entityTableSvg(role.name, rect.x, rect.y, rect.w, rect.h, true, isSelectedSystem));
      } else {
        if (shapeOf(role) === "cylinder") {
          const g = cylinderGeometry(rect.x, rect.y, rect.w, rect.h);
          const stroke = isSelectedSystem ? "#5b4ce6" : "#c99a45";
          parts.push('<g data-shape="cylinder">');
          if (isSelectedSystem) {
            parts.push('<path d="' + g.body + '" fill="none" stroke="#5b4ce6" stroke-opacity=".25" stroke-width="7"/>');
            parts.push('<ellipse cx="' + g.cx + '" cy="' + g.cy + '" rx="' + g.rx + '" ry="' + g.ry + '" fill="none" stroke="#5b4ce6" stroke-opacity=".25" stroke-width="7"/>');
          }
          parts.push('<path d="' + g.body + '" fill="#ffffff" stroke="' + stroke + '" stroke-width="' + (isSelectedSystem ? 2 : 1.5) + '" filter="url(#ra-card-shadow)"/>');
          parts.push('<ellipse cx="' + g.cx + '" cy="' + g.cy + '" rx="' + g.rx + '" ry="' + g.ry + '" fill="' + (isSelectedSystem ? "#ede9fe" : "#fde7b8") + '" stroke="' + stroke + '" stroke-width="' + (isSelectedSystem ? 2 : 1.5) + '"/>');
          parts.push('</g>');
        } else {
        if (isSelectedSystem) {
          parts.push(`<rect x="${rect.x - 3}" y="${rect.y - 3}" width="${rect.w + 6}" height="${rect.h + 6}" rx="11" fill="none" stroke="#5b4ce6" stroke-opacity="0.24" stroke-width="4"/>`);
        }
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="9" fill="#ffffff" stroke="${isSelectedSystem ? "#5b4ce6" : "#d6dde7"}" stroke-width="${isSelectedSystem ? "1.6" : "1"}" filter="url(#ra-card-shadow)"/>`);
        const clipId = `ra-clip-role-${clipSeq++}`;
        parts.push(`<clipPath id="${clipId}"><rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="9"/></clipPath>`);
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${LAYER_SURFACE.roleTopBar + 0.5}" fill="${isSelectedSystem ? "#5b4ce6" : acc.accent}" clip-path="url(#${clipId})"/>`);
        }
        const isCylinder = shapeOf(role) === "cylinder";
        const inset = isCylinder ? 16 : 10;
        parts.push(`<text x="${rect.x + inset}" y="${rect.y + (isCylinder ? 54 : 22)}" font-family="${font}" font-size="12" font-weight="600" fill="#0f172a">${esc(trunc(role.name, maxTitleChars))}</text>`);
        const chips: Array<{ name: string; planned: boolean; cue?: string; retiring?: boolean }> = slotted
          .slice(0, 2)
          .map((o) => {
            if (isCurrentState) {
              const lc = formatLifecycleLabel(o);
              const rawCat = typeof o.properties?.category === "string" && o.properties.category.trim()
                ? o.properties.category.trim()
                : "";
              const cat =
                isCylinder
                  ? "Data store"
                  : o.type === "data_object"
                  ? "Data entity"
                  : o.type === "tool" || /^integration infra(structure)?$/i.test(rawCat)
                    ? "Integration"
                    : rawCat;
              const label = cat || (o.name !== role.name ? o.name : lc || "System");
              const cue = cat && lc ? `· ${lc}` : (o.name !== role.name && lc ? `· ${lc}` : undefined);
              return { name: label, planned: false, cue, retiring: lc === "Retiring" };
            }
            return { name: o.name, planned: isPlannedObject(o), cue: isPlannedObject(o) ? PLANNED_CUE_TEXT : undefined };
          });
        if (slotted.length > 2) chips.push({ name: `+${slotted.length - 2}`, planned: false });
        let cx = rect.x + inset;
        let chipY = rect.y + (isCylinder ? 63 : 36);
        let rowH = 24;
        const chipRight = rect.x + rect.w - (isCylinder ? 16 : 8);
        const chipsLeft = rect.x + inset;
        for (const chip of chips) {
          // Full product names (no ellipsis up to ~30 chars). When the card is too
          // narrow for the name on one line, the chip wraps onto more lines.
          const cname = chip.name.length > 44 ? trunc(chip.name, 44) : chip.name;
          const cueText = chip.cue ?? "";
          const plannedW = cueText ? Math.max(PLANNED_CUE_WIDTH, cueText.length * 5.2 + 8) : 0;
          const fullW = Math.max(48, chipTextWidth(cname) + 16 + plannedW);
          const cardInner = chipRight - chipsLeft;
          let lines = [cname];
          let cueOnOwnLine = false;
          let cw = fullW;
          if (fullW > chipRight - cx + 0.5 && cx > chipsLeft && fullW <= cardInner + 0.5 && chipY + rowH + 4 + 24 <= rect.y + rect.h - 4) {
            // Doesn't fit beside the previous chip: move to a new row inside the card.
            cx = chipsLeft;
            chipY += rowH + 4;
            rowH = 24;
          }
          if (fullW > chipRight - cx + 0.5) {
            const room = chipRight - cx;
            const inner = room - 16;
            lines = wrapChipName(cname, inner);
            const lastW = chipTextWidth(lines[lines.length - 1]!);
            cueOnOwnLine = Boolean(cueText) && lastW + plannedW > inner;
            cw = Math.min(
              room,
              Math.max(
                48,
                Math.max(...lines.map(chipTextWidth)) + 16 + (cueText && !cueOnOwnLine ? plannedW : 0)
              )
            );
          }
          const lineCount = lines.length + (cueOnOwnLine ? 1 : 0);
          const ch = 24 + (lineCount - 1) * 14;
          rowH = Math.max(rowH, ch);
          const dash = chip.planned ? ' stroke-dasharray="3 2"' : "";
          const chipBg = chip.retiring ? "#fff7ed" : acc.chipBg;
          const chipBorder = chip.retiring ? "#fed7aa" : acc.chipBorder;
          const chipText = chip.retiring ? "#9a3412" : acc.chipText;
          parts.push(`<rect x="${r2(cx)}" y="${chipY}" width="${r2(cw)}" height="${ch}" rx="6" fill="${chipBg}" stroke="${chipBorder}" stroke-width="1"${dash}${chip.planned ? ' data-planned="true"' : ""}/>`);
          lines.forEach((line, li) => {
            const isLast = li === lines.length - 1;
            const cue =
              cueText && isLast && !cueOnOwnLine
                ? `<tspan font-size="9.5" font-weight="500" fill="${chip.retiring ? "#9a3412" : "#64748b"}" dx="3">${esc(cueText)}</tspan>`
                : "";
            parts.push(`<text x="${r2(cx + 8)}" y="${chipY + 16 + li * 14}" font-family="${font}" font-size="11" font-weight="600" fill="${chipText}">${esc(line)}${cue}</text>`);
          });
          if (cueOnOwnLine) {
            parts.push(`<text x="${r2(cx + 8)}" y="${chipY + 16 + lines.length * 14}" font-family="${font}" font-size="9.5" font-weight="500" fill="${chip.retiring ? "#9a3412" : "#64748b"}">${esc(cueText.replace(/^· /, ""))}</text>`);
          }
          cx += cw + 6;
        }
        if (distinct && ((role.interfaces?.length ?? 0) > 0 || isCylinder)) {
          const packed = packedContents(role, rect.w);
          let contentY = isCylinder ? Math.max(rect.y + 96, chipY + rowH + 9) : Math.max(rect.y + 68, chipY + rowH + 8);
          (role.interfaces ?? []).forEach((iface, i) => {
            const item = packed.connections.items[i]!;
            parts.push(connectionTagSvg(iface.name + " · " + iface.kind, iface.kind, rect.x + inset + item.x, contentY + item.y, item.w, 24));
          });
          if (packed.connections.height) contentY += packed.connections.height + 8;
          (role.entity_chips ?? []).forEach((chip, i) => {
            const item = packed.entities.items[i]!;
            parts.push(entityTableSvg(chip.name, rect.x + inset + item.x, contentY + item.y, item.w, 56, false));
          });
        } else {
        if (role.interfaces && role.interfaces.length > 0) {
          let iy = Math.max(chipY + rowH + 10, rect.y + 62);
          parts.push(`<line x1="${rect.x + 10}" y1="${r2(iy)}" x2="${rect.x + rect.w - 10}" y2="${r2(iy)}" stroke="#f1f5f9" stroke-width="1"/>`);
          iy += 16;
          for (const iface of role.interfaces) {
            if (iy > rect.y + rect.h - 6) break;
            parts.push(`<text x="${rect.x + 10}" y="${r2(iy)}" font-family="${font}" font-size="11" font-weight="500" fill="#334155">${esc(trunc(iface.name, 28))}</text>`);
            parts.push(`<text x="${rect.x + rect.w - 10}" y="${r2(iy)}" text-anchor="end" font-family="${font}" font-size="10" fill="#64748b">${esc(iface.kind)}</text>`);
            iy += 22;
          }
        }
        if (role.entity_chips && role.entity_chips.length > 0) {
          let ey = Math.max(chipY + rowH + 12, rect.y + 62);
          parts.push(`<line x1="${rect.x + 10}" y1="${r2(ey - 8)}" x2="${rect.x + rect.w - 10}" y2="${r2(ey - 8)}" stroke="#f1f5f9" stroke-width="1"/>`);
          let ex = rect.x + 10;
          for (const chip of role.entity_chips) {
            const cw = Math.max(40, chipTextWidth(chip.name) + 16);
            if (ex + cw > rect.x + rect.w - 8 && ex > rect.x + 10) {
              ex = rect.x + 10;
              ey += 26;
            }
            if (ey + 20 > rect.y + rect.h) break;
            parts.push(`<rect x="${r2(ex)}" y="${r2(ey)}" width="${r2(cw)}" height="20" rx="5" fill="#ffffff" stroke="#cbd5e1" stroke-width="1" data-entity-chip="true"/>`);
            parts.push(`<text x="${r2(ex + 8)}" y="${r2(ey + 14)}" font-family="${font}" font-size="11" font-weight="600" fill="#334155">${esc(chip.name)}</text>`);
            ex += cw + 6;
          }
        }
        }
        const ssoBadge = isCurrentState ? sharedSignIn.badges.get(role.id) : undefined;
        if (ssoBadge) {
          const bw = Math.max(48, chipTextWidth(ssoBadge) + 14);
          const by = Math.min(chipY + rowH + 5, rect.y + rect.h - 20);
          parts.push(`<rect x="${rect.x + 10}" y="${r2(by)}" width="${r2(bw)}" height="17" rx="8" fill="#f5f3ff" stroke="#ddd6fe" stroke-width="1" data-sso-badge="true"/>`);
          parts.push(`<text x="${r2(rect.x + 17)}" y="${r2(by + 12)}" font-family="${font}" font-size="9.5" font-weight="600" fill="#6d28d9">${esc(ssoBadge)}</text>`);
        }
      }
      if (distinct) parts.push('</g>');
    }
  }

  // Right-aligned layer headings: vertical flow segments must not run through them.
  const headingZones = layerBoxes.map((lb) => {
    const labelText = trunc(layerHeadingText(lb.layer.name, lb.filledCount, lb.layer.roles.length), 70);
    const right = lb.x + lb.w - 14;
    return {
      left: right - estimateHeadingWidth(labelText),
      right,
      top: lb.y,
      bottom: lb.y + layerHeaderH,
    };
  });
  const hitsHeading = (x: number, yA: number, yB: number) =>
    headingZones.some(
      (z) =>
        x >= z.left - 4 &&
        x <= z.right + 4 &&
        Math.max(yA, yB) >= z.top &&
        Math.min(yA, yB) <= z.bottom
    );
  /**
   * Pick an x on the top edge of a role card where a vertical segment can enter or
   * leave without crossing the layer heading. Prefers the card centre.
   */
  const clearTopX = (card: { x: number; y: number; w: number }, preferred: number, yA: number, yB: number) => {
    if (!hitsHeading(preferred, yA, yB)) return preferred;
    const minX = card.x + 18;
    const maxX = card.x + card.w - 18;
    let best: number | null = null;
    for (let x = minX; x <= maxX; x += 2) {
      if (hitsHeading(x, yA, yB)) continue;
      if (best === null || Math.abs(x - preferred) < Math.abs(best - preferred)) best = x;
    }
    return best ?? preferred;
  };

  // Flows: routed and labelled together so cross-cutting edges avoid other cards and
  // no label sits on another label, another edge, or a card.
  if (showFlows && spec.flows.length > 0) {
    const drawable = spec.flows.filter(
      (f) =>
        roleRects.has(f.from_role_id) &&
        roleRects.has(f.to_role_id) &&
        !(isCurrentState && sharedSignIn.hiddenFlowIds.has(f.id))
    );
    const laidOut = layoutFlows(
      drawable.map((flow) => ({
        id: flow.id,
        from: roleRects.get(flow.from_role_id)!,
        to: roleRects.get(flow.to_role_id)!,
        label: flow.label,
        labelWidth: flow.label
          ? distinct && flow.connection_kind
            ? connectionLabelWidth(flow.label, true)
            : Math.max(36, flow.label.length * 6.2 + 12)
          : 12,
      })),
      {
          clearTopX,
          obstacles: [...roleRects.values()],
          avoid: [
            ...headingZones.map((z) => ({ x: z.left, y: z.top + 5, w: z.right - z.left, h: 21 })),
            ...layerBoxes.map((lb) => ({
              x: lb.x + 16,
              y: lb.y + 6,
              w: Math.min(lb.w - 30, layerNameWidth(lb.layer.name.toUpperCase(), 12) + 12),
              h: 18,
            })),
          ],
        }
    );
    if (distinct) {
      const placedLabels = placeSystemLabels(
        drawable.map((flow, i) => ({
          d: laidOut[i]!.d,
          labelX: laidOut[i]!.labelX,
          labelY: laidOut[i]!.labelY,
          label: flow.label
            ? flow.connection_kind
              ? { w: connectionLabelWidth(flow.label, true), h: 22 }
              : { w: Math.max(36, flow.label.length * 6.2 + 12), h: 18 }
            : undefined,
        })),
        {
          cards: [...roleRects.values()],
          headers: [
            ...layerBoxes.map((lb) => ({ x: lb.x, y: lb.y, w: lb.w, h: layerHeaderH })),
            ...pillarBoxes.map((pb) => ({ x: pb.x, y: pb.y, w: pb.w, h: 54 + (pillarNameLines(pb.layer.name, pb.w).length - 1) * 16 })),
          ],
          bounds: {
            x: 4,
            y: pad + headerH,
            w: width - 8,
            h: contentH,
          },
        }
      );
      laidOut.forEach((routed, i) => {
        routed.labelX = placedLabels[i]!.labelX;
        routed.labelY = placedLabels[i]!.labelY;
      });
    }
    drawable.forEach((flow, i) => {
      const a = roleRects.get(flow.from_role_id)!;
      const b = roleRects.get(flow.to_role_id)!;
      const routed = laidOut[i]!;
      const isPillarFlow = a.isPillar || b.isPillar;
      const stroke = isPillarFlow ? FLOW_COLORS.pillar : FLOW_COLORS.normal;
      const dash = isPillarFlow || flow.dashed ? 'stroke-dasharray="5 3"' : "";
      const marker = isPillarFlow ? "url(#arr-indigo)" : "url(#arr-slate)";
      const startMarker = flow.bidirectional ? `marker-start="${marker}"` : "";
      parts.push(`<path d="${routed.d}" fill="none" stroke="${stroke}" stroke-width="1.6" ${dash} ${startMarker} marker-end="${marker}"/>`);
      if (flow.label) {
        const lw = Math.max(36, flow.label.length * 6.2 + 12);
        const lx = routed.labelX;
        const ly = routed.labelY;
        if (distinct) parts.push('<g data-export-edge-label="true">');
        if (distinct && flow.connection_kind) {
          const cw = connectionLabelWidth(flow.label, true);
          parts.push(connectionTagSvg(flow.label, flow.connection_kind, lx - cw / 2, ly - 11, cw, 22, true));
        } else {
        parts.push(`<rect x="${lx - lw / 2}" y="${ly - 9}" width="${lw}" height="18" rx="9" fill="#ffffff" stroke="#e2e8f0" stroke-width="1" filter="url(#ra-lbl-shadow)"/>`);
        parts.push(`<text x="${lx}" y="${ly + 3.5}" text-anchor="middle" font-family="${font}" font-size="9.5" font-weight="600" fill="${stroke}">${esc(flow.label)}</text>`);
        }
        if (distinct) parts.push('</g>');
      }
    });
  }

  if (distinct) {
    const ly = height - footerH - 29;
    let lx = pad;
    const text = (label: string, iconWidth: number) => {
      parts.push('<text x="' + r2(lx + iconWidth + 5) + '" y="' + r2(ly + 10) + '" font-family="' + font + '" font-size="10.5" fill="#64748b">' + esc(label) + '</text>');
      lx += iconWidth + 5 + label.length * 5.7 + 20;
    };
    parts.push('<g transform="translate(' + lx + ' ' + ly + ')"><path d="M1 3v8c0 2 11 2 11 0V3" fill="#fff" stroke="#c99a45"/><ellipse cx="6.5" cy="3" rx="5.5" ry="2" fill="#fde7b8" stroke="#c99a45"/></g>');
    text("Data store", 13);
    parts.push('<g transform="translate(' + r2(lx) + ' ' + ly + ')"><rect x=".75" y=".75" width="12.5" height="11.5" rx="1" fill="#fff" stroke="#c99a45"/><path d="M1 1h12v3.5H1z" fill="#fcd995"/><path d="M1 8.5h12M5 4.5V12" stroke="#d6cbbc"/></g>');
    text("Data entity", 13);
    parts.push('<rect x="' + r2(lx) + '" y="' + r2(ly + 1) + '" width="14" height="10" rx="2" fill="#fff" stroke="#94a3b8"/><line x1="' + r2(lx) + '" y1="' + r2(ly + 1) + '" x2="' + r2(lx + 14) + '" y2="' + r2(ly + 1) + '" stroke="#4f46e5" stroke-width="2"/>');
    text("Integration platform", 14);
    for (const kind of ["Flow", "API", "Event"] as const) {
      const c = CONNECTION_SHAPES[kind];
      parts.push('<polygon points="' + [ [0,1],[15,1],[19,6.5],[15,12],[0,12],[4,6.5] ].map(([x,y]) => r2(lx+x!) + "," + r2(ly+y!)).join(" ") + '" fill="' + c.fill + '" stroke="' + c.stroke + '"/>');
      text(kind, 19);
    }
  }

  // Branded footer
  const fy = height - 16;
  parts.push(`<line x1="${pad}" y1="${height - footerH}" x2="${width - pad}" y2="${height - footerH}" stroke="#e2e8f0" stroke-width="1"/>`);
  const stateFooterLabel = isCurrentState ? "Current state" : "Target state";
  parts.push(`<text x="${pad}" y="${fy}" font-family="${font}" font-size="11" font-weight="500" fill="#64748b">${esc((orgName ? `${orgName} · ` : "") + stateFooterLabel)}</text>`);
  parts.push(
    `<text x="${width - pad}" y="${fy}" text-anchor="end" font-family="${font}" font-size="11" font-weight="600" fill="#475569">` +
      `${esc(FOOTER_TAGLINE_LEAD)}<tspan font-weight="500" fill="#4F46E5">${FOOTER_TAGLINE_URL}</tspan></text>`
  );
  // Official BuboMap owl mark (components/brand/BuboMapLogo.tsx), drawn inline so the
  // export stays synchronous and works offline without loading an external image.
  // It sits a fixed gap to the left of the tagline, using the tagline's measured width.
  const logoSize = FOOTER_LOGO_SIZE;
  const brandW =
    layout.footerTaglineWidth !== undefined && Number.isFinite(layout.footerTaglineWidth)
      ? layout.footerTaglineWidth
      : estimateFooterTaglineWidth();
  const logoX = width - pad - brandW - FOOTER_LOGO_GAP - logoSize;
  const logoY = fy - 4 - logoSize / 2;
  if (!layout.omitFooterLogo) parts.push(buboMapLogoSvg(logoX, logoY, logoSize));
  parts.push("</svg>");

  return {
    svg: parts.join(""),
    width,
    height,
    footer: {
      baseline: fy,
      leadFont: `600 11px ${font}`,
      urlFont: `500 11px ${font}`,
      right: width - pad,
      logoSize,
      logoGap: FOOTER_LOGO_GAP,
    },
  };
}

async function rasterizeSvg(svg: string, width: number, height: number, scale: number): Promise<HTMLCanvasElement> {
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Exact rendered width of the right-aligned footer tagline: rasterises the export
 * once without the owl mark (same SVG-as-image path as the final PNG, so the same
 * fonts are used) and finds the leftmost ink pixel of the tagline in the footer
 * band, scanning left from the content edge until a wide blank gap.
 * Returns undefined if nothing is found, so the caller falls back to the estimate.
 */
async function measureRenderedFooterTaglineWidth(
  opts: ExportPatternPngOptions,
  scale: number
): Promise<number | undefined> {
  const probe = buildPatternExportParts(opts, { omitFooterLogo: true });
  const { footer, width, height } = probe;
  const canvas = await rasterizeSvg(probe.svg, width, height, scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  const x0 = Math.max(0, Math.floor(width / 2));
  // Only the text's own rows: stay clear of the divider line above and the canvas edge below.
  const y0 = Math.ceil(footer.baseline - 12);
  const y1 = Math.min(height, Math.floor(footer.baseline + 4));
  const w = Math.ceil(footer.right + 2) - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return undefined;
  const data = ctx.getImageData(Math.round(x0 * scale), Math.round(y0 * scale), Math.round(w * scale), Math.round(h * scale));
  const cols = data.width;
  const rows = data.height;
  const ink = new Array<boolean>(cols).fill(false);
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      const i = (y * cols + x) * 4;
      // Non-white pixel (text is slate or indigo on white).
      if (data.data[i] < 235 || data.data[i + 1] < 235 || data.data[i + 2] < 235) {
        ink[x] = true;
        break;
      }
    }
  }
  // Walk left from the right content edge.
  const rightCol = Math.min(cols - 1, Math.round((footer.right - x0) * scale) + Math.ceil(scale));
  let x = rightCol;
  while (x >= 0 && !ink[x]) x--;
  if (x < 0) return undefined;
  const gapLimit = Math.round(6 * scale); // wider than any inter-glyph/space gap in the tagline
  let left = x;
  let gap = 0;
  for (; x >= 0; x--) {
    if (ink[x]) {
      left = x;
      gap = 0;
    } else if (++gap > gapLimit) {
      break;
    }
  }
  const leftCss = (Math.round(x0 * scale) + left) / scale;
  return footer.right - leftCss;
}

export async function downloadPatternPng(opts: ExportPatternPngOptions): Promise<void> {
  const scale = 2;
  let footerTaglineWidth: number | undefined;
  try {
    footerTaglineWidth = await measureRenderedFooterTaglineWidth(opts, scale);
  } catch {
    footerTaglineWidth = undefined;
  }
  const { svg, width, height } = buildPatternExportSvg(opts, { footerTaglineWidth });
  const canvas = await rasterizeSvg(svg, width, height, scale);

  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed"))), "image/png");
  });

  const safeName = opts.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "reference-architecture";
  const downloadUrl = URL.createObjectURL(pngBlob);
  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = `${safeName}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
}
