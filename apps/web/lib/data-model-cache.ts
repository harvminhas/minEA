import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type {
  DataDomainDetail,
  DataObjectDetail,
  MinEAObject,
  ObjectListResponse,
  Relationship,
} from "@minea/types";

/** Temp ids for optimistic rows; never sent to the server. */
export const OPTIMISTIC_PREFIX = "optimistic-";

export function isOptimisticId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_PREFIX);
}

let optimisticSeq = 0;
export function newOptimisticId(): string {
  optimisticSeq += 1;
  return `${OPTIMISTIC_PREFIX}${Date.now().toString(36)}-${optimisticSeq}`;
}

export function dataObjectListKey(orgSlug: string, workspaceSlug: string): QueryKey {
  return ["objects", orgSlug, workspaceSlug, "data_object"];
}

export function dataModelRelationshipsKey(orgSlug: string, workspaceSlug: string): QueryKey {
  return ["relationships", orgSlug, workspaceSlug, "data-model"];
}

function nowIso() {
  return new Date().toISOString();
}

/** Placeholder data_object shown instantly while the create request is in flight. */
export function makeOptimisticEntity(
  name: string,
  domainId: string | null,
  template?: MinEAObject
): MinEAObject {
  const now = nowIso();
  return {
    id: newOptimisticId(),
    workspace_id: template?.workspace_id ?? "",
    org_id: template?.org_id ?? "",
    type: "data_object",
    name,
    description: null,
    status: null,
    tags: [],
    properties: {
      classification: "core",
      ...(domainId ? { data_domain_id: domainId } : {}),
    },
    created_at: now,
    updated_at: now,
  };
}

/** Turn the create-entity response (DataObjectDetail) into the list-row shape (MinEAObject). */
export function entityDetailToObject(
  detail: DataObjectDetail,
  fallbackDomainId: string | null
): MinEAObject {
  const domainId = detail.data_domain_id ?? fallbackDomainId;
  return {
    id: detail.id,
    workspace_id: detail.workspace_id,
    org_id: detail.org_id,
    type: "data_object",
    name: detail.name,
    description: detail.description ?? null,
    status: null,
    tags: [],
    properties: {
      classification: detail.classification ?? "core",
      ...(detail.sensitivity ? { sensitivity: detail.sensitivity } : {}),
      ...(domainId ? { data_domain_id: domainId } : {}),
      ...(detail.owner_system_id ? { owner_system_id: detail.owner_system_id } : {}),
      ...(detail.owner_system_ids && detail.owner_system_ids.length > 0
        ? { owner_system_ids: detail.owner_system_ids }
        : {}),
    },
    created_at: detail.created_at,
    updated_at: detail.updated_at,
  };
}

export function insertEntitiesIntoList(
  queryClient: QueryClient,
  key: QueryKey,
  entities: MinEAObject[]
): void {
  queryClient.setQueryData<ObjectListResponse>(key, (old) => {
    if (!old) return old;
    const ids = new Set(old.items.map((o) => o.id));
    const fresh = entities.filter((e) => !ids.has(e.id));
    if (fresh.length === 0) return old;
    return { ...old, items: [...old.items, ...fresh], total: (old.total ?? old.items.length) + fresh.length };
  });
}

export function removeEntitiesFromList(
  queryClient: QueryClient,
  key: QueryKey,
  ids: Iterable<string>
): void {
  const drop = new Set(ids);
  if (drop.size === 0) return;
  queryClient.setQueryData<ObjectListResponse>(key, (old) => {
    if (!old) return old;
    const items = old.items.filter((o) => !drop.has(o.id));
    if (items.length === old.items.length) return old;
    return { ...old, items, total: Math.max(0, (old.total ?? old.items.length) - (old.items.length - items.length)) };
  });
}

/** Swap a temp optimistic row for the real server object (or append if the temp is gone). */
export function replaceEntityInList(
  queryClient: QueryClient,
  key: QueryKey,
  tempId: string,
  real: MinEAObject
): void {
  queryClient.setQueryData<ObjectListResponse>(key, (old) => {
    if (!old) return old;
    const withoutRealDup = old.items.filter((o) => o.id !== real.id || o.id === tempId);
    const idx = withoutRealDup.findIndex((o) => o.id === tempId);
    if (idx === -1) {
      if (withoutRealDup.some((o) => o.id === real.id)) return { ...old, items: withoutRealDup };
      return { ...old, items: [...withoutRealDup, real], total: (old.total ?? old.items.length) + 1 };
    }
    const items = [...withoutRealDup];
    items[idx] = real;
    return { ...old, items };
  });
}

/** Keep the domain detail panel's "Entities in this domain" list in sync without refetching. */
export function addEntitiesToDomainRollup(
  queryClient: QueryClient,
  domainKey: QueryKey,
  items: { id: string; name: string }[]
): void {
  queryClient.setQueryData<DataDomainDetail>(domainKey, (old) => {
    if (!old) return old;
    const rollup = old.domain_rollup ?? { entities: [], stores: [], systems: [] };
    const have = new Set(rollup.entities.map((e) => e.id));
    const fresh = items.filter((i) => !have.has(i.id));
    if (fresh.length === 0) return old;
    const entities = [...rollup.entities, ...fresh].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    );
    return { ...old, domain_rollup: { ...rollup, entities } };
  });
}

export function replaceDomainRollupEntity(
  queryClient: QueryClient,
  domainKey: QueryKey,
  tempId: string,
  real: { id: string; name: string }
): void {
  queryClient.setQueryData<DataDomainDetail>(domainKey, (old) => {
    if (!old?.domain_rollup) return old;
    const entities = old.domain_rollup.entities
      .filter((e) => e.id !== tempId && e.id !== real.id)
      .concat([real])
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    return { ...old, domain_rollup: { ...old.domain_rollup, entities } };
  });
}

export function removeDomainRollupEntities(
  queryClient: QueryClient,
  domainKey: QueryKey,
  ids: Iterable<string>
): void {
  const drop = new Set(ids);
  queryClient.setQueryData<DataDomainDetail>(domainKey, (old) => {
    if (!old?.domain_rollup) return old;
    return {
      ...old,
      domain_rollup: {
        ...old.domain_rollup,
        entities: old.domain_rollup.entities.filter((e) => !drop.has(e.id)),
      },
    };
  });
}

// ─── System of Record ────────────────────────────────────────────────────────

const SOR_REL_TYPES = new Set(["owns", "system_of_record", "managed_by", "creates"]);

/** Application → data entity links the Data model reads as System of Record. */
export function isSorRelationship(rel: Relationship, entityId?: string): boolean {
  return (
    rel.from_type === "application" &&
    rel.to_type === "data_object" &&
    SOR_REL_TYPES.has(String(rel.type)) &&
    (entityId === undefined || rel.to_object_id === entityId)
  );
}

export interface SorSnapshot {
  relationships: Relationship[] | undefined;
  entity: MinEAObject | undefined;
}

/** Capture what the optimistic SoR change will touch, for rollback. */
export function snapshotSor(
  queryClient: QueryClient,
  relKey: QueryKey,
  listKey: QueryKey,
  entityId: string
): SorSnapshot {
  const relationships = queryClient.getQueryData<Relationship[]>(relKey);
  const entity = queryClient
    .getQueryData<ObjectListResponse>(listKey)
    ?.items.find((o) => o.id === entityId);
  return { relationships, entity };
}

/**
 * Apply a System of Record change to the cached relationships + data_object list immediately.
 * appId null clears it. Mirrors how DataModelHeatMap derives the SoR: properties.owner_system_id
 * wins when set, otherwise the application → entity owns/system_of_record/managed_by/creates link.
 */
export function applySorToCache(
  queryClient: QueryClient,
  relKey: QueryKey,
  listKey: QueryKey,
  entityId: string,
  app: { id: string; name: string } | null
): string | null {
  const tempRelId = app ? newOptimisticId() : null;
  queryClient.setQueryData<Relationship[]>(relKey, (old) => {
    const base = (old ?? []).filter((rel) => !isSorRelationship(rel, entityId));
    if (!app || !tempRelId) return old ? base : old;
    const now = nowIso();
    const temp: Relationship = {
      id: tempRelId,
      workspace_id: "",
      org_id: "",
      type: "owns",
      from_object_id: app.id,
      from_type: "application",
      to_object_id: entityId,
      to_type: "data_object",
      attributes: {},
      created_at: now,
    };
    return [...base, temp];
  });
  queryClient.setQueryData<ObjectListResponse>(listKey, (old) => {
    if (!old) return old;
    return {
      ...old,
      items: old.items.map((o) => {
        if (o.id !== entityId) return o;
        const props = { ...((o.properties ?? {}) as Record<string, unknown>) };
        if (app) props.owner_system_id = app.id;
        else delete props.owner_system_id;
        return { ...o, properties: props };
      }),
    };
  });
  return tempRelId;
}

export function restoreSorSnapshot(
  queryClient: QueryClient,
  relKey: QueryKey,
  listKey: QueryKey,
  entityId: string,
  snap: SorSnapshot
): void {
  queryClient.setQueryData<Relationship[]>(relKey, snap.relationships);
  if (snap.entity) {
    const prev = snap.entity;
    queryClient.setQueryData<ObjectListResponse>(listKey, (old) =>
      old ? { ...old, items: old.items.map((o) => (o.id === entityId ? prev : o)) } : old
    );
  }
}

/** After the server confirms an assignment, sync owner fields from the response. */
export function reconcileSorFromDetail(
  queryClient: QueryClient,
  listKey: QueryKey,
  detail: DataObjectDetail
): void {
  queryClient.setQueryData<ObjectListResponse>(listKey, (old) => {
    if (!old) return old;
    return {
      ...old,
      items: old.items.map((o) => {
        if (o.id !== detail.id) return o;
        const props = { ...((o.properties ?? {}) as Record<string, unknown>) };
        if (detail.owner_system_id) props.owner_system_id = detail.owner_system_id;
        else delete props.owner_system_id;
        return { ...o, properties: props };
      }),
    };
  });
}

// ─── Multiple Systems of Record ──────────────────────────────────────────────

/**
 * Apply a full set of Systems of Record to the cached relationships + data_object list.
 * properties.owner_system_ids holds the ordered set; owner_system_id stays the first id
 * (legacy readers). The optimistic owns relationship points at the primary system.
 */
export function applySorSetToCache(
  queryClient: QueryClient,
  relKey: QueryKey,
  listKey: QueryKey,
  entityId: string,
  apps: { id: string; name: string }[]
): void {
  const ids: string[] = [];
  for (const a of apps) if (a.id && !ids.includes(a.id)) ids.push(a.id);
  const primary = ids.length > 0 ? apps.find((a) => a.id === ids[0]) ?? null : null;
  applySorToCache(queryClient, relKey, listKey, entityId, primary ? { id: primary.id, name: primary.name } : null);
  queryClient.setQueryData<ObjectListResponse>(listKey, (old) => {
    if (!old) return old;
    return {
      ...old,
      items: old.items.map((o) => {
        if (o.id !== entityId) return o;
        const props = { ...((o.properties ?? {}) as Record<string, unknown>) };
        props.owner_system_ids = ids;
        if (ids.length > 0) props.owner_system_id = ids[0];
        else delete props.owner_system_id;
        return { ...o, properties: props };
      }),
    };
  });
}

/** After the server confirms, sync the full System of Record set from the response. */
export function reconcileSorSetFromDetail(
  queryClient: QueryClient,
  listKey: QueryKey,
  detail: DataObjectDetail
): void {
  queryClient.setQueryData<ObjectListResponse>(listKey, (old) => {
    if (!old) return old;
    return {
      ...old,
      items: old.items.map((o) => {
        if (o.id !== detail.id) return o;
        const props = { ...((o.properties ?? {}) as Record<string, unknown>) };
        const ids = Array.isArray(detail.owner_system_ids)
          ? detail.owner_system_ids
          : detail.owner_system_id
            ? [detail.owner_system_id]
            : [];
        props.owner_system_ids = ids;
        if (ids.length > 0) props.owner_system_id = ids[0];
        else delete props.owner_system_id;
        return { ...o, properties: props };
      }),
    };
  });
}
