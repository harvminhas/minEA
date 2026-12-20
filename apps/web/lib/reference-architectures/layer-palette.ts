/**
 * BuboMap signature Reference Architecture style — "Crisp Editorial Accent Stripes".
 *
 * Shared by the live canvas (ReferenceArchitectureDetail) and the PNG export so both
 * render the same palette: each horizontal layer gets a deterministic accent (bold left
 * stripe, tinted LAYER N pill, coloured top edge on filled role cards, tinted system
 * pills); the cross-cutting pillar is violet.
 */

export interface LayerAccent {
  /** Key used for debugging / tests. */
  key: string;
  /** Bold left stripe on the layer card and top accent bar on filled role cards. */
  accent: string;
  /** LAYER N pill background. */
  badgeBg: string;
  /** LAYER N pill text. */
  badgeText: string;
  /** System pill background on filled role cards. */
  chipBg: string;
  /** System pill border on filled role cards. */
  chipBorder: string;
  /** System pill text on filled role cards. */
  chipText: string;
}

/** Curated accent cycle for horizontal layers (wraps cleanly after 6 layers). */
export const LAYER_ACCENTS: readonly LayerAccent[] = [
  {
    key: "sky",
    accent: "#0284C7",
    badgeBg: "#E0F2FE",
    badgeText: "#0369A1",
    chipBg: "#E0F2FE",
    chipBorder: "#7DD3FC",
    chipText: "#075985",
  },
  {
    key: "indigo",
    accent: "#4F46E5",
    badgeBg: "#E0E7FF",
    badgeText: "#4338CA",
    chipBg: "#EEF2FF",
    chipBorder: "#A5B4FC",
    chipText: "#3730A3",
  },
  {
    key: "teal",
    accent: "#0D9488",
    badgeBg: "#CCFBF1",
    badgeText: "#0F766E",
    chipBg: "#CCFBF1",
    chipBorder: "#5EEAD4",
    chipText: "#115E59",
  },
  {
    key: "amber",
    accent: "#D97706",
    badgeBg: "#FEF3C7",
    badgeText: "#B45309",
    chipBg: "#FEF3C7",
    chipBorder: "#FCD34D",
    chipText: "#92400E",
  },
  {
    key: "rose",
    accent: "#E11D48",
    badgeBg: "#FFE4E6",
    badgeText: "#BE123C",
    chipBg: "#FFE4E6",
    chipBorder: "#FDA4AF",
    chipText: "#9F1239",
  },
  {
    key: "slate",
    accent: "#475569",
    badgeBg: "#E2E8F0",
    badgeText: "#334155",
    chipBg: "#F1F5F9",
    chipBorder: "#CBD5E1",
    chipText: "#334155",
  },
];

/** Cross-cutting pillar palette (violet). */
export const PILLAR_ACCENT: LayerAccent = {
  key: "violet",
  accent: "#7C3AED",
  badgeBg: "#EDE9FE",
  badgeText: "#6D28D9",
  chipBg: "#EDE9FE",
  chipBorder: "#C4B5FD",
  chipText: "#5B21B6",
};

export const PILLAR_SURFACE = {
  fill: "#F8F6FF",
  border: "#E4DEFB",
  eyebrow: "#6D28D9",
  title: "#1E1B4B",
  /** Top accent bar height (px). */
  topBar: 4,
} as const;

export const LAYER_SURFACE = {
  fill: "#FAFBFD",
  border: "#E2E8F0",
  /** Left accent stripe width (px). */
  stripe: 5,
  /** Top accent bar height on filled role cards (px). */
  roleTopBar: 3,
} as const;

/** Flow colours. */
export const FLOW_COLORS = {
  normal: "#475569",
  pillar: "#6D28D9",
} as const;

/** Accent for horizontal layer at zero-based index (wraps after the cycle length). */
export function layerAccent(index: number): LayerAccent {
  const n = LAYER_ACCENTS.length;
  const i = Number.isFinite(index) ? Math.trunc(index) : 0;
  return LAYER_ACCENTS[((i % n) + n) % n]!;
}

/** Accent for a role card: its layer accent, or violet when it lives in the pillar. */
export function roleAccent(layerIndex: number, isPillar: boolean): LayerAccent {
  return isPillar ? PILLAR_ACCENT : layerAccent(layerIndex);
}
