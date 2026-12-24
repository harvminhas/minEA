import type { MinEAObject, Relationship } from "@minea/types";

export interface SorApp {
  id: string;
  name: string;
}

const SOR_REL_TYPES = new Set(["owns", "system_of_record", "managed_by", "creates"]);

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((v): v is string => typeof v === "string" && v.length > 0);
}

/**
 * All Systems of Record for a business object, primary first.
 *
 * properties.owner_system_ids (written by the multi-SoR API) is authoritative when present,
 * including an empty list (= cleared). Otherwise fall back to the legacy single
 * properties.owner_system_id, then to application → entity owns / system_of_record /
 * managed_by / creates relationships.
 */
export function entitySorApps(
  obj: Pick<MinEAObject, "id" | "properties">,
  appById: Map<string, { id: string; name: string }>,
  rels: Relationship[] = []
): SorApp[] {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const stored = stringList(props.owner_system_ids);
  const ids: string[] = [];
  const push = (id: string | null | undefined) => {
    if (id && !ids.includes(id)) ids.push(id);
  };

  if (stored) {
    stored.forEach(push);
  } else {
    const rawSorId = typeof props.owner_system_id === "string" ? props.owner_system_id : "";
    if (rawSorId && appById.has(rawSorId)) push(rawSorId);
    if (ids.length === 0) {
      let relSorId: string | null = null;
      for (const rel of rels) {
        if (rel.from_type !== "application" || rel.to_type !== "data_object" || rel.to_object_id !== obj.id) continue;
        const rType = String(rel.type);
        if (!SOR_REL_TYPES.has(rType)) continue;
        if (!appById.has(rel.from_object_id)) continue;
        if (!relSorId || rType === "owns" || rType === "system_of_record") relSorId = rel.from_object_id;
      }
      push(relSorId ?? (rawSorId || null));
    }
  }

  return ids.map((id) => ({ id, name: appById.get(id)?.name ?? "Unknown application" }));
}

/** Ids from an entity detail response (owner_system_ids, falling back to owner_system_id). */
export function detailSorIds(detail: {
  owner_system_id?: string | null;
  owner_system_ids?: string[] | null;
}): string[] {
  if (Array.isArray(detail.owner_system_ids)) {
    return detail.owner_system_ids.filter((id, i, arr) => Boolean(id) && arr.indexOf(id) === i);
  }
  return detail.owner_system_id ? [detail.owner_system_id] : [];
}
