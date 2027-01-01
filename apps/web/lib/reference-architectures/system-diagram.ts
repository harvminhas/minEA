import {
  relationshipLabelFor,
  type MinEAObject,
  type Relationship,
} from "@minea/types";
import { isIdentityProvider, isOwnLogin, SIGN_IN_EDGE } from "../sign-in";
import type {
  RefArchFlow,
  RefArchLayer,
  RefArchRole,
  RefArchRoleGap,
  ReferenceArchitectureSpec,
} from "./types";

export type SystemDiagramDepth = 1 | 2;

export type SystemLayerKey =
  | "identity"
  | "channels"
  | "integration"
  | "applications"
  | "data"
  | "hosting";

export const SYSTEM_LAYER_META: Record<
  SystemLayerKey,
  { id: string; name: string; kind: "layer" | "pillar" }
> = {
  identity: { id: "sys-layer-identity", name: "Identity & security", kind: "pillar" },
  channels: { id: "sys-layer-channels", name: "Channels & users", kind: "layer" },
  integration: { id: "sys-layer-integration", name: "Integration", kind: "layer" },
  applications: { id: "sys-layer-applications", name: "Applications", kind: "layer" },
  data: { id: "sys-layer-data", name: "Data", kind: "layer" },
  hosting: { id: "sys-layer-hosting", name: "Hosting", kind: "layer" },
};

const HORIZONTAL_LAYER_ORDER: readonly Exclude<SystemLayerKey, "identity">[] = [
  "channels",
  "integration",
  "applications",
  "data",
  "hosting",
];

/** Object types that can appear on a current-state system architecture diagram. */
const ARCHITECTURAL_OBJECT_TYPES = new Set([
  "application",
  "solution",
  "technical_capability",
  "component",
  "agent",
  "ai_model",
  "data_store",
  "tool",
  "api",
  "event",
  "integration_flow",
  "message_broker",
  "cloud_service",
  "model",
  "location",
  "external_party",
]);

/** Object types the user can pick as the focal system to draw. */
export const DRAWABLE_SYSTEM_TYPES = new Set([
  "application",
  "solution",
  "technical_capability",
  "agent",
]);

/** Relationships that represent governance, vendors, roadmaps, or capabilities rather than system architecture. */
const NON_ARCHITECTURAL_REL_TYPES = new Set([
  "supplied_by",
  "supported_by",
  "supports",
  "affects",
  "resolves",
  "aligns_to",
  "belongs_to",
  "manages",
  "stewards",
  "performs",
  "approves",
  "informed",
  "replaces",
]);

const INTEGRATION_OBJECT_TYPES = new Set([
  "tool",
  "api",
  "event",
  "integration_flow",
  "message_broker",
]);

const INTEGRATION_KINDS = new Set([
  "gateway",
  "ipaas",
  "broker",
  "etl_elt",
  "transport",
  "mcp_server",
]);

const HOSTING_OBJECT_TYPES = new Set(["cloud_service", "model", "location"]);
const HOSTING_REL_TYPES = new Set(["runs_on", "built_on", "located_at"]);
const CHANNEL_KINDS = new Set(["channel", "portal", "users", "browser"]);
const IDENTITY_KINDS = new Set(["identity", "idp", "secrets", "security"]);

export function isArchitecturalObject(obj: Pick<MinEAObject, "type">): boolean {
  return ARCHITECTURAL_OBJECT_TYPES.has(obj.type);
}

export function isArchitecturalRelationship(
  rel: Pick<Relationship, "type" | "from_object_id" | "to_object_id">,
  objectsById: ReadonlyMap<string, Pick<MinEAObject, "id" | "type">>
): boolean {
  if (rel.from_object_id === rel.to_object_id) return false;
  if (NON_ARCHITECTURAL_REL_TYPES.has(rel.type)) return false;
  const from = objectsById.get(rel.from_object_id);
  const to = objectsById.get(rel.to_object_id);
  if (!from || !to) return false;
  if (!isArchitecturalObject(from) || !isArchitecturalObject(to)) return false;
  // "owns" is architectural only when an application owns a data store.
  if (rel.type === "owns" && to.type !== "data_store") return false;
  return true;
}

/**
 * Deterministic layer classification from record type, structured properties,
 * and existing relationship semantics (no AI or keyword guessing).
 */
export function classifySystemLayer(
  obj: Pick<MinEAObject, "id" | "type" | "name" | "properties">,
  relationships: readonly Pick<Relationship, "type" | "from_object_id" | "to_object_id">[],
  selectedId?: string
): SystemLayerKey {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const kind = typeof props.kind === "string" ? props.kind.toLowerCase() : "";
  const category = typeof props.category === "string" ? props.category : "";
  const platformType = typeof props.platform_type === "string" ? props.platform_type.toLowerCase() : "";

  // 1. Identity & security (cross-cutting pillar)
  const isAuthTarget = relationships.some(
    (r) => r.type === SIGN_IN_EDGE && r.to_object_id === obj.id
  );
  if (
    isAuthTarget ||
    isIdentityProvider(obj) ||
    IDENTITY_KINDS.has(kind) ||
    IDENTITY_KINDS.has(platformType) ||
    category === "Identity"
  ) {
    return "identity";
  }

  // 2. Data layer
  if (obj.type === "data_store") {
    return "data";
  }

  // 2b. Integration tools & integration-kind platforms always stay in Integration
  if (
    INTEGRATION_OBJECT_TYPES.has(obj.type) ||
    props.platform_kind === "integration" ||
    category === "Integration" ||
    INTEGRATION_KINDS.has(kind)
  ) {
    return "integration";
  }

  // 3. Hosting layer
  const isHostingTarget =
    obj.id !== selectedId &&
    relationships.some((r) => HOSTING_REL_TYPES.has(r.type) && r.to_object_id === obj.id);
  if (HOSTING_OBJECT_TYPES.has(obj.type) || isHostingTarget) {
    return "hosting";
  }

  // 4. Integration layer
  if (
    INTEGRATION_OBJECT_TYPES.has(obj.type) ||
    category === "Integration" ||
    INTEGRATION_KINDS.has(kind)
  ) {
    return "integration";
  }

  // 5. Channels & users layer
  if (
    obj.type === "external_party" ||
    CHANNEL_KINDS.has(kind) ||
    props.is_channel === true ||
    (obj.id !== selectedId && category === "CX")
  ) {
    return "channels";
  }

  // 6. Applications layer (default)
  return "applications";
}

/**
 * Shared infrastructure hubs (hosting platforms/servers/locations and identity/security providers)
 * are included in the diagram when reached at step 1, but never expanded further at step 2
 * so shared platforms like Azure or Entra ID do not pull in the entire estate.
 */
export function isSharedHub(
  obj: Pick<MinEAObject, "type">,
  layer: SystemLayerKey
): boolean {
  return layer === "hosting" || layer === "identity" || HOSTING_OBJECT_TYPES.has(obj.type);
}

export interface ExpandedSystemGraph {
  selectedObject: MinEAObject;
  nodes: MinEAObject[];
  nodeLayers: Map<string, SystemLayerKey>;
  edges: Relationship[];
  directConnectionCount: number;
  stoppedHubIds: string[];
}

export function expandSystemGraph(
  selectedId: string,
  depth: SystemDiagramDepth,
  objects: readonly MinEAObject[],
  relationships: readonly Relationship[]
): ExpandedSystemGraph | null {
  const objectsById = new Map(objects.map((o) => [o.id, o]));
  const selectedObject = objectsById.get(selectedId);
  if (!selectedObject) return null;

  const archRels = relationships.filter((r) => isArchitecturalRelationship(r, objectsById));

  // Build undirected adjacency list over architectural relationships.
  const adjacency = new Map<string, Set<string>>();
  for (const rel of archRels) {
    let a = adjacency.get(rel.from_object_id);
    if (!a) {
      a = new Set();
      adjacency.set(rel.from_object_id, a);
    }
    a.add(rel.to_object_id);

    let b = adjacency.get(rel.to_object_id);
    if (!b) {
      b = new Set();
      adjacency.set(rel.to_object_id, b);
    }
    b.add(rel.from_object_id);
  }

  const layerCache = new Map<string, SystemLayerKey>();
  const getLayer = (obj: MinEAObject): SystemLayerKey => {
    let layer = layerCache.get(obj.id);
    if (!layer) {
      layer = classifySystemLayer(obj, archRels, selectedId);
      layerCache.set(obj.id, layer);
    }
    return layer;
  };

  const includedIds = new Set<string>([selectedId]);
  getLayer(selectedObject);

  // Step 1: direct neighbors of the selected system.
  const step1Ids: string[] = [];
  const directNeighbors = adjacency.get(selectedId) ?? new Set<string>();
  for (const neighborId of directNeighbors) {
    const neighbor = objectsById.get(neighborId);
    if (!neighbor) continue;
    includedIds.add(neighborId);
    step1Ids.push(neighborId);
    getLayer(neighbor);
  }

  const stoppedHubIds: string[] = [];

  // Step 2: expand non-hub step-1 neighbors one step further.
  if (depth === 2) {
    for (const id of step1Ids) {
      const node = objectsById.get(id)!;
      const layer = getLayer(node);
      if (isSharedHub(node, layer)) {
        stoppedHubIds.push(id);
        continue;
      }
      const nextNeighbors = adjacency.get(id) ?? new Set<string>();
      for (const n2Id of nextNeighbors) {
        const n2 = objectsById.get(n2Id);
        if (!n2) continue;
        includedIds.add(n2Id);
        getLayer(n2);
      }
    }
  }

  const nodes = Array.from(includedIds)
    .map((id) => objectsById.get(id)!)
    .sort((a, b) => {
      if (a.id === selectedId) return -1;
      if (b.id === selectedId) return 1;
      return a.name.localeCompare(b.name);
    });

  const edges = archRels.filter(
    (r) => includedIds.has(r.from_object_id) && includedIds.has(r.to_object_id)
  );

  return {
    selectedObject,
    nodes,
    nodeLayers: layerCache,
    edges,
    directConnectionCount: directNeighbors.size,
    stoppedHubIds,
  };
}

export function formatLifecycleLabel(
  obj: Pick<MinEAObject, "status" | "properties">
): string {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const raw = (typeof props.lifecycle === "string" && props.lifecycle.trim()
    ? props.lifecycle
    : obj.status ?? ""
  )
    .trim()
    .toLowerCase();
  switch (raw) {
    case "active":
    case "live":
      return "Active";
    case "retiring":
    case "deprecated":
      return "Retiring";
    case "planned":
      return "Planned";
    case "retired":
    case "end_of_life":
      return "Retired";
    case "under_evaluation":
      return "Evaluating";
    default:
      return "";
  }
}

export function detectSystemGaps(
  selectedId: string,
  nodes: readonly MinEAObject[],
  nodeLayers: ReadonlyMap<string, SystemLayerKey>,
  allRelationships: readonly Relationship[],
  objectsById: ReadonlyMap<string, MinEAObject>
): RefArchRoleGap[] {
  // Check the selected system first, then other applications in view.
  const appsToCheck = nodes.filter(
    (n) =>
      n.id === selectedId ||
      (nodeLayers.get(n.id) === "applications" &&
        (n.type === "application" || n.type === "solution" || n.type === "technical_capability"))
  );

  const hasIdentityLink = (app: MinEAObject): boolean => {
    if (isOwnLogin(app.properties)) return true;
    const props = (app.properties ?? {}) as Record<string, unknown>;
    if (
      (typeof props.sign_in_id === "string" && props.sign_in_id.trim().length > 0) ||
      (typeof props.identity_provider_id === "string" && props.identity_provider_id.trim().length > 0) ||
      (typeof props.sso_provider === "string" && props.sso_provider.trim().length > 0)
    ) {
      return true;
    }
    return allRelationships.some((r) => {
      if (r.type === SIGN_IN_EDGE && (r.from_object_id === app.id || r.to_object_id === app.id)) {
        return true;
      }
      const otherId =
        r.from_object_id === app.id
          ? r.to_object_id
          : r.to_object_id === app.id
            ? r.from_object_id
            : null;
      if (!otherId) return false;
      const other = objectsById.get(otherId);
      if (!other) return false;
      return nodeLayers.get(other.id) === "identity" || isIdentityProvider(other);
    });
  };

  const hasDataLink = (app: MinEAObject): boolean =>
    allRelationships.some((r) => {
      const otherId =
        r.from_object_id === app.id
          ? r.to_object_id
          : r.to_object_id === app.id
            ? r.from_object_id
            : null;
      if (!otherId) return false;
      return objectsById.get(otherId)?.type === "data_store";
    });

  const hasHostingLink = (app: MinEAObject): boolean =>
    allRelationships.some((r) => {
      if (r.type === SIGN_IN_EDGE) return false;
      if (HOSTING_REL_TYPES.has(r.type) && r.from_object_id === app.id) return true;
      const otherId =
        r.from_object_id === app.id
          ? r.to_object_id
          : r.to_object_id === app.id
            ? r.from_object_id
            : null;
      if (!otherId) return false;
      const other = objectsById.get(otherId);
      if (!other || !HOSTING_OBJECT_TYPES.has(other.type)) return false;
      if (nodeLayers.get(other.id) === "identity" || isIdentityProvider(other)) return false;
      return true;
    });

  const gaps: RefArchRoleGap[] = [];

  // At most one gap card per layer so the diagram stays readable; selected system always takes priority.
  const missingIdentity = appsToCheck.find((app) => !hasIdentityLink(app));
  if (missingIdentity) {
    gaps.push({
      for_object_id: missingIdentity.id,
      for_object_name: missingIdentity.name,
      kind: "identity",
      target_type: "application",
      rel_type: SIGN_IN_EDGE,
      hint: "No sign-in linked to " + missingIdentity.name,
    });
  }

  const missingData = appsToCheck.find((app) => !hasDataLink(app));
  if (missingData) {
    gaps.push({
      for_object_id: missingData.id,
      for_object_name: missingData.name,
      kind: "data",
      target_type: "data_store",
      rel_type: "reads",
      hint: "No data store linked to " + missingData.name,
    });
  }

  const missingHosting = appsToCheck.find((app) => !hasHostingLink(app));
  if (missingHosting) {
    gaps.push({
      for_object_id: missingHosting.id,
      for_object_name: missingHosting.name,
      kind: "hosting",
      target_type: "cloud_service",
      rel_type: "runs_on",
      hint: "No hosting linked to " + missingHosting.name,
    });
  }

  return gaps;
}

/** The map relationships drawn as one diagram edge (parallel links between the same pair are merged). */
export interface SystemDiagramFlowLink {
  flowId: string;
  relationshipIds: string[];
  fromObjectId: string;
  toObjectId: string;
  label: string;
  signIn: boolean;
  /** Set when this arrow is one hop of a shown connection record. */
  connectionId?: string;
}

export interface SystemDiagramResult {
  spec: ReferenceArchitectureSpec;
  selectedObject: MinEAObject;
  nodes: MinEAObject[];
  gaps: RefArchRoleGap[];
  /** Live diagrams only: which map relationships each edge stands for, so an edge can be removed. */
  flowLinks: SystemDiagramFlowLink[];
  summary: {
    itemCount: number;
    connectionCount: number;
    gapCount: number;
    directConnectionCount: number;
    stoppedHubCount: number;
  };
}

/** Combine two-way relationship types between two systems into a single plain label. */
export function combineTwoWayFlowLabel(
  forwardTypes: ReadonlySet<string>,
  reverseTypes: ReadonlySet<string>,
  fromType: string,
  toType: string
): string {
  const all = new Set([...forwardTypes, ...reverseTypes]);
  if (all.has("reads") && all.has("writes")) return "Reads/writes";
  if (
    (forwardTypes.has("sends_data_to") && reverseTypes.has("sends_data_to")) ||
    (all.has("sends_data_to") && all.has("receives_data_from"))
  ) {
    return "Sends & receives data";
  }
  if (all.has("connects_to") || all.has("integrates_with")) {
    return "Connects both ways";
  }
  if (forwardTypes.has("calls") && reverseTypes.has("calls")) {
    return "Calls both ways";
  }
  if (forwardTypes.has("depends_on") && reverseTypes.has("depends_on")) {
    return "Mutual dependency";
  }
  const fwdFirst = Array.from(forwardTypes)[0]!;
  const revFirst = Array.from(reverseTypes)[0]!;
  const fwdLabel = relationshipLabelFor(fwdFirst, fromType, toType).forward;
  const revLabel = relationshipLabelFor(revFirst, toType, fromType).forward;
  if (fwdLabel === revLabel) return fwdLabel + " (both ways)";
  return fwdLabel + " / " + revLabel;
}

/**
 * Collapse parallel AND opposite-direction relationships between the same pair of systems
 * into one diagram edge (marking opposite-direction pairs as bidirectional).
 */
export function buildCombinedSystemFlows(
  edges: readonly Relationship[],
  objectsById: ReadonlyMap<string, MinEAObject>,
  roleIdFor: (objId: string) => string
): { flows: RefArchFlow[]; flowLinks: SystemDiagramFlowLink[] } {
  const pairMap = new Map<
    string,
    {
      a: MinEAObject;
      b: MinEAObject;
      abTypes: Set<string>;
      baTypes: Set<string>;
      dashed: boolean;
      relationshipIds: string[];
    }
  >();

  for (const rel of edges) {
    const from = objectsById.get(rel.from_object_id);
    const to = objectsById.get(rel.to_object_id);
    if (!from || !to) continue;
    const canonical = from.id < to.id;
    const key = canonical ? from.id + "<->" + to.id : to.id + "<->" + from.id;
    let entry = pairMap.get(key);
    if (!entry) {
      entry = {
        a: canonical ? from : to,
        b: canonical ? to : from,
        abTypes: new Set(),
        baTypes: new Set(),
        dashed: false,
        relationshipIds: [],
      };
      pairMap.set(key, entry);
    }
    if (canonical) entry.abTypes.add(rel.type);
    else entry.baTypes.add(rel.type);
    entry.relationshipIds.push(rel.id);
    if (rel.type === SIGN_IN_EDGE) entry.dashed = true;
  }

  const flows: RefArchFlow[] = [];
  const flowLinks: SystemDiagramFlowLink[] = [];
  let flowIdx = 0;
  for (const entry of pairMap.values()) {
    flowIdx += 1;
    const hasAB = entry.abTypes.size > 0;
    const hasBA = entry.baTypes.size > 0;
    const bidirectional = hasAB && hasBA;
    const from = hasAB ? entry.a : entry.b;
    const to = hasAB ? entry.b : entry.a;

    let label: string;
    if (bidirectional) {
      label = combineTwoWayFlowLabel(entry.abTypes, entry.baTypes, entry.a.type, entry.b.type);
    } else {
      const types = hasAB ? entry.abTypes : entry.baTypes;
      if (types.has("reads") && types.has("writes")) {
        label = "Reads/writes";
      } else {
        const firstType = Array.from(types)[0]!;
        label = relationshipLabelFor(firstType, from.type, to.type).forward;
      }
    }

    const flowId = "sys-flow-" + flowIdx;
    flows.push({
      id: flowId,
      from_role_id: roleIdFor(from.id),
      to_role_id: roleIdFor(to.id),
      label,
      ...(entry.dashed ? { dashed: true } : {}),
      ...(bidirectional ? { bidirectional: true } : {}),
    });
    flowLinks.push({
      flowId,
      relationshipIds: entry.relationshipIds,
      fromObjectId: from.id,
      toObjectId: to.id,
      label,
      signIn: entry.dashed,
    });
  }
  return { flows, flowLinks };
}

export function buildSystemDiagramSpec(input: {
  selectedId: string;
  depth: SystemDiagramDepth;
  objects: readonly MinEAObject[];
  relationships: readonly Relationship[];
}): SystemDiagramResult | null {
  const expanded = expandSystemGraph(
    input.selectedId,
    input.depth,
    input.objects,
    input.relationships
  );
  if (!expanded) return null;

  const objectsById = new Map(input.objects.map((o) => [o.id, o]));
  const gaps = detectSystemGaps(
    input.selectedId,
    expanded.nodes,
    expanded.nodeLayers,
    input.relationships,
    objectsById
  );

  const rolesByLayer = new Map<SystemLayerKey, RefArchRole[]>([
    ["identity", []],
    ["channels", []],
    ["integration", []],
    ["applications", []],
    ["data", []],
    ["hosting", []],
  ]);

  const roleIdFor = (objId: string) => "sys-" + objId;

  for (const node of expanded.nodes) {
    const layer = expanded.nodeLayers.get(node.id) ?? "applications";
    rolesByLayer.get(layer)!.push({
      id: roleIdFor(node.id),
      name: node.name,
      object_ids: [node.id],
    });
  }

  for (const gap of gaps) {
    const layerKey: SystemLayerKey =
      gap.kind === "identity" ? "identity" : gap.kind === "data" ? "data" : "hosting";
    rolesByLayer.get(layerKey)!.push({
      id: "gap-" + gap.kind + "-" + gap.for_object_id,
      name: "Not mapped yet",
      description: gap.hint,
      object_ids: [],
      gap,
    });
  }

  const layers: RefArchLayer[] = [];

  // Cross-cutting left pillar (Identity & security) — include whenever it has items or a gap.
  const identityRoles = rolesByLayer.get("identity")!;
  if (identityRoles.length > 0) {
    layers.push({
      ...SYSTEM_LAYER_META.identity,
      roles: identityRoles,
    });
  }

  // Horizontal layers top to bottom; skip empty layers (e.g. no channels or no integration).
  for (const key of HORIZONTAL_LAYER_ORDER) {
    const roles = rolesByLayer.get(key)!;
    if (roles.length === 0) continue;
    layers.push({
      ...SYSTEM_LAYER_META[key],
      roles,
    });
  }

  const { flows, flowLinks } = buildCombinedSystemFlows(expanded.edges, objectsById, roleIdFor);

  const depthPhrase = input.depth === 1 ? "direct connections" : "two steps out";
  const spec: ReferenceArchitectureSpec = {
    summary: "Current-state architecture of " + expanded.selectedObject.name + " (" + depthPhrase + ")",
    status: "current",
    selected_system_id: expanded.selectedObject.id,
    source_depth: input.depth,
    layers,
    flows,
  };

  return {
    spec,
    selectedObject: expanded.selectedObject,
    nodes: expanded.nodes,
    gaps,
    flowLinks,
    summary: {
      itemCount: expanded.nodes.length,
      connectionCount: flows.length,
      gapCount: gaps.length,
      directConnectionCount: expanded.directConnectionCount,
      stoppedHubCount: expanded.stoppedHubIds.length,
    },
  };
}

/**
 * Sign-in lines get crowded when many systems use one identity provider. When 3 or more
 * systems in the diagram sign in with the same provider, those dashed lines are replaced by
 * a compact "SSO · <provider>" badge on each of those system cards. The provider card stays
 * in the Identity & security column. Fewer than 3 keeps the dashed lines.
 */
export interface SharedSignInCollapse {
  hiddenFlowIds: Set<string>;
  /** System role id -> badge text. */
  badges: Map<string, string>;
  /** System role id -> the sign-in flows the badge stands for (so the link can still be removed). */
  badgeFlowIds: Map<string, string[]>;
}

export const SHARED_SIGN_IN_MIN = 3;

export function collapseSharedSignIn(spec: Pick<ReferenceArchitectureSpec, "layers" | "flows">): SharedSignInCollapse {
  const pillarRoles = new Map<string, string>();
  const roleNames = new Map<string, string>();
  for (const layer of spec.layers) {
    for (const role of layer.roles) {
      roleNames.set(role.id, role.name);
      if (layer.kind === "pillar") pillarRoles.set(role.id, role.name);
    }
  }
  const byProvider = new Map<string, Array<{ flowId: string; systemRoleId: string }>>();
  for (const flow of spec.flows) {
    if (!flow.dashed) continue;
    let provider: string | null = null;
    let system: string | null = null;
    if (pillarRoles.has(flow.to_role_id) && !pillarRoles.has(flow.from_role_id)) {
      provider = flow.to_role_id;
      system = flow.from_role_id;
    } else if (pillarRoles.has(flow.from_role_id) && !pillarRoles.has(flow.to_role_id)) {
      provider = flow.from_role_id;
      system = flow.to_role_id;
    }
    if (!provider || !system) continue;
    const list = byProvider.get(provider) ?? [];
    list.push({ flowId: flow.id, systemRoleId: system });
    byProvider.set(provider, list);
  }
  const hiddenFlowIds = new Set<string>();
  const badges = new Map<string, string>();
  const badgeFlowIds = new Map<string, string[]>();
  for (const [provider, links] of byProvider) {
    const systems = new Set(links.map((l) => l.systemRoleId));
    if (systems.size < SHARED_SIGN_IN_MIN) continue;
    const badge = "SSO · " + (pillarRoles.get(provider) ?? roleNames.get(provider) ?? "Identity");
    for (const link of links) {
      hiddenFlowIds.add(link.flowId);
      if (!badges.has(link.systemRoleId)) badges.set(link.systemRoleId, badge);
      const ids = badgeFlowIds.get(link.systemRoleId) ?? [];
      ids.push(link.flowId);
      badgeFlowIds.set(link.systemRoleId, ids);
    }
  }
  return { hiddenFlowIds, badges, badgeFlowIds };
}

/** Saved copies of a current-state diagram (status "current") are read-only snapshots. */
export function isCurrentStateSnapshot(spec: Pick<ReferenceArchitectureSpec, "status"> | null | undefined): boolean {
  return spec?.status === "current";
}

export function liveSystemDiagramPath(basePath: string, systemId: string, depth: SystemDiagramDepth): string {
  return basePath + "/architecture/systems/" + encodeURIComponent(systemId) + "?depth=" + (depth === 1 ? "direct" : "two");
}

export function parseSystemDiagramDepth(raw: string | null | undefined): SystemDiagramDepth {
  return raw === "two" || raw === "2" ? 2 : 1;
}
