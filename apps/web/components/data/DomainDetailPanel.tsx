"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Flag, Plus, Trash2 } from "lucide-react";
import { ConfirmDeleteDialog } from "@/components/ui/ConfirmDeleteDialog";
import { useAuth } from "@/lib/auth-context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTenancy } from "@/lib/tenancy";
import { dataApi, objectsApi, relationshipsApi } from "@/lib/api-client";
import {
  addEntitiesToDomainRollup,
  dataObjectListKey,
  entityDetailToObject,
  insertEntitiesIntoList,
  makeOptimisticEntity,
  removeDomainRollupEntities,
  removeEntitiesFromList,
  replaceDomainRollupEntity,
  replaceEntityInList,
} from "@/lib/data-model-cache";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { DataFormFooter, DataSelect } from "@/components/data/DataDetailShell";
import { DataGovernanceGapBanner } from "@/components/data/DataGovernanceGapBanner";
import {
  DataRepositoryRelationshipsTab,
  DATA_DOMAIN_ACCENT,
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
import { excludeTechDebtRelationships } from "@/lib/relationship-display";
import { useObjectTechDebtSummary } from "@/lib/use-object-tech-debt";
import { usePermissions } from "@/lib/use-permissions";
import {
  countUnassignedEntities,
  countUnassignedStores,
} from "@/lib/data-domain-assignment";
import type { MinEAObject } from "@minea/types";
import { OwnerPicker, usePeopleTeams, type OwnerPick } from "@/components/people/OwnerPicker";
import { parseEntityInputList } from "@/lib/data-quality-assessment";

interface Props {
  domainId: string;
  onClose: () => void;
  onUpdate: () => void;
}

function RollupList({
  items,
  emptyLabel,
}: {
  items: { id: string; name: string }[];
  emptyLabel: string;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-gray-400">{emptyLabel}</p>;
  }

  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li
          key={item.id}
          className="flex items-center gap-2 rounded-lg border border-gray-200/80 bg-white px-3 py-2.5 text-sm text-gray-800"
        >
          <span className="font-medium">{item.name}</span>
        </li>
      ))}
    </ul>
  );
}

/** " N entities and M data stores will become Unassigned." (only the non-zero parts), or "". */
export function domainImpactText(rollup: { entities: unknown[]; stores: unknown[] }): string {
  const parts: string[] = [];
  const e = rollup.entities.length;
  const st = rollup.stores.length;
  if (e) parts.push(`${e} ${e === 1 ? "business object" : "business objects"}`);
  if (st) parts.push(`${st} data ${st === 1 ? "store" : "stores"}`);
  return parts.length ? ` ${parts.join(" and ")} will become Unassigned.` : "";
}

export function DomainDetailPanel({ domainId, onClose, onUpdate }: Props) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const { canEdit, canDelete } = usePermissions();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [newEntityInput, setNewEntityInput] = useState("");
  const [addEntityError, setAddEntityError] = useState<string | null>(null);
  const enabled = useAuthQueryEnabled(domainId);

  const [activeTab, setActiveTab] = useState<ObjectDrawerTabId>("details");
  // Owning team and steward are picked from People & teams (by id); older text shows until replaced.
  const [owningTeam, setOwningTeam] = useState<OwnerPick | null>(null);
  const [legacyTeam, setLegacyTeam] = useState("");
  const [teamTouched, setTeamTouched] = useState(false);
  const [steward, setSteward] = useState<OwnerPick | null>(null);
  const [legacySteward, setLegacySteward] = useState("");
  const [stewardEmail, setStewardEmail] = useState("");
  const [stewardTouched, setStewardTouched] = useState(false);
  const peopleTeams = usePeopleTeams();
  const [classification, setClassification] = useState("");
  const [description, setDescription] = useState("");
  const [showRelForm, setShowRelForm] = useState(false);
  const [showChart, setShowChart] = useState(false);
  const [liveObject, setLiveObject] = useState<MinEAObject | null>(null);
  const liveObjectRef = useRef<MinEAObject | null>(null);
  const { data: techDebtSummary, isLoading: techDebtLoading } = useObjectTechDebtSummary(domainId);

  const { data: domain, isLoading } = useQuery({
    queryKey: ["data-domain", orgSlug, workspaceSlug, domainId],
    queryFn: async () => {
      const token = await getToken();
      return dataApi.getDomain(orgSlug, workspaceSlug, domainId, token!);
    },
    enabled,
  });

  const { data: centerObject, isLoading: objectLoading } = useQuery({
    queryKey: ["object", orgSlug, workspaceSlug, domainId],
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.get(orgSlug, workspaceSlug, domainId, token!);
    },
    enabled,
  });

  const { data: outRels, isFetching: outRelsFetching } = useQuery({
    queryKey: ["relationships", "from", domainId],
    enabled: !!centerObject,
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, { from_object_id: domainId }, token!);
    },
    staleTime: 0,
  });

  const { data: inRels, isFetching: inRelsFetching } = useQuery({
    queryKey: ["relationships", "to", domainId],
    enabled: !!centerObject,
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, { to_object_id: domainId }, token!);
    },
    staleTime: 0,
  });

  const diagramRefreshing = outRelsFetching || inRelsFetching;
  const drawerRels = excludeTechDebtRelationships([...(outRels ?? []), ...(inRels ?? [])]);

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ["object-history", orgSlug, workspaceSlug, domainId],
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.history(orgSlug, workspaceSlug, domainId, token!);
    },
    enabled: activeTab === "history",
  });

  const { data: entitiesData } = useQuery({
    queryKey: ["objects", orgSlug, workspaceSlug, "data_object"],
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.list(orgSlug, workspaceSlug, { type: "data_object" }, token!);
    },
    enabled,
  });

  const { data: storesData } = useQuery({
    queryKey: ["objects", orgSlug, workspaceSlug, "data_store"],
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.list(orgSlug, workspaceSlug, { type: "data_store" }, token!);
    },
    enabled,
  });

  useEffect(() => {
    if (!centerObject) return;
    setLiveObject(centerObject);
    liveObjectRef.current = centerObject;
  }, [centerObject]);

  useEffect(() => {
    if (!domain) return;
    const teamId = centerObject?.owner_team_id ?? null;
    const teamName = domain.owning_team ?? centerObject?.owner_team_name ?? "";
    setOwningTeam(teamId ? { kind: "team", id: teamId, name: teamName } : null);
    setLegacyTeam(teamId ? "" : teamName);
    setTeamTouched(false);
    const stewardId = (centerObject?.properties as Record<string, unknown> | undefined)?.steward_contact_id;
    setSteward(typeof stewardId === "string" && stewardId ? { kind: "person", id: stewardId, name: domain.steward_name ?? "" } : null);
    setLegacySteward(typeof stewardId === "string" && stewardId ? "" : domain.steward_name ?? "");
    setStewardEmail(domain.steward_email ?? "");
    setStewardTouched(false);
    setClassification(domain.classification ?? "");
    setDescription(domain.description ?? "");
  }, [domain, centerObject]);

  const owningTeamLabel = owningTeam
    ? peopleTeams.teams.find((t) => t.id === owningTeam.id)?.name ?? owningTeam.name
    : legacyTeam;

  const refreshDomain = () => {
    queryClient.invalidateQueries({ queryKey: ["data-domain", orgSlug, workspaceSlug, domainId] });
    queryClient.invalidateQueries({ queryKey: ["object", orgSlug, workspaceSlug, domainId] });
    queryClient.invalidateQueries({ queryKey: ["relationships"] });
    onUpdate();
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      const person = steward ? peopleTeams.people.find((c) => c.id === steward.id) : undefined;
      const saved = await dataApi.updateDomain(orgSlug, workspaceSlug, domainId, {
        // "" clears (null means "leave as is" on this endpoint).
        owning_team: owningTeam ? owningTeamLabel : teamTouched ? "" : legacyTeam || null,
        steward_name: steward ? person?.name ?? steward.name : stewardTouched ? "" : legacySteward || null,
        steward_email: stewardTouched ? person?.email ?? "" : stewardEmail || null,
        classification: classification || null,
        description: description || null,
      }, token!);
      // Link the picks by id: the team owns the domain in People & teams; the steward is kept as a contact id.
      if (teamTouched || stewardTouched) {
        await objectsApi.update(orgSlug, workspaceSlug, domainId, {
          ...(teamTouched ? { owner_team_id: owningTeam?.id ?? null, owner_team_name: owningTeam?.name ?? null } : {}),
          ...(stewardTouched ? { properties: { steward_contact_id: steward?.id ?? null } } : {}),
        }, token!);
      }
      return saved;
    },
    onSuccess: () => {
      refreshDomain();
      onClose();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return objectsApi.delete(orgSlug, workspaceSlug, domainId, token!);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug] });
      queryClient.invalidateQueries({ queryKey: ["data-domain"] });
      queryClient.invalidateQueries({ queryKey: ["relationships"] });
      setConfirmDelete(false);
      onUpdate();
      onClose();
    },
  });

  const deleteRelMutation = useMutation({
    mutationFn: async (id: string) => {
      const token = await getToken();
      return relationshipsApi.delete(orgSlug, workspaceSlug, id, token!);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["relationships"] });
      refreshDomain();
    },
  });

  const handleLayoutSave = useCallback(
    async (layout: NodeLayout) => {
      const token = await getToken();
      if (!token) return;

      const current = liveObjectRef.current ?? centerObject;
      if (!current) return;
      const currentProps = (current.properties ?? {}) as Record<string, unknown>;

      const updated = await objectsApi.update(
        orgSlug,
        workspaceSlug,
        domainId,
        {
          properties: { ...currentProps, node_layout: layout },
        },
        token
      );

      setLiveObject(updated);
      liveObjectRef.current = updated;
      queryClient.setQueryData(["object", orgSlug, workspaceSlug, domainId], updated);
    },
    [getToken, orgSlug, workspaceSlug, domainId, queryClient, centerObject]
  );

  const handleResetLayout = useCallback(() => {
    void handleLayoutSave({});
  }, [handleLayoutSave]);

  const relationshipCount = drawerRels.length;

  if (isLoading || objectLoading || !domain || !centerObject) {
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

  const rollup = domain.domain_rollup ?? { entities: [], stores: [], systems: [] };
  const unassignedEntityCount = countUnassignedEntities(entitiesData?.items ?? []);
  const unassignedStoreCount = countUnassignedStores(storesData?.items ?? []);

  const handleAddEntities = () => {
    const names = parseEntityInputList(newEntityInput);
    if (names.length === 0) return;
    const rawInput = newEntityInput;
    setAddEntityError(null);
    setNewEntityInput("");

    const listKey = dataObjectListKey(orgSlug, workspaceSlug);
    const domainKey = ["data-domain", orgSlug, workspaceSlug, domainId];
    const template = entitiesData?.items[0];

    // Show the new entities immediately in this panel and on the Data model heatmap.
    const temps = names.map((name) => makeOptimisticEntity(name, domainId, template));
    insertEntitiesIntoList(queryClient, listKey, temps);
    addEntitiesToDomainRollup(
      queryClient,
      domainKey,
      temps.map((t) => ({ id: t.id, name: t.name }))
    );

    void (async () => {
      let token: string | null = null;
      try {
        token = await getToken();
      } catch {
        token = null;
      }
      const results = await Promise.allSettled(
        names.map((name) =>
          dataApi.createEntity(orgSlug, workspaceSlug, { name, data_domain_id: domainId }, token!)
        )
      );
      const failed: string[] = [];
      results.forEach((res, i) => {
        if (res.status === "fulfilled") {
          const real = entityDetailToObject(res.value, domainId);
          replaceEntityInList(queryClient, listKey, temps[i].id, real);
          replaceDomainRollupEntity(queryClient, domainKey, temps[i].id, { id: real.id, name: real.name });
        } else {
          failed.push(names[i]);
          removeEntitiesFromList(queryClient, listKey, [temps[i].id]);
          removeDomainRollupEntities(queryClient, domainKey, [temps[i].id]);
        }
      });
      if (failed.length > 0) {
        const firstErr = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
        const reason = firstErr?.reason instanceof Error ? firstErr.reason.message : "Could not add business object";
        setAddEntityError("Couldn't add " + failed.join(", ") + ": " + reason);
        setNewEntityInput(failed.length === names.length ? rawInput : failed.join(", "));
      }
    })();
  };

  return (
    <>
      <DetailPanel
        onClose={onClose}
        header={
          <div className="border-b border-gray-100">
            <div className="flex items-start justify-between px-6 pt-6 pb-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-10 w-10 rounded-lg flex items-center justify-center text-white flex-shrink-0 bg-violet-600">
                  <Flag size={18} />
                </div>
                <div className="min-w-0">
                  <h2 className="font-semibold text-gray-900 truncate">{domain.name}</h2>
                  <p className="text-sm text-gray-400 truncate">
                    Data domain · Owner: {owningTeamLabel || "Unassigned"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500 transition-colors"
                    title="Delete"
                    aria-label="Delete data domain"
                    data-testid="delete-data-domain"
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
                Updated {new Date(domain.updated_at).toLocaleDateString()}
              </p>
            </div>
          )
        }
      >
        {activeTab === "details" && (
          <>
            <DataGovernanceGapBanner
              unassignedEntityCount={unassignedEntityCount}
              unassignedStoreCount={unassignedStoreCount}
              focus="all"
            />

            <DetailSection title="Owning team">
              <OwnerPicker
                mode="team"
                label="Owning team"
                noneLabel="No team"
                disabled={!canEdit}
                value={owningTeam}
                legacyName={owningTeam ? null : legacyTeam}
                onPick={(pick) => {
                  setOwningTeam(pick);
                  setTeamTouched(true);
                }}
              />
            </DetailSection>

            <DetailSection title="Data steward">
              <OwnerPicker
                mode="person"
                label="Data steward"
                noneLabel="No steward"
                disabled={!canEdit}
                value={steward}
                legacyName={steward ? null : legacySteward}
                onPick={(pick) => {
                  setSteward(pick);
                  setStewardTouched(true);
                }}
              />
            </DetailSection>

            <DetailSection title="Classification">
              <DataSelect
                value={classification || "financial"}
                onChange={setClassification}
                options={[
                  { value: "financial", label: "Financial" },
                  { value: "customer", label: "Customer" },
                  { value: "operational", label: "Operational" },
                  { value: "reference", label: "Reference" },
                ]}
              />
            </DetailSection>

            <DetailSection title="Description">
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={4}
                disabled={!canEdit}
                className="w-full rounded-md border border-gray-200 px-3 py-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:bg-gray-50"
              />
            </DetailSection>

            {domain.capability_domain_name && (
              <DetailSection
                title="Capability alignment"
                hint="Soft alignment with a business capability domain — informational only."
              >
                <p className="text-sm font-medium text-gray-900">{domain.capability_domain_name}</p>
              </DetailSection>
            )}

            <DetailSection
              title="Business objects in this domain"
              hint="Add business objects directly to this domain."
            >
              <RollupList
                items={rollup.entities}
                emptyLabel="No business objects assigned yet."
              />
              {canEdit && (
                <div className="mt-3 space-y-1.5" data-testid="domain-detail-add-entity">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newEntityInput}
                      onChange={(e) => setNewEntityInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddEntities();
                        }
                      }}
                      placeholder="Business object name"
                      data-testid="domain-detail-add-entity-input"
                      className="flex-1 rounded-md border border-gray-200 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddEntities()}
                      disabled={!newEntityInput.trim()}
                      data-testid="domain-detail-add-entity-submit"
                      className="inline-flex items-center gap-1 rounded-md bg-[#5b4ce6] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#4c3ed4] disabled:opacity-40"
                    >
                      <Plus size={13} />
                      Add business object
                    </button>
                  </div>
                  {addEntityError && (
                    <p className="text-xs text-red-600">{addEntityError}</p>
                  )}
                </div>
              )}
            </DetailSection>

            <DetailSection
              title="Stores in this domain"
              hint="Assign from each store's Details tab. Many stores can belong to one domain."
            >
              <RollupList
                items={rollup.stores}
                emptyLabel="No stores assigned yet — set domain on each store record."
              />
            </DetailSection>

            <DetailSection
              title="Systems in this domain"
              hint="Computed from business object ownership and store access relationships."
            >
              <RollupList
                items={rollup.systems}
                emptyLabel="No systems linked to assigned business objects or stores yet."
              />
            </DetailSection>
          </>
        )}

        {activeTab === "relationships" && (
          <DataRepositoryRelationshipsTab
            centerObject={liveObject ?? centerObject}
            relationships={drawerRels}
            objectType="data_domain"
            accentColor={DATA_DOMAIN_ACCENT}
            chipClassName="text-xs bg-violet-50 text-violet-700 border border-violet-100 px-2 py-0.5 rounded-full"
            detailsTabHint="Domain membership and stewardship are edited on the Details tab. Use Add or expand the map for other repository relationships."
            diagramRefreshing={diagramRefreshing}
            onExpandDiagram={() => setShowChart(true)}
            onAddRepositoryRel={canEdit ? () => setShowRelForm(true) : undefined}
            onRemoveRepositoryRel={canEdit ? (id) => deleteRelMutation.mutate(id) : undefined}
            isRemovingRepositoryRel={deleteRelMutation.isPending}
          />
        )}

        {activeTab === "tech_debt" && (
          <ObjectTechDebtTab
            objectId={domainId}
            objectName={domain.name}
            objectKind="data_domain"
            summary={techDebtSummary}
            isLoading={techDebtLoading}
            onRefresh={refreshDomain}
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
          title="Delete data domain"
          message={<>Are you sure you want to delete &quot;{domain.name}&quot;?{domainImpactText(rollup)} This cannot be undone.</>}
          onConfirm={() => deleteMutation.mutate()}
          onCancel={() => setConfirmDelete(false)}
          isPending={deleteMutation.isPending}
        />
      )}

      {showRelForm && (
        <RelationshipForm
          fromObject={liveObject ?? centerObject}
          onClose={() => setShowRelForm(false)}
          onSuccess={() => {
            setShowRelForm(false);
            refreshDomain();
          }}
        />
      )}

      {showChart && (
        <SystemDiagramModal
          system={liveObject ?? centerObject}
          relationships={drawerRels}
          accentColor={DATA_DOMAIN_ACCENT}
          heading="Data domain relationships"
          footerHint="Drag nodes to rearrange — positions save automatically. Use Add connection to link systems, business objects, stores, and other architecture objects."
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
