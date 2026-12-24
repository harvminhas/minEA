import type { MinEAObject, Relationship } from "@minea/types";
import { parseRefArchSpec, type RefArchRole } from "./types";
import { findBlueprintFamily, readBlueprintVersionMeta } from "./versioning";

export type BlueprintSlotStatus = "mapped" | "bypassed" | "na" | "unmapped";

export interface BlueprintSlotOverride {
  status: "bypassed" | "na";
  note?: string;
}

export type BlueprintSlotsByBlock = Record<string, BlueprintSlotOverride>;
export type BlueprintSlotsMap = Record<string, BlueprintSlotsByBlock>;

export interface BlueprintSlotRow {
  blockId: string;
  blockName: string;
  layerId: string;
  layerName: string;
  description?: string;
  status: BlueprintSlotStatus;
  targetObject: MinEAObject | null;
  relationship: Relationship | null;
  note?: string;
  isNewInVersion?: boolean;
}

export type BlueprintDriftStatus = "aligned" | "partial" | "off_pattern";

export interface BlueprintAlignmentSummary {
  blueprint: MinEAObject;
  blueprintVersion: number;
  lifecycleStatus: "draft" | "approved" | "superseded";
  alignsToRel: Relationship;
  slots: BlueprintSlotRow[];
  requiredCount: number;
  mappedCount: number;
  bypassedCount: number;
  unmappedCount: number;
  naCount: number;
  driftStatus: BlueprintDriftStatus;
  gaps: string[];
  newerApprovedVersion: MinEAObject | null;
  newerApprovedVersionNumber: number | null;
}

export const SLOT_CANDIDATE_TYPES = new Set([
  "application",
  "cloud_service",
  "tool",
  "ai_model",
  "data_store",
  "model",
  "technical_capability",
  "solution",
  "agent",
  "api",
  "integration_flow",
  "message_broker",
]);

export function readBlueprintSlots(
  properties: Record<string, unknown> | null | undefined,
  blueprintId: string
): BlueprintSlotsByBlock {
  const raw = properties?.blueprint_slots;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const perBp = (raw as Record<string, unknown>)[blueprintId];
  if (!perBp || typeof perBp !== "object" || Array.isArray(perBp)) return {};
  const result: BlueprintSlotsByBlock = {};
  for (const [blockId, entry] of Object.entries(perBp as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const status = (entry as Record<string, unknown>).status;
    if (status === "bypassed" || status === "na") {
      const note = typeof (entry as Record<string, unknown>).note === "string"
        ? ((entry as Record<string, unknown>).note as string)
        : undefined;
      result[blockId] = { status, ...(note ? { note } : {}) };
    }
  }
  return result;
}

export function withUpdatedBlueprintSlot(
  properties: Record<string, unknown> | null | undefined,
  blueprintId: string,
  blockId: string,
  override: BlueprintSlotOverride | null
): Record<string, unknown> {
  const baseProps = { ...(properties ?? {}) };
  const rawAll = baseProps.blueprint_slots;
  const allSlots: BlueprintSlotsMap =
    rawAll && typeof rawAll === "object" && !Array.isArray(rawAll)
      ? { ...(rawAll as BlueprintSlotsMap) }
      : {};
  const nextForBp: BlueprintSlotsByBlock = { ...(allSlots[blueprintId] ?? {}) };
  if (override === null) {
    delete nextForBp[blockId];
  } else {
    nextForBp[blockId] = override;
  }
  if (Object.keys(nextForBp).length === 0) {
    delete allSlots[blueprintId];
  } else {
    allSlots[blueprintId] = nextForBp;
  }
  return {
    ...baseProps,
    blueprint_slots: allSlots,
  };
}

export function flattenBlueprintBlocks(blueprint: MinEAObject): {
  layerId: string;
  layerName: string;
  role: RefArchRole;
}[] {
  const spec = parseRefArchSpec(blueprint.properties, blueprint.description);
  const out: { layerId: string; layerName: string; role: RefArchRole }[] = [];
  for (const layer of spec.layers) {
    for (const role of layer.roles) {
      out.push({ layerId: layer.id, layerName: layer.name, role });
    }
  }
  return out;
}

export function getLinkedBlueprintRel(
  objectId: string,
  relationships: readonly Relationship[],
  byId: ReadonlyMap<string, MinEAObject>
): { rel: Relationship; blueprint: MinEAObject } | null {
  for (const rel of relationships) {
    if (rel.type !== "aligns_to" || rel.from_object_id !== objectId) continue;
    const bp = byId.get(rel.to_object_id);
    if (bp && bp.type === "reference_architecture") {
      return { rel, blueprint: bp };
    }
  }
  return null;
}

export function findSlotRelationship(
  objectId: string,
  blueprintId: string,
  blockId: string,
  relationships: readonly Relationship[]
): Relationship | null {
  // Prefer exact blueprint_id + blueprint_block_id match
  const exact = relationships.find((r) => {
    if (r.type !== "uses" || r.from_object_id !== objectId) return false;
    const attrs = (r.attributes ?? {}) as Record<string, unknown>;
    return attrs.blueprint_id === blueprintId && attrs.blueprint_block_id === blockId;
  });
  if (exact) return exact;
  // Fallback: carried-over block ID from an earlier version of the same blueprint family
  return (
    relationships.find((r) => {
      if (r.type !== "uses" || r.from_object_id !== objectId) return false;
      const attrs = (r.attributes ?? {}) as Record<string, unknown>;
      return attrs.blueprint_block_id === blockId && typeof attrs.blueprint_id === "string";
    }) ?? null
  );
}

export function computeSlotMappingSummary(
  object: MinEAObject,
  objects: readonly MinEAObject[],
  relationships: readonly Relationship[],
  highlightedBlockIds?: ReadonlySet<string>
): BlueprintAlignmentSummary | null {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const linked = getLinkedBlueprintRel(object.id, relationships, byId);
  if (!linked) return null;

  const { rel: alignsToRel, blueprint } = linked;
  const meta = readBlueprintVersionMeta(blueprint);
  const overrides = readBlueprintSlots(object.properties, blueprint.id);
  const blocks = flattenBlueprintBlocks(blueprint);

  const slots: BlueprintSlotRow[] = blocks.map(({ layerId, layerName, role }) => {
    const slotRel = findSlotRelationship(object.id, blueprint.id, role.id, relationships);
    const targetObject = slotRel ? byId.get(slotRel.to_object_id) ?? null : null;
    if (slotRel && targetObject) {
      return {
        blockId: role.id,
        blockName: role.name,
        layerId,
        layerName,
        description: role.description,
        status: "mapped",
        targetObject,
        relationship: slotRel,
        isNewInVersion: highlightedBlockIds?.has(role.id) ?? false,
      };
    }
    const override = overrides[role.id];
    if (override) {
      return {
        blockId: role.id,
        blockName: role.name,
        layerId,
        layerName,
        description: role.description,
        status: override.status,
        targetObject: null,
        relationship: null,
        note: override.note,
        isNewInVersion: highlightedBlockIds?.has(role.id) ?? false,
      };
    }
    return {
      blockId: role.id,
      blockName: role.name,
      layerId,
      layerName,
      description: role.description,
      status: "unmapped",
      targetObject: null,
      relationship: null,
      isNewInVersion: highlightedBlockIds?.has(role.id) ?? false,
    };
  });

  const mappedCount = slots.filter((s) => s.status === "mapped").length;
  const bypassedCount = slots.filter((s) => s.status === "bypassed").length;
  const unmappedCount = slots.filter((s) => s.status === "unmapped").length;
  const naCount = slots.filter((s) => s.status === "na").length;
  const requiredCount = slots.length - naCount;

  const gaps: string[] = [];
  for (const s of slots) {
    if (s.status === "bypassed") gaps.push(`${s.blockName} bypassed`);
    else if (s.status === "unmapped") gaps.push(`${s.blockName} unmapped`);
  }

  let driftStatus: BlueprintDriftStatus = "aligned";
  if (requiredCount > 0) {
    if (mappedCount === requiredCount && bypassedCount === 0 && unmappedCount === 0) {
      driftStatus = "aligned";
    } else if (mappedCount === 0 || bypassedCount >= 2 || mappedCount < requiredCount / 2) {
      driftStatus = "off_pattern";
    } else {
      driftStatus = "partial";
    }
  }

  const family = findBlueprintFamily(objects, blueprint.id);
  const latestApproved = family?.latestApproved ?? null;
  const latestApprovedVersion = latestApproved ? readBlueprintVersionMeta(latestApproved).version : null;
  const newerApprovedVersion =
    latestApproved && latestApproved.id !== blueprint.id && (latestApprovedVersion ?? 0) > meta.version
      ? latestApproved
      : null;

  return {
    blueprint,
    blueprintVersion: meta.version,
    lifecycleStatus: meta.lifecycleStatus,
    alignsToRel,
    slots,
    requiredCount,
    mappedCount,
    bypassedCount,
    unmappedCount,
    naCount,
    driftStatus,
    gaps,
    newerApprovedVersion,
    newerApprovedVersionNumber: newerApprovedVersion ? latestApprovedVersion : null,
  };
}

/**
 * Smart pre-fill suggestions when first assigning a Blueprint to an agent/application,
 * matching existing built_on / uses_model / reads / writes links to obvious slots.
 */
export function suggestPrefillSlots(
  object: MinEAObject,
  blueprint: MinEAObject,
  objects: readonly MinEAObject[],
  relationships: readonly Relationship[]
): { blockId: string; blockName: string; target: MinEAObject }[] {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const outbound = relationships.filter((r) => r.from_object_id === object.id);

  const builtOn = outbound
    .filter((r) => r.type === "built_on")
    .map((r) => byId.get(r.to_object_id))
    .find((o): o is MinEAObject => Boolean(o && SLOT_CANDIDATE_TYPES.has(o.type)));

  const modelObj = outbound
    .filter((r) => r.type === "uses_model")
    .map((r) => byId.get(r.to_object_id))
    .find((o): o is MinEAObject => Boolean(o && SLOT_CANDIDATE_TYPES.has(o.type)));

  const dataStoreObj = outbound
    .filter((r) => r.type === "reads" || r.type === "writes")
    .map((r) => byId.get(r.to_object_id))
    .find((o): o is MinEAObject => Boolean(o && o.type === "data_store"));

  const appObj = outbound
    .filter((r) => r.type === "reads" || r.type === "writes")
    .map((r) => byId.get(r.to_object_id))
    .find((o): o is MinEAObject => Boolean(o && o.type === "application"));

  const suggestions: { blockId: string; blockName: string; target: MinEAObject }[] = [];
  const blocks = flattenBlueprintBlocks(blueprint);
  for (const { role } of blocks) {
    const existingRel = findSlotRelationship(object.id, blueprint.id, role.id, relationships);
    if (existingRel) continue;
    const name = role.name.toLowerCase();
    let target: MinEAObject | undefined;
    if (/model|llm|foundation/.test(name) && !/gateway|router/.test(name)) {
      target = modelObj;
    } else if (/orchestrat|builder|agent platform|runtime/.test(name)) {
      target = builtOn;
    } else if (/knowledge|rag|vector|store|warehouse/.test(name)) {
      target = dataStoreObj;
    } else if (/tool|system access|connector/.test(name)) {
      target = appObj;
    }
    if (target) {
      suggestions.push({ blockId: role.id, blockName: role.name, target });
    }
  }
  return suggestions;
}

export interface VersionUpgradePlan {
  carriedSlots: { blockId: string; blockName: string; targetId: string; targetType: string; oldRelId: string }[];
  carriedOverrides: BlueprintSlotsByBlock;
  newBlockIds: string[];
  droppedBlockIds: string[];
}

export function planVersionUpgrade(
  object: MinEAObject,
  fromBlueprint: MinEAObject,
  toBlueprint: MinEAObject,
  relationships: readonly Relationship[]
): VersionUpgradePlan {
  const fromBlocks = flattenBlueprintBlocks(fromBlueprint);
  const toBlocks = flattenBlueprintBlocks(toBlueprint);
  const fromIds = new Set(fromBlocks.map((b) => b.role.id));
  const toById = new Map(toBlocks.map((b) => [b.role.id, b.role]));

  const oldOverrides = readBlueprintSlots(object.properties, fromBlueprint.id);
  const carriedOverrides: BlueprintSlotsByBlock = {};
  const carriedSlots: VersionUpgradePlan["carriedSlots"] = [];

  for (const [blockId, role] of toById.entries()) {
    const rel = findSlotRelationship(object.id, fromBlueprint.id, blockId, relationships);
    if (rel) {
      carriedSlots.push({
        blockId,
        blockName: role.name,
        targetId: rel.to_object_id,
        targetType: rel.to_type,
        oldRelId: rel.id,
      });
    } else if (oldOverrides[blockId]) {
      carriedOverrides[blockId] = { ...oldOverrides[blockId] };
    }
  }

  const newBlockIds = toBlocks.filter((b) => !fromIds.has(b.role.id)).map((b) => b.role.id);
  const droppedBlockIds = fromBlocks.filter((b) => !toById.has(b.role.id)).map((b) => b.role.id);

  return { carriedSlots, carriedOverrides, newBlockIds, droppedBlockIds };
}

/** Compute all AI Agents and Applications aligned to a specific Blueprint version. */
export function computeAlignedInstances(
  blueprint: MinEAObject,
  objects: readonly MinEAObject[],
  relationships: readonly Relationship[]
): {
  object: MinEAObject;
  summary: BlueprintAlignmentSummary;
}[] {
  const out: { object: MinEAObject; summary: BlueprintAlignmentSummary }[] = [];
  for (const rel of relationships) {
    if (rel.type !== "aligns_to" || rel.to_object_id !== blueprint.id) continue;
    const obj = objects.find((o) => o.id === rel.from_object_id);
    if (!obj || (obj.type !== "agent" && obj.type !== "application")) continue;
    const summary = computeSlotMappingSummary(obj, objects, relationships);
    if (summary) out.push({ object: obj, summary });
  }
  return out.sort((a, b) => a.object.name.localeCompare(b.object.name));
}
