import type { MinEAObject, Relationship, RoadmapItemProperties } from "@minea/types";
import { resolveRoadmapSpend, type InvestmentCategory } from "../investment-pipeline";
import { defaultInvestmentCategory } from "../roadmap-utils";

export const ROLE_WIDTH_WEIGHT_MIN = 0.4;
export const ROLE_WIDTH_WEIGHT_MAX = 3.5;
export const ROLE_MIN_HEIGHT_MIN = 88;
export const ROLE_MIN_HEIGHT_MAX = 420;
export const PILLAR_WIDTH_MIN = 170;
export const PILLAR_WIDTH_MAX = 360;
export const PILLAR_WIDTH_DEFAULT = 232;
export const LAYER_MIN_HEIGHT_MIN = 120;
export const LAYER_MIN_HEIGHT_MAX = 520;

export function clampSizeValue(
  value: unknown,
  min: number,
  max: number,
  decimals = 0
): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const clamped = Math.min(max, Math.max(min, value));
  if (decimals <= 0) return Math.round(clamped);
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

export type RefArchStatus = "draft" | "approved" | "target" | "current";

export interface RefArchRoleGap {
  for_object_id: string;
  for_object_name: string;
  kind: "hosting" | "data" | "identity";
  target_type: string;
  rel_type?: string;
  hint: string;
}

export interface RefArchRole {
  id: string;
  name: string;
  description?: string;
  object_ids: string[];
  width_weight?: number;
  min_height?: number;
  gap?: RefArchRoleGap;
  /** System architecture: shown connections listed inside an integration platform box. */
  interfaces?: { id: string; name: string; kind: string }[];
  /** System architecture: shown data entities stored in this data store. */
  entity_chips?: { id: string; name: string }[];
}

export interface RefArchLayer {
  id: string;
  name: string;
  kind: "layer" | "pillar";
  roles: RefArchRole[];
  width_px?: number;
  min_height?: number;
}

export interface RefArchFlow {
  id: string;
  from_role_id: string;
  to_role_id: string;
  label?: string;
  /** System architecture: this line is part of a shown connection, drawn with a chevron label. */
  connection_kind?: "Flow" | "API" | "Event";
  dashed?: boolean;
  bidirectional?: boolean;
}

export interface ReferenceArchitectureSpec {
  summary?: string;
  status?: RefArchStatus;
  selected_system_id?: string;
  source_depth?: 1 | 2;
  layers: RefArchLayer[];
  flows: RefArchFlow[];
}

export interface SuggestedRefArchPattern {
  name: string;
  summary?: string | null;
  layers: RefArchLayer[];
  flows: RefArchFlow[];
}

export interface SuggestRefArchResponse {
  pattern: SuggestedRefArchPattern | null;
  warning?: string | null;
}

export interface PatternStats {
  totalRoles: number;
  filledRoles: number;
  gapRoles: number;
  layerCount: number;
  pillarCount: number;
  gaps: { layerId: string; layerName: string; role: RefArchRole }[];
}

export interface PatternSpendBreakdown {
  total: number;
  estimated: boolean;
  byCategory: Record<InvestmentCategory, number>;
}

export const SLOTTED_OBJECT_TYPES = [
  "application",
  "solution",
  "technical_capability",
  "cloud_service",
  "model",
  "data_store",
  "tool",
  "agent",
  "ai_model",
] as const;

export const REF_ARCH_STATUS_META: Record<
  RefArchStatus,
  { label: string; className: string }
> = {
  approved: {
    label: "Approved target",
    className: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  target: {
    label: "Target",
    className: "bg-violet-50 text-violet-700 border-violet-200",
  },
  draft: {
    label: "Draft",
    className: "bg-slate-100 text-slate-600 border-slate-200",
  },
  current: {
    label: "Current state",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
};

function parseRoleGap(raw: unknown): RefArchRoleGap | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const g = raw as Record<string, unknown>;
  const kind = g.kind;
  if (kind !== "hosting" && kind !== "data" && kind !== "identity") return undefined;
  const for_object_id = typeof g.for_object_id === "string" ? g.for_object_id.trim() : "";
  const for_object_name = typeof g.for_object_name === "string" ? g.for_object_name.trim() : "";
  const target_type = typeof g.target_type === "string" ? g.target_type.trim() : "";
  const hint = typeof g.hint === "string" ? g.hint.trim() : "";
  if (!for_object_id || !target_type || !hint) return undefined;
  const rel_type = typeof g.rel_type === "string" && g.rel_type.trim() ? g.rel_type.trim() : undefined;
  return { for_object_id, for_object_name, kind, target_type, ...(rel_type ? { rel_type } : {}), hint };
}

export function parseRefArchSpec(
  properties: Record<string, unknown> | null | undefined,
  fallbackDescription?: string | null
): ReferenceArchitectureSpec {
  const props = properties ?? {};
  const rawLayers = Array.isArray(props.layers) ? props.layers : [];
  const layers: RefArchLayer[] = rawLayers
    .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
    .map((l, idx) => {
      const rawRoles = Array.isArray(l.roles) ? l.roles : [];
      const kind: "layer" | "pillar" = l.kind === "pillar" ? "pillar" : "layer";
      const roles: RefArchRole[] = rawRoles
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
        .map((r, rIdx) => {
          const widthWeight = clampSizeValue(
            r.width_weight,
            ROLE_WIDTH_WEIGHT_MIN,
            ROLE_WIDTH_WEIGHT_MAX,
            2
          );
          const minHeight = clampSizeValue(
            r.min_height,
            ROLE_MIN_HEIGHT_MIN,
            ROLE_MIN_HEIGHT_MAX,
            0
          );
          return {
            id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : `role-${idx + 1}-${rIdx + 1}`,
            name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : "Untitled role",
            ...(typeof r.description === "string" && r.description.trim()
              ? { description: r.description.trim() }
              : {}),
            object_ids: Array.isArray(r.object_ids)
              ? r.object_ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
              : [],
            ...(widthWeight !== undefined ? { width_weight: widthWeight } : {}),
            ...(minHeight !== undefined ? { min_height: minHeight } : {}),
            ...(parseRoleGap(r.gap) ? { gap: parseRoleGap(r.gap)! } : {}),
          };
        });
      const widthPx =
        kind === "pillar"
          ? clampSizeValue(l.width_px, PILLAR_WIDTH_MIN, PILLAR_WIDTH_MAX, 0)
          : undefined;
      const layerMinHeight =
        kind === "layer"
          ? clampSizeValue(l.min_height, LAYER_MIN_HEIGHT_MIN, LAYER_MIN_HEIGHT_MAX, 0)
          : undefined;
      return {
        id: typeof l.id === "string" && l.id.trim() ? l.id.trim() : `layer-${idx + 1}`,
        name: typeof l.name === "string" && l.name.trim() ? l.name.trim() : `Layer ${idx + 1}`,
        kind,
        roles,
        ...(widthPx !== undefined ? { width_px: widthPx } : {}),
        ...(layerMinHeight !== undefined ? { min_height: layerMinHeight } : {}),
      };
    });

  const validRoleIds = new Set(layers.flatMap((l) => l.roles.map((r) => r.id)));
  const rawFlows = Array.isArray(props.flows) ? props.flows : [];
  const flows: RefArchFlow[] = rawFlows
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
    .map((f, idx) => ({
      id: typeof f.id === "string" && f.id.trim() ? f.id.trim() : `flow-${idx + 1}`,
      from_role_id: typeof f.from_role_id === "string" ? f.from_role_id.trim() : "",
      to_role_id: typeof f.to_role_id === "string" ? f.to_role_id.trim() : "",
      ...(typeof f.label === "string" && f.label.trim() ? { label: f.label.trim() } : {}),
      ...(typeof f.dashed === "boolean" ? { dashed: f.dashed } : {}),
    }))
    .filter(
      (f) =>
        f.from_role_id !== f.to_role_id &&
        validRoleIds.has(f.from_role_id) &&
        validRoleIds.has(f.to_role_id)
    );

  const rawStatus = props.status;
  const status: RefArchStatus =
    rawStatus === "approved" || rawStatus === "draft" || rawStatus === "target" || rawStatus === "current"
      ? rawStatus
      : "target";

  const summary =
    typeof props.summary === "string" && props.summary.trim()
      ? props.summary.trim()
      : fallbackDescription?.trim() || undefined;

  const selected_system_id =
    typeof props.selected_system_id === "string" && props.selected_system_id.trim()
      ? props.selected_system_id.trim()
      : undefined;
  const source_depth: 1 | 2 | undefined =
    props.source_depth === 1 || props.source_depth === 2 ? props.source_depth : undefined;

  return {
    summary,
    status,
    ...(selected_system_id ? { selected_system_id } : {}),
    ...(source_depth ? { source_depth } : {}),
    layers,
    flows,
  };
}

export function pruneInvalidFlows(layers: RefArchLayer[], flows: RefArchFlow[]): RefArchFlow[] {
  const validRoleIds = new Set(layers.flatMap((l) => l.roles.map((r) => r.id)));
  const seen = new Set<string>();
  return flows.filter((f) => {
    if (!validRoleIds.has(f.from_role_id) || !validRoleIds.has(f.to_role_id)) return false;
    if (f.from_role_id === f.to_role_id) return false;
    const key = `${f.from_role_id}->${f.to_role_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function computePatternStats(
  spec: ReferenceArchitectureSpec,
  validObjectIds?: ReadonlySet<string>
): PatternStats {
  let totalRoles = 0;
  let filledRoles = 0;
  let layerCount = 0;
  let pillarCount = 0;
  const gaps: PatternStats["gaps"] = [];

  for (const layer of spec.layers) {
    if (layer.kind === "pillar") pillarCount += 1;
    else layerCount += 1;

    for (const role of layer.roles) {
      totalRoles += 1;
      const activeIds = validObjectIds
        ? role.object_ids.filter((id) => validObjectIds.has(id))
        : role.object_ids;
      if (activeIds.length > 0) {
        filledRoles += 1;
      } else {
        gaps.push({ layerId: layer.id, layerName: layer.name, role });
      }
    }
  }

  return {
    totalRoles,
    filledRoles,
    gapRoles: totalRoles - filledRoles,
    layerCount,
    pillarCount,
    gaps,
  };
}

export function alignedRoadmapIdsForPattern(
  relationships: Relationship[],
  patternId: string
): string[] {
  const ids = new Set<string>();
  for (const rel of relationships) {
    if (rel.type === "aligns_to" && rel.to_object_id === patternId) {
      ids.add(rel.from_object_id);
    }
  }
  return Array.from(ids);
}

export function alignedPatternIdsForRoadmap(
  relationships: Relationship[],
  roadmapId: string
): string[] {
  const ids = new Set<string>();
  for (const rel of relationships) {
    if (rel.type === "aligns_to" && rel.from_object_id === roadmapId) {
      ids.add(rel.to_object_id);
    }
  }
  return Array.from(ids);
}

export function computePatternSpend(roadmapItems: MinEAObject[]): PatternSpendBreakdown {
  const byCategory: Record<InvestmentCategory, number> = {
    modernization: 0,
    innovation: 0,
    run: 0,
  };
  let total = 0;
  let anyEstimated = false;

  for (const item of roadmapItems) {
    const props = (item.properties ?? {}) as RoadmapItemProperties;
    const { amount, estimated } = resolveRoadmapSpend(props);
    if (amount > 0) {
      total += amount;
      if (estimated) anyEstimated = true;
      const rawCat = props.investment_category;
      const cat: InvestmentCategory = rawCat === "innovation" || rawCat === "modernization" || rawCat === "run" ? rawCat : (defaultInvestmentCategory(props.roadmap_kind ?? "initiative") as InvestmentCategory);
      byCategory[cat] = (byCategory[cat] ?? 0) + amount;
    }
  }

  return { total, estimated: anyEstimated, byCategory };
}

export function computeUnalignedRoadmapItems(
  roadmapItems: MinEAObject[],
  relationships: Relationship[]
): MinEAObject[] {
  const alignedRoadmapIds = new Set<string>();
  for (const rel of relationships) {
    if (rel.type === "aligns_to") {
      alignedRoadmapIds.add(rel.from_object_id);
    }
  }
  return roadmapItems.filter((item) => !alignedRoadmapIds.has(item.id));
}

export function formatCompactSpend(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "$0";
  if (amount >= 1_000_000) {
    const m = amount / 1_000_000;
    return `$${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}M`;
  }
  if (amount >= 1_000) {
    const k = amount / 1_000;
    return `$${k % 1 === 0 ? k.toFixed(0) : k.toFixed(0)}K`;
  }
  return `$${Math.round(amount).toLocaleString("en-US")}`;
}

export function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}
