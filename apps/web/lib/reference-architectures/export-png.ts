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
import { pillarGap as computePillarGap, roleColumnGap, routeFlow } from "./flow-routing";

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

export interface ExportPatternPngOptions {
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
  const { name, orgName, spec, objectById, showFlows, alignedCount } = opts;
  const pillars = spec.layers.filter((l) => l.kind === "pillar");
  const hLayers = spec.layers.filter((l) => l.kind !== "pillar");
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
  const width = pad * 2 + pillarW + pillarGap + mainW;

  const layerGap = 28;
  const layerPadX = 16;
  const layerHeaderH = 30;
  const roleCardH = 78;
  const layerBottomPad = 14;

  // Layout horizontal layers
  const roleRects = new Map<
    string,
    { x: number; y: number; w: number; h: number; isGap: boolean; isPillar: boolean; accent: LayerAccent }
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
    const pillarContentH =
      54 +
      p.roles.reduce(
        (acc, r) => acc + (r.min_height ? Math.max(roleCardH, Math.round(r.min_height)) : roleCardH) + 14,
        0
      );
    const eachPillarH = Math.max(mainStackH, pillarContentH);
    const filledCount = p.roles.filter((r) => r.object_ids.some((id) => objectById.has(id))).length;
    pillarBoxes.push({ layer: p, x: pad, y: py, w: pillarW, h: eachPillarH, filledCount });
    let ry = py + 54;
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
      });
      ry += cardH + 14;
    }
    pillarStackH = eachPillarH;
  }

  const contentH = Math.max(mainStackH, pillarStackH);
  const height = pad + headerH + contentH + 22 + footerH;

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

  // Header
  const font = "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";
  parts.push(`<text x="${pad}" y="${pad + 22}" font-family="${font}" font-size="20" font-weight="700" fill="#0f172a">${esc(trunc(name, 64))}</text>`);
  const subtitle = [
    `${stats.filledRoles} of ${stats.totalRoles} roles filled`,
    alignedCount > 0 ? `${alignedCount} aligned roadmap ${alignedCount === 1 ? "item" : "items"}` : null,
  ].filter(Boolean).join(" · ");
  parts.push(`<text x="${pad}" y="${pad + 44}" font-family="${font}" font-size="12.5" font-weight="500" fill="#475569">${esc(subtitle)}</text>`);

  // Pillars
  for (const pb of pillarBoxes) {
    parts.push(`<rect x="${pb.x}" y="${pb.y}" width="${pb.w}" height="${pb.h}" rx="12" fill="${PILLAR_SURFACE.fill}" stroke="${PILLAR_SURFACE.border}" stroke-width="1.2"/>`);
    // Bold violet top accent bar, clipped to the rounded pillar corners.
    parts.push(`<clipPath id="ra-clip-pillar"><rect x="${pb.x}" y="${pb.y}" width="${pb.w}" height="${pb.h}" rx="12"/></clipPath>`);
    parts.push(`<rect x="${pb.x}" y="${pb.y}" width="${pb.w}" height="${PILLAR_SURFACE.topBar}" fill="${PILLAR_ACCENT.accent}" clip-path="url(#ra-clip-pillar)"/>`);
    parts.push(`<text x="${pb.x + 14}" y="${pb.y + 20}" font-family="${font}" font-size="9.5" font-weight="700" letter-spacing="0.06em" fill="${PILLAR_SURFACE.eyebrow}">CROSS-CUTTING</text>`);
    parts.push(`<text x="${pb.x + 14}" y="${pb.y + 36}" font-family="${font}" font-size="13" font-weight="700" fill="${PILLAR_SURFACE.title}">${esc(trunc(pb.layer.name, 24))}</text>`);
    parts.push(`<text x="${pb.x + 14}" y="${pb.y + 49}" font-family="${font}" font-size="10.5" fill="#64748b">${pb.filledCount} of ${pb.layer.roles.length} filled</text>`);
  }

  // Horizontal layers
  for (const lb of layerBoxes) {
    const acc = layerAccent(lb.idx);
    parts.push(`<rect x="${lb.x}" y="${lb.y}" width="${lb.w}" height="${lb.h}" rx="12" fill="${LAYER_SURFACE.fill}" stroke="${LAYER_SURFACE.border}" stroke-width="1.2"/>`);
    parts.push(`<clipPath id="ra-clip-layer-${lb.idx}"><rect x="${lb.x}" y="${lb.y}" width="${lb.w}" height="${lb.h}" rx="12"/></clipPath>`);
    parts.push(`<rect x="${lb.x}" y="${lb.y}" width="${LAYER_SURFACE.stripe}" height="${lb.h}" fill="${acc.accent}" clip-path="url(#ra-clip-layer-${lb.idx})"/>`);
    const badge = `LAYER ${lb.idx + 1}`;
    const badgeW = 44 + String(lb.idx + 1).length * 6;
    parts.push(`<rect x="${lb.x + 16}" y="${lb.y + 7}" width="${badgeW}" height="17" rx="8.5" fill="${acc.badgeBg}"/>`);
    parts.push(`<text x="${lb.x + 16 + badgeW / 2}" y="${lb.y + 19}" text-anchor="middle" font-family="${font}" font-size="9" font-weight="700" letter-spacing="0.06em" fill="${acc.badgeText}">${badge}</text>`);
    parts.push(`<text x="${lb.x + lb.w - 14}" y="${lb.y + 19.5}" text-anchor="end" font-family="${font}" font-size="10.5" font-weight="600" fill="#334155">${esc(trunc(lb.layer.name, 56))}  ·  <tspan fill="#64748b">${lb.filledCount} of ${lb.layer.roles.length} filled</tspan></text>`);
  }

  // Role cards
  let clipSeq = 0;
  for (const layer of spec.layers) {
    for (const role of layer.roles) {
      const rect = roleRects.get(role.id);
      if (!rect) continue;
      const slotted = role.object_ids.map((id) => objectById.get(id)).filter((o): o is MinEAObject => Boolean(o));
      const maxTitleChars = Math.max(12, Math.floor((rect.w - 20) / 7.2));
      const acc = rect.accent;
      if (rect.isGap) {
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="9" fill="#ffffff" fill-opacity="0.85" stroke="#cbd5e1" stroke-width="1.2" stroke-dasharray="4 3"/>`);
        parts.push(`<text x="${rect.x + 10}" y="${rect.y + 22}" font-family="${font}" font-size="12" font-weight="600" fill="#0f172a">${esc(trunc(role.name, maxTitleChars))}</text>`);
        parts.push(`<text x="${rect.x + 10}" y="${rect.y + 44}" font-family="${font}" font-size="11" fill="#94a3b8">No system slotted</text>`);
      } else {
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="9" fill="#ffffff" stroke="#d6dde7" stroke-width="1" filter="url(#ra-card-shadow)"/>`);
        const clipId = `ra-clip-role-${clipSeq++}`;
        parts.push(`<clipPath id="${clipId}"><rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="9"/></clipPath>`);
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${LAYER_SURFACE.roleTopBar + 0.5}" fill="${acc.accent}" clip-path="url(#${clipId})"/>`);
        parts.push(`<text x="${rect.x + 10}" y="${rect.y + 22}" font-family="${font}" font-size="12" font-weight="600" fill="#0f172a">${esc(trunc(role.name, maxTitleChars))}</text>`);
        const chips: Array<{ name: string; planned: boolean }> = slotted
          .slice(0, 2)
          .map((o) => ({ name: trunc(o.name, 18), planned: isPlannedObject(o) }));
        if (slotted.length > 2) chips.push({ name: `+${slotted.length - 2}`, planned: false });
        let cx = rect.x + 10;
        for (const chip of chips) {
          const cname = chip.name;
          // Planned systems carry a compact muted "· Planned" cue inside the pill.
          const plannedW = chip.planned ? PLANNED_CUE_WIDTH : 0;
          const cw = Math.min(rect.w - 20, Math.max(48, cname.length * 6.8 + 16 + plannedW));
          if (cx + cw > rect.x + rect.w - 8) break;
          const dash = chip.planned ? ' stroke-dasharray="3 2"' : "";
          parts.push(`<rect x="${cx}" y="${rect.y + 36}" width="${cw}" height="24" rx="6" fill="${acc.chipBg}" stroke="${acc.chipBorder}" stroke-width="1"${dash}${chip.planned ? ' data-planned="true"' : ""}/>`);
          parts.push(`<text x="${cx + 8}" y="${rect.y + 52}" font-family="${font}" font-size="11" font-weight="600" fill="${acc.chipText}">${esc(cname)}${chip.planned ? `<tspan font-size="9.5" font-weight="500" fill="#64748b" dx="3">${esc(PLANNED_CUE_TEXT)}</tspan>` : ""}</text>`);
          cx += cw + 6;
        }
      }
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

  // Flows
  if (showFlows && spec.flows.length > 0) {
    for (const flow of spec.flows) {
      const a = roleRects.get(flow.from_role_id);
      const b = roleRects.get(flow.to_role_id);
      if (!a || !b) continue;
      const isPillarFlow = a.isPillar || b.isPillar;
      const stroke = isPillarFlow ? FLOW_COLORS.pillar : FLOW_COLORS.normal;
      const dash = isPillarFlow || flow.dashed ? 'stroke-dasharray="5 3"' : "";
      const marker = isPillarFlow ? "url(#arr-indigo)" : "url(#arr-slate)";

      const routed = routeFlow(a, b, {
        clearTopX,
        obstacles: [...roleRects.values()],
        labelWidth: flow.label ? Math.max(36, flow.label.length * 6.2 + 12) : 12,
      });
      const d = routed.d;
      const lx = routed.labelX;
      const ly = routed.labelY;

      parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.6" ${dash} marker-end="${marker}"/>`);
      if (flow.label) {
        const lw = Math.max(36, flow.label.length * 6.2 + 12);
        parts.push(`<rect x="${lx - lw / 2}" y="${ly - 9}" width="${lw}" height="18" rx="9" fill="#ffffff" stroke="#e2e8f0" stroke-width="1" filter="url(#ra-lbl-shadow)"/>`);
        parts.push(`<text x="${lx}" y="${ly + 3.5}" text-anchor="middle" font-family="${font}" font-size="9.5" font-weight="600" fill="${stroke}">${esc(flow.label)}</text>`);
      }
    }
  }

  // Branded footer
  const fy = height - 16;
  parts.push(`<line x1="${pad}" y1="${height - footerH}" x2="${width - pad}" y2="${height - footerH}" stroke="#e2e8f0" stroke-width="1"/>`);
  parts.push(`<text x="${pad}" y="${fy}" font-family="${font}" font-size="11" font-weight="500" fill="#64748b">${esc((orgName ? `${orgName} · ` : "") + "Target state")}</text>`);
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
