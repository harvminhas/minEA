import {
  clampSizeValue,
  LAYER_MIN_HEIGHT_MAX,
  LAYER_MIN_HEIGHT_MIN,
  PILLAR_WIDTH_MAX,
  PILLAR_WIDTH_MIN,
  ROLE_MIN_HEIGHT_MAX,
  ROLE_MIN_HEIGHT_MIN,
  ROLE_WIDTH_WEIGHT_MAX,
  ROLE_WIDTH_WEIGHT_MIN,
  type RefArchFlow,
  type RefArchLayer,
  type RefArchRole,
} from "./types";

/**
 * Where a dragged item should land: before the item with `beforeId`, or at the
 * end of the target list when `beforeId` is null.
 */
export interface DropTarget {
  beforeId: string | null;
}

function findRoleLayerIndex(layers: RefArchLayer[], roleId: string): number {
  return layers.findIndex((l) => l.roles.some((r) => r.id === roleId));
}

/**
 * Move a role to another position, either within its own layer or into another
 * layer (including the cross-cutting side pillar). `beforeRoleId` is the role
 * the moved role should be placed before in the target layer, or null to append.
 * Returns the original array reference when nothing changes.
 */
export function moveRoleInLayers(
  layers: RefArchLayer[],
  roleId: string,
  targetLayerId: string,
  beforeRoleId: string | null
): RefArchLayer[] {
  if (beforeRoleId === roleId) return layers;
  const sourceIdx = findRoleLayerIndex(layers, roleId);
  const targetIdx = layers.findIndex((l) => l.id === targetLayerId);
  if (sourceIdx < 0 || targetIdx < 0) return layers;
  const role = layers[sourceIdx]!.roles.find((r) => r.id === roleId)!;
  const target = layers[targetIdx]!;
  if (beforeRoleId !== null && !target.roles.some((r) => r.id === beforeRoleId)) return layers;

  const targetWithout = target.roles.filter((r) => r.id !== roleId);
  const insertAt =
    beforeRoleId === null
      ? targetWithout.length
      : targetWithout.findIndex((r) => r.id === beforeRoleId);

  const nextTargetRoles = [
    ...targetWithout.slice(0, insertAt),
    role,
    ...targetWithout.slice(insertAt),
  ];

  if (sourceIdx === targetIdx) {
    if (nextTargetRoles.every((r, i) => r.id === target.roles[i]?.id)) return layers;
    return layers.map((l, i) => (i === targetIdx ? { ...l, roles: nextTargetRoles } : l));
  }

  return layers.map((l, i) => {
    if (i === sourceIdx) return { ...l, roles: l.roles.filter((r) => r.id !== roleId) };
    if (i === targetIdx) return { ...l, roles: nextTargetRoles };
    return l;
  });
}

/**
 * Reorder horizontal layers. Cross-cutting pillars keep their slots in the
 * array; only the horizontal layers are permuted among the positions they
 * already occupy. `beforeLayerId` is the horizontal layer the moved layer
 * should be placed before, or null to move it to the end.
 */
export function reorderHorizontalLayers(
  layers: RefArchLayer[],
  layerId: string,
  beforeLayerId: string | null
): RefArchLayer[] {
  if (beforeLayerId === layerId) return layers;
  const horizontal = layers.filter((l) => l.kind !== "pillar");
  const moving = horizontal.find((l) => l.id === layerId);
  if (!moving) return layers;
  if (beforeLayerId !== null && !horizontal.some((l) => l.id === beforeLayerId)) return layers;

  const rest = horizontal.filter((l) => l.id !== layerId);
  const insertAt =
    beforeLayerId === null ? rest.length : rest.findIndex((l) => l.id === beforeLayerId);
  const reordered = [...rest.slice(0, insertAt), moving, ...rest.slice(insertAt)];
  if (reordered.every((l, i) => l.id === horizontal[i]?.id)) return layers;

  let cursor = 0;
  return layers.map((l) => (l.kind === "pillar" ? l : reordered[cursor++]!));
}

export interface UpsertFlowResult {
  flows: RefArchFlow[];
  /** Id of the created flow, or of the existing flow for the same pair. */
  flowId: string | null;
  created: boolean;
}

/**
 * Add a flow from one role to another unless a flow for the same
 * (from, to) pair already exists. In that case the existing flow is kept
 * (and its label updated when a non-empty label is given).
 */
export function upsertFlow(
  flows: RefArchFlow[],
  fromRoleId: string,
  toRoleId: string,
  newId: string,
  label?: string
): UpsertFlowResult {
  if (!fromRoleId || !toRoleId || fromRoleId === toRoleId) {
    return { flows, flowId: null, created: false };
  }
  const existing = flows.find((f) => f.from_role_id === fromRoleId && f.to_role_id === toRoleId);
  const trimmed = label?.trim();
  if (existing) {
    if (trimmed && trimmed !== existing.label) {
      return {
        flows: flows.map((f) => (f.id === existing.id ? { ...f, label: trimmed } : f)),
        flowId: existing.id,
        created: false,
      };
    }
    return { flows, flowId: existing.id, created: false };
  }
  const flow: RefArchFlow = {
    id: newId,
    from_role_id: fromRoleId,
    to_role_id: toRoleId,
    ...(trimmed ? { label: trimmed } : {}),
  };
  return { flows: [...flows, flow], flowId: flow.id, created: true };
}

/** Set (or clear, when blank) the label of a flow. */
export function setFlowLabel(flows: RefArchFlow[], flowId: string, label: string): RefArchFlow[] {
  const trimmed = label.trim();
  let changed = false;
  const next = flows.map((f) => {
    if (f.id !== flowId) return f;
    if ((f.label ?? "") === trimmed) return f;
    changed = true;
    const { label: _old, ...rest } = f;
    return trimmed ? { ...rest, label: trimmed } : rest;
  });
  return changed ? next : flows;
}

export interface RoleSizePatch {
  /** Relative horizontal width weight within a layer row; null resets to default (1). */
  width_weight?: number | null;
  /** Minimum role card height in px; null resets to auto. */
  min_height?: number | null;
}

/** Update (with clamping) or reset (with null) a role card's optional sizing fields. */
export function setRoleSize(
  layers: RefArchLayer[],
  roleId: string,
  patch: RoleSizePatch
): RefArchLayer[] {
  let changed = false;
  const next = layers.map((layer) => {
    let layerChanged = false;
    const roles = layer.roles.map((role) => {
      if (role.id !== roleId) return role;
      let nextRole: RefArchRole = role;

      if (patch.width_weight !== undefined) {
        const nextW =
          patch.width_weight === null
            ? undefined
            : clampSizeValue(patch.width_weight, ROLE_WIDTH_WEIGHT_MIN, ROLE_WIDTH_WEIGHT_MAX, 2);
        if (nextW !== nextRole.width_weight) {
          const { width_weight: _oldW, ...rest } = nextRole;
          nextRole = nextW !== undefined ? { ...rest, width_weight: nextW } : rest;
          layerChanged = true;
        }
      }

      if (patch.min_height !== undefined) {
        const nextH =
          patch.min_height === null
            ? undefined
            : clampSizeValue(patch.min_height, ROLE_MIN_HEIGHT_MIN, ROLE_MIN_HEIGHT_MAX, 0);
        if (nextH !== nextRole.min_height) {
          const { min_height: _oldH, ...rest } = nextRole;
          nextRole = nextH !== undefined ? { ...rest, min_height: nextH } : rest;
          layerChanged = true;
        }
      }

      return nextRole;
    });
    if (!layerChanged) return layer;
    changed = true;
    return { ...layer, roles };
  });
  return changed ? next : layers;
}

export interface LayerSizePatch {
  /** Cross-cutting side pillar width in px; null resets to default. */
  width_px?: number | null;
  /** Horizontal layer minimum height in px; null resets to auto. */
  min_height?: number | null;
}

/** Update (with clamping) or reset (with null) a layer or pillar's optional sizing fields. */
export function setLayerSize(
  layers: RefArchLayer[],
  layerId: string,
  patch: LayerSizePatch
): RefArchLayer[] {
  let changed = false;
  const next = layers.map((layer) => {
    if (layer.id !== layerId) return layer;
    let nextLayer: RefArchLayer = layer;
    let layerChanged = false;

    if (patch.width_px !== undefined && layer.kind === "pillar") {
      const nextW =
        patch.width_px === null
          ? undefined
          : clampSizeValue(patch.width_px, PILLAR_WIDTH_MIN, PILLAR_WIDTH_MAX, 0);
      if (nextW !== nextLayer.width_px) {
        const { width_px: _oldW, ...rest } = nextLayer;
        nextLayer = nextW !== undefined ? { ...rest, width_px: nextW } : rest;
        layerChanged = true;
      }
    }

    if (patch.min_height !== undefined && layer.kind === "layer") {
      const nextH =
        patch.min_height === null
          ? undefined
          : clampSizeValue(patch.min_height, LAYER_MIN_HEIGHT_MIN, LAYER_MIN_HEIGHT_MAX, 0);
      if (nextH !== nextLayer.min_height) {
        const { min_height: _oldH, ...rest } = nextLayer;
        nextLayer = nextH !== undefined ? { ...rest, min_height: nextH } : rest;
        layerChanged = true;
      }
    }

    if (!layerChanged) return layer;
    changed = true;
    return nextLayer;
  });
  return changed ? next : layers;
}
