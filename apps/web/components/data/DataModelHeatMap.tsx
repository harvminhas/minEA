"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LayoutGrid,
  MoreVertical,
  Plus,
  Sparkles,
  Table as TableIcon,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { usePermissions } from "@/lib/use-permissions";
import { useAppStore } from "@/lib/store";
import { dataApi, objectsApi, orgsApi, relationshipsApi } from "@/lib/api-client";
import { listAllObjects } from "@/lib/list-all-objects-api";
import { toast } from "@/hooks/use-toast";
import {
  SystemOfRecordPicker,
  type PickerAnchor,
} from "@/components/data/SystemOfRecordPicker";
import {
  applySorSetToCache,
  dataModelRelationshipsKey,
  dataObjectListKey,
  insertEntitiesIntoList,
  isOptimisticId,
  reconcileSorSetFromDetail,
  removeEntitiesFromList,
  restoreSorSnapshot,
  snapshotSor,
} from "@/lib/data-model-cache";
import { entitySorApps, type SorApp } from "@/lib/entity-sor";
import { ConfirmDeleteDialog } from "@/components/ui/ConfirmDeleteDialog";
import { DomainDetailPanel } from "@/components/data/DomainDetailPanel";
import { EntityDetailPanel } from "@/components/data/EntityDetailPanel";
import { BuildDataModelWithAiModal } from "@/components/data/BuildDataModelWithAiModal";
import { AddDataModelModal, type AddDataModelStep } from "@/components/data/AddDataModelModal";
import { DataQualityBadge } from "@/components/data/DataQualityAssessmentFields";
import type { ObjectDrawerTabId } from "@/components/risk/ObjectDrawerTabs";
import {
  domainQualityRollup,
  effectiveDataQuality,
  isSensitiveEntity,
  parseEntitySensitivityTags,
  readDataQualityAssessment,
  type DqOverallRating,
} from "@/lib/data-quality-assessment";
import { isLegacyDefaultDomain } from "@/lib/data-domain-assignment";
import { cn } from "@/lib/utils";
import type { MinEAObject, ObjectListResponse, Relationship } from "@minea/types";

export type DataModelLens = "quality" | "sensitivity" | "governance" | "sor";
export type DataModelFilter = "all" | "sensitive" | "at_risk" | "no_sor" | "multi_sor";
export type DataModelViewMode = "heatmap" | "table";

const UNASSIGNED_KEY = "__unassigned__";

interface EnrichedEntity {
  obj: MinEAObject;
  domainId: string | null;
  domainName: string;
  sensitivityTags: string[];
  isSensitive: boolean;
  sorAppId: string | null;
  sorAppName: string | null;
  /** All Systems of Record, primary first. */
  sorApps: SorApp[];
  quality: DqOverallRating | null;
  gapCount: number;
}

function sensitivityBadgeTone(tag: string): string {
  const low = tag.toLowerCase();
  if (low === "pii") return "bg-violet-50 text-violet-700 border-violet-200";
  if (low === "financial") return "bg-sky-50 text-sky-700 border-sky-200";
  if (low === "restricted" || low === "regulated") return "bg-rose-50 text-rose-700 border-rose-200";
  return "bg-stone-100 text-stone-700 border-stone-200";
}

function entityCardSurface(entity: EnrichedEntity, lens: DataModelLens): {
  card: string;
  title: string;
} {
  if (lens === "quality") {
    if (entity.quality === "strong") {
      return {
        card: "bg-[#ecfdf5] border-[#a7f3d0] hover:border-[#6ee7b7]",
        title: "text-[#065f46]",
      };
    }
    if (entity.quality === "adequate") {
      return {
        card: "bg-[#fffbeb] border-[#fde68a] hover:border-[#fcd34d]",
        title: "text-[#92400e]",
      };
    }
    if (entity.quality === "at_risk") {
      return {
        card: "bg-[#fff1f2] border-[#fecdd3] hover:border-[#fda4af]",
        title: "text-[#9f1239]",
      };
    }
    return {
      card: "bg-[#f8f9fb] border-[#e2e5ec] hover:border-[#cbd2df]",
      title: "text-[#1e2433]",
    };
  }

  if (lens === "sensitivity") {
    const lowTags = entity.sensitivityTags.map((t) => t.toLowerCase());
    if (lowTags.includes("pii") || lowTags.includes("restricted") || lowTags.includes("regulated")) {
      return {
        card: "bg-[#f5f3ff] border-[#ddd6fe] hover:border-[#c4b5fd]",
        title: "text-[#4c1d95]",
      };
    }
    if (lowTags.includes("financial") || lowTags.includes("health")) {
      return {
        card: "bg-[#f0f9ff] border-[#bae6fd] hover:border-[#7dd3fc]",
        title: "text-[#0c4a6e]",
      };
    }
    if (entity.sensitivityTags.length > 0) {
      return {
        card: "bg-[#fffbeb] border-[#fde68a] hover:border-[#fcd34d]",
        title: "text-[#92400e]",
      };
    }
    return {
      card: "bg-[#f8f9fb] border-[#e2e5ec] hover:border-[#cbd2df]",
      title: "text-[#1e2433]",
    };
  }

  if (lens === "governance") {
    const hasDomain = Boolean(entity.domainId);
    const hasSor = Boolean(entity.sorAppName);
    const hasQuality = entity.quality !== null;
    if (hasDomain && hasSor && hasQuality) {
      return {
        card: "bg-[#ecfdf5] border-[#a7f3d0] hover:border-[#6ee7b7]",
        title: "text-[#065f46]",
      };
    }
    if (hasDomain && (hasSor || hasQuality)) {
      return {
        card: "bg-[#fffbeb] border-[#fde68a] hover:border-[#fcd34d]",
        title: "text-[#92400e]",
      };
    }
    return {
      card: "bg-[#fff1f2] border-[#fecdd3] hover:border-[#fda4af]",
      title: "text-[#9f1239]",
    };
  }

  // System of Record lens (rationalization): 1 = clean, 2+ = fragmented, 0 = gap.
  if (entity.sorApps.length >= 2) {
    return {
      card: "bg-[#fffbeb] border-[#fcd34d] hover:border-[#fbbf24]",
      title: "text-[#92400e]",
    };
  }
  if (entity.sorApps.length === 1) {
    return {
      card: "bg-[#ecfdf5] border-[#a7f3d0] hover:border-[#6ee7b7]",
      title: "text-[#065f46]",
    };
  }
  return {
    card: "bg-[#fff1f2] border-[#fecdd3] hover:border-[#fda4af]",
    title: "text-[#9f1239]",
  };
}

export function DataModelHeatMap({
  initialFilter = "all",
}: {
  initialFilter?: DataModelFilter;
}) {
  const searchParams = useSearchParams();
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const { activeOrg } = useAppStore();
  const { canCreate, canEdit, canDelete } = usePermissions();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled();

  const urlFilter = searchParams.get("filter");
  const resolvedInitialFilter: DataModelFilter =
    urlFilter === "sensitive"
      ? "sensitive"
      : urlFilter === "at_risk"
        ? "at_risk"
        : urlFilter === "no_sor"
          ? "no_sor"
          : urlFilter === "multi_sor"
            ? "multi_sor"
            : initialFilter;

  const [lens, setLens] = useState<DataModelLens>("quality");
  const [filter, setFilter] = useState<DataModelFilter>(resolvedInitialFilter);
  const [viewMode, setViewMode] = useState<DataModelViewMode>("heatmap");

  const [selectedEntity, setSelectedEntity] = useState<{
    id: string;
    initialTab?: ObjectDrawerTabId;
  } | null>(null);
  const [selectedDomainId, setSelectedDomainId] = useState<string | null>(null);
  const [addModal, setAddModal] = useState<{ step: AddDataModelStep; domainId: string | null } | null>(null);
  const [showAiModal, setShowAiModal] = useState(false);


  // Inline System of Record quick-picker
  const [sorPicker, setSorPicker] = useState<{
    entityId: string;
    entityName: string;
    currentAppId: string | null;
    currentAppIds?: string[];
    anchor: PickerAnchor;
  } | null>(null);
  const [sorError, setSorError] = useState<string | null>(null);

  // Domain ⋮ menu & delete confirmation
  const [openMenuDomainId, setOpenMenuDomainId] = useState<string | null>(null);
  const [deletingDomain, setDeletingDomain] = useState<MinEAObject | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  // Entity delete (card / table row) & "Delete all unassigned entities"
  const [deletingEntity, setDeletingEntity] = useState<MinEAObject | null>(null);
  const [confirmDeleteUnassigned, setConfirmDeleteUnassigned] = useState(false);
  const [unassignedMenuOpen, setUnassignedMenuOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const { data: orgData } = useQuery({
    queryKey: ["org", orgSlug],
    queryFn: async () => {
      const token = await getToken();
      return orgsApi.get(orgSlug, token!);
    },
    enabled: enabled && Boolean(orgSlug),
  });

  const { data: domainsData, isLoading: domainsLoading } = useQuery({
    queryKey: ["objects", orgSlug, workspaceSlug, "data_domain"],
    queryFn: async () => {
      const token = await getToken();
      return listAllObjects(orgSlug, workspaceSlug, { type: "data_domain" }, token!);
    },
    enabled,
  });

  const { data: entitiesData, isLoading: entitiesLoading } = useQuery({
    queryKey: ["objects", orgSlug, workspaceSlug, "data_object"],
    queryFn: async () => {
      const token = await getToken();
      return listAllObjects(orgSlug, workspaceSlug, { type: "data_object" }, token!);
    },
    enabled,
  });

  const { data: appsData } = useQuery({
    queryKey: ["objects", orgSlug, workspaceSlug, "application"],
    queryFn: async () => {
      const token = await getToken();
      return listAllObjects(orgSlug, workspaceSlug, { type: "application" }, token!);
    },
    enabled,
  });

  const { data: relsData } = useQuery({
    queryKey: ["relationships", orgSlug, workspaceSlug, "data-model"],
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, {}, token!);
    },
    enabled,
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "data_domain"] });
    queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "data_object"] });
    queryClient.invalidateQueries({ queryKey: ["relationships"] });
  };

  const domains = useMemo(() => {
    return (domainsData?.items ?? [])
      .filter((d) => !isLegacyDefaultDomain(d))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }, [domainsData]);

  const enrichedEntities = useMemo<EnrichedEntity[]>(() => {
    const domainById = new Map(domains.map((d) => [d.id, d]));
    const appById = new Map((appsData?.items ?? []).map((a) => [a.id, a]));
    const rels: Relationship[] = relsData ?? [];

    const relDomainByEntity = new Map<string, string>();

    for (const rel of rels) {
      if (rel.type === "belongs_to" && rel.from_type === "data_object" && rel.to_type === "data_domain") {
        if (domainById.has(rel.to_object_id)) {
          relDomainByEntity.set(rel.from_object_id, rel.to_object_id);
        }
      }
    }

    return (entitiesData?.items ?? [])
      .map((obj): EnrichedEntity => {
        const props = (obj.properties ?? {}) as Record<string, unknown>;
        const rawDomainId = typeof props.data_domain_id === "string" ? props.data_domain_id : "";
        const domainId =
          (rawDomainId && domainById.has(rawDomainId) ? rawDomainId : null) ??
          relDomainByEntity.get(obj.id) ??
          null;
        const domainName = domainId ? domainById.get(domainId)?.name ?? "Unassigned" : "Unassigned";

        const sorApps = entitySorApps(obj, appById, rels);
        const sorAppId = sorApps[0]?.id ?? null;
        const sorAppName = sorApps[0] ? sorApps.map((a) => a.name).join(", ") : null;

        const dq = readDataQualityAssessment(props);
        const quality = effectiveDataQuality(dq);
        const sensitivityTags = parseEntitySensitivityTags(props);

        return {
          obj,
          domainId,
          domainName,
          sensitivityTags,
          isSensitive: isSensitiveEntity(props),
          sorAppId,
          sorAppName,
          sorApps,
          quality,
          gapCount: dq.dq_gaps.length,
        };
      })
      .sort((a, b) => a.obj.name.localeCompare(b.obj.name, undefined, { sensitivity: "base" }));
  }, [domains, entitiesData, appsData, relsData]);

  // Overall KPI metrics across all entities
  const kpi = useMemo(() => {
    const totalEntities = enrichedEntities.length;
    const sensitiveCount = enrichedEntities.filter((e) => e.isSensitive).length;
    const atRiskCount = enrichedEntities.filter((e) => e.quality === "at_risk").length;
    const noSorCount = enrichedEntities.filter((e) => e.sorApps.length === 0).length;
    const multiSorCount = enrichedEntities.filter((e) => e.sorApps.length >= 2).length;
    const unassignedCount = enrichedEntities.filter((e) => !e.domainId).length;
    const rollup = domainQualityRollup(enrichedEntities.map((e) => e.obj));
    return {
      domainCount: domains.length,
      totalEntities,
      sensitiveCount,
      atRiskCount,
      noSorCount,
      multiSorCount,
      unassignedCount,
      strongPct: rollup.strongPct,
    };
  }, [domains, enrichedEntities]);

  const filteredEntities = useMemo(() => {
    if (filter === "sensitive") return enrichedEntities.filter((e) => e.isSensitive);
    if (filter === "at_risk") return enrichedEntities.filter((e) => e.quality === "at_risk");
    if (filter === "no_sor") return enrichedEntities.filter((e) => e.sorApps.length === 0);
    if (filter === "multi_sor") return enrichedEntities.filter((e) => e.sorApps.length >= 2);
    return enrichedEntities;
  }, [enrichedEntities, filter]);

  const entitiesByDomainKey = useMemo(() => {
    const map = new Map<string, EnrichedEntity[]>();
    for (const d of domains) map.set(d.id, []);
    map.set(UNASSIGNED_KEY, []);
    for (const e of filteredEntities) {
      const key = e.domainId ?? UNASSIGNED_KEY;
      const list = map.get(key) ?? [];
      list.push(e);
      map.set(key, list);
    }
    return map;
  }, [domains, filteredEntities]);

  // Unfiltered per-domain rollup so domain quality bars stay truthful even when filtering
  const allEntitiesByDomainKey = useMemo(() => {
    const map = new Map<string, EnrichedEntity[]>();
    for (const d of domains) map.set(d.id, []);
    map.set(UNASSIGNED_KEY, []);
    for (const e of enrichedEntities) {
      const key = e.domainId ?? UNASSIGNED_KEY;
      const list = map.get(key) ?? [];
      list.push(e);
      map.set(key, list);
    }
    return map;
  }, [domains, enrichedEntities]);

  const openSorPicker = (entity: EnrichedEntity, el: HTMLElement) => {
    if (isOptimisticId(entity.obj.id)) return;
    const r = el.getBoundingClientRect();
    setSorPicker({
      entityId: entity.obj.id,
      entityName: entity.obj.name,
      currentAppId: entity.sorAppId,
      currentAppIds: entity.sorApps.map((a) => a.id),
      anchor: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
    });
  };

  const handleSorChange = (entityId: string, app: MinEAObject | null) => {
    handleSorSetChange(entityId, app ? [{ id: app.id, name: app.name }] : []);
  };

  /** Save the full set of Systems of Record for a business object (optimistic, with rollback). */
  const handleSorSetChange = (
    entityId: string,
    apps: SorApp[],
    opts: { closePicker?: boolean } = { closePicker: true }
  ) => {
    if (opts.closePicker !== false) setSorPicker(null);
    setSorError(null);
    const relKey = dataModelRelationshipsKey(orgSlug, workspaceSlug);
    const listKey = dataObjectListKey(orgSlug, workspaceSlug);
    const snap = snapshotSor(queryClient, relKey, listKey, entityId);
    // Update chips, System of Record lens tint and KPI counts immediately.
    applySorSetToCache(queryClient, relKey, listKey, entityId, apps);
    setSorPicker((prev) =>
      prev && prev.entityId === entityId
        ? { ...prev, currentAppId: apps[0]?.id ?? null, currentAppIds: apps.map((a) => a.id) }
        : prev
    );

    void (async () => {
      try {
        const token = await getToken();
        // Full-set replace: adds newly picked Systems of Record and removes deselected ones.
        const saved = await dataApi.updateEntity(
          orgSlug,
          workspaceSlug,
          entityId,
          { owner_system_ids: apps.map((a) => a.id) },
          token!
        );
        reconcileSorSetFromDetail(queryClient, listKey, saved);
      } catch (err) {
        restoreSorSnapshot(queryClient, relKey, listKey, entityId, snap);
        const reason = err instanceof Error ? err.message : "Please try again";
        const message =
          apps.length > 0
            ? "Couldn't set System of Record to " + apps.map((a) => a.name).join(", ") + ": " + reason
            : "Couldn't clear System of Record: " + reason;
        setSorError(message);
        toast({ title: "System of Record not saved", description: message, variant: "destructive" });
      }
    })();
  };

  const sorAppsFor = (entityId: string): SorApp[] =>
    enrichedEntities.find((e) => e.obj.id === entityId)?.sorApps ?? [];

  const rememberApp = (app: MinEAObject) => {
    // An app found only via the picker's server search may not be in the loaded
    // applications cache; add it so the System of Record chip can resolve its name.
    queryClient.setQueryData<ObjectListResponse>(
      ["objects", orgSlug, workspaceSlug, "application"],
      (old) =>
        old && !old.items.some((a) => a.id === app.id)
          ? { ...old, items: [...old.items, app], total: old.total + 1 }
          : old
    );
  };

  const toggleSor = (entityId: string, app: MinEAObject, nextSelected: boolean) => {
    rememberApp(app);
    const current = sorAppsFor(entityId);
    const next = nextSelected
      ? current.some((a) => a.id === app.id)
        ? current
        : [...current, { id: app.id, name: app.name }]
      : current.filter((a) => a.id !== app.id);
    handleSorSetChange(entityId, next, { closePicker: false });
  };

  const handleDeleteDomain = async () => {
    if (!deletingDomain || deleteBusy) return;
    setDeleteBusy(true);
    try {
      const token = await getToken();
      await objectsApi.delete(orgSlug, workspaceSlug, deletingDomain.id, token!);
      setDeletingDomain(null);
      refreshAll();
    } finally {
      setDeleteBusy(false);
    }
  };

  /** Optimistically drop entities from the Data model, delete them in parallel, restore any that failed. */
  const deleteEntities = (targets: MinEAObject[]) => {
    const real = targets.filter((t) => !isOptimisticId(t.id));
    if (real.length === 0) return;
    const listKey = dataObjectListKey(orgSlug, workspaceSlug);
    setDeleteError(null);
    removeEntitiesFromList(
      queryClient,
      listKey,
      real.map((t) => t.id)
    );
    if (selectedEntity && real.some((t) => t.id === selectedEntity.id)) setSelectedEntity(null);

    void (async () => {
      let token: string | null = null;
      try {
        token = await getToken();
      } catch {
        token = null;
      }
      const results = await Promise.allSettled(
        real.map((t) => objectsApi.delete(orgSlug, workspaceSlug, t.id, token!))
      );
      const failed = real.filter((_, i) => results[i].status === "rejected");
      if (failed.length > 0) {
        // Put back only the entities whose delete failed (keep their original order).
        insertEntitiesIntoList(queryClient, listKey, failed);
        const firstErr = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
        const reason = firstErr?.reason instanceof Error ? firstErr.reason.message : "Please try again";
        const message =
          failed.length === 1
            ? `Couldn't delete ${failed[0].name}: ${reason}`
            : `Couldn't delete ${failed.length} business objects (${failed.map((f) => f.name).join(", ")}): ${reason}`;
        setDeleteError(message);
        toast({ title: "Delete failed", description: message, variant: "destructive" });
      }
      if (failed.length < real.length) {
        void queryClient.invalidateQueries({ queryKey: ["relationships"], refetchType: "none" });
        void queryClient.invalidateQueries({ queryKey: ["data-domain"], refetchType: "none" });
      }
    })();
  };

  const isLoading = domainsLoading || entitiesLoading;
  const orgPlan = orgData?.plan ?? activeOrg?.plan;

  const unassignedEntities = entitiesByDomainKey.get(UNASSIGNED_KEY) ?? [];
  const allUnassignedEntities = allEntitiesByDomainKey.get(UNASSIGNED_KEY) ?? [];
  const showUnassignedBand =
    unassignedEntities.length > 0;

  const renderEntityCard = (entity: EnrichedEntity) => {
    const surface = entityCardSurface(entity, lens);
    const description = (entity.obj.description ?? "").trim();
    const showMore = description.length > 85 || description.includes("\n");
    return (
      <div
        key={entity.obj.id}
        data-testid={`data-entity-card-${entity.obj.id}`}
        onClick={() => {
          if (isOptimisticId(entity.obj.id)) return;
          setSelectedEntity({ id: entity.obj.id, initialTab: "details" });
        }}
        className={cn(
          "group cursor-pointer rounded-xl border p-3.5 transition-all flex flex-col justify-between gap-3 min-h-[112px]",
          surface.card
        )}
      >
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <h3 className={cn("text-[13.5px] font-semibold leading-snug", surface.title)}>
              {entity.obj.name}
            </h3>
            <div className="flex items-start gap-1 shrink-0">
            {entity.sensitivityTags.length > 0 && (
              <div className="flex flex-wrap justify-end gap-1 shrink-0">
                {entity.sensitivityTags.slice(0, 2).map((tag) => (
                  <span
                    key={tag}
                    className={cn(
                      "rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none",
                      sensitivityBadgeTone(tag)
                    )}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            {canDelete && !isOptimisticId(entity.obj.id) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDeletingEntity(entity.obj);
                }}
                title="Delete business object"
                aria-label={`Delete ${entity.obj.name}`}
                data-testid={`entity-delete-${entity.obj.id}`}
                className="-mr-1 -mt-0.5 rounded p-1 text-gray-400 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-500 focus:opacity-100 group-hover:opacity-100"
              >
                <Trash2 size={13} />
              </button>
            )}
            </div>
          </div>

          {description && (
            <div data-testid={`entity-description-${entity.obj.id}`}>
              <p className="line-clamp-2 text-xs leading-snug text-gray-500">{description}</p>
              {showMore && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isOptimisticId(entity.obj.id)) return;
                    setSelectedEntity({ id: entity.obj.id, initialTab: "details" });
                  }}
                  data-testid={`entity-description-more-${entity.obj.id}`}
                  className="mt-0.5 text-[11px] font-medium text-[#5b4ce6] hover:underline"
                >
                  More…
                </button>
              )}
            </div>
          )}

          <div>
            {entity.sorApps.length > 0 ? (
              canEdit ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openSorPicker(entity, e.currentTarget);
                  }}
                  title={
                    entity.sorApps.length > 1
                      ? "Systems of Record: " + entity.sorApps.map((a) => a.name).join(", ")
                      : "Change System of Record"
                  }
                  data-testid={"entity-sor-chip-" + entity.obj.id}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-black/5 bg-white/80 px-2 py-0.5 text-[11px] font-medium text-gray-700 hover:border-indigo-200 hover:bg-white"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                  <span className="truncate">{entity.sorApps[0].name}</span>
                  {entity.sorApps.length > 1 && (
                    <span
                      data-testid={"entity-sor-more-" + entity.obj.id}
                      className="shrink-0 rounded bg-amber-100 px-1 text-[10px] font-semibold leading-4 text-amber-800"
                    >
                      +{entity.sorApps.length - 1}
                    </span>
                  )}
                </button>
              ) : (
                <span
                  title={"Systems of Record: " + entity.sorApps.map((a) => a.name).join(", ")}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-black/5 bg-white/80 px-2 py-0.5 text-[11px] font-medium text-gray-700"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                  <span className="truncate">{entity.sorApps[0].name}</span>
                  {entity.sorApps.length > 1 && (
                    <span className="shrink-0 rounded bg-amber-100 px-1 text-[10px] font-semibold leading-4 text-amber-800">
                      +{entity.sorApps.length - 1}
                    </span>
                  )}
                </span>
              )
            ) : canEdit ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openSorPicker(entity, e.currentTarget);
                }}
                data-testid={"entity-add-sor-" + entity.obj.id}
                className="inline-flex items-center gap-1 rounded-md border border-dashed border-amber-400/90 bg-amber-50/70 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100/70"
              >
                + System of Record
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-amber-400/90 bg-amber-50/70 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                No System of Record
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1 border-t border-black/[0.04]">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            {lens === "sor" && entity.sorApps.length >= 2 ? (
              <span
                data-testid={"entity-multi-sor-" + entity.obj.id}
                className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-amber-800"
                title="Mastered in several systems: consolidation candidate"
              >
                {entity.sorApps.length} SoRs · Multiple SoRs
              </span>
            ) : (
              "Quality"
            )}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedEntity({ id: entity.obj.id, initialTab: "assessment" });
            }}
            data-testid={`entity-quality-pill-${entity.obj.id}`}
            title="Open Data quality assessment"
          >
            <DataQualityBadge rating={entity.quality} size="xs" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-white" data-testid="data-model-page">
      {/* Header */}
      <div className="border-b border-gray-100 px-8 pt-5 pb-4">
        <div className="text-xs text-gray-400 mb-1.5">
          Business <span className="mx-1">›</span>{" "}
          <span className="font-medium text-gray-600">Data model</span>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-stone-400">
              What the business knows
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 mt-0.5">
              Data model
            </h1>
            <p className="text-sm text-gray-500 mt-0.5">
              Logical data domains, business objects, sensitivity, and data quality across your organization.
            </p>
          </div>

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setShowAiModal(true)}
              data-testid="build-with-ai-btn"
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-semibold text-[#5b4ce6] hover:bg-indigo-100/80 transition-colors"
            >
              <Sparkles size={14} />
              Build with AI
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={() => setAddModal({ step: "domains", domainId: null })}
                data-testid="add-domain-btn"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#5b4ce6] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#4c3ed4] transition-colors"
              >
                <Plus size={14} />
                Add domains
              </button>
            )}
          </div>
        </div>

        {/* Slim warm-stone + owl-amber KPI strip */}
        <div
          className="relative mt-4 flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-xl border border-stone-200/90 bg-[#fafaf9] px-5 py-2.5 pl-6"
          data-testid="data-model-kpi-strip"
        >
          <div
            className="absolute inset-y-0 left-0 w-[4px]"
            style={{ background: "linear-gradient(180deg, #b45309 0%, #d97706 100%)" }}
          />
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-stone-600">
            <span>
              <strong className="text-sm font-bold text-gray-900">{kpi.domainCount}</strong> Domains
            </span>
            <span className="text-stone-300">|</span>
            <span>
              <strong className="text-sm font-bold text-gray-900">{kpi.totalEntities}</strong> Business objects
            </span>
            <span className="text-stone-300">|</span>
            <span>
              <strong className="text-sm font-bold text-gray-900">{kpi.sensitiveCount}</strong> Sensitive
            </span>
            <span className="text-stone-300">|</span>
            <span>
              <strong className="text-sm font-bold text-gray-900">{kpi.strongPct}%</strong> Strong quality
            </span>
            <span className="text-stone-300">|</span>
            <span>
              <strong className={cn("text-sm font-bold", kpi.unassignedCount > 0 ? "text-rose-700" : "text-gray-900")}>
                {kpi.unassignedCount}
              </strong>{" "}
              Unassigned
            </span>
          </div>

          {kpi.atRiskCount > 0 && (
            <button
              type="button"
              onClick={() => setFilter(filter === "at_risk" ? "all" : "at_risk")}
              className="text-xs font-semibold text-[#5b4ce6] hover:underline"
            >
              Review at-risk business objects →
            </button>
          )}
        </div>

        {/* Control bar: Colour by + View switcher + Filter chips + Legend */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-gray-500">Colour by</span>
            <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50/80 p-0.5">
              {(
                [
                  { id: "quality", label: "Quality" },
                  { id: "sensitivity", label: "Sensitivity" },
                  { id: "governance", label: "Governance" },
                  { id: "sor", label: "System of Record" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLens(item.id)}
                  data-testid={`lens-${item.id}`}
                  className={cn(
                    "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                    lens === item.id
                      ? "bg-white text-gray-900 shadow-xs ring-1 ring-gray-200/80"
                      : "text-gray-500 hover:text-gray-800"
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50/80 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("heatmap")}
              data-testid="view-heatmap"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors",
                viewMode === "heatmap"
                  ? "bg-white text-gray-900 shadow-xs ring-1 ring-gray-200/80"
                  : "text-gray-500 hover:text-gray-800"
              )}
            >
              <LayoutGrid size={13} />
              Heatmap
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              data-testid="view-table"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors",
                viewMode === "table"
                  ? "bg-white text-gray-900 shadow-xs ring-1 ring-gray-200/80"
                  : "text-gray-500 hover:text-gray-800"
              )}
            >
              <TableIcon size={13} />
              Table
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `All (${kpi.totalEntities})` },
                { id: "sensitive", label: `Sensitive only (${kpi.sensitiveCount})` },
                { id: "at_risk", label: `At risk (${kpi.atRiskCount})` },
                { id: "no_sor", label: `No System of Record (${kpi.noSorCount})` },
                { id: "multi_sor", label: `Multiple SoRs (${kpi.multiSorCount})` },
              ] as const
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                data-testid={`filter-${chip.id}`}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium transition-colors border",
                  filter === chip.id
                    ? "bg-[#1c2230] text-white border-[#1c2230]"
                    : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {lens === "sor" && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-500" data-testid="legend-sor">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs border border-emerald-300 bg-emerald-50" />
                Single SoR
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs border border-amber-300 bg-amber-50" />
                Multiple SoRs
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs border border-rose-300 bg-rose-50" />
                No SoR
              </span>
            </div>
          )}
          {lens === "quality" && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs border border-emerald-300 bg-emerald-50" />
                Strong
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs border border-amber-300 bg-amber-50" />
                Adequate
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs border border-rose-300 bg-rose-50" />
                At risk
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs border border-gray-300 bg-gray-100" />
                Not assessed
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-8 py-6">
        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-32 rounded-xl border border-gray-100 bg-gray-50 animate-pulse" />
            ))}
          </div>
        ) : domains.length === 0 && enrichedEntities.length === 0 ? (
          <div className="mx-auto max-w-lg rounded-2xl border border-dashed border-gray-200 bg-[#fafaf9] p-10 text-center">
            <h2 className="text-base font-semibold text-gray-900">Start your Data model</h2>
            <p className="mt-1.5 text-sm text-gray-500">
              Organize logical data domains, track sensitive business objects, and assess data quality across your organization.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowAiModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-[#5b4ce6] hover:bg-indigo-100"
              >
                <Sparkles size={14} />
                Build with AI
              </button>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => setAddModal({ step: "domains", domainId: null })}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#5b4ce6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4c3ed4]"
                >
                  <Plus size={14} />
                  Add from list
                </button>
              )}
            </div>
          </div>
        ) : viewMode === "table" ? (
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white" data-testid="data-model-table">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-[#fafaf9] text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="px-4 py-3">Business object</th>
                  <th className="px-4 py-3">Data domain</th>
                  <th className="px-4 py-3">Sensitivity</th>
                  <th className="px-4 py-3">System of Record</th>
                  <th className="px-4 py-3">Quality</th>
                  <th className="px-4 py-3 text-right">Gaps</th>
                  {canDelete && (
                    <th className="w-12 px-2 py-3">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredEntities.length === 0 ? (
                  <tr>
                    <td colSpan={canDelete ? 7 : 6} className="px-4 py-8 text-center text-sm text-gray-400">
                      No business objects match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredEntities.map((entity) => (
                    <tr
                      key={entity.obj.id}
                      onClick={() => {
                        if (isOptimisticId(entity.obj.id)) return;
                        setSelectedEntity({ id: entity.obj.id, initialTab: "details" });
                      }}
                      className="cursor-pointer hover:bg-gray-50/80 transition-colors"
                    >
                      <td className="px-4 py-3 font-medium text-gray-900">{entity.obj.name}</td>
                      <td className="px-4 py-3 text-gray-600">{entity.domainName}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {entity.sensitivityTags.length > 0 ? (
                            entity.sensitivityTags.map((tag) => (
                              <span
                                key={tag}
                                className={cn(
                                  "rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                                  sensitivityBadgeTone(tag)
                                )}
                              >
                                {tag}
                              </span>
                            ))
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-gray-700">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openSorPicker(entity, e.currentTarget);
                            }}
                            data-testid={`table-sor-${entity.obj.id}`}
                            title={entity.sorAppName ? "Change System of Record" : "Set System of Record"}
                            className={
                              entity.sorAppName
                                ? "rounded-md px-1.5 py-0.5 -mx-1.5 text-left hover:bg-indigo-50 hover:text-[#5b4ce6]"
                                : "rounded-md border border-dashed border-amber-400/90 bg-amber-50/70 px-2 py-0.5 text-xs font-medium text-amber-800 hover:bg-amber-100/70"
                            }
                          >
                            {entity.sorApps.length > 0 ? (
                              <span className="flex flex-wrap items-center gap-1">
                                {entity.sorApps.map((a) => (
                                  <span
                                    key={a.id}
                                    className="inline-flex items-center gap-1 rounded-md border border-indigo-100 bg-indigo-50/70 px-1.5 py-0.5 text-xs font-medium text-indigo-800"
                                  >
                                    {a.name}
                                    <span
                                      role="button"
                                      tabIndex={0}
                                      aria-label={"Remove " + a.name + " as System of Record"}
                                      data-testid={"table-sor-remove-" + entity.obj.id + "-" + a.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleSorSetChange(
                                          entity.obj.id,
                                          entity.sorApps.filter((x) => x.id !== a.id),
                                          { closePicker: false }
                                        );
                                      }}
                                      className="rounded text-indigo-400 hover:text-rose-600"
                                    >
                                      ×
                                    </span>
                                  </span>
                                ))}
                                <span className="text-xs font-medium text-[#5b4ce6]">+ Add</span>
                              </span>
                            ) : (
                              "+ System of Record"
                            )}
                          </button>
                        ) : entity.sorApps.length > 0 ? (
                          entity.sorApps.map((a) => a.name).join(", ")
                        ) : (
                          <span className="text-amber-700 text-xs">Not set</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <DataQualityBadge rating={entity.quality} size="xs" />
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-gray-500">
                        {entity.gapCount > 0 ? entity.gapCount : "—"}
                      </td>
                      {canDelete && (
                        <td className="px-2 py-3 text-right">
                          {!isOptimisticId(entity.obj.id) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeletingEntity(entity.obj);
                              }}
                              title="Delete business object"
                              aria-label={`Delete ${entity.obj.name}`}
                              data-testid={`table-delete-${entity.obj.id}`}
                              className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div
            className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white divide-y divide-stone-200/80"
            data-testid="data-model-heatmap"
          >
            {domains.map((domain) => {
              const visibleInDomain = entitiesByDomainKey.get(domain.id) ?? [];
              const allInDomain = allEntitiesByDomainKey.get(domain.id) ?? [];
              const rollup = domainQualityRollup(allInDomain.map((e) => e.obj));
              const props = (domain.properties ?? {}) as Record<string, unknown>;
              const ownerTeam =
                typeof props.owning_team === "string" && props.owning_team.trim()
                  ? props.owning_team.trim()
                  : null;
              const barColor =
                rollup.strongPct >= 70
                  ? "bg-emerald-600"
                  : rollup.strongPct >= 40
                    ? "bg-amber-500"
                    : "bg-rose-500";

              return (
                <div
                  key={domain.id}
                  data-testid={`domain-band-${domain.id}`}
                  className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)]"
                >
                  {/* Domain rail */}
                  <div className="relative flex flex-col justify-between gap-3 bg-[#fafaf9] p-4 pl-5 border-b lg:border-b-0 lg:border-r border-stone-200/80">
                    <div
                      className="absolute inset-y-0 left-0 w-[5px]"
                      style={{ background: "linear-gradient(180deg, #b45309 0%, #d97706 100%)" }}
                    />
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                          Data domain
                        </span>
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenMenuDomainId(openMenuDomainId === domain.id ? null : domain.id)
                            }
                            aria-label="Domain actions"
                            data-testid={`domain-menu-${domain.id}`}
                            className="rounded p-1 text-stone-400 hover:bg-stone-200/60 hover:text-stone-700"
                          >
                            <MoreVertical size={14} />
                          </button>
                          {openMenuDomainId === domain.id && (
                            <div className="absolute right-0 top-7 z-20 w-48 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuDomainId(null);
                                  setSelectedDomainId(domain.id);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-gray-700 hover:bg-gray-50"
                              >
                                Open details
                              </button>
                              {canCreate && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuDomainId(null);
                                    setAddModal({ step: "objects", domainId: domain.id });
                                  }}
                                  data-testid={"domain-menu-add-objects-" + domain.id}
                                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-gray-700 hover:bg-gray-50"
                                >
                                  <Plus size={12} />
                                  Add business objects
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuDomainId(null);
                                    setDeletingDomain(domain);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-rose-600 hover:bg-rose-50"
                                >
                                  <Trash2 size={12} />
                                  Delete domain
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedDomainId(domain.id)}
                        className="block text-left text-[15px] font-bold text-gray-900 hover:text-[#5b4ce6] transition-colors"
                      >
                        {domain.name}
                      </button>

                      <p className="text-xs text-stone-500">
                        {ownerTeam ? `Owner: ${ownerTeam} · ` : ""}
                        {allInDomain.length} {allInDomain.length === 1 ? "business object" : "business objects"}
                      </p>
                    </div>

                    <div className="space-y-2.5">
                      <div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-lg font-bold text-gray-900">{rollup.strongPct}%</span>
                          <span className="text-[11px] text-stone-500">strong quality</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                          <div
                            className={cn("h-full rounded-full transition-all", barColor)}
                            style={{ width: `${rollup.strongPct}%` }}
                          />
                        </div>
                      </div>

                      {canCreate && (
                        <button
                          type="button"
                          onClick={() => setAddModal({ step: "objects", domainId: domain.id })}
                          data-testid={`add-entity-btn-${domain.id}`}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                            "border-stone-300 bg-white text-stone-700 hover:border-[#5b4ce6] hover:text-[#5b4ce6]"
                          )}
                        >
                          <Plus size={12} />
                          Business object
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Entity Grid */}
                  <div className="p-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                      {visibleInDomain.map((entity) => renderEntityCard(entity))}
                    </div>
                    {visibleInDomain.length === 0 && (
                      <p className="py-4 text-xs text-gray-400">
                        {filter === "all"
                          ? "No business objects in this domain yet. Click + Business object to add one."
                          : "No business objects in this domain match the active filter."}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Unassigned band */}
            {showUnassignedBand && (
              <div
                data-testid="domain-band-unassigned"
                className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)]"
              >
                <div className="relative flex flex-col justify-between gap-3 bg-[#fafaf9] p-4 pl-5 border-b lg:border-b-0 lg:border-r border-stone-200/80">
                  <div className="absolute inset-y-0 left-0 w-[5px] bg-stone-400" />
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                      No domain
                    </span>
                    {canDelete && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setUnassignedMenuOpen((v) => !v)}
                          aria-label="Unassigned actions"
                          data-testid="domain-menu-unassigned"
                          className="-mt-1 rounded p-1 text-stone-400 hover:bg-stone-200/60 hover:text-stone-700"
                        >
                          <MoreVertical size={14} />
                        </button>
                        {unassignedMenuOpen && (
                          <div className="absolute right-0 top-7 z-20 w-60 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                            <button
                              type="button"
                              onClick={() => {
                                setUnassignedMenuOpen(false);
                                setConfirmDeleteUnassigned(true);
                              }}
                              disabled={allUnassignedEntities.length === 0}
                              data-testid="delete-all-unassigned"
                              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                            >
                              <Trash2 size={12} />
                              Delete all unassigned business objects ({allUnassignedEntities.length})
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    </div>
                    <div className="text-[15px] font-bold text-gray-900">Unassigned</div>
                    <p className="text-xs text-stone-500">
                      {unassignedEntities.length}{" "}
                      {unassignedEntities.length === 1 ? "business object" : "business objects"} · not in a domain
                    </p>
                  </div>
                  {canCreate && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setAddModal({ step: "objects", domainId: null })}
                        data-testid="add-entity-btn-unassigned"
                        className="inline-flex items-center gap-1 rounded-full border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:border-[#5b4ce6] hover:text-[#5b4ce6]"
                      >
                        <Plus size={12} />
                        Business object
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                    {unassignedEntities.map((entity) => renderEntityCard(entity))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <p className="mt-4 text-xs text-gray-400">
          Each block is a business object, coloured by the active lens. Click a business object to open its details or quality assessment, or use + Business object on any domain to add more.
        </p>
      </div>

      {sorError && (
        <div
          role="alert"
          data-testid="sor-save-error"
          className="fixed bottom-5 left-1/2 z-[96] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700 shadow-lg"
        >
          {sorError}
          <button type="button" onClick={() => setSorError(null)} className="text-rose-500 hover:text-rose-800" aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}

      {sorPicker && (
        <SystemOfRecordPicker
          entityName={sorPicker.entityName}
          applications={appsData?.items ?? []}
          currentAppId={sorPicker.currentAppId}
          anchor={sorPicker.anchor}
          multiple
          selectedIds={sorPicker.currentAppIds ?? (sorPicker.currentAppId ? [sorPicker.currentAppId] : [])}
          onToggle={(app, next) => toggleSor(sorPicker.entityId, app, next)}
          onPick={(app) => toggleSor(sorPicker.entityId, app, true)}
          onClear={() => handleSorSetChange(sorPicker.entityId, [])}
          onClose={() => setSorPicker(null)}
        />
      )}

      {/* Drawers & Modals */}
      {selectedEntity && (
        <EntityDetailPanel
          entityId={selectedEntity.id}
          initialTab={selectedEntity.initialTab}
          onClose={() => setSelectedEntity(null)}
          onUpdate={refreshAll}
        />
      )}

      {selectedDomainId && (
        <DomainDetailPanel
          domainId={selectedDomainId}
          onClose={() => setSelectedDomainId(null)}
          onUpdate={refreshAll}
        />
      )}

      {addModal && (
        <AddDataModelModal
          initialStep={addModal.step}
          initialDomainId={addModal.domainId}
          lockedDomainId={addModal.domainId}
          domains={domains.map((d) => ({ id: d.id, name: d.name }))}
          existingObjectNames={(entitiesData?.items ?? []).map((e) => e.name)}
          applications={appsData?.items ?? []}
          onClose={() => setAddModal(null)}
          onChanged={refreshAll}
        />
      )}

      {showAiModal && (
        <BuildDataModelWithAiModal
          orgPlan={orgPlan}
          existingDomains={domains.map((d) => ({ id: d.id, name: d.name }))}
          applications={appsData?.items ?? []}
          onClose={() => setShowAiModal(false)}
          onApplied={refreshAll}
        />
      )}

      {deletingEntity && (
        <ConfirmDeleteDialog
          title={`Delete ${deletingEntity.name}?`}
          message="Its links (System of Record, domain, related business objects) and quality assessment will be removed. This cannot be undone."
          onCancel={() => setDeletingEntity(null)}
          onConfirm={() => {
            deleteEntities([deletingEntity]);
            setDeletingEntity(null);
          }}
        />
      )}

      {confirmDeleteUnassigned && (
        <ConfirmDeleteDialog
          title={`Delete ${allUnassignedEntities.length} unassigned ${allUnassignedEntities.length === 1 ? "business object" : "business objects"}?`}
          message="Their links (System of Record, related business objects) and quality assessments will be removed. This cannot be undone."
          onCancel={() => setConfirmDeleteUnassigned(false)}
          onConfirm={() => {
            deleteEntities(allUnassignedEntities.map((e) => e.obj));
            setConfirmDeleteUnassigned(false);
          }}
        />
      )}

      {deleteError && (
        <div
          role="alert"
          data-testid="entity-delete-error"
          className="fixed bottom-6 left-1/2 z-[120] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700 shadow-lg"
        >
          <span>{deleteError}</span>
          <button type="button" onClick={() => setDeleteError(null)} className="text-rose-500 hover:text-rose-800" aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}

      {deletingDomain && (
        <ConfirmDeleteDialog
          title={`Delete ${deletingDomain.name}?`}
          message="Business objects assigned to this domain will move to Unassigned. This cannot be undone."
          isPending={deleteBusy}
          onCancel={() => setDeletingDomain(null)}
          onConfirm={() => void handleDeleteDomain()}
        />
      )}
    </div>
  );
}
