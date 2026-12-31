import {
  relationshipLabelFor,
  type MinEAObject,
  type Relationship,
} from "@minea/types";
import { SIGN_IN_EDGE } from "../sign-in";
import {
  buildSystemDiagramSpec,
  classifySystemLayer,
  isArchitecturalRelationship,
  SYSTEM_LAYER_META,
  type SystemDiagramDepth,
  type SystemDiagramFlowLink,
  type SystemDiagramResult,
  type SystemLayerKey,
} from "./system-diagram";
import {
  parseRefArchSpec,
  type RefArchFlow,
  type RefArchLayer,
  type RefArchRole,
  type ReferenceArchitectureSpec,
} from "./types";

const STANDARD_LAYER_IDS = new Set(Object.values(SYSTEM_LAYER_META).map((m) => m.id));
const HORIZONTAL_LAYER_ORDER: readonly Exclude<SystemLayerKey, "identity">[] = [
  "channels",
  "integration",
  "applications",
  "data",
  "hosting",
];

/**
 * True when a reference_architecture object's properties represent a live system architecture
 * layout (or a legacy status="current" saved copy). These are workspace-shared system layouts,
 * never listed under Reference architectures and exempt from the Free plan's blueprint cap.
 */
export function isSystemArchitectureProperties(
  props: Record<string, unknown> | null | undefined
): boolean {
  if (!props || typeof props !== "object") return false;
  if (props.architecture_kind === "system_architecture") return true;
  if (props.status === "current") return true;
  return false;
}

export function isSystemArchitectureObject(
  obj: Pick<MinEAObject, "type" | "properties"> | null | undefined
): boolean {
  if (!obj || obj.type !== "reference_architecture") return false;
  return isSystemArchitectureProperties(obj.properties as Record<string, unknown> | undefined);
}

export function readSelectedSystemId(
  obj: Pick<MinEAObject, "properties"> | null | undefined
): string | null {
  const props = (obj?.properties ?? {}) as Record<string, unknown>;
  const direct = props.selected_system_id;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const nested = props.system_layout;
  if (nested && typeof nested === "object") {
    const sid = (nested as Record<string, unknown>).selected_system_id;
    if (typeof sid === "string" && sid.trim()) return sid.trim();
  }
  return null;
}

function compareTimestampDesc(a: MinEAObject, b: MinEAObject): number {
  const ta = Date.parse(a.updated_at || a.created_at || "");
  const tb = Date.parse(b.updated_at || b.created_at || "");
  if (Number.isFinite(ta) && Number.isFinite(tb) && tb !== ta) return tb - ta;
  const sa = a.updated_at || a.created_at || "";
  const sb = b.updated_at || b.created_at || "";
  if (sb !== sa) return sb.localeCompare(sa);
  return a.id.localeCompare(b.id);
}

export interface SystemLayoutFamily {
  systemId: string;
  /** Most recently updated record — canonical layout for this application. */
  primary: MinEAObject;
  /** Older duplicate copies kept untouched as backups. */
  backups: MinEAObject[];
}

/**
 * Group saved system architecture layouts (including legacy status="current" copies)
 * by selected_system_id. Most recently updated wins; older copies stay untouched as backups.
 */
export function groupSystemArchitectureLayouts(
  objects: readonly MinEAObject[]
): SystemLayoutFamily[] {
  const bySystem = new Map<string, MinEAObject[]>();
  for (const obj of objects) {
    if (!isSystemArchitectureObject(obj)) continue;
    const systemId = readSelectedSystemId(obj);
    if (!systemId) continue;
    const list = bySystem.get(systemId) ?? [];
    list.push(obj);
    bySystem.set(systemId, list);
  }
  const families: SystemLayoutFamily[] = [];
  for (const [systemId, list] of bySystem.entries()) {
    const sorted = [...list].sort(compareTimestampDesc);
    families.push({
      systemId,
      primary: sorted[0]!,
      backups: sorted.slice(1),
    });
  }
  return families.sort((a, b) => compareTimestampDesc(a.primary, b.primary));
}

/** Any legacy status="current" copy that lacks a selected_system_id (kept accessible, never deleted). */
export function findLegacyOrphanSystemCopies(
  objects: readonly MinEAObject[]
): MinEAObject[] {
  return objects
    .filter((o) => isSystemArchitectureObject(o) && !readSelectedSystemId(o))
    .sort(compareTimestampDesc);
}

export interface SavedSystemLayer {
  id: string;
  name: string;
  kind: "layer" | "pillar";
  custom?: boolean;
  /** Ordered object IDs placed in this layer. */
  systemIds: string[];
  width_px?: number;
  min_height?: number;
}

export interface SystemArchitectureLayout {
  architecture_kind: "system_architecture";
  status: "current";
  selected_system_id: string;
  source_depth: SystemDiagramDepth;
  layers: SavedSystemLayer[];
  /** Optional custom role label per system object ID. */
  roleLabels: Record<string, string>;
  /** System object IDs hidden from this diagram only (focal system cannot be hidden). */
  hiddenSystemIds: string[];
  /** System object IDs manually added via Add role — stay pinned while their relationship exists. */
  pinnedSystemIds: string[];
  /** System object IDs already seen on this diagram; newly appearing map systems get a "New" tag. */
  knownSystemIds: string[];
}

function uniqueStrings(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    if (typeof item === "string" && item.trim() && !seen.has(item.trim())) {
      seen.add(item.trim());
      out.push(item.trim());
    }
  }
  return out;
}

function cleanRoleLabels(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k === "string" && k.trim() && typeof v === "string" && v.trim()) {
      out[k.trim()] = v.trim();
    }
  }
  return out;
}

/**
 * Parse a SystemArchitectureLayout from either a new system_layout record or a legacy
 * status="current" reference_architecture copy (handled seamlessly at read time).
 */
export function parseSystemArchitectureLayout(
  obj: Pick<MinEAObject, "properties" | "description"> | null | undefined
): SystemArchitectureLayout | null {
  if (!obj) return null;
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  if (!isSystemArchitectureProperties(props)) return null;

  const rawLayout = props.system_layout;
  if (rawLayout && typeof rawLayout === "object" && !Array.isArray(rawLayout)) {
    const rec = rawLayout as Record<string, unknown>;
    const selectedSystemId =
      typeof rec.selected_system_id === "string" && rec.selected_system_id.trim()
        ? rec.selected_system_id.trim()
        : readSelectedSystemId(obj) ?? "";
    if (!selectedSystemId) return null;

    const layers: SavedSystemLayer[] = [];
    if (Array.isArray(rec.layers)) {
      for (const l of rec.layers) {
        if (!l || typeof l !== "object") continue;
        const lr = l as Record<string, unknown>;
        const id = typeof lr.id === "string" && lr.id.trim() ? lr.id.trim() : "";
        const name = typeof lr.name === "string" && lr.name.trim() ? lr.name.trim() : "Layer";
        if (!id) continue;
        layers.push({
          id,
          name,
          kind: lr.kind === "pillar" ? "pillar" : "layer",
          custom: lr.custom === true || !STANDARD_LAYER_IDS.has(id),
          systemIds: uniqueStrings(lr.systemIds),
          ...(typeof lr.width_px === "number" ? { width_px: lr.width_px } : {}),
          ...(typeof lr.min_height === "number" ? { min_height: lr.min_height } : {}),
        });
      }
    }

    const hidden = uniqueStrings(rec.hiddenSystemIds).filter((id) => id !== selectedSystemId);
    const pinned = uniqueStrings(rec.pinnedSystemIds);
    const allLayerIds = layers.flatMap((l) => l.systemIds);
    const known = uniqueStrings(
      Array.isArray(rec.knownSystemIds) ? rec.knownSystemIds : [...allLayerIds, ...hidden]
    );

    return {
      architecture_kind: "system_architecture",
      status: "current",
      selected_system_id: selectedSystemId,
      source_depth: rec.source_depth === 1 ? 1 : 2,
      layers,
      roleLabels: cleanRoleLabels(rec.roleLabels),
      hiddenSystemIds: hidden,
      pinnedSystemIds: pinned,
      knownSystemIds: known,
    };
  }

  // Legacy status="current" copy: extract layer order, custom layers, and system placements at read time.
  const selectedSystemId = readSelectedSystemId(obj);
  if (!selectedSystemId) return null;
  const legacySpec = parseRefArchSpec(props, obj.description);
  const layers: SavedSystemLayer[] = [];
  const roleLabels: Record<string, string> = {};
  const knownSystemIds: string[] = [];

  for (const layer of legacySpec.layers) {
    const systemIds: string[] = [];
    for (const role of layer.roles) {
      if (role.gap || !role.object_ids || role.object_ids.length === 0) continue;
      const objId = role.object_ids[0]!;
      if (!systemIds.includes(objId)) {
        systemIds.push(objId);
        knownSystemIds.push(objId);
      }
      // Preserve any custom role title from legacy copies that isn't an auto-generated sys- role.
      if (role.name && !role.id.startsWith("sys-")) {
        roleLabels[objId] = role.name;
      }
    }
    layers.push({
      id: layer.id,
      name: layer.name,
      kind: layer.kind === "pillar" ? "pillar" : "layer",
      custom: !STANDARD_LAYER_IDS.has(layer.id),
      systemIds,
      ...(layer.width_px !== undefined ? { width_px: layer.width_px } : {}),
      ...(layer.min_height !== undefined ? { min_height: layer.min_height } : {}),
    });
  }

  return {
    architecture_kind: "system_architecture",
    status: "current",
    selected_system_id: selectedSystemId,
    source_depth: legacySpec.source_depth === 1 ? 1 : 2,
    layers,
    roleLabels,
    hiddenSystemIds: [],
    pinnedSystemIds: [],
    knownSystemIds: uniqueStrings(knownSystemIds),
  };
}

export function buildSystemLayoutProperties(
  layout: SystemArchitectureLayout,
  summary?: string
): Record<string, unknown> {
  return {
    architecture_kind: "system_architecture",
    status: "current",
    selected_system_id: layout.selected_system_id,
    source_depth: layout.source_depth,
    summary: summary ?? "",
    system_layout: layout,
  };
}

export function layoutFromLiveResult(result: SystemDiagramResult): SystemArchitectureLayout {
  const layers: SavedSystemLayer[] = result.spec.layers.map((layer) => ({
    id: layer.id,
    name: layer.name,
    kind: layer.kind,
    custom: !STANDARD_LAYER_IDS.has(layer.id),
    systemIds: layer.roles
      .filter((r) => !r.gap && r.object_ids.length > 0)
      .map((r) => r.object_ids[0]!),
  }));
  return {
    architecture_kind: "system_architecture",
    status: "current",
    selected_system_id: result.selectedObject.id,
    source_depth: result.spec.source_depth === 1 ? 1 : 2,
    layers,
    roleLabels: {},
    hiddenSystemIds: [],
    pinnedSystemIds: [],
    knownSystemIds: result.nodes.map((n) => n.id),
  };
}

export interface MergedSystemDiagramResult extends SystemDiagramResult {
  /** Newly connected systems auto-placed since the last saved layout. */
  newSystemIds: ReadonlySet<string>;
  /** Systems currently hidden from this diagram only (can be restored). */
  hiddenNodes: MinEAObject[];
  /** Custom role labels keyed by system object ID. */
  roleLabels: Record<string, string>;
  /** IDs of user-added custom layers. */
  customLayerIds: ReadonlySet<string>;
  /** Effective layout snapshot ready for mutations and saving. */
  effectiveLayout: SystemArchitectureLayout;
  /** Automatic layer classification per object ID (used when deleting a layer). */
  autoLayerByObjId: ReadonlyMap<string, SystemLayerKey>;
}

function insertStandardLayer(layers: SavedSystemLayer[], key: SystemLayerKey): SavedSystemLayer {
  const meta = SYSTEM_LAYER_META[key];
  const existing = layers.find((l) => l.id === meta.id);
  if (existing) return existing;
  const created: SavedSystemLayer = {
    id: meta.id,
    name: meta.name,
    kind: meta.kind,
    custom: false,
    systemIds: [],
  };
  if (key === "identity") {
    layers.unshift(created);
    return created;
  }
  const targetIdx = HORIZONTAL_LAYER_ORDER.indexOf(key);
  // Insert before the first existing standard horizontal layer that comes after `key`.
  let insertAt = layers.length;
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i]!;
    if (l.kind === "pillar") continue;
    const stdKey = HORIZONTAL_LAYER_ORDER.find((k) => SYSTEM_LAYER_META[k].id === l.id);
    if (stdKey && HORIZONTAL_LAYER_ORDER.indexOf(stdKey) > targetIdx) {
      insertAt = i;
      break;
    }
  }
  layers.splice(insertAt, 0, created);
  return created;
}

function buildLiveFlows(
  visibleNodeIds: ReadonlySet<string>,
  objectsById: ReadonlyMap<string, MinEAObject>,
  relationships: readonly Relationship[]
): { flows: RefArchFlow[]; flowLinks: SystemDiagramFlowLink[] } {
  const roleIdFor = (objId: string) => "sys-" + objId;
  const pairMap = new Map<
    string,
    { from: MinEAObject; to: MinEAObject; types: Set<string>; dashed: boolean; relationshipIds: string[] }
  >();

  for (const rel of relationships) {
    if (!visibleNodeIds.has(rel.from_object_id) || !visibleNodeIds.has(rel.to_object_id)) continue;
    if (!isArchitecturalRelationship(rel, objectsById)) continue;
    const from = objectsById.get(rel.from_object_id);
    const to = objectsById.get(rel.to_object_id);
    if (!from || !to) continue;
    const key = from.id + "->" + to.id;
    let entry = pairMap.get(key);
    if (!entry) {
      entry = { from, to, types: new Set(), dashed: false, relationshipIds: [] };
      pairMap.set(key, entry);
    }
    entry.types.add(rel.type);
    entry.relationshipIds.push(rel.id);
    if (rel.type === SIGN_IN_EDGE) entry.dashed = true;
  }

  const flows: RefArchFlow[] = [];
  const flowLinks: SystemDiagramFlowLink[] = [];
  let flowIdx = 0;
  for (const entry of pairMap.values()) {
    flowIdx += 1;
    let label: string;
    if (entry.types.has("reads") && entry.types.has("writes")) {
      label = "Reads/writes";
    } else {
      const firstType = Array.from(entry.types)[0]!;
      label = relationshipLabelFor(firstType, entry.from.type, entry.to.type).forward;
    }
    flows.push({
      id: "sys-flow-" + flowIdx,
      from_role_id: roleIdFor(entry.from.id),
      to_role_id: roleIdFor(entry.to.id),
      label,
      ...(entry.dashed ? { dashed: true } : {}),
    });
    flowLinks.push({
      flowId: "sys-flow-" + flowIdx,
      relationshipIds: entry.relationshipIds,
      fromObjectId: entry.from.id,
      toObjectId: entry.to.id,
      label,
      signIn: entry.dashed,
    });
  }
  return { flows, flowLinks };
}

/**
 * Merge live map objects and relationships with an optional saved workspace layout.
 * Contents (boxes + lines) always come live from the map; saved layer order, custom layers,
 * box placements, custom role labels, hidden systems, and pinned systems are preserved.
 */
export function mergeSystemDiagramWithLayout(input: {
  selectedId: string;
  depth: SystemDiagramDepth;
  objects: readonly MinEAObject[];
  relationships: readonly Relationship[];
  savedLayout: SystemArchitectureLayout | null;
}): MergedSystemDiagramResult | null {
  const base = buildSystemDiagramSpec({
    selectedId: input.selectedId,
    depth: input.depth,
    objects: input.objects,
    relationships: input.relationships,
  });
  if (!base) return null;

  const objectsById = new Map(input.objects.map((o) => [o.id, o]));
  const saved = input.savedLayout;

  // Build automatic layer map for every node.
  const autoLayerByObjId = new Map<string, SystemLayerKey>();
  for (const layer of base.spec.layers) {
    const key = (Object.keys(SYSTEM_LAYER_META) as SystemLayerKey[]).find(
      (k) => SYSTEM_LAYER_META[k].id === layer.id
    );
    if (!key) continue;
    for (const role of layer.roles) {
      if (!role.gap && role.object_ids[0]) {
        autoLayerByObjId.set(role.object_ids[0], key);
      }
    }
  }

  // Keep manually added (pinned) systems on the diagram even beyond the current depth,
  // as long as they still exist and have an architectural relationship to a diagram node.
  const liveNodes: MinEAObject[] = [...base.nodes];
  const liveNodeIds = new Set(liveNodes.map((n) => n.id));
  if (saved && saved.pinnedSystemIds.length > 0) {
    const archRels = input.relationships.filter((r) => isArchitecturalRelationship(r, objectsById));
    let added = true;
    while (added) {
      added = false;
      for (const pinnedId of saved.pinnedSystemIds) {
        if (liveNodeIds.has(pinnedId)) continue;
        const obj = objectsById.get(pinnedId);
        if (!obj) continue;
        const connected = archRels.some(
          (r) =>
            (r.from_object_id === pinnedId && liveNodeIds.has(r.to_object_id)) ||
            (r.to_object_id === pinnedId && liveNodeIds.has(r.from_object_id))
        );
        if (connected) {
          liveNodes.push(obj);
          liveNodeIds.add(obj.id);
          autoLayerByObjId.set(obj.id, classifySystemLayer(obj, input.relationships, input.selectedId));
          added = true;
        }
      }
    }
  }

  if (!saved) {
    return {
      ...base,
      newSystemIds: new Set(),
      hiddenNodes: [],
      roleLabels: {},
      customLayerIds: new Set(),
      effectiveLayout: layoutFromLiveResult(base),
      autoLayerByObjId,
    };
  }

  const hiddenSet = new Set(saved.hiddenSystemIds.filter((id) => id !== input.selectedId));
  const hiddenNodes = liveNodes.filter((n) => hiddenSet.has(n.id));
  const visibleNodes = liveNodes.filter((n) => !hiddenSet.has(n.id));
  const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
  const knownSet = new Set(saved.knownSystemIds);

  // Clone saved layers, keeping placements for out-of-depth systems intact in effectiveLayout
  // while rendering only currently visible systems.
  const mergedSavedLayers: SavedSystemLayer[] = saved.layers.map((l) => ({
    ...l,
    systemIds: [...l.systemIds],
  }));

  const placedVisible = new Set<string>();
  for (const layer of mergedSavedLayers) {
    for (const id of layer.systemIds) {
      if (visibleNodeIds.has(id)) placedVisible.add(id);
    }
  }

  const newSystemIds = new Set<string>();
  for (const node of visibleNodes) {
    if (placedVisible.has(node.id)) continue;
    if (!knownSet.has(node.id) && node.id !== input.selectedId) {
      newSystemIds.add(node.id);
    }
    const autoKey = autoLayerByObjId.get(node.id) ?? "applications";
    const targetLayer = insertStandardLayer(mergedSavedLayers, autoKey);
    if (!targetLayer.systemIds.includes(node.id)) {
      targetLayer.systemIds.push(node.id);
    }
    placedVisible.add(node.id);
  }

  const roleIdFor = (objId: string) => "sys-" + objId;
  const visibleGaps = base.gaps.filter((g) => visibleNodeIds.has(g.for_object_id));

  const specLayers: RefArchLayer[] = mergedSavedLayers.map((sl) => {
    const roles: RefArchRole[] = [];
    const seenInLayer = new Set<string>();
    for (const objId of sl.systemIds) {
      if (!visibleNodeIds.has(objId) || seenInLayer.has(objId)) continue;
      seenInLayer.add(objId);
      const obj = objectsById.get(objId);
      if (!obj) continue;
      roles.push({
        id: roleIdFor(obj.id),
        name: obj.name,
        object_ids: [obj.id],
      });
    }
    for (const gap of visibleGaps) {
      const gapLayerKey: SystemLayerKey =
        gap.kind === "identity" ? "identity" : gap.kind === "data" ? "data" : "hosting";
      if (SYSTEM_LAYER_META[gapLayerKey].id === sl.id) {
        roles.push({
          id: "gap-" + gap.kind + "-" + gap.for_object_id,
          name: "Not mapped yet",
          description: gap.hint,
          object_ids: [],
          gap,
        });
      }
    }
    return {
      id: sl.id,
      name: sl.name,
      kind: sl.kind,
      roles,
      ...(sl.width_px !== undefined ? { width_px: sl.width_px } : {}),
      ...(sl.min_height !== undefined ? { min_height: sl.min_height } : {}),
    };
  });

  const { flows, flowLinks } = buildLiveFlows(visibleNodeIds, objectsById, input.relationships);
  const depthPhrase = input.depth === 1 ? "direct connections" : "two steps out";
  const spec: ReferenceArchitectureSpec = {
    summary: "Current-state architecture of " + base.selectedObject.name + " (" + depthPhrase + ")",
    status: "current",
    selected_system_id: base.selectedObject.id,
    source_depth: input.depth,
    layers: specLayers,
    flows,
  };

  const customLayerIds = new Set(
    mergedSavedLayers.filter((l) => l.custom || !STANDARD_LAYER_IDS.has(l.id)).map((l) => l.id)
  );

  // Prune deleted objects from pinnedSystemIds while keeping valid ones.
  const validPinned = saved.pinnedSystemIds.filter((id) => objectsById.has(id));

  const effectiveLayout: SystemArchitectureLayout = {
    architecture_kind: "system_architecture",
    status: "current",
    selected_system_id: input.selectedId,
    source_depth: input.depth,
    layers: mergedSavedLayers,
    roleLabels: { ...saved.roleLabels },
    hiddenSystemIds: saved.hiddenSystemIds.filter((id) => id !== input.selectedId && objectsById.has(id)),
    pinnedSystemIds: validPinned,
    knownSystemIds: uniqueStrings([...saved.knownSystemIds, ...visibleNodes.map((n) => n.id)]),
  };

  return {
    spec,
    selectedObject: base.selectedObject,
    nodes: visibleNodes,
    gaps: visibleGaps,
    flowLinks,
    summary: {
      itemCount: visibleNodes.length,
      connectionCount: flows.length,
      gapCount: visibleGaps.length,
      directConnectionCount: base.summary.directConnectionCount,
      stoppedHubCount: base.summary.stoppedHubCount,
    },
    newSystemIds,
    hiddenNodes,
    roleLabels: { ...saved.roleLabels },
    customLayerIds,
    effectiveLayout,
    autoLayerByObjId,
  };
}

// ─── Pure layout mutations ───────────────────────────────────────────────────

export function moveSystemInLayout(
  layout: SystemArchitectureLayout,
  systemId: string,
  targetLayerId: string,
  beforeSystemId: string | null
): SystemArchitectureLayout {
  if (beforeSystemId === systemId) return layout;
  const targetIdx = layout.layers.findIndex((l) => l.id === targetLayerId);
  if (targetIdx < 0) return layout;
  const target = layout.layers[targetIdx]!;
  if (beforeSystemId !== null && !target.systemIds.includes(beforeSystemId)) return layout;

  const targetWithout = target.systemIds.filter((id) => id !== systemId);
  const insertAt =
    beforeSystemId === null ? targetWithout.length : targetWithout.indexOf(beforeSystemId);
  const nextTargetIds = [
    ...targetWithout.slice(0, insertAt),
    systemId,
    ...targetWithout.slice(insertAt),
  ];

  const sourceIdx = layout.layers.findIndex((l) => l.systemIds.includes(systemId));
  if (sourceIdx === targetIdx && nextTargetIds.every((id, i) => id === target.systemIds[i])) {
    return layout;
  }

  return {
    ...layout,
    layers: layout.layers.map((l, idx) => {
      if (idx === targetIdx) return { ...l, systemIds: nextTargetIds };
      if (idx === sourceIdx) return { ...l, systemIds: l.systemIds.filter((id) => id !== systemId) };
      return l;
    }),
  };
}

export function addLayerToLayout(
  layout: SystemArchitectureLayout,
  kind: "layer" | "pillar",
  id: string,
  name?: string
): SystemArchitectureLayout {
  const defaultName =
    name?.trim() ||
    (kind === "pillar" ? "Cross-cutting layer" : "Custom layer");
  const nextLayer: SavedSystemLayer = {
    id,
    name: defaultName,
    kind,
    custom: true,
    systemIds: [],
  };
  return {
    ...layout,
    layers: kind === "pillar" ? [nextLayer, ...layout.layers] : [...layout.layers, nextLayer],
  };
}

export function renameLayerInLayout(
  layout: SystemArchitectureLayout,
  layerId: string,
  name: string
): SystemArchitectureLayout {
  const trimmed = name.trim();
  if (!trimmed) return layout;
  return {
    ...layout,
    layers: layout.layers.map((l) => (l.id === layerId ? { ...l, name: trimmed } : l)),
  };
}

export function reorderHorizontalLayersInLayout(
  layout: SystemArchitectureLayout,
  layerId: string,
  beforeLayerId: string | null
): SystemArchitectureLayout {
  if (beforeLayerId === layerId) return layout;
  const horizontal = layout.layers.filter((l) => l.kind !== "pillar");
  const moving = horizontal.find((l) => l.id === layerId);
  if (!moving) return layout;
  if (beforeLayerId !== null && !horizontal.some((l) => l.id === beforeLayerId)) return layout;

  const rest = horizontal.filter((l) => l.id !== layerId);
  const insertAt = beforeLayerId === null ? rest.length : rest.findIndex((l) => l.id === beforeLayerId);
  const reordered = [...rest.slice(0, insertAt), moving, ...rest.slice(insertAt)];
  if (reordered.every((l, i) => l.id === horizontal[i]?.id)) return layout;

  let cursor = 0;
  return {
    ...layout,
    layers: layout.layers.map((l) => (l.kind === "pillar" ? l : reordered[cursor++]!)),
  };
}

/**
 * Deleting a layer never deletes any systems or relationships: any systems inside the
 * deleted layer are moved back to their automatic default layers.
 */
export function deleteLayerFromLayout(
  layout: SystemArchitectureLayout,
  layerId: string,
  autoLayerByObjId: ReadonlyMap<string, SystemLayerKey>
): SystemArchitectureLayout {
  const target = layout.layers.find((l) => l.id === layerId);
  if (!target) return layout;
  const remaining: SavedSystemLayer[] = layout.layers
    .filter((l) => l.id !== layerId)
    .map((l) => ({ ...l, systemIds: [...l.systemIds] }));

  for (const sysId of target.systemIds) {
    let autoKey = autoLayerByObjId.get(sysId) ?? "applications";
    // If the user explicitly deleted a standard layer that still had systems whose auto layer
    // was that same layer, re-insert their automatic layer so nothing disappears.
    const dest = insertStandardLayer(remaining, autoKey);
    if (!dest.systemIds.includes(sysId)) {
      dest.systemIds.push(sysId);
    }
  }

  return {
    ...layout,
    layers: remaining,
  };
}

export function hideSystemInLayout(
  layout: SystemArchitectureLayout,
  systemId: string
): SystemArchitectureLayout {
  if (systemId === layout.selected_system_id) return layout;
  if (layout.hiddenSystemIds.includes(systemId)) return layout;
  return {
    ...layout,
    hiddenSystemIds: [...layout.hiddenSystemIds, systemId],
    pinnedSystemIds: layout.pinnedSystemIds.filter((id) => id !== systemId),
  };
}

export function restoreHiddenSystemInLayout(
  layout: SystemArchitectureLayout,
  systemId: string
): SystemArchitectureLayout {
  if (!layout.hiddenSystemIds.includes(systemId)) return layout;
  return {
    ...layout,
    hiddenSystemIds: layout.hiddenSystemIds.filter((id) => id !== systemId),
  };
}

export function placeAddedRoleSystemInLayout(
  layout: SystemArchitectureLayout,
  layerId: string,
  systemId: string,
  roleLabel: string
): SystemArchitectureLayout {
  const trimmedRole = roleLabel.trim();
  const nextLayers = layout.layers.map((l) => {
    const without = l.systemIds.filter((id) => id !== systemId);
    if (l.id === layerId) {
      return { ...l, systemIds: [...without, systemId] };
    }
    return { ...l, systemIds: without };
  });
  const nextRoleLabels = { ...layout.roleLabels };
  if (trimmedRole) {
    nextRoleLabels[systemId] = trimmedRole;
  }
  return {
    ...layout,
    layers: nextLayers,
    roleLabels: nextRoleLabels,
    hiddenSystemIds: layout.hiddenSystemIds.filter((id) => id !== systemId),
    pinnedSystemIds: layout.pinnedSystemIds.includes(systemId)
      ? layout.pinnedSystemIds
      : [...layout.pinnedSystemIds, systemId],
    knownSystemIds: layout.knownSystemIds.includes(systemId)
      ? layout.knownSystemIds
      : [...layout.knownSystemIds, systemId],
  };
}
