/**
 * Data Quality Assessment helpers and domain roll-ups.
 *
 * All values live in data_object.properties (zero DB migrations):
 *   properties.dq_accuracy:    "weak" | "adequate" | "strong" | null
 *   properties.dq_consistency: "weak" | "adequate" | "strong" | null
 *   properties.dq_timeliness:  "weak" | "adequate" | "strong" | null
 *   properties.dq_governance:  "weak" | "adequate" | "strong" | null
 *   properties.dq_overall:     "strong" | "adequate" | "at_risk" | null
 *   properties.dq_override_reason: string | null
 *   properties.dq_gaps:        { id, text, added_by?, added_at? }[]
 */

export const DQ_RATINGS = ["weak", "adequate", "strong"] as const;
export type DqDimensionRating = (typeof DQ_RATINGS)[number];

export const DQ_OVERALL_RATINGS = ["strong", "adequate", "at_risk"] as const;
export type DqOverallRating = (typeof DQ_OVERALL_RATINGS)[number];

export type DqDimensionKey = "dq_accuracy" | "dq_consistency" | "dq_timeliness" | "dq_governance";

export interface DqDimensionMeta {
  key: DqDimensionKey;
  label: string;
  subtitle: string;
}

export const DQ_DIMENSIONS: readonly DqDimensionMeta[] = [
  {
    key: "dq_accuracy",
    label: "Accuracy & Completeness",
    subtitle: "Records are accurate with low missing or invalid values",
  },
  {
    key: "dq_consistency",
    label: "Consistency & Single Source of Truth",
    subtitle: "One clear system of record rather than duplicated across apps",
  },
  {
    key: "dq_timeliness",
    label: "Timeliness & Accessibility",
    subtitle: "Fresh enough and reachable by teams and AI that need it",
  },
  {
    key: "dq_governance",
    label: "Governance & Protection",
    subtitle: "Clear owner/steward with appropriate access and retention",
  },
] as const;

export interface DataQualityGap {
  id: string;
  text: string;
  added_by?: string | null;
  added_at?: string | null;
}

export interface DataQualityAssessment {
  dq_accuracy: DqDimensionRating | null;
  dq_consistency: DqDimensionRating | null;
  dq_timeliness: DqDimensionRating | null;
  dq_governance: DqDimensionRating | null;
  dq_overall: DqOverallRating | null;
  dq_override_reason: string;
  dq_gaps: DataQualityGap[];
}

export interface SuggestedDataQuality {
  rating: DqOverallRating;
  reason: string;
}

export interface DataQualityRollup {
  total: number;
  assessed: number;
  strongCount: number;
  adequateCount: number;
  atRiskCount: number;
  unassessedCount: number;
  strongPct: number;
}

export function parseDqDimensionRating(raw: unknown): DqDimensionRating | null {
  const value = String(raw ?? "").trim().toLowerCase();
  if (value === "weak" || value === "adequate" || value === "strong") return value;
  return null;
}

export function parseDqOverallRating(raw: unknown): DqOverallRating | null {
  const value = String(raw ?? "").trim().toLowerCase().replace(/[s-]+/g, "_");
  if (value === "strong" || value === "adequate" || value === "at_risk") return value;
  return null;
}

export function parseDqGaps(raw: unknown): DataQualityGap[] {
  if (!Array.isArray(raw)) return [];
  const out: DataQualityGap[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const text = String(rec.text ?? "").trim();
    if (!text) continue;
    const id = String(rec.id ?? "").trim() || `gap-${out.length + 1}`;
    out.push({
      id,
      text,
      added_by: typeof rec.added_by === "string" ? rec.added_by : null,
      added_at: typeof rec.added_at === "string" ? rec.added_at : null,
    });
  }
  return out;
}

export function readDataQualityAssessment(
  properties?: Record<string, unknown> | null,
): DataQualityAssessment {
  const props = (properties ?? {}) as Record<string, unknown>;
  return {
    dq_accuracy: parseDqDimensionRating(props.dq_accuracy),
    dq_consistency: parseDqDimensionRating(props.dq_consistency),
    dq_timeliness: parseDqDimensionRating(props.dq_timeliness),
    dq_governance: parseDqDimensionRating(props.dq_governance),
    dq_overall: parseDqOverallRating(props.dq_overall),
    dq_override_reason: typeof props.dq_override_reason === "string" ? props.dq_override_reason : "",
    dq_gaps: parseDqGaps(props.dq_gaps),
  };
}

export function suggestOverallDataQuality(
  assessment: Pick<DataQualityAssessment, DqDimensionKey>,
): SuggestedDataQuality | null {
  const entries = DQ_DIMENSIONS.map((dim) => ({
    dim,
    rating: assessment[dim.key],
  })).filter((entry): entry is { dim: DqDimensionMeta; rating: DqDimensionRating } => entry.rating !== null);

  if (entries.length === 0) return null;

  const weakDims = entries.filter((e) => e.rating === "weak").map((e) => e.dim.label);
  if (weakDims.length > 0) {
    const verb = weakDims.length === 1 ? "is" : "are";
    return {
      rating: "at_risk",
      reason: `${weakDims.join(", ")} ${verb} Weak`,
    };
  }

  if (entries.every((e) => e.rating === "strong")) {
    return {
      rating: "strong",
      reason: "All assessed dimensions are Strong",
    };
  }

  return {
    rating: "adequate",
    reason: "No Weak dimensions; some rated Adequate",
  };
}

export function effectiveDataQuality(assessment: DataQualityAssessment): DqOverallRating | null {
  if (assessment.dq_overall) return assessment.dq_overall;
  return suggestOverallDataQuality(assessment)?.rating ?? null;
}

export function dqOverallLabel(rating: DqOverallRating | null): string {
  if (rating === "strong") return "Strong";
  if (rating === "adequate") return "Adequate";
  if (rating === "at_risk") return "At risk";
  return "Not assessed";
}

export function dqDimensionLabel(rating: DqDimensionRating): string {
  if (rating === "strong") return "Strong";
  if (rating === "adequate") return "Adequate";
  return "Weak";
}

export function addDataQualityGap(
  gaps: readonly DataQualityGap[],
  text: string,
  addedBy?: string | null,
): DataQualityGap[] {
  const trimmed = text.trim();
  if (!trimmed) return [...gaps];
  const id = `dqg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  return [
    ...gaps,
    {
      id,
      text: trimmed,
      added_by: addedBy ?? null,
      added_at: new Date().toISOString(),
    },
  ];
}

export function removeDataQualityGap(
  gaps: readonly DataQualityGap[],
  gapId: string,
): DataQualityGap[] {
  return gaps.filter((g) => g.id !== gapId);
}

export function domainQualityRollup(
  entities: readonly { properties?: Record<string, unknown> | null }[],
): DataQualityRollup {
  let strongCount = 0;
  let adequateCount = 0;
  let atRiskCount = 0;
  let unassessedCount = 0;

  for (const entity of entities) {
    const overall = effectiveDataQuality(readDataQualityAssessment(entity.properties));
    if (overall === "strong") strongCount += 1;
    else if (overall === "adequate") adequateCount += 1;
    else if (overall === "at_risk") atRiskCount += 1;
    else unassessedCount += 1;
  }

  const total = entities.length;
  const assessed = total - unassessedCount;
  const strongPct = total > 0 ? Math.round((strongCount / total) * 100) : 0;

  return {
    total,
    assessed,
    strongCount,
    adequateCount,
    atRiskCount,
    unassessedCount,
    strongPct,
  };
}

const CANONICAL_SENSITIVITY: Record<string, string> = {
  pii: "PII",
  personal: "PII",
  personal_data: "PII",
  financial: "Financial",
  finance: "Financial",
  pci: "Financial",
  confidential: "Confidential",
  restricted: "Restricted",
  regulated: "Regulated",
  health: "Health",
  phi: "Health",
  hipaa: "Health",
  internal: "Internal",
};

/** Parse entity sensitivity tags from properties.sensitivity (string or string[]) and optional classification. */
export function parseEntitySensitivityTags(
  properties?: Record<string, unknown> | null,
): string[] {
  const props = (properties ?? {}) as Record<string, unknown>;
  const tokens: string[] = [];

  const rawSens = props.sensitivity;
  if (typeof rawSens === "string") {
    for (const part of rawSens.split(/[,;/|]+/)) {
      const cleaned = part.trim();
      if (cleaned) tokens.push(cleaned);
    }
  } else if (Array.isArray(rawSens)) {
    for (const item of rawSens) {
      if (typeof item === "string") {
        for (const part of item.split(/[,;/|]+/)) {
          const cleaned = part.trim();
          if (cleaned) tokens.push(cleaned);
        }
      }
    }
  }

  const rawClass = String(props.classification ?? "").trim().toLowerCase();
  if (rawClass === "pii" || rawClass === "financial" || rawClass === "confidential" || rawClass === "restricted") {
    tokens.push(rawClass);
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const tok of tokens) {
    const low = tok.toLowerCase().replace(/\s+/g, "_");
    if (low === "none" || low === "n/a" || low === "public" || low === "general") continue;
    const canonical = CANONICAL_SENSITIVITY[low] ?? tok;
    const key = canonical.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(canonical);
    }
  }
  return out;
}

/** Sensitivity tags offered by the multi-select picker (matches Build with AI's tag set). */
export const SENSITIVITY_TAG_OPTIONS = ["PII", "Financial", "Confidential", "Restricted", "Health"] as const;

const SENSITIVITY_TAG_ORDER: Record<string, number> = {
  pii: 0,
  financial: 1,
  confidential: 2,
  restricted: 3,
  regulated: 4,
  health: 5,
};

/**
 * Serialize sensitivity tags to the canonical stored form ("PII, Confidential"), or "" when empty.
 * Known tags come first in a fixed order; custom tags keep their relative order after them.
 */
export function serializeEntitySensitivityTags(tags: readonly string[]): string {
  const parsed = parseEntitySensitivityTags({ sensitivity: [...tags] });
  const ordered = parsed
    .map((tag, index) => ({ tag, index }))
    .sort((a, b) => {
      const ra = SENSITIVITY_TAG_ORDER[a.tag.toLowerCase()] ?? 100;
      const rb = SENSITIVITY_TAG_ORDER[b.tag.toLowerCase()] ?? 100;
      return ra !== rb ? ra - rb : a.index - b.index;
    })
    .map((x) => x.tag);
  return ordered.join(", ");
}

/** Case- and multi-tag-aware PII check: "pii", "PII", "PII, Confidential", ["PII"] all count. */
export function sensitivityHasPii(
  sensitivity?: unknown,
  classification?: unknown,
): boolean {
  return parseEntitySensitivityTags({ sensitivity, classification }).some(
    (tag) => tag.toLowerCase() === "pii",
  );
}

const HIGH_SENSITIVITY_KEYS = new Set(["pii", "financial", "restricted", "regulated", "health", "confidential"]);

export function isSensitiveEntity(properties?: Record<string, unknown> | null): boolean {
  const tags = parseEntitySensitivityTags(properties);
  return tags.some((tag) => HIGH_SENSITIVITY_KEYS.has(tag.toLowerCase()));
}

/** Parse single entry or pasted multi-line / comma-separated list of entity names. */
export function parseEntityInputList(raw: string): string[] {
  const parts = raw
    .split(/[\r\n,;]+/)
    .map((s) => s.replace(/^[-•*\d.)\s]+/, "").trim())
    .filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(part);
    }
  }
  return out;
}
