"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { MinEAObject, Relationship } from "@minea/types";
import { catalogApi, contractsApi } from "@/lib/api-client";
import { effectiveObjects, type VendorContract } from "@/lib/contracts";
import { useAuth } from "@/lib/auth-context";
import { shouldRefreshOnEnter } from "@/lib/catalog-refresh";
import { rowFromObject, type CatalogRow } from "@/lib/model-catalog";
import { useTenancy } from "@/lib/tenancy";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { savesWaiting } from "@/lib/fields/save-queue";
import {
  createdHereRecently,
  deletedHereRecently,
  isConnectorType,
  markCreatedHere,
  markDeletedHere,
  markWrittenHere,
  onCatalogWrite,
  writtenHereRecently,
  type CatalogWrite,
} from "@/lib/catalog-write-bus";
import { isActivity } from "@/lib/capability-tree";
import { compareUpdatedAt } from "@/lib/updated-at";

export { shouldRefreshOnEnter };

export type WorkspaceCatalog = {
  version: number;
  builtAt: string | null;
  dirty: boolean;
  objects: MinEAObject[];
  relationships: Relationship[];
  rows: CatalogRow[];
  connections: MinEAObject[];
  locations: MinEAObject[];
  parties: MinEAObject[];
  /** Vendor contracts (058). Empty before the migration runs or when the read fails. */
  contracts: VendorContract[];
  /** `objects` with contracts applied: use for totals (spend, idle licences, overlaps, renewals). */
  effective: MinEAObject[];
};

type CatalogBody = {
  contracts?: VendorContract[];
  version?: number;
  builtAt?: string | null;
  dirty?: boolean;
  objects?: MinEAObject[];
  relationships?: Relationship[];
};

export function catalogQueryKey(orgSlug: string, workspaceSlug: string) {
  return ["model-catalog", orgSlug, workspaceSlug] as const;
}

export function shapeCatalog(body: CatalogBody): WorkspaceCatalog {
  const objects = body.objects ?? [];
  // A link whose end is not in the catalogue (record deleted) is never shown: no "Unnamed …" cards.
  const ids = new Set(objects.map((object) => object.id));
  const relationships = (body.relationships ?? []).filter((rel) => ids.has(rel.from_object_id) && ids.has(rel.to_object_id));
  const contracts = body.contracts ?? [];
  const effective = effectiveObjects(objects, contracts);
  const rows = effective
    .map((item, index) => {
      const row = rowFromObject(item);
      if (row && item !== objects[index]) return { ...row, object: objects[index], effective: item };
      return row;
    })
    .filter((row): row is CatalogRow => row != null);
  return {
    version: body.version ?? 0,
    builtAt: body.builtAt ?? null,
    dirty: Boolean(body.dirty),
    objects,
    relationships,
    rows,
    connections: objects.filter((object) =>
      object.type === "integration_flow" || object.type === "api" || object.type === "event" || object.type === "tool"
    ),
    locations: objects.filter((object) => object.type === "location"),
    parties: objects.filter((object) => object.type === "external_party"),
    contracts,
    effective,
  };
}

function newerHere(local: MinEAObject, fetched: MinEAObject): boolean {
  return compareUpdatedAt(local.updated_at, fetched.updated_at) === 1;
}

/**
 * Keep records written in this tab when a catalog fetch started before those writes: records the fetch
 * doesn't have, records with a save still waiting, and records this tab holds a newer copy of.
 */
export function mergeFreshCatalog(
  current: WorkspaceCatalog | undefined,
  fetched: WorkspaceCatalog,
  waiting: (id: string) => boolean = (id) => savesWaiting(id) > 0,
  keepLocalLink: (id: string) => boolean = (id) => writtenHereRecently(id),
  keepLocalObject: (id: string) => boolean = (id) => createdHereRecently(id),
  deletedHere: (id: string) => boolean = (id) => deletedHereRecently(id)
): WorkspaceCatalog {
  if (!current) return fetched;
  const local = new Map(current.objects.map((object) => [object.id, object]));
  let kept = false;
  const objects: MinEAObject[] = [];
  for (const object of fetched.objects) {
    // A fetch that started before a delete in this tab can still return the deleted record.
    if (deletedHere(object.id)) {
      kept = true;
      continue;
    }
    const mine = local.get(object.id);
    if (mine && mine !== object && (waiting(object.id) || newerHere(mine, object))) {
      kept = true;
      objects.push(mine);
      continue;
    }
    objects.push(object);
  }
  const seen = new Set(fetched.objects.map((object) => object.id));
  // Only objects this tab just created survive a fetch that lacks them. Anything else the server
  // no longer returns (a domain's capabilities deleted with it, a record deleted elsewhere) goes,
  // instead of lingering as a "No domain" orphan until a reload.
  for (const object of current.objects) {
    if (!seen.has(object.id) && !deletedHere(object.id) && keepLocalObject(object.id)) {
      kept = true;
      objects.push(object);
    }
  }
  const objectIds = new Set(objects.map((object) => object.id));
  const seenRel = new Set(fetched.relationships.map((rel) => rel.id));
  const relationships = fetched.relationships.filter((rel) => objectIds.has(rel.from_object_id) && objectIds.has(rel.to_object_id));
  // Only links this tab just wrote survive a fetch that lacks them; anything else the server dropped
  // (an API consumer removed, a data owner changed) goes, instead of lingering until a reload.
  for (const rel of current.relationships) {
    if (!seenRel.has(rel.id) && keepLocalLink(rel.id)) relationships.push(rel);
  }
  if (!kept && objects.length === fetched.objects.length && relationships.length === fetched.relationships.length) return fetched;
  return shapeCatalog({ ...fetched, objects, relationships });
}

/** Put a saved (or deleted) contract into the cached catalog, re-applying the cost split. */
export function applyContractWrite(
  queryClient: QueryClient,
  orgSlug: string,
  workspaceSlug: string,
  change: { contract?: VendorContract; removeId?: string }
) {
  queryClient.setQueryData<WorkspaceCatalog>(catalogQueryKey(orgSlug, workspaceSlug), (current) => {
    const base = current ?? shapeCatalog({});
    let contracts = base.contracts.filter((item) => item.id !== change.removeId);
    if (change.contract) {
      const next = change.contract;
      contracts = contracts.some((item) => item.id === next.id) ? contracts.map((item) => (item.id === next.id ? next : item)) : [...contracts, next];
    }
    return shapeCatalog({ ...base, contracts });
  });
}

const propId = (value: unknown) => (value == null ? "" : String(value));

/**
 * A domain, capability or activity plus everything under it: a domain's L2 capabilities (by
 * domain_id) and their activities (by parent_id); an L2 capability's activities (by parent_id).
 * Mirrors the API delete cascade.
 */
export function withStructureDescendants(objects: readonly MinEAObject[], id: string): string[] {
  const target = objects.find((object) => object.id === id);
  const ids = new Set<string>([id]);
  if (!target) return [...ids];
  const caps = objects.filter((object) => object.type === "capability");
  if (target.type === "business_domain") {
    for (const cap of caps) {
      if (!isActivity(cap.properties) && propId(cap.properties?.domain_id) === id) ids.add(cap.id);
    }
  }
  if (target.type === "business_domain" || (target.type === "capability" && !isActivity(target.properties))) {
    const parents = new Set(ids);
    for (const cap of caps) {
      if (isActivity(cap.properties) && parents.has(propId(cap.properties?.parent_id))) ids.add(cap.id);
    }
  }
  return [...ids];
}

export function applyCatalogWrite(
  queryClient: QueryClient,
  orgSlug: string,
  workspaceSlug: string,
  change: { object?: MinEAObject; removeId?: string; relationship?: Relationship; removeRelationshipId?: string }
) {
  queryClient.setQueryData<WorkspaceCatalog>(catalogQueryKey(orgSlug, workspaceSlug), (current) => {
    if (!current) {
      return shapeCatalog({
        objects: change.object ? [change.object] : [],
        relationships: change.relationship ? [change.relationship] : [],
        dirty: true,
      });
    }
    let objects = current.objects;
    let removed = new Set<string>();
    if (change.removeId) {
      removed = new Set(withStructureDescendants(current.objects, change.removeId));
      markDeletedHere(removed);
      objects = objects.filter((object) => !removed.has(object.id));
    }
    if (change.object) {
      const next = change.object;
      if (!objects.some((object) => object.id === next.id)) markCreatedHere(next.id);
      objects = objects.some((object) => object.id === next.id)
        ? objects.map((object) => (object.id === next.id ? next : object))
        : [...objects, next];
    }
    let relationships = current.relationships;
    // Deleting a record deletes its links (ON DELETE CASCADE): drop them here too.
    if (change.removeId) {
      relationships = relationships.filter((rel) => !removed.has(rel.from_object_id) && !removed.has(rel.to_object_id));
    }
    if (change.removeRelationshipId) {
      relationships = relationships.filter((rel) => rel.id !== change.removeRelationshipId);
    }
    if (change.relationship) {
      const next = change.relationship;
      markWrittenHere(next.id);
      relationships = relationships.some((rel) => rel.id === next.id)
        ? relationships.map((rel) => (rel.id === next.id ? next : rel))
        : [...relationships, next];
    }
    return shapeCatalog({ ...current, objects, relationships, dirty: current.dirty });
  });
}

export function useModelCatalog() {
  const { orgSlug, workspaceSlug } = useTenancy();
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled(orgSlug, workspaceSlug);

  return useQuery({
    queryKey: catalogQueryKey(orgSlug, workspaceSlug),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      const [body, contracts] = await Promise.all([
        catalogApi.get(orgSlug, workspaceSlug, token),
        contractsApi.list(orgSlug, workspaceSlug, token).catch(() => [] as VendorContract[]),
      ]);
      const fetched = shapeCatalog({ ...body, contracts });
      const current = queryClient.getQueryData<WorkspaceCatalog>(catalogQueryKey(orgSlug, workspaceSlug));
      return mergeFreshCatalog(current, fetched);
    },
  });
}

const REFETCH_DELAY_MS = 400;
const refetchTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Mirror one reported write into the cached catalog (when there is one), then, for writes that touch
 * connector objects (APIs, events, flows, integration infra, data), ask the server for a fresh copy
 * shortly after, once per burst of writes.
 */
export function handleCatalogWrite(
  queryClient: QueryClient,
  write: CatalogWrite,
  scheduleRefetch: (key: readonly unknown[], run: () => void) => void = debouncedRefetch
): void {
  const key = catalogQueryKey(write.orgSlug, write.workspaceSlug);
  const current = queryClient.getQueryData<WorkspaceCatalog>(key);
  if (!current) return;
  let refetch = !!write.refetch;
  if (write.removeId && isConnectorType(current.objects.find((object) => object.id === write.removeId)?.type)) refetch = true;
  if (write.removeRelationshipId) {
    const rel = current.relationships.find((item) => item.id === write.removeRelationshipId);
    if (rel && (isConnectorType(rel.from_type) || isConnectorType(rel.to_type))) refetch = true;
  }
  if (write.object || write.removeId || write.relationship || write.removeRelationshipId) {
    applyCatalogWrite(queryClient, write.orgSlug, write.workspaceSlug, {
      object: write.object,
      removeId: write.removeId,
      relationship: write.relationship,
      removeRelationshipId: write.removeRelationshipId,
    });
  }
  if (refetch) scheduleRefetch(key, () => void queryClient.invalidateQueries({ queryKey: key }));
}

function debouncedRefetch(key: readonly unknown[], run: () => void) {
  const id = JSON.stringify(key);
  const pending = refetchTimers.get(id);
  if (pending) clearTimeout(pending);
  refetchTimers.set(
    id,
    setTimeout(() => {
      refetchTimers.delete(id);
      run();
    }, REFETCH_DELAY_MS)
  );
}

/** Mounted once near the QueryClientProvider: every reported write keeps the catalog current. */
export function CatalogWriteSync() {
  const queryClient = useQueryClient();
  useEffect(() => onCatalogWrite((write) => handleCatalogWrite(queryClient, write)), [queryClient]);
  return null;
}
