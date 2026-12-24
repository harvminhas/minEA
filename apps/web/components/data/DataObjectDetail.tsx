"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTenancy } from "@/lib/tenancy";
import { dataApi, objectsApi, relationshipsApi } from "@/lib/api-client";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { AssignDataLinkDialog } from "@/components/data/AssignDataLinkDialog";
import { DataFormFooter, DataSelect } from "@/components/data/DataDetailShell";
import { SensitivityTagPicker } from "@/components/data/SensitivityTagPicker";
import { type AssignTarget } from "@/components/data/DataLinksPanel";
import { OperationalLinkList } from "@/components/data/OperationalLinkList";
import {
  DataObjectRelationshipsTab,
  DATA_OBJECT_ACCENT,
} from "@/components/data/DataObjectRelationshipsTab";
import { EntityHistoryPanel } from "@/components/shared/EntityHistory";
import { ObjectDrawerTabs, type ObjectDrawerTabId } from "@/components/risk/ObjectDrawerTabs";
import { ObjectTechDebtTab } from "@/components/risk/ObjectTechDebtTab";
import { RelationshipForm } from "@/components/objects/RelationshipForm";
import { SystemDiagramModal, type NodeLayout } from "@/components/application/SystemDiagram";
import {
  DetailPanel,
  DetailPanelCloseButton,
  DetailSection,
} from "@/components/ui/DetailPanel";
import { ConfirmDeleteDialog } from "@/components/ui/ConfirmDeleteDialog";
import { dataObjectListKey, removeEntitiesFromList } from "@/lib/data-model-cache";
import { SystemOfRecordPicker, type PickerAnchor } from "@/components/data/SystemOfRecordPicker";
import { detailSorIds, entitySorApps, type SorApp } from "@/lib/entity-sor";
import { toast } from "@/hooks/use-toast";

import { excludeTechDebtRelationships } from "@/lib/relationship-display";
import { useObjectTechDebtSummary } from "@/lib/use-object-tech-debt";
import {
  entityStoreAssignSection,
  entityStoreLinks,
  initials,
} from "@/lib/data-utils";
import { DataDomainSelect, DomainAssignmentLabel } from "@/components/data/DataDomainSelect";
import {
  normalizeDomainFormValue,
  UNASSIGNED_DOMAIN_LABEL,
} from "@/lib/data-domain-assignment";
import { useDataDomainOptions } from "@/lib/use-data-domains";
import { useApplicationOptions } from "@/lib/use-application-options";
import { usePermissions } from "@/lib/use-permissions";
import type {
  DataObjectDetail as DataObjectDetailRecord,
  DataObjectProperties,
  MinEAObject,
  ObjectListResponse,
  Relationship,
} from "@minea/types";
import {
  DataQualityAssessmentFields,
  DataQualityBadge,
  type DataQualityPatch,
} from "@/components/data/DataQualityAssessmentFields";
import {
  effectiveDataQuality,
  parseEntitySensitivityTags,
  readDataQualityAssessment,
  serializeEntitySensitivityTags,
} from "@/lib/data-quality-assessment";

/**
 * Build an immediate DataObjectDetail placeholder from the data the Data model page already
 * cached (data_object list + domains + applications + data-model relationships), so the drawer
 * renders instantly while GET /data/entities/{id} refreshes full details in the background.
 */
export function buildCachedEntityDetail(
  obj: MinEAObject,
  domains: MinEAObject[],
  apps: MinEAObject[],
  rels: Relationship[]
): DataObjectDetailRecord {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  const domainById = new Map(domains.map((d) => [d.id, d]));
  const appById = new Map(apps.map((a) => [a.id, a]));

  let relDomainId: string | null = null;
  for (const rel of rels) {
    if (
      rel.type === "belongs_to" &&
      rel.from_object_id === obj.id &&
      rel.from_type === "data_object" &&
      rel.to_type === "data_domain" &&
      domainById.has(rel.to_object_id)
    ) {
      relDomainId = rel.to_object_id;
    }
  }

  const rawDomainId = typeof props.data_domain_id === "string" ? props.data_domain_id : "";
  const domainId = (rawDomainId && domainById.has(rawDomainId) ? rawDomainId : null) ?? relDomainId;
  const cachedSorApps = entitySorApps(obj, appById, rels);
  const sorId = cachedSorApps[0]?.id ?? null;

  return {
    id: obj.id,
    workspace_id: obj.workspace_id,
    org_id: obj.org_id,
    name: obj.name,
    description: obj.description ?? null,
    classification: typeof props.classification === "string" ? props.classification : null,
    sensitivity:
      typeof props.sensitivity === "string"
        ? props.sensitivity
        : Array.isArray(props.sensitivity)
          ? props.sensitivity.filter((t): t is string => typeof t === "string").join(", ")
          : null,
    data_domain_id: domainId,
    data_domain_name: domainId ? domainById.get(domainId)?.name ?? null : null,
    owner_system_id: sorId,
    owner_system_name: sorId ? appById.get(sorId)?.name ?? null : null,
    owner_system_ids: cachedSorApps.map((a) => a.id),
    owner_system_names: cachedSorApps.map((a) => a.name),
    related_entities: [],
    links: [],
    inferred_capabilities: [],
    inferred_processes: [],
    created_at: obj.created_at,
    updated_at: obj.updated_at,
  };
}

interface Props {
  entityId: string;
  initialTab?: ObjectDrawerTabId;
  onClose: () => void;
  onUpdate: () => void;
}

function assignDialogProps(
  assignTarget: AssignTarget,
  entity: {
    links: Array<{ link_kind: string; entity_kind: string; entity_id: string; role_tag?: string | null }>;
    related_entities: Array<{ entity_id: string; role_tag?: string | null }>;
  }
) {
  const matchingLinks =
    assignTarget.linkKind === "related"
      ? entity.related_entities
      : entity.links.filter(
          (link) =>
            link.link_kind === assignTarget.linkKind && link.entity_kind === assignTarget.entityKind
        );

  return {
    existingEntityIds: matchingLinks.map((link) => link.entity_id),
    assignedRoleByEntityId: Object.fromEntries(
      matchingLinks.map((link) => [link.entity_id, link.role_tag ?? undefined])
    ),
  };
}

export function DataObjectDetail({ entityId, initialTab = "details", onClose, onUpdate }: Props) {
  const { getToken, user } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const queryClient = useQueryClient();
  const { canEdit, canDelete } = usePermissions();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const enabled = useAuthQueryEnabled(entityId);

  const [activeTab, setActiveTab] = useState<ObjectDrawerTabId>(initialTab);
  const [dqSavedLabel, setDqSavedLabel] = useState<string | null>(null);
  const [classification, setClassification] = useState("core");
  const [sensitivity, setSensitivity] = useState("");
  const [description, setDescription] = useState("");
  const [domainId, setDomainId] = useState("");
  const [ownerSystems, setOwnerSystems] = useState<SorApp[]>([]);
  const [sorPickerAnchor, setSorPickerAnchor] = useState<PickerAnchor | null>(null);
  const [extraSorApps, setExtraSorApps] = useState<MinEAObject[]>([]);
  const [assignTarget, setAssignTarget] = useState<AssignTarget | null>(null);
  const [showAddRelated, setShowAddRelated] = useState(false);
  const [showRelForm, setShowRelForm] = useState(false);
  const [showChart, setShowChart] = useState(false);
  const [liveObject, setLiveObject] = useState<MinEAObject | null>(null);
  const liveObjectRef = useRef<MinEAObject | null>(null);
  const { options: domainOptions, isLoading: domainsLoading } = useDataDomainOptions();
  const { options: applicationOptions, isLoading: applicationsLoading } = useApplicationOptions();
  const { data: techDebtSummary, isLoading: techDebtLoading } = useObjectTechDebtSummary(entityId);

  const cachedListObject = (): MinEAObject | undefined =>
    queryClient
      .getQueryData<ObjectListResponse>(["objects", orgSlug, workspaceSlug, "data_object"])
      ?.items.find((item) => item.id === entityId);

  const { data: entity, isPlaceholderData: entityIsPlaceholder } = useQuery({
    queryKey: ["data-entity", orgSlug, workspaceSlug, entityId],
    queryFn: async () => {
      const token = await getToken();
      return dataApi.getEntity(orgSlug, workspaceSlug, entityId, token!);
    },
    enabled,
    // Render instantly from the cached Data model lists; the real detail refreshes in the background.
    placeholderData: () => {
      const obj = cachedListObject();
      if (!obj) return undefined;
      const domains =
        queryClient.getQueryData<ObjectListResponse>(["objects", orgSlug, workspaceSlug, "data_domain"])?.items ?? [];
      const apps =
        queryClient.getQueryData<ObjectListResponse>(["objects", orgSlug, workspaceSlug, "application"])?.items ?? [];
      const rels =
        queryClient.getQueryData<Relationship[]>(["relationships", orgSlug, workspaceSlug, "data-model"]) ?? [];
      return buildCachedEntityDetail(obj, domains, apps, rels);
    },
  });

  const { data: centerObject } = useQuery({
    queryKey: ["object", orgSlug, workspaceSlug, entityId],
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.get(orgSlug, workspaceSlug, entityId, token!);
    },
    enabled,
    // Seed from the cached data_object list so objectsApi.get never blocks rendering.
    initialData: () => cachedListObject(),
    // Mark the seeded value stale so the full object is still refreshed in the background.
    initialDataUpdatedAt: 0,
  });

  const { data: outRels, isFetching: outRelsFetching } = useQuery({
    queryKey: ["relationships", "from", entityId],
    // Only needed by the Relationships tab (same pattern as History).
    enabled: !!centerObject && activeTab === "relationships",
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, { from_object_id: entityId }, token!);
    },
    staleTime: 0,
  });

  const { data: inRels, isFetching: inRelsFetching } = useQuery({
    queryKey: ["relationships", "to", entityId],
    enabled: !!centerObject && activeTab === "relationships",
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, { to_object_id: entityId }, token!);
    },
    staleTime: 0,
  });

  const diagramRefreshing = outRelsFetching || inRelsFetching;
  const drawerRels = excludeTechDebtRelationships([...(outRels ?? []), ...(inRels ?? [])]);

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ["object-history", orgSlug, workspaceSlug, entityId],
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.history(orgSlug, workspaceSlug, entityId, token!);
    },
    enabled: activeTab === "history",
  });

  useEffect(() => {
    if (!centerObject) return;
    setLiveObject(centerObject);
    liveObjectRef.current = centerObject;
  }, [centerObject]);

  const deleteRelMutation = useMutation({
    mutationFn: async (id: string) => {
      const token = await getToken();
      return relationshipsApi.delete(orgSlug, workspaceSlug, id, token!);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["relationships"] });
      refreshEntity();
    },
  });

  const handleLayoutSave = useCallback(
    async (layout: NodeLayout) => {
      const token = await getToken();
      if (!token) return;

      const current = liveObjectRef.current ?? centerObject;
      if (!current) return;
      const currentProps = (current.properties ?? {}) as DataObjectProperties;

      const updated = await objectsApi.update(
        orgSlug,
        workspaceSlug,
        entityId,
        {
          properties: { ...currentProps, node_layout: layout } as Record<string, unknown>,
        },
        token
      );

      const withLayout = {
        ...updated,
        properties: { ...currentProps, node_layout: layout },
      };

      queryClient.setQueryData<MinEAObject>(["object", orgSlug, workspaceSlug, entityId], withLayout);
      setLiveObject(withLayout);
      liveObjectRef.current = withLayout;
    },
    [getToken, orgSlug, workspaceSlug, entityId, queryClient, centerObject]
  );

  const handleResetLayout = useCallback(() => {
    void handleLayoutSave({});
  }, [handleLayoutSave]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return dataApi.updateEntity(orgSlug, workspaceSlug, entityId, {
        classification,
        // "" (not null) so clearing every tag is persisted: the API ignores null sensitivity.
        sensitivity,
        description: description || null,
        data_domain_id: domainId || null,
        owner_system_ids: ownerSystems.map((a) => a.id),
      }, token!);
    },
    onMutate: () => {
      // Show the new sensitivity on the Data model card right away.
      const listKey = dataObjectListKey(orgSlug, workspaceSlug);
      queryClient.setQueryData<ObjectListResponse>(listKey, (old) => {
        if (!old) return old;
        return {
          ...old,
          items: old.items.map((o) => {
            if (o.id !== entityId) return o;
            const props = { ...((o.properties ?? {}) as Record<string, unknown>) };
            if (sensitivity) props.sensitivity = sensitivity;
            else delete props.sensitivity;
            return { ...o, properties: props };
          }),
        };
      });
      queryClient.setQueryData<DataObjectDetailRecord>(
        ["data-entity", orgSlug, workspaceSlug, entityId],
        (old) => (old ? { ...old, sensitivity: sensitivity || null } : old)
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["data-entity", orgSlug, workspaceSlug, entityId] });
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "data_domain"] });
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "data_object"] });
      queryClient.invalidateQueries({ queryKey: ["object", orgSlug, workspaceSlug, entityId] });
      queryClient.invalidateQueries({ queryKey: ["relationships"] });
      queryClient.invalidateQueries({ queryKey: ["object-history", orgSlug, workspaceSlug, entityId] });
      onUpdate();
      onClose();
    },
  });

  // Don't let the background detail refresh overwrite fields the user already started editing.
  const formEditedRef = useRef(false);
  const editedEntityIdRef = useRef(entityId);
  if (editedEntityIdRef.current !== entityId) {
    editedEntityIdRef.current = entityId;
    formEditedRef.current = false;
  }
  const markFormEdited = () => {
    formEditedRef.current = true;
  };

  useEffect(() => {
    if (!entity) return;
    if (formEditedRef.current) return;
    setClassification(entity.classification ?? "core");
    setSensitivity(serializeEntitySensitivityTags(parseEntitySensitivityTags({ sensitivity: entity.sensitivity })));
    setDescription(entity.description ?? "");
    setDomainId(normalizeDomainFormValue(entity.data_domain_id, entity.data_domain_name));
    const ids = detailSorIds(entity);
    const names = entity.owner_system_names ?? [];
    setOwnerSystems(
      ids.map((id, i) => ({
        id,
        name:
          (Array.isArray(entity.owner_system_ids) ? names[i] : entity.owner_system_name) ||
          applicationOptions.find((o) => o.value === id)?.label ||
          "Selected application",
      }))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity]);

  const dqMutation = useMutation({
    mutationFn: async (patch: DataQualityPatch) => {
      const token = await getToken();
      const baseProps = ((liveObjectRef.current ?? centerObject)?.properties ?? {}) as Record<string, unknown>;
      const nextProps: Record<string, unknown> = { ...baseProps };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === "") {
          delete nextProps[k];
        } else {
          nextProps[k] = v;
        }
      }
      return objectsApi.update(orgSlug, workspaceSlug, entityId, { properties: nextProps }, token!);
    },
    onMutate: (patch) => {
      setDqSavedLabel(null);
      const current = liveObjectRef.current ?? centerObject;
      if (!current) return;
      const nextProps: Record<string, unknown> = { ...(current.properties ?? {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === "") {
          delete nextProps[k];
        } else {
          nextProps[k] = v;
        }
      }
      const optimistic = { ...current, properties: nextProps } as MinEAObject;
      liveObjectRef.current = optimistic;
      setLiveObject(optimistic);
    },
    onSuccess: (updated) => {
      liveObjectRef.current = updated;
      setLiveObject(updated);
      setDqSavedLabel("Saved");
      queryClient.invalidateQueries({ queryKey: ["object", orgSlug, workspaceSlug, entityId] });
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "data_object"] });
      queryClient.invalidateQueries({ queryKey: ["data-entity", orgSlug, workspaceSlug, entityId] });
      onUpdate();
    },
  });

  const handleDeleteEntity = () => {
    if (deleteBusy || !entity) return;
    const name = entity.name;
    setDeleteBusy(true);
    const listKey = dataObjectListKey(orgSlug, workspaceSlug);
    const snapshot = queryClient.getQueryData<ObjectListResponse>(listKey);
    // Remove the entity from the Data model immediately, then delete on the server.
    removeEntitiesFromList(queryClient, listKey, [entityId]);
    setConfirmDelete(false);
    onClose();
    void (async () => {
      try {
        const token = await getToken();
        await objectsApi.delete(orgSlug, workspaceSlug, entityId, token!);
        void queryClient.invalidateQueries({ queryKey: ["relationships"], refetchType: "none" });
        void queryClient.invalidateQueries({ queryKey: ["data-domain"], refetchType: "none" });
      } catch (err) {
        if (snapshot) queryClient.setQueryData<ObjectListResponse>(listKey, snapshot);
        const reason = err instanceof Error ? err.message : "Please try again";
        toast({
          title: "Business object not deleted",
          description: `Couldn't delete ${name}: ${reason}`,
          variant: "destructive",
        });
      } finally {
        setDeleteBusy(false);
      }
    })();
  };

  const refreshEntity = () => {
    queryClient.invalidateQueries({ queryKey: ["data-entity", orgSlug, workspaceSlug, entityId] });
    queryClient.invalidateQueries({ queryKey: ["object", orgSlug, workspaceSlug, entityId] });
    queryClient.invalidateQueries({ queryKey: ["relationships"] });
    onUpdate();
  };

  const addLink = async (target: AssignTarget, selectedId: string, roleTag?: string) => {
    const token = await getToken();
    await dataApi.addEntityLink(orgSlug, workspaceSlug, entityId, {
      entity_kind: target.entityKind,
      entity_id: selectedId,
      link_kind: target.linkKind,
      role_tag: roleTag,
    }, token!);
    refreshEntity();
  };

  const selectedDomainName = domainId
    ? domainOptions.find((option) => option.value === domainId)?.label ??
      entity?.data_domain_name ??
      UNASSIGNED_DOMAIN_LABEL
    : UNASSIGNED_DOMAIN_LABEL;

  const relationshipCount = drawerRels.length;

  if (!entity || !centerObject) {
    return (
      <DetailPanel
        onClose={onClose}
        header={
          <div className="flex items-center justify-between p-6 border-b border-gray-100">
            <div className="h-10 w-24 bg-gray-100 rounded animate-pulse" />
            <DetailPanelCloseButton onClose={onClose} />
          </div>
        }
      >
        <p className="text-sm text-gray-400">Loading…</p>
      </DetailPanel>
    );
  }

  const storeLinks = entityStoreLinks(entity.links);
  const storeAssignSection = entityStoreAssignSection(entity.links);

  return (
    <>
      <DetailPanel
        onClose={onClose}
        header={
          <div className="border-b border-gray-100">
            <div className="flex items-start justify-between px-6 pt-6 pb-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-10 w-10 rounded-lg flex items-center justify-center text-white font-bold text-sm flex-shrink-0 bg-violet-600">
                  {initials(entity.name)}
                </div>
                <div className="min-w-0">
                  <h2 className="font-semibold text-gray-900 truncate">{entity.name}</h2>
                  <p className="text-sm text-gray-400 truncate">
                    Business object · <DomainAssignmentLabel name={selectedDomainName} />
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <DataQualityBadge
                  rating={effectiveDataQuality(
                    readDataQualityAssessment((liveObject ?? centerObject).properties as Record<string, unknown> | undefined)
                  )}
                  size="xs"
                />
                <span className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold bg-violet-100 text-violet-700 capitalize">
                  {classification}
                </span>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500 transition-colors"
                    title="Delete"
                    aria-label="Delete business object"
                    data-testid="delete-data-entity"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <DetailPanelCloseButton onClose={onClose} />
              </div>
            </div>
            <ObjectDrawerTabs
              activeTab={activeTab}
              onTabChange={setActiveTab}
              showAssessment
              assessmentTabLabel="Quality assessment"
              showRelationships
              relationshipCount={relationshipCount}
              openDebtCount={techDebtSummary?.open_count ?? 0}
              className="mt-2"
            />
          </div>
        }
        footer={
          activeTab === "details" ? (
            <DataFormFooter
              onSave={() => saveMutation.mutate()}
              saving={saveMutation.isPending}
              disabled={!canEdit}
              label="Save and close"
            />
          ) : (
            <div className="border-t border-gray-100 px-6 py-3">
              <p className="text-xs text-gray-400">
                Updated {new Date(entity.updated_at).toLocaleDateString()}
              </p>
            </div>
          )
        }
      >
        {activeTab === "details" && (
          <>
            <DetailSection
              title="Data domain"
              hint="Optional governance metadata. Many business objects can share one domain when assigned."
            >
              <DataDomainSelect
                value={domainId}
                onChange={(v) => {
                  markFormEdited();
                  setDomainId(v);
                }}
                options={domainOptions}
                loading={domainsLoading}
                disabled={!canEdit}
              />
            </DetailSection>

            <DetailSection
              title="System of Record"
              hint="A business object can be mastered in more than one system. Several Systems of Record flag a consolidation candidate."
            >
              {applicationsLoading ? (
                <p className="text-sm text-gray-400">Loading systems…</p>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5" data-testid="detail-sor-chips">
                  {ownerSystems.map((a) => (
                    <span
                      key={a.id}
                      data-testid={"detail-sor-chip-" + a.id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-indigo-100 bg-indigo-50/70 px-2 py-1 text-xs font-medium text-indigo-800"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                      {a.name}
                      {canEdit && (
                        <button
                          type="button"
                          aria-label={"Remove " + a.name + " as System of Record"}
                          data-testid={"detail-sor-remove-" + a.id}
                          onClick={() => {
                            markFormEdited();
                            setOwnerSystems((prev) => prev.filter((x) => x.id !== a.id));
                          }}
                          className="rounded text-indigo-400 hover:text-rose-600"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                  {canEdit && (
                    <button
                      type="button"
                      data-testid="detail-sor-add"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setSorPickerAnchor((prev) =>
                          prev ? null : { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
                        );
                      }}
                      className={
                        ownerSystems.length > 0
                          ? "inline-flex items-center gap-1 rounded-md border border-dashed border-indigo-300 px-2 py-1 text-xs font-medium text-[#5b4ce6] hover:bg-indigo-50"
                          : "inline-flex items-center gap-1 rounded-md border border-dashed border-amber-400/90 bg-amber-50/70 px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100/70"
                      }
                    >
                      {ownerSystems.length > 0 ? "+ Add" : "+ System of Record"}
                    </button>
                  )}
                  {ownerSystems.length === 0 && !canEdit && (
                    <span className="text-sm text-gray-400">None</span>
                  )}
                </div>
              )}
              {sorPickerAnchor && (
                <SystemOfRecordPicker
                  entityName={entity.name}
                  applications={[
                    ...applicationOptions.map(
                      (o) => ({ id: o.value, name: o.label, type: "application" }) as unknown as MinEAObject
                    ),
                    ...extraSorApps.filter((a) => !applicationOptions.some((o) => o.value === a.id)),
                  ]}
                  currentAppId={null}
                  multiple
                  selectedIds={ownerSystems.map((a) => a.id)}
                  anchor={sorPickerAnchor}
                  zIndexClass="z-[230]"
                  onToggle={(app, next) => {
                    markFormEdited();
                    setExtraSorApps((prev) => (prev.some((a) => a.id === app.id) ? prev : [...prev, app]));
                    setOwnerSystems((prev) =>
                      next
                        ? prev.some((a) => a.id === app.id)
                          ? prev
                          : [...prev, { id: app.id, name: app.name }]
                        : prev.filter((a) => a.id !== app.id)
                    );
                  }}
                  onPick={() => undefined}
                  onClear={() => {
                    markFormEdited();
                    setOwnerSystems([]);
                  }}
                  onClose={() => setSorPickerAnchor(null)}
                />
              )}
            </DetailSection>

            <DetailSection
              title="Data stores"
              hint={storeAssignSection.footnote}
              action={
                canEdit ? (
                  <button
                    type="button"
                    onClick={() => setAssignTarget(storeAssignSection)}
                    className="rounded-md border border-gray-200 px-2.5 py-0.5 text-xs text-gray-500 hover:bg-gray-50"
                  >
                    + Assign
                  </button>
                ) : undefined
              }
            >
              <OperationalLinkList
                links={storeLinks}
                basePath={basePath}
                emptyLabel="No data stores assigned"
              />
            </DetailSection>

            <DetailSection title="Classification">
              <DataSelect
                value={classification}
                onChange={(v) => {
                  markFormEdited();
                  setClassification(v);
                }}
                options={[
                  { value: "core", label: "Core" },
                  { value: "reference", label: "Reference" },
                  { value: "master", label: "Master" },
                ]}
              />
            </DetailSection>

            <DetailSection title="Sensitivity" hint="Select all that apply.">
              <SensitivityTagPicker
                value={sensitivity}
                disabled={!canEdit}
                onChange={(v) => {
                  markFormEdited();
                  setSensitivity(v);
                }}
              />
            </DetailSection>

            <DetailSection title="Description">
              <textarea
                value={description}
                onChange={(e) => {
                  markFormEdited();
                  setDescription(e.target.value);
                }}
                rows={4}
                disabled={!canEdit}
                className="w-full rounded-md border border-gray-200 px-3 py-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:bg-gray-50"
              />
            </DetailSection>

            <DetailSection
              title="Related business objects"
              action={
                canEdit ? (
                  <button
                    type="button"
                    onClick={() => setShowAddRelated(true)}
                    className="rounded-md border border-gray-200 px-2.5 py-0.5 text-xs text-gray-500 hover:bg-gray-50"
                  >
                    + Add
                  </button>
                ) : undefined
              }
            >
              {entity.related_entities.length === 0 ? (
                <p className="text-sm text-gray-400">No related business objects</p>
              ) : (
                <ul className="space-y-0">
                  {entity.related_entities.map((rel) => (
                    <li
                      key={rel.id}
                      className="flex items-center gap-2.5 py-2.5 border-b border-gray-100 last:border-b-0"
                    >
                      <span className="h-6 w-6 rounded flex items-center justify-center text-[10px] font-bold text-violet-700 bg-violet-50">
                        {initials(rel.entity_name)}
                      </span>
                      <span className="text-sm text-gray-800 flex-1">{rel.entity_name}</span>
                      {rel.role_tag && (
                        <span className="text-xs text-gray-400">{rel.role_tag}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </DetailSection>
          </>
        )}

        {activeTab === "assessment" && (
          <DataQualityAssessmentFields
            assessment={readDataQualityAssessment(
              (liveObject ?? centerObject).properties as Record<string, unknown> | undefined
            )}
            domainName={selectedDomainName}
            canEdit={canEdit}
            saving={dqMutation.isPending}
            savedLabel={dqSavedLabel}
            addedBy={user?.displayName ?? user?.email ?? null}
            onChange={(patch) => dqMutation.mutate(patch)}
          />
        )}

        {activeTab === "relationships" && (
          <DataObjectRelationshipsTab
            centerObject={liveObject ?? centerObject}
            relationships={drawerRels}
            diagramRefreshing={diagramRefreshing}
            onExpandDiagram={() => setShowChart(true)}
            onAddRepositoryRel={canEdit ? () => setShowRelForm(true) : undefined}
            onRemoveRepositoryRel={canEdit ? (id) => deleteRelMutation.mutate(id) : undefined}
            isRemovingRepositoryRel={deleteRelMutation.isPending}
          />
        )}

        {activeTab === "tech_debt" && (
          <ObjectTechDebtTab
            objectId={entityId}
            objectName={entity.name}
            objectKind="data_object"
            summary={techDebtSummary}
            isLoading={techDebtLoading}
            onRefresh={refreshEntity}
          />
        )}

        {activeTab === "history" && (
          <EntityHistoryPanel
            entries={historyData?.entries ?? []}
            isLoading={historyLoading}
          />
        )}
      </DetailPanel>

      {canDelete && confirmDelete && (
        <ConfirmDeleteDialog
          title={`Delete ${entity.name}?`}
          message="Its links (System of Record, domain, related business objects) and quality assessment will be removed. This cannot be undone."
          onConfirm={handleDeleteEntity}
          onCancel={() => setConfirmDelete(false)}
          isPending={deleteBusy}
        />
      )}

      {assignTarget && (
        <AssignDataLinkDialog
          section={assignTarget}
          {...assignDialogProps(assignTarget, entity)}
          onClose={() => {
            setAssignTarget(null);
            setShowAddRelated(false);
          }}
          onAssign={(id, roleTag) =>
            addLink(
              showAddRelated
                ? {
                    ...assignTarget,
                    entityKind: "data_object",
                    linkKind: "related",
                    roleTags: ["many:1", "1:many"],
                  }
                : assignTarget,
              id,
              roleTag
            )
          }
        />
      )}

      {showAddRelated && !assignTarget && (
        <AssignDataLinkDialog
          section={{
            key: "related",
            title: "Related business object",
            subtitle: "",
            entityKind: "data_object",
            linkKind: "related",
            items: [],
            actionLabel: "+ Add",
            roleTags: ["many:1", "1:many"],
          }}
          existingEntityIds={entity.related_entities.map((l) => l.entity_id)}
          assignedRoleByEntityId={Object.fromEntries(
            entity.related_entities.map((link) => [link.entity_id, link.role_tag ?? undefined])
          )}
          onClose={() => setShowAddRelated(false)}
          onAssign={(id, roleTag) => {
            void addLink(
              {
                key: "related",
                title: "Related business object",
                subtitle: "",
                entityKind: "data_object",
                linkKind: "related",
                items: [],
              },
              id,
              roleTag
            );
            setShowAddRelated(false);
          }}
        />
      )}

      {showRelForm && (
        <RelationshipForm
          fromObject={liveObject ?? centerObject}
          onClose={() => setShowRelForm(false)}
          onSuccess={() => {
            setShowRelForm(false);
            refreshEntity();
          }}
        />
      )}

      {showChart && (
        <SystemDiagramModal
          system={liveObject ?? centerObject}
          relationships={drawerRels}
          accentColor={DATA_OBJECT_ACCENT}
          heading="Business object relationships"
          footerHint="Drag nodes to rearrange — positions save automatically. Use Add connection to link systems, data domains, and other architecture objects."
          onClose={() => setShowChart(false)}
          onLayoutSave={handleLayoutSave}
          onResetLayout={handleResetLayout}
          onAddConnection={() => {
            setShowChart(false);
            setShowRelForm(true);
          }}
        />
      )}
    </>
  );
}
