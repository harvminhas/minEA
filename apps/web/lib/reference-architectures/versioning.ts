import { isSystemArchitectureObject } from "./system-layout";
import type { MinEAObject } from "@minea/types";
import { compareUpdatedAt } from "../updated-at";
import { parseRefArchSpec } from "./types";

export type BlueprintLifecycleStatus = "draft" | "approved" | "superseded";

export interface BlueprintVersionMeta {
  familyId: string;
  version: number;
  lifecycleStatus: BlueprintLifecycleStatus;
  approvedAt?: string;
  parentVersionId?: string;
}

export interface BlueprintFamily {
  familyId: string;
  name: string;
  /** Primary version shown in lists: latest approved, else latest draft, else latest superseded. */
  primary: MinEAObject;
  latestApproved: MinEAObject | null;
  latestDraft: MinEAObject | null;
  /** All versions in this family, sorted descending by version number. */
  versions: MinEAObject[];
  maxVersion: number;
}

export const BLUEPRINT_LIFECYCLE_META: Record<
  BlueprintLifecycleStatus,
  { label: string; badgeClass: string }
> = {
  draft: {
    label: "Draft",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
  },
  approved: {
    label: "Approved",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  superseded: {
    label: "Superseded",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
};

export function readBlueprintVersionMeta(obj: Pick<MinEAObject, "id" | "properties">): BlueprintVersionMeta {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const rawFamily = typeof props.blueprint_family_id === "string" ? props.blueprint_family_id.trim() : "";
  const familyId = rawFamily || obj.id;
  const rawVersion = typeof props.version === "number" && Number.isFinite(props.version) && props.version >= 1
    ? Math.floor(props.version)
    : 1;
  const rawStatus = props.lifecycle_status;
  const lifecycleStatus: BlueprintLifecycleStatus =
    rawStatus === "approved" || rawStatus === "superseded" || rawStatus === "draft"
      ? rawStatus
      : "draft";
  const approvedAt = typeof props.approved_at === "string" && props.approved_at.trim()
    ? props.approved_at.trim()
    : undefined;
  const parentVersionId = typeof props.parent_version_id === "string" && props.parent_version_id.trim()
    ? props.parent_version_id.trim()
    : undefined;
  return {
    familyId,
    version: rawVersion,
    lifecycleStatus,
    approvedAt,
    parentVersionId,
  };
}

export function isBlueprintLocked(obj: Pick<MinEAObject, "id" | "properties">): boolean {
  const { lifecycleStatus } = readBlueprintVersionMeta(obj);
  return lifecycleStatus === "approved" || lifecycleStatus === "superseded";
}

export function formatBlueprintVersionBadge(obj: Pick<MinEAObject, "id" | "properties">): string {
  const meta = readBlueprintVersionMeta(obj);
  return `v${meta.version} · ${BLUEPRINT_LIFECYCLE_META[meta.lifecycleStatus].label}`;
}

export function groupBlueprintFamilies(objects: readonly MinEAObject[]): BlueprintFamily[] {
  const blueprints = objects.filter((o) => o.type === "reference_architecture" && !isSystemArchitectureObject(o));
  const byFamily = new Map<string, MinEAObject[]>();
  for (const bp of blueprints) {
    const { familyId } = readBlueprintVersionMeta(bp);
    const list = byFamily.get(familyId) ?? [];
    list.push(bp);
    byFamily.set(familyId, list);
  }

  const families: BlueprintFamily[] = [];
  for (const [familyId, list] of byFamily.entries()) {
    const versions = [...list].sort((a, b) => {
      const va = readBlueprintVersionMeta(a).version;
      const vb = readBlueprintVersionMeta(b).version;
      if (vb !== va) return vb - va;
      const byUpd = compareUpdatedAt(b.updated_at, a.updated_at);
      if (byUpd != null && byUpd !== 0) return byUpd;
      return (b.updated_at ?? "").localeCompare(a.updated_at ?? "");
    });
    const latestApproved = versions.find((v) => readBlueprintVersionMeta(v).lifecycleStatus === "approved") ?? null;
    const latestDraft = versions.find((v) => readBlueprintVersionMeta(v).lifecycleStatus === "draft") ?? null;
    const primary = latestApproved ?? latestDraft ?? versions[0];
    const maxVersion = versions.reduce((max, v) => Math.max(max, readBlueprintVersionMeta(v).version), 1);
    families.push({
      familyId,
      name: primary.name,
      primary,
      latestApproved,
      latestDraft,
      versions,
      maxVersion,
    });
  }

  return families.sort((a, b) => {
    const byUpd = compareUpdatedAt(b.primary.updated_at, a.primary.updated_at);
    if (byUpd != null && byUpd !== 0) return byUpd;
    return (b.primary.updated_at ?? "").localeCompare(a.primary.updated_at ?? "");
  });
}

export function countBlueprintFamilies(objects: readonly MinEAObject[]): number {
  return groupBlueprintFamilies(objects).length;
}

export function findBlueprintFamily(
  objects: readonly MinEAObject[],
  blueprintId: string
): BlueprintFamily | null {
  const families = groupBlueprintFamilies(objects);
  return families.find((f) => f.versions.some((v) => v.id === blueprintId)) ?? null;
}

/** Approved blueprint families available for linking to agents or applications (latest approved per family). */
export function approvedBlueprintChoices(objects: readonly MinEAObject[]): {
  familyId: string;
  blueprint: MinEAObject;
  version: number;
}[] {
  return groupBlueprintFamilies(objects)
    .filter((f): f is BlueprintFamily & { latestApproved: MinEAObject } => Boolean(f.latestApproved))
    .map((f) => ({
      familyId: f.familyId,
      blueprint: f.latestApproved,
      version: readBlueprintVersionMeta(f.latestApproved).version,
    }))
    .sort((a, b) => a.blueprint.name.localeCompare(b.blueprint.name));
}

export function buildApproveProperties(
  currentObj: MinEAObject,
  nowIso: string = new Date().toISOString()
): Record<string, unknown> {
  const meta = readBlueprintVersionMeta(currentObj);
  return {
    ...(currentObj.properties ?? {}),
    blueprint_family_id: meta.familyId,
    version: meta.version,
    lifecycle_status: "approved" satisfies BlueprintLifecycleStatus,
    approved_at: nowIso,
    status: "approved",
  };
}

export function buildSupersedeProperties(olderObj: MinEAObject): Record<string, unknown> {
  const meta = readBlueprintVersionMeta(olderObj);
  return {
    ...(olderObj.properties ?? {}),
    blueprint_family_id: meta.familyId,
    version: meta.version,
    lifecycle_status: "superseded" satisfies BlueprintLifecycleStatus,
  };
}

/**
 * Clone a blueprint version into a new editable Draft (vN+1), preserving every layer & block ID
 * so existing instance slot mappings carry over seamlessly on upgrade.
 */
export function buildNewVersionProperties(
  currentObj: MinEAObject,
  familyVersions: readonly MinEAObject[]
): Record<string, unknown> {
  const meta = readBlueprintVersionMeta(currentObj);
  const maxVersion = familyVersions.reduce(
    (max, v) => Math.max(max, readBlueprintVersionMeta(v).version),
    meta.version
  );
  const spec = parseRefArchSpec(currentObj.properties, currentObj.description);
  return {
    summary: spec.summary ?? "",
    status: "draft",
    layers: spec.layers.map((layer) => ({
      ...layer,
      roles: layer.roles.map((role) => ({
        ...role,
        object_ids: [...role.object_ids],
      })),
    })),
    flows: spec.flows.map((flow) => ({ ...flow })),
    blueprint_family_id: meta.familyId,
    version: maxVersion + 1,
    lifecycle_status: "draft" satisfies BlueprintLifecycleStatus,
    parent_version_id: currentObj.id,
  };
}
