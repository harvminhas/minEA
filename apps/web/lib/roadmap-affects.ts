import { relationshipsApi } from "@/lib/api-client";
import type { ObjectType, Relationship } from "@minea/types";

export type RoadmapAffectsTargetType =
  | "application"
  | "solution"
  | "technical_capability"
  | "cloud_service"
  | "model"
  | "capability";

export interface RoadmapAffectsRef {
  object_id: string;
  object_name: string;
  object_type: RoadmapAffectsTargetType;
}

export type RoadmapAffectsGroupKey = "systems" | "platforms" | "servers" | "capabilities";

export interface RoadmapAffectsGroup {
  key: RoadmapAffectsGroupKey;
  label: string;
  items: RoadmapAffectsRef[];
}

export const ROADMAP_AFFECTS_FETCH_TYPES: readonly RoadmapAffectsTargetType[] = [
  "application",
  "solution",
  "technical_capability",
  "cloud_service",
  "model",
  "capability",
];

const AFFECTS_TYPE_SET: ReadonlySet<string> = new Set(ROADMAP_AFFECTS_FETCH_TYPES);

export function isRoadmapAffectsTargetType(type: string): type is RoadmapAffectsTargetType {
  return AFFECTS_TYPE_SET.has(type);
}

export function roadmapAffectsGroupOf(type: RoadmapAffectsTargetType): RoadmapAffectsGroupKey {
  if (type === "cloud_service") return "platforms";
  if (type === "model") return "servers";
  if (type === "capability") return "capabilities";
  return "systems";
}

export const ROADMAP_AFFECTS_GROUP_ORDER: readonly { key: RoadmapAffectsGroupKey; label: string; aliases: string[] }[] = [
  { key: "systems", label: "Applications", aliases: ["system", "systems", "app", "apps", "application", "applications"] },
  { key: "platforms", label: "Platforms", aliases: ["platform", "platforms", "cloud"] },
  { key: "servers", label: "Servers", aliases: ["server", "servers", "device", "devices", "infrastructure"] },
  { key: "capabilities", label: "Capabilities", aliases: ["capability", "capabilities", "activity", "activities"] },
];

export function roadmapAffectsTypeBadge(type: RoadmapAffectsTargetType): string {
  switch (type) {
    case "cloud_service":
      return "Platform";
    case "model":
      return "Server";
    case "capability":
      return "Capability";
    default:
      return "Application";
  }
}

export function filterAndGroupAffectsCandidates(
  candidates: readonly RoadmapAffectsRef[],
  query: string
): RoadmapAffectsGroup[] {
  const q = query.trim().toLowerCase();
  const byGroup = new Map<RoadmapAffectsGroupKey, RoadmapAffectsRef[]>();
  for (const g of ROADMAP_AFFECTS_GROUP_ORDER) byGroup.set(g.key, []);

  for (const item of candidates) {
    const groupKey = roadmapAffectsGroupOf(item.object_type);
    const meta = ROADMAP_AFFECTS_GROUP_ORDER.find((g) => g.key === groupKey)!;
    if (q) {
      const nameMatch = item.object_name.toLowerCase().includes(q);
      const groupMatch =
        meta.label.toLowerCase().includes(q) || meta.aliases.some((alias) => alias.includes(q));
      if (!nameMatch && !groupMatch) continue;
    }
    byGroup.get(groupKey)!.push(item);
  }

  const groups: RoadmapAffectsGroup[] = [];
  for (const g of ROADMAP_AFFECTS_GROUP_ORDER) {
    const items = (byGroup.get(g.key) ?? []).sort((a, b) => a.object_name.localeCompare(b.object_name));
    if (items.length > 0) {
      groups.push({ key: g.key, label: g.label, items });
    }
  }
  return groups;
}

export function affectsFromRelationships(
  relationships: readonly Pick<Relationship, "id" | "type" | "from_object_id" | "from_type" | "to_object_id" | "to_type">[],
  roadmapId: string,
  nameById: ReadonlyMap<string, { name: string; type?: string }>
): RoadmapAffectsRef[] {
  const seen = new Set<string>();
  const result: RoadmapAffectsRef[] = [];
  for (const rel of relationships) {
    if (rel.from_object_id !== roadmapId || rel.type !== "affects") continue;
    if (seen.has(rel.to_object_id)) continue;
    const target = nameById.get(rel.to_object_id);
    const rawType = target?.type ?? rel.to_type;
    if (!isRoadmapAffectsTargetType(rawType)) continue;
    seen.add(rel.to_object_id);
    result.push({
      object_id: rel.to_object_id,
      object_name: target?.name ?? rel.to_object_id,
      object_type: rawType,
    });
  }
  return result.sort((a, b) => a.object_name.localeCompare(b.object_name));
}

export function diffAffectsRelationships(
  existing: readonly Pick<Relationship, "id" | "type" | "from_type" | "to_object_id">[],
  desired: readonly RoadmapAffectsRef[]
): { toDelete: string[]; toCreate: RoadmapAffectsRef[] } {
  const affectsRels = existing.filter(
    (rel) => rel.from_type === "roadmap_item" && rel.type === "affects"
  );
  const desiredIds = new Set(desired.map((d) => d.object_id));
  const existingByTarget = new Map<string, string[]>();
  for (const rel of affectsRels) {
    const list = existingByTarget.get(rel.to_object_id) ?? [];
    list.push(rel.id);
    existingByTarget.set(rel.to_object_id, list);
  }

  const toDelete: string[] = [];
  for (const [targetId, relIds] of existingByTarget.entries()) {
    if (!desiredIds.has(targetId)) {
      toDelete.push(...relIds);
    } else if (relIds.length > 1) {
      // Deduplicate any accidental duplicate edges while keeping one.
      toDelete.push(...relIds.slice(1));
    }
  }

  const seenCreate = new Set<string>();
  const toCreate: RoadmapAffectsRef[] = [];
  for (const item of desired) {
    if (existingByTarget.has(item.object_id) || seenCreate.has(item.object_id)) continue;
    seenCreate.add(item.object_id);
    toCreate.push(item);
  }

  return { toDelete, toCreate };
}

export async function syncRoadmapAffectsRelationships(
  orgSlug: string,
  workspaceSlug: string,
  roadmapId: string,
  affects: readonly RoadmapAffectsRef[],
  token: string
): Promise<void> {
  const existing = await relationshipsApi.list(
    orgSlug,
    workspaceSlug,
    { from_object_id: roadmapId },
    token
  );

  const { toDelete, toCreate } = diffAffectsRelationships(existing, affects);

  for (const relId of toDelete) {
    await relationshipsApi.delete(orgSlug, workspaceSlug, relId, token);
  }

  for (const item of toCreate) {
    await relationshipsApi.create(
      orgSlug,
      workspaceSlug,
      {
        type: "affects",
        from_object_id: roadmapId,
        from_type: "roadmap_item",
        to_object_id: item.object_id,
        to_type: item.object_type as ObjectType,
      },
      token
    );
  }
}
