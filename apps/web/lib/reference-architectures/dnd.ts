import type { RefArchFlow, RefArchLayer } from "./types";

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
