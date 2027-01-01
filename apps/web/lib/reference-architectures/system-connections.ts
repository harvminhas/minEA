import type { MinEAObject, Relationship } from "@minea/types";

/** Connection records shown on a system architecture only when picked with "+ Add connection". */
export const CONNECTION_OBJECT_TYPES = new Set(["integration_flow", "api", "event"]);

export function isConnectionObject(obj: Pick<MinEAObject, "type">): boolean {
  return CONNECTION_OBJECT_TYPES.has(obj.type);
}

export function isDataEntityObject(obj: Pick<MinEAObject, "type">): boolean {
  return obj.type === "data_object";
}

export type ConnectionKindLabel = "Flow" | "API" | "Event";

export function connectionKindLabel(type: string): ConnectionKindLabel {
  if (type === "api") return "API";
  if (type === "event") return "Event";
  return "Flow";
}

export interface ResolvedConnection {
  id: string;
  name: string;
  kind: ConnectionKindLabel;
  /** Endpoint object IDs on the sending side. */
  fromIds: string[];
  /** Endpoint object IDs on the receiving side. */
  toIds: string[];
  /** Integration platform the connection runs through, when one is recorded. */
  viaId: string | null;
  viaName: string | null;
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function pushId(list: string[], id: string | null) {
  if (id && !list.includes(id)) list.push(id);
}

function endpointId(v: unknown): string | null {
  const r = rec(v);
  return r ? str(r.endpoint_id) : null;
}

function sideSystems(v: unknown): string[] {
  const r = rec(v);
  if (!r || !Array.isArray(r.systems)) return [];
  const out: string[] = [];
  for (const s of r.systems) {
    const sr = rec(s);
    if (sr) pushId(out, str(sr.system_id));
  }
  return out;
}

/** Platform a connection runs through: Via field first, then the older carrier / gateway / broker fields. */
export function readConnectionVia(obj: Pick<MinEAObject, "type" | "properties">): { id: string | null; name: string | null } {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const viaId = str(props.via_id);
  const viaName = str(props.via_name);
  if (viaId || viaName) return { id: viaId, name: viaName };
  const carrier = rec(props.carrier);
  if (carrier && (str(carrier.carrier_id) || str(carrier.carrier_name))) {
    return { id: str(carrier.carrier_id), name: str(carrier.carrier_name) };
  }
  const gateway = rec(props.gateway);
  if (gateway && (str(gateway.gateway_id) || str(gateway.gateway_name))) {
    return { id: str(gateway.gateway_id), name: str(gateway.gateway_name) };
  }
  const broker = rec(props.broker);
  if (broker && (str(broker.broker_id) || str(broker.broker_name))) {
    return { id: str(broker.broker_id), name: str(broker.broker_name) };
  }
  return { id: null, name: null };
}

/**
 * Work out the two ends of a connection record and the platform it runs through.
 * Endpoints come from the record's own properties, falling back to the relationships
 * that link systems (and platforms) to it.
 */
export function resolveConnection(
  obj: MinEAObject,
  relationships: readonly Relationship[],
  objectsById: ReadonlyMap<string, MinEAObject>
): ResolvedConnection | null {
  if (!isConnectionObject(obj)) return null;
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const fromIds: string[] = [];
  const toIds: string[] = [];

  if (obj.type === "integration_flow") {
    pushId(fromIds, endpointId(props.from));
    pushId(toIds, endpointId(props.to));
    if (fromIds.length === 0) for (const id of sideSystems(props.sources)) pushId(fromIds, id);
    if (toIds.length === 0) for (const id of sideSystems(props.destinations)) pushId(toIds, id);
  } else if (obj.type === "api") {
    const provider = rec(props.provider);
    if (provider) pushId(fromIds, str(provider.provider_id));
    if (Array.isArray(props.consumers)) {
      for (const c of props.consumers) {
        const cr = rec(c);
        if (cr) pushId(toIds, str(cr.consumer_id));
      }
    }
  } else if (obj.type === "event") {
    const producer = rec(props.producer);
    if (producer) pushId(fromIds, str(producer.producer_id));
    if (Array.isArray(props.subscribers)) {
      for (const s of props.subscribers) {
        const sr = rec(s);
        if (sr) pushId(toIds, str(sr.subscriber_id));
      }
    }
  }

  let via = readConnectionVia(obj);
  for (const rel of relationships) {
    const other = rel.from_object_id === obj.id ? rel.to_object_id : rel.to_object_id === obj.id ? rel.from_object_id : null;
    if (!other) continue;
    const otherObj = objectsById.get(other);
    if (!otherObj) continue;
    if (otherObj.type === "tool" || (otherObj.properties as Record<string, unknown> | undefined)?.platform_kind === "integration") {
      if (!via.id && (rel.type === "carries" || rel.type === "hosts" || rel.type === "routes" || rel.type === "connects_to")) {
        via = { id: otherObj.id, name: otherObj.name };
      }
      continue;
    }
    if (fromIds.length > 0 && toIds.length > 0) continue;
    if (obj.type === "integration_flow") {
      // Direction unknown from relationships alone: treat linked systems as either end.
      if (rel.type === "uses" || rel.type === "connects_to") {
        pushId(fromIds, other);
      }
    } else if (obj.type === "api") {
      if (rel.type === "exposes" && rel.to_object_id === obj.id) pushId(fromIds, rel.from_object_id);
      if (rel.type === "consumes" && rel.to_object_id === obj.id) pushId(toIds, rel.from_object_id);
    } else if (obj.type === "event") {
      if (rel.type === "publishes" && rel.to_object_id === obj.id) pushId(fromIds, rel.from_object_id);
      if (rel.type === "subscribes" && rel.to_object_id === obj.id) pushId(toIds, rel.from_object_id);
    }
  }

  // A platform named only by name: match it to a record on the map.
  if (!via.id && via.name) {
    const wanted = via.name.toLowerCase();
    for (const o of objectsById.values()) {
      if (o.name.trim().toLowerCase() === wanted && (o.type === "tool" || o.type === "cloud_service" || o.type === "message_broker")) {
        via = { id: o.id, name: o.name };
        break;
      }
    }
  }

  return {
    id: obj.id,
    name: obj.name,
    kind: connectionKindLabel(obj.type),
    fromIds: fromIds.filter((id) => objectsById.has(id)),
    toIds: toIds.filter((id) => objectsById.has(id)),
    viaId: via.id,
    viaName: via.name,
  };
}

export function connectionLabel(conn: Pick<ResolvedConnection, "name" | "kind">): string {
  return conn.name + " · " + conn.kind;
}

export interface ConnectionHop {
  /** Unique id for this arrow. */
  id: string;
  connectionId: string;
  fromObjectId: string;
  toObjectId: string;
  label: string;
}

/**
 * Arrows for one shown connection, limited to systems already on the diagram.
 * With a platform on the diagram: from-system → platform and platform → to-system.
 * Without: a direct line between the two systems.
 */
export function connectionHops(
  conn: ResolvedConnection,
  onDiagram: ReadonlySet<string>
): ConnectionHop[] {
  const label = connectionLabel(conn);
  const froms = conn.fromIds.filter((id) => onDiagram.has(id));
  const tos = conn.toIds.filter((id) => onDiagram.has(id));
  const hops: ConnectionHop[] = [];
  const via = conn.viaId && onDiagram.has(conn.viaId) ? conn.viaId : null;
  if (via) {
    for (const f of froms) {
      if (f !== via) hops.push({ id: "conn-" + conn.id + "-in-" + f, connectionId: conn.id, fromObjectId: f, toObjectId: via, label });
    }
    for (const t of tos) {
      if (t !== via) hops.push({ id: "conn-" + conn.id + "-out-" + t, connectionId: conn.id, fromObjectId: via, toObjectId: t, label });
    }
    return hops;
  }
  for (const f of froms) {
    for (const t of tos) {
      if (f !== t) hops.push({ id: "conn-" + conn.id + "-" + f + "-" + t, connectionId: conn.id, fromObjectId: f, toObjectId: t, label });
    }
  }
  return hops;
}

/** Does this connection involve the system (as an end or as its platform)? */
export function connectionInvolves(conn: ResolvedConnection, systemId: string): boolean {
  return conn.fromIds.includes(systemId) || conn.toIds.includes(systemId) || conn.viaId === systemId;
}

export interface EntityStoreLink {
  entityId: string;
  storeId: string;
}

/** Store links from the data model (entity stored_in store, store stores entity) and "contains" relationships. */
export function entityStoreLinksFrom(
  dataLinks: readonly { subjectType: string; subjectId: string; entityKind: string; entityId: string; linkKind: string }[],
  relationships: readonly Relationship[]
): EntityStoreLink[] {
  const out: EntityStoreLink[] = [];
  const add = (entityId: string, storeId: string) => {
    if (!out.some((l) => l.entityId === entityId && l.storeId === storeId)) out.push({ entityId, storeId });
  };
  for (const l of dataLinks) {
    if (l.linkKind === "stored_in" && l.entityKind === "data_store") add(l.subjectId, l.entityId);
    if (l.linkKind === "stores" && l.entityKind === "data_object") add(l.entityId, l.subjectId);
  }
  for (const r of relationships) {
    if (r.type === "contains" && r.from_type === "data_store" && r.to_type === "data_object") add(r.to_object_id, r.from_object_id);
  }
  return out;
}

export interface EntityPlacement {
  /** Shown entities drawn as chips, keyed by data store object ID. */
  chipsByStore: Map<string, MinEAObject[]>;
  /** Shown entities with no store on the diagram: their own small box in Data. */
  loose: MinEAObject[];
}

export function placeShownEntities(
  shownEntityIds: readonly string[],
  objectsById: ReadonlyMap<string, MinEAObject>,
  storeIdsOnDiagram: ReadonlySet<string>,
  links: readonly EntityStoreLink[]
): EntityPlacement {
  const chipsByStore = new Map<string, MinEAObject[]>();
  const loose: MinEAObject[] = [];
  for (const id of shownEntityIds) {
    const entity = objectsById.get(id);
    if (!entity || entity.type !== "data_object") continue;
    const stores = links.filter((l) => l.entityId === id && storeIdsOnDiagram.has(l.storeId)).map((l) => l.storeId);
    if (stores.length === 0) {
      loose.push(entity);
      continue;
    }
    for (const storeId of stores) {
      const list = chipsByStore.get(storeId) ?? [];
      if (!list.some((e) => e.id === entity.id)) list.push(entity);
      chipsByStore.set(storeId, list);
    }
  }
  return { chipsByStore, loose };
}
