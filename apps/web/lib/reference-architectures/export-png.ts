import type { MinEAObject } from "@minea/types";
import { computePatternStats, type ReferenceArchitectureSpec } from "./types";

/** Horizontal gap between role cards in a layer (see colGap). */
const ROLE_COL_GAP = 72;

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
export function buildPatternExportSvg(opts: ExportPatternPngOptions): {
  svg: string;
  width: number;
  height: number;
} {
  const { name, orgName, spec, objectById, showFlows, alignedCount } = opts;
  const pillars = spec.layers.filter((l) => l.kind === "pillar");
  const hLayers = spec.layers.filter((l) => l.kind !== "pillar");
  const stats = computePatternStats(spec, new Set(objectById.keys()));

  const pad = 28;
  const headerH = 74;
  const footerH = 40;
  const pillarW = pillars.length > 0 ? Math.round(pillars[0]!.width_px ?? 228) : 0;
  const pillarGap = pillars.length > 0 ? 24 : 0;
  const mainW = 860;
  const width = pad * 2 + pillarW + pillarGap + mainW;

  const layerGap = 28;
  const layerPadX = 16;
  const layerHeaderH = 30;
  const roleCardH = 78;
  const layerBottomPad = 14;

  // Layout horizontal layers
  const roleRects = new Map<string, { x: number; y: number; w: number; h: number; isGap: boolean; isPillar: boolean }>();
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
    // Wide enough that a horizontal flow label (e.g. "Events") sits on the arrow in
    // the gap between two role cards instead of overlapping either card.
    const colGap = ROLE_COL_GAP;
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
        roleRects.set(role.id, { x: rx, y: rowY, w: cardW, h: cardH, isGap, isPillar: false });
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
      roleRects.set(role.id, { x: pad + 14, y: ry, w: pillarW - 28, h: cardH, isGap, isPillar: true });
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
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/>
    </marker>
    <marker id="arr-indigo" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#6366f1"/>
    </marker>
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
    parts.push(`<rect x="${pb.x}" y="${pb.y}" width="${pb.w}" height="${pb.h}" rx="12" fill="#f5f3ff" stroke="#ddd6fe" stroke-width="1.2"/>`);
    parts.push(`<text x="${pb.x + 14}" y="${pb.y + 20}" font-family="${font}" font-size="9.5" font-weight="700" letter-spacing="0.06em" fill="#6366f1">CROSS-CUTTING</text>`);
    parts.push(`<text x="${pb.x + 14}" y="${pb.y + 36}" font-family="${font}" font-size="13" font-weight="700" fill="#1e1b4b">${esc(trunc(pb.layer.name, 24))}</text>`);
    parts.push(`<text x="${pb.x + 14}" y="${pb.y + 49}" font-family="${font}" font-size="10.5" fill="#64748b">${pb.filledCount} of ${pb.layer.roles.length} filled</text>`);
  }

  // Horizontal layers
  for (const lb of layerBoxes) {
    parts.push(`<rect x="${lb.x}" y="${lb.y}" width="${lb.w}" height="${lb.h}" rx="12" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1.2"/>`);
    const labelText = `LAYER ${lb.idx + 1} · ${lb.layer.name} · ${lb.filledCount} of ${lb.layer.roles.length} filled`;
    parts.push(`<text x="${lb.x + lb.w - 14}" y="${lb.y + 19}" text-anchor="end" font-family="${font}" font-size="10.5" font-weight="600" fill="#475569">${esc(trunc(labelText, 70))}</text>`);
  }

  // Role cards
  for (const layer of spec.layers) {
    for (const role of layer.roles) {
      const rect = roleRects.get(role.id);
      if (!rect) continue;
      const slotted = role.object_ids.map((id) => objectById.get(id)).filter((o): o is MinEAObject => Boolean(o));
      const maxTitleChars = Math.max(12, Math.floor((rect.w - 20) / 7.2));
      if (rect.isGap) {
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="9" fill="#ffffff" fill-opacity="0.6" stroke="#cbd5e1" stroke-width="1.2" stroke-dasharray="4 3"/>`);
        parts.push(`<text x="${rect.x + 10}" y="${rect.y + 22}" font-family="${font}" font-size="12" font-weight="600" fill="#0f172a">${esc(trunc(role.name, maxTitleChars))}</text>`);
        parts.push(`<text x="${rect.x + 10}" y="${rect.y + 44}" font-family="${font}" font-size="11" fill="#94a3b8">No system slotted</text>`);
      } else {
        parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="9" fill="#ffffff" stroke="#cbd5e1" stroke-width="1"/>`);
        parts.push(`<text x="${rect.x + 10}" y="${rect.y + 22}" font-family="${font}" font-size="12" font-weight="600" fill="#0f172a">${esc(trunc(role.name, maxTitleChars))}</text>`);
        const chipNames = slotted.slice(0, 2).map((o) => trunc(o.name, 18));
        if (slotted.length > 2) chipNames.push(`+${slotted.length - 2}`);
        let cx = rect.x + 10;
        for (const cname of chipNames) {
          const cw = Math.min(rect.w - 20, Math.max(48, cname.length * 6.8 + 16));
          if (cx + cw > rect.x + rect.w - 8) break;
          parts.push(`<rect x="${cx}" y="${rect.y + 36}" width="${cw}" height="24" rx="6" fill="#eef2ff" stroke="#c7d2fe" stroke-width="1"/>`);
          parts.push(`<text x="${cx + 8}" y="${rect.y + 52}" font-family="${font}" font-size="11" font-weight="600" fill="#3730a3">${esc(cname)}</text>`);
          cx += cw + 6;
        }
      }
    }
  }

  // Right-aligned layer headings: vertical flow segments must not run through them.
  const headingZones = layerBoxes.map((lb) => {
    const labelText = trunc(
      `LAYER ${lb.idx + 1} · ${lb.layer.name} · ${lb.filledCount} of ${lb.layer.roles.length} filled`,
      70
    );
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
      const stroke = isPillarFlow ? "#6366f1" : "#64748b";
      const dash = isPillarFlow || flow.dashed ? 'stroke-dasharray="5 3"' : "";
      const marker = isPillarFlow ? "url(#arr-indigo)" : "url(#arr-slate)";

      let x1 = a.x + a.w / 2;
      let y1 = a.y + a.h;
      let x2 = b.x + b.w / 2;
      let y2 = b.y;
      let d = "";
      let lx = (x1 + x2) / 2;
      let ly = (y1 + y2) / 2;

      if (Math.abs(a.y - b.y) < 20) {
        // Horizontal flow within same layer or pillar -> layer
        const leftToRight = a.x < b.x;
        x1 = leftToRight ? a.x + a.w : a.x;
        y1 = a.y + a.h / 2;
        x2 = leftToRight ? b.x : b.x + b.w;
        y2 = b.y + b.h / 2;
        d = `M ${x1} ${y1} L ${x2} ${y2}`;
        lx = (x1 + x2) / 2;
        // Label sits on the arrow itself, centred in the gap between the cards.
        ly = (y1 + y2) / 2;
      } else if (a.isPillar && !b.isPillar) {
        x1 = a.x + a.w;
        y1 = a.y + a.h / 2;
        x2 = b.x;
        y2 = b.y + b.h / 2;
        const midX = (x1 + x2) / 2;
        d = `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
        lx = midX;
        ly = (y1 + y2) / 2;
      } else {
        // Vertical orthogonal route through gutter
        const goingDown = a.y < b.y;
        y1 = goingDown ? a.y + a.h : a.y;
        y2 = goingDown ? b.y : b.y + b.h;
        const midY = (y1 + y2) / 2;
        // Segments attached to the top edge of a card pass through that layer's heading band.
        if (goingDown) {
          x2 = clearTopX(b, x2, midY, y2);
        } else {
          x1 = clearTopX(a, x1, y1, midY);
        }
        d = `M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}`;
        lx = (x1 + x2) / 2;
        ly = midY;
      }

      parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.6" ${dash} marker-end="${marker}"/>`);
      if (flow.label) {
        const lw = Math.max(36, flow.label.length * 6.2 + 12);
        parts.push(`<rect x="${lx - lw / 2}" y="${ly - 9}" width="${lw}" height="18" rx="9" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`);
        parts.push(`<text x="${lx}" y="${ly + 3.5}" text-anchor="middle" font-family="${font}" font-size="9.5" font-weight="600" fill="${stroke}">${esc(flow.label)}</text>`);
      }
    }
  }

  // Branded footer
  const fy = height - 16;
  parts.push(`<line x1="${pad}" y1="${height - footerH}" x2="${width - pad}" y2="${height - footerH}" stroke="#e2e8f0" stroke-width="1"/>`);
  parts.push(`<text x="${pad}" y="${fy}" font-family="${font}" font-size="11" font-weight="500" fill="#64748b">${esc((orgName ? `${orgName} · ` : "") + "Target state")}</text>`);
  parts.push(`<text x="${width - pad}" y="${fy}" text-anchor="end" font-family="${font}" font-size="11" font-weight="600" fill="#475569">BuboMap · Reference Architecture</text>`);
  parts.push("</svg>");

  return { svg: parts.join(""), width, height };
}

export async function downloadPatternPng(opts: ExportPatternPngOptions): Promise<void> {
  const { svg, width, height } = buildPatternExportSvg(opts);
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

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
  } finally {
    URL.revokeObjectURL(url);
  }
}
