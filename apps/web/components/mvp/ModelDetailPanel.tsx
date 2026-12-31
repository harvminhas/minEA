"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Trash2, X } from "lucide-react";
import { ConfirmDeleteDialog } from "@/components/ui/ConfirmDeleteDialog";
import { serializeNonfunctionalAssessment, type MinEAObject, type NonfunctionalAssessment, type Relationship, type TechDebtHostKind } from "@minea/types";
import { objectsApi, relationshipsApi } from "@/lib/api-client";
import { connectionPhrase, groupImpactHits, impactOf } from "@/lib/impact/relationship-impact";
import { useImpactGraph } from "@/lib/impact/use-impact-graph";
import { useAuth } from "@/lib/auth-context";
import { isCatalogObjectId } from "@/lib/mvp-paths";
import { useTenancy } from "@/lib/tenancy";
import { useObjectTechDebtSummary } from "@/lib/use-object-tech-debt";
import { ObjectTechDebtTab } from "@/components/risk/ObjectTechDebtTab";
import { ObjectDrawerTabs, type ObjectDrawerTabId } from "@/components/risk/ObjectDrawerTabs";
import { SystemDiagramModal, type NodeLayout } from "@/components/application/SystemDiagram";
import { SystemDiagramPreview } from "@/components/application/SystemDiagramPreview";
import { BlueprintAlignmentSection } from "@/components/shared/BlueprintAlignmentSection";
import { REGISTRY, recordTypeOf } from "@/lib/fields/registry";
import type { CatalogRow } from "@/lib/model-catalog";
import { applyCatalogWrite, catalogQueryKey, useModelCatalog, type WorkspaceCatalog } from "@/lib/use-model-catalog";
import { usePermissions } from "@/lib/use-permissions";
import { relationshipsForIds, sameNamePartyIds } from "@/lib/relationships-for-object";
import { connectedVia, connectorHref, type ConnectedVia } from "@/lib/connected-via";
import { mapNeighbors, PER_NODE_CAP } from "@/lib/map-expand";
import { formatRelationshipTriple } from "@/lib/relationship-display";
import { suppliedByVendorClear } from "@/lib/fields/shared-links";
import { planTypeSwitch, readableTypeConflict, type TypeSwitchPlan } from "@/lib/type-switch";
import { isAiObjectType } from "@/lib/diagram-node-styles";
import { ObjectRelationshipsTab } from "@/components/objects/ObjectRelationshipsTab";
import { LiveSystemDiagram } from "@/components/reference-architectures/LiveSystemDiagram";
import { RelationshipForm } from "@/components/objects/RelationshipForm";
import { AppSupportsPanel } from "@/components/capability-map/AppSupportsPanel";
import { SUPPORT_TYPES } from "@/lib/capabilities";
import { toast } from "@/hooks/use-toast";
import { HostLink } from "@/components/mvp/HostLink";
import { AppLocationEditor } from "@/components/hosting/AppLocationEditor";
import { InlineField, RecordFields, toFieldEdges } from "@/components/mvp/InfraEditors";
import { FOCUS_FIELD_EVENT, flashField, prefersReducedMotion } from "@/lib/fields/field-focus";
import { askPath } from "@/lib/mvp-paths";
import { Pill } from "@/components/mvp/pills";
import { VendorSupplies } from "@/components/mvp/VendorSupplies";
import { EntityAccountabilities } from "@/components/people/EntityAccountabilities";
import { ApplicationAssessmentTab } from "@/components/assessment/ApplicationAssessmentTab";
import { OwnershipCard } from "@/components/mvp/OwnershipCard";

export function ModelDetailPanel({
  row,
  onClose,
}: {
  row: CatalogRow;
  onClose: () => void;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const { canEdit, canDelete } = usePermissions();
  const queryClient = useQueryClient();
  // Deep links (e.g. from AI landscape risk flags): ?focus=<field key> opens that field;
  // ?tab=relationships&highlight=<relationship type> opens Relationships with those links marked.
  const params = useSearchParams();
  const focusParam = params?.get("focus") ?? null;
  const highlightParam = params?.get("highlight") ?? null;
  const rawTab = params?.get("tab");
  const tabParam = rawTab === "relationships" || rawTab === "assessment" || rawTab === "architecture" ? rawTab : null;
  const [tab, setTab] = useState<ObjectDrawerTabId>(tabParam ?? "details");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [openField, setOpenField] = useState<string | null>(focusParam);
  useEffect(() => {
    if (tabParam) setTab(tabParam);
    else if (focusParam) {
      setTab("details");
      setOpenField(focusParam);
    }
  }, [tabParam, focusParam]);
  // + Add in a table re-asks for the field this URL already focuses: flash it again.
  const [focusRound, setFocusRound] = useState(0);
  useEffect(() => {
    const again = (event: Event) => {
      const key = (event as CustomEvent<string | null>).detail;
      if (!key) return;
      setTab("details");
      setOpenField(key);
      setFocusRound((n) => n + 1);
    };
    window.addEventListener(FOCUS_FIELD_EVENT, again);
    return () => window.removeEventListener(FOCUS_FIELD_EVENT, again);
  }, []);
  useEffect(() => {
    if (!focusParam || tab !== "details") return;
    let cancelFlash: (() => void) | undefined;
    // Wait a beat so the section holding the field has expanded and rendered.
    const timer = window.setTimeout(() => {
      const target = document.querySelector<HTMLElement>(`[data-field-key="${CSS.escape(focusParam)}"]`);
      if (!target) return;
      const reducedMotion = prefersReducedMotion();
      target.scrollIntoView({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
      target.dataset.focused = "true";
      cancelFlash = flashField(target, { reducedMotion });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      cancelFlash?.();
    };
  }, [focusParam, tab, row.id, focusRound]);
  const debt = useObjectTechDebtSummary(row.id, tab === "tech_debt");
  const impactGraph = useImpactGraph();
  const catalog = useModelCatalog();
  const dependents = impactOf(impactGraph.nodes, impactGraph.edges, row.id);
  const recordType = recordTypeOf(row.object.type);
  const edges = toFieldEdges(impactGraph.relationships);
  const nameDef = recordType ? REGISTRY[recordType].find((field) => field.key === "name") : undefined;
  const partyIds = sameNamePartyIds(catalog.data?.objects ?? [], row.id, row.object.type, row.name);
  const relationshipCount = relationshipsForIds(catalog.data?.relationships ?? [], partyIds).length;
  const storedObject = isCatalogObjectId(row.id);
  const showAssessment = storedObject && (row.object.type === "application" || row.object.type === "cloud_service");
  useEffect(() => {
    if (!storedObject && (tab === "history" || tab === "tech_debt" || tab === "assessment")) setTab("details");
    if (!showAssessment && tab === "assessment") setTab("details");
  }, [storedObject, showAssessment, tab]);

  const history = useQuery({
    queryKey: ["object-history", row.id],
    enabled: tab === "history" && Boolean(orgSlug && workspaceSlug),
    queryFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) return { entries: [] };
      return objectsApi.history(orgSlug, workspaceSlug, row.id, token);
    },
  });

  const assessmentMutation = useMutation({
    mutationFn: async (next: NonfunctionalAssessment) => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      return objectsApi.update(
        orgSlug,
        workspaceSlug,
        row.id,
        { properties: { nonfunctional_assessment: serializeNonfunctionalAssessment(next) } },
        token,
      );
    },
    onSuccess: (updated) => {
      if (orgSlug && workspaceSlug) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: updated });
    },
  });

  const remove = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) return;
      await objectsApi.delete(orgSlug, workspaceSlug, row.id, token);
    },
    onSuccess: () => {
      if (orgSlug && workspaceSlug) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeId: row.id });
      onClose();
    },
  });

  return (
    <>
    <aside className="flex h-full w-full max-w-full min-w-0 sm:w-[640px] lg:w-[680px] flex-shrink-0 flex-col overflow-x-hidden border-l border-[#e7e8ee] bg-white">
      <div className="flex items-start gap-3 border-b border-[#eef0f4] px-5 py-4">
        <div className="min-w-0 flex-1">
          {nameDef ? (
            <InlineField def={nameDef} object={row.object} edges={edges} bare />
          ) : (
            <h2 className="truncate text-[18px] font-semibold text-[#1c2230]">{row.name}</h2>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="rounded-full bg-[#f3f4f8] px-2 py-0.5 text-[11px] font-medium text-[#4b5163]">{row.typeLabel}</span>
            {row.lifecycleLabel && <Pill label={row.lifecycleLabel} tone="lifecycle" />}
            {row.criticalityLabel && <Pill label={row.criticalityLabel} tone="criticality" />}
            {row.missingCount > 0 && (
              <span className="rounded-full bg-[#fff7ed] px-2 py-0.5 text-[11px] font-semibold text-[#c2410c]">
                {row.missingCount} missing
              </span>
            )}
          </div>
        </div>
        {canDelete && storedObject && (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="rounded-md p-1.5 text-[#6b7289] hover:bg-[#f4f5f8]"
            title="Delete"
          >
            <Trash2 size={15} />
          </button>
        )}
        <button type="button" onClick={onClose} className="rounded-md p-1.5 text-[#6b7289] hover:bg-[#f4f5f8]" title="Close">
          <X size={16} />
        </button>
      </div>

      <div className="border-b border-[#eef0f4]">
        <ObjectDrawerTabs
          activeTab={tab}
          onTabChange={setTab}
          showAssessment={showAssessment}
          showRelationships
          showArchitecture={row.object.type === "application"}
          showHistory={storedObject}
          showTechDebt={storedObject}
          openDebtCount={debt.data?.open_count ?? 0}
          relationshipCount={relationshipCount}
          className="px-4 gap-2"
        />
      </div>

      <div className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-4">
        {tab === "details" && (
          <div className="space-y-6">
            {row.object.type === "application" && <AppLocationEditor app={row.object} />}
            {row.object.type === "application" && storedObject && (
              <BlueprintAlignmentSection
                object={row.object}
                objects={catalog.data?.objects ?? []}
                relationships={catalog.data?.relationships ?? []}
                canEdit={canEdit}
                optIn
              />
            )}
            <HostLink row={row} onAddHost={() => setOpenField("runs_on")} />
            {row.object.type === "model" && (
              <a href={askPath(basePath, `What breaks if ${row.name} goes down?`)} className="block rounded-lg bg-[#f4f3ff] px-3 py-2 text-[13px] font-medium text-[#3f35b5]">
                Impact if down: ask what breaks if {row.name} goes down →
              </a>
            )}
            {row.object.type === "external_party" && <VendorSupplies vendor={row.object} canEdit={canEdit && storedObject} />}
            {(row.object.type === "application" || row.object.type === "solution" || row.object.type === "technical_capability" || row.object.type === "cloud_service") && (
              <TypeSwitch
                canEdit={canEdit}
                object={row.object}
                relationships={catalog.data?.relationships ?? []}
                objects={catalog.data?.objects ?? []}
              />
            )}
            {recordType && (
              <RecordFields
                type={recordType}
                object={row.object}
                edges={edges}
                row={row}
                omit={storedObject ? ["name", "owner"] : ["name"]}
                openKey={openField}
                onOpenKey={setOpenField}
              />
            )}
            {storedObject && <OwnershipCard
                objectId={row.object.id}
                canEdit={canEdit}
                openEditor={openField === "owner"}
                openRound={focusRound}
                onDone={() => setOpenField((key) => (key === "owner" ? null : key))}
              />}
            {storedObject && <EntityAccountabilities object={row.object} />}
            <section>
              <h3 className="mb-1 text-[11px] font-semibold tracking-[0.12em] text-[#8b90a0]">DEPENDS ON THIS</h3>
              {impactGraph.isLoading && <p className="text-[13px] text-[#8b90a0]">Looking up what depends on this…</p>}
              {!impactGraph.isLoading && dependents.length === 0 && (
                <p className="text-[13px] text-[#8b90a0]">Nothing in your model depends on {row.name}.</p>
              )}
              {groupImpactHits(dependents).map((group) => (
                <div key={group.title} className="mt-2">
                  <p className="text-[12px] font-semibold text-[#3c4254]">
                    {group.title} · {group.hits.length}
                  </p>
                  {group.hits.map((hit) => (
                    <div key={hit.id} className="py-1.5 text-[13px]">
                      <div className="text-[#1c2230]">{hit.name}</div>
                      <p className="text-[12px] text-[#8b90a0]">{connectionPhrase(hit, impactGraph.nodes)}</p>
                    </div>
                  ))}
                </div>
              ))}
            </section>
          </div>
        )}
        {tab === "assessment" && showAssessment && (
          <ApplicationAssessmentTab
            appName={row.name}
            properties={(row.object.properties ?? {}) as Record<string, unknown>}
            canEdit={canEdit}
            pending={assessmentMutation.isPending}
            error={assessmentMutation.error ? (assessmentMutation.error instanceof Error ? assessmentMutation.error.message : "Could not save assessment") : null}
            onChange={(next) => assessmentMutation.mutateAsync(next)}
            className="px-0 py-0"
          />
        )}
        {tab === "relationships" && <Relationships row={row} canEdit={canEdit} highlight={highlightParam} />}
        {tab === "architecture" && row.object.type === "application" && (
          <LiveSystemDiagram systemId={row.id} embedded />
        )}
        {tab === "tech_debt" && (
          <ObjectTechDebtTab
            objectId={row.id}
            objectName={row.name}
            objectKind={row.object.type as TechDebtHostKind}
            summary={debt.data}
            isLoading={debt.isLoading}
            onRefresh={() => debt.refetch()}
          />
        )}
        {tab === "history" && (
          <div className="space-y-3">
            {(history.data?.entries ?? []).length === 0 && (
              <p className="text-[13px] text-[#8b90a0]">{history.isLoading ? "Loading history…" : "No history yet."}</p>
            )}
            {(history.data?.entries ?? []).map((entry) => (
              <div key={entry.id} className="border-b border-[#f0f1f5] py-2">
                <p className="text-[13px] text-[#1c2230]">
                  <span className="font-medium">{entry.actor_name}</span> {entry.action}
                  {entry.detail ? ` — ${entry.detail}` : ""}
                </p>
                <p className="text-[12px] text-[#8b90a0]">{new Date(entry.created_at).toLocaleString()}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
      {confirmDelete && (
        <ConfirmDeleteDialog
          title={`Delete ${row.typeLabel.toLowerCase()}`}
          message={`Are you sure you want to delete "${row.name}"? Its relationships will be removed. This cannot be undone.`}
          onConfirm={() => remove.mutate(undefined, { onSettled: () => setConfirmDelete(false) })}
          onCancel={() => setConfirmDelete(false)}
          isPending={remove.isPending}
        />
      )}
    </>
  );
}

const SWITCHABLE = new Set(["application", "solution", "technical_capability", "cloud_service"]);

function TypeSwitch({
  canEdit,
  object,
  relationships,
  objects,
}: {
  canEdit: boolean;
  object: MinEAObject;
  relationships: Relationship[];
  objects: MinEAObject[];
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const [ask, setAsk] = useState<TypeSwitchPlan | null>(null);
  const [forcedDrops, setForcedDrops] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!canEdit || !SWITCHABLE.has(object.type)) return null;
  const next = object.type === "cloud_service" ? "application" : "cloud_service";
  const nameOf = (id: string) => objects.find((item) => item.id === id)?.name ?? "Untitled";
  const freshPlan = () => planTypeSwitch({
    objectId: object.id,
    objectName: object.name,
    currentType: object.type,
    nextType: next,
    relationships,
    nameOf,
  });
  const linkLine = (rel: Relationship) => {
    const otherId = rel.from_object_id === object.id ? rel.to_object_id : rel.from_object_id;
    return formatRelationshipTriple(rel, object.id, object.name, nameOf(otherId)).nameLine;
  };
  const save = async (plan: TypeSwitchPlan) => {
    if (!orgSlug || !workspaceSlug) return;
    setBusy(true);
    setError("");
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const dropIds = [...new Set([...plan.invalid, ...plan.merged].map((item) => item.id).concat(forcedDrops))];
      const saved = await objectsApi.switchType(orgSlug, workspaceSlug, object.id, {
        type: next,
        drop_relationship_ids: dropIds,
      }, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: saved.object });
      for (const rel of saved.relationships) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: rel });
      for (const id of saved.removed_relationship_ids) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: id });
      setForcedDrops([]);
      setAsk(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not change type";
      const conflict = readableTypeConflict(message);
      if (conflict && orgSlug && workspaceSlug) {
        setError(conflict.message);
        setForcedDrops((current) => [...new Set([...current, ...conflict.ids])]);
        try {
          await queryClient.refetchQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
        } catch {
          // Re-plan from the catalog we already have.
        }
        const fresh = queryClient.getQueryData<WorkspaceCatalog>(catalogQueryKey(orgSlug, workspaceSlug));
        const rels = fresh?.relationships ?? relationships;
        const objs = fresh?.objects ?? objects;
        const names = (id: string) => objs.find((item) => item.id === id)?.name ?? "Untitled";
        setAsk(planTypeSwitch({
          objectId: object.id,
          objectName: object.name,
          currentType: object.type,
          nextType: next,
          relationships: rels,
          nameOf: names,
        }));
        return;
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  };
  const start = () => {
    setError("");
    setAsk(freshPlan());
  };
  return (
    <div>
      <button type="button" className="text-[13px] font-medium text-[#3f35b5] disabled:opacity-50" disabled={busy} onClick={start}>
        Change type: Application ↔ Platform
      </button>
      {ask && (
        <div className="mt-2 rounded-lg border border-[#e6e8ee] p-3">
          <SwitchLines title="Kept" lines={ask.kept.map((rel) => ({ id: rel.id, line: linkLine(rel) }))} />
          <SwitchLines title="Remapped" lines={ask.remapped.map((rel) => ({ id: rel.id, line: linkLine(rel) }))} />
          <SwitchLines title="Removed" lines={ask.invalid} />
          {ask.merged.map((item) => (
            <p key={item.id} className="mt-2 text-[13px] text-[#4b5163]">{item.line}</p>
          ))}
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy} className="rounded-lg bg-[#5b4ce6] px-2.5 py-1 text-[12px] font-semibold text-white disabled:opacity-50" onClick={() => void save(ask)}>
              {ask.invalid.length ? "Change type and remove them" : "Change type"}
            </button>
            <button type="button" className="text-[12px] text-[#6b7289]" onClick={() => { setAsk(null); setForcedDrops([]); }}>Cancel</button>
          </div>
        </div>
      )}
      {error && <p className="mt-1 text-[12px] text-[#b42318]">{error}</p>}
    </div>
  );
}

function SwitchLines({ title, lines }: { title: string; lines: { id: string; line: string }[] }) {
  return (
    <div className="mt-2 first:mt-0">
      <p className="text-[12px] font-semibold text-[#3c4254]">{title}</p>
      {lines.length === 0 ? (
        <p className="text-[13px] text-[#8b90a0]">None</p>
      ) : (
        <ul className="mt-1 list-disc pl-4 text-[13px] text-[#4b5163]">
          {lines.map((item) => <li key={item.id}>{item.line}</li>)}
        </ul>
      )}
    </div>
  );
}

function Relationships({ row, canEdit, highlight }: { row: CatalogRow; canEdit: boolean; highlight?: string | null }) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const queryClient = useQueryClient();
  const catalog = useModelCatalog();
  const [expanded, setExpanded] = useState(false);
  const [mapFocus, setMapFocus] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const objects = catalog.data?.objects ?? [];
  const rels = catalog.data?.relationships ?? [];
  const relatedNameOverrides = Object.fromEntries(objects.map((item) => [item.id, item.name]));
  const partyIds = sameNamePartyIds(objects, row.id, row.object.type, row.name);
  const rowRelationships = relationshipsForIds(rels, partyIds);
  const storedObject = isCatalogObjectId(row.id);

  const refreshAfterWrite = () => {
    if (!orgSlug || !workspaceSlug) return;
    queryClient.invalidateQueries({ queryKey: ["relationships"] });
    queryClient.invalidateQueries({ queryKey: ["object", orgSlug, workspaceSlug, row.id] });
  };

  const open = () => setAdding(true);

  const remove = async (id: string) => {
    if (!orgSlug || !workspaceSlug) return;
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const rel = rels.find((item) => item.id === id);
      await relationshipsApi.delete(orgSlug, workspaceSlug, id, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: id });
      if (rel && suppliedByVendorClear(rel, row.id)) {
        const properties = { ...(row.object.properties ?? {}) };
        delete properties.vendor;
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: { ...row.object, properties } });
      }
      refreshAfterWrite();
    } catch (err) {
      toast({
        title: "Couldn't remove the connection",
        description: err instanceof Error ? err.message : "Could not remove",
        variant: "destructive",
      });
      queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
    }
  };

  // Dragging nodes on the full map saves their positions on the record (node_layout), so the map
  // opens the same way next time. Only that one property is sent; the server merges it in.
  const saveLayout = async (layout: NodeLayout | null) => {
    if (!orgSlug || !workspaceSlug) return;
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const updated = await objectsApi.update(orgSlug, workspaceSlug, row.id, { properties: { node_layout: layout } }, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, {
        object: { ...updated, properties: { ...(updated.properties ?? {}), node_layout: layout ?? undefined } },
      });
    } catch (err) {
      toast({
        title: "Couldn't save the map layout",
        description: err instanceof Error ? err.message : "Could not save",
        variant: "destructive",
      });
    }
  };

  // Every record gets the graphical map (both directions), not only applications: AI agents and
  // models, servers, platforms, locations and vendors all used to show the list alone.
  const nameById = { ...relatedNameOverrides, [row.id]: row.name };
  const flows = objects.filter((item) => item.type === "integration_flow");
  const ai = isAiObjectType(row.object.type);
  const map = (
    <div data-testid="relationship-map">
      <h3 className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-[#8b90a0]">RELATIONSHIP MAP</h3>
      <SystemDiagramPreview
        system={row.object}
        relationships={rels}
        nameById={nameById}
        flows={flows}
        accentColor={ai ? "#7c3aed" : undefined}
        emptyHint={ai ? "No links yet. Connect the apps this agent reads, writes or hands off to, and the models it uses." : undefined}
        objects={objects}
        onExpand={(focus) => {
          setMapFocus(focus ?? null);
          setExpanded(true);
        }}
      />
      {expanded && (
        <SystemDiagramModal
          system={row.object}
          relationships={rels}
          flows={flows}
          accentColor={ai ? "#7c3aed" : undefined}
          objects={objects}
          initialExpandedId={mapFocus}
          onLayoutSave={storedObject ? (layout) => saveLayout(layout) : undefined}
          onResetLayout={storedObject ? () => saveLayout(null) : undefined}
          onClose={() => setExpanded(false)}
          onAddConnection={canEdit ? () => { setExpanded(false); open(); } : undefined}
        />
      )}
    </div>
  );
  // The connections list below already names every link from this record's side ("Hosts
  // Salesforce"), so servers and platforms no longer repeat those items in a list above it.
  const supportType = SUPPORT_TYPES.includes(row.object.type);

  return (
    <div className="space-y-6">
      {map}
      {supportType && canEdit && storedObject ? (
        <div data-testid="app-supports-section">
          <h3 className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-[#8b90a0]">THIS APP SUPPORTS THESE ACTIVITIES</h3>
          <AppSupportsPanel app={{ id: row.id, name: row.name, type: row.object.type }} objects={objects} edges={rels} />
        </div>
      ) : null}
      <ObjectRelationshipsTab
        objectId={row.id}
        objectName={row.name}
        objectType={row.object.type}
        relationships={rowRelationships}
        highlightType={highlight ?? undefined}
        relatedNameOverrides={relatedNameOverrides}
        onAdd={canEdit && storedObject ? open : undefined}
        onRemove={canEdit && storedObject ? remove : undefined}
      />
      <ConnectedViaList lines={connectedVia(row.id, objects, rels)} basePath={basePath} selfId={row.id} objects={objects} relationships={rels} />
      {adding && (
        <RelationshipForm
          fromObject={row.object}
          onClose={() => setAdding(false)}
          onSuccess={(rel) => {
            if (orgSlug && workspaceSlug) {
              applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: rel });
            }
            refreshAfterWrite();
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

/** Apps reached through an API, event, flow, integration infra or data record; edited on that record. */
export function ConnectedViaList({
  lines,
  basePath,
  selfId,
  objects = [],
  relationships = [],
}: {
  lines: ConnectedVia[];
  basePath: string;
  selfId?: string;
  objects?: MinEAObject[];
  relationships?: Relationship[];
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  if (lines.length === 0) return null;
  const objectsById = new Map(objects.map((item) => [item.id, item]));
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div data-testid="connected-via">
      <h3 className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-[#8b90a0]">CONNECTED THROUGH</h3>
      <div className="space-y-2">
        {lines.map((line) => {
          const where = line.viaType === "api" ? "API" : line.viaLabel.toLowerCase();
          const key = `${line.otherId}:${line.viaId}`;
          const isOpen = open.has(key);
          const others = mapNeighbors(line.viaId, relationships, objectsById).filter(
            (item) => item.objectId !== selfId && item.objectId !== line.otherId
          );
          const shown = others.slice(0, PER_NODE_CAP);
          const href = connectorHref(basePath, line.viaType, line.viaId);
          return (
            <div key={key} className="rounded-lg bg-stone-50 px-3 py-2.5">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug text-gray-900">
                    Connected to <span className="font-medium">{line.otherName}</span> via {where}{" "}
                    <a href={href} className="font-medium text-[#3f35b5] hover:underline">
                      {line.viaName}
                    </a>
                  </p>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {line.sentences.join(" · ")} · Edit on the {where}
                  </p>
                </div>
                {others.length > 0 && (
                  <button
                    type="button"
                    onClick={() => toggle(key)}
                    aria-expanded={isOpen}
                    aria-label={`${isOpen ? "Hide" : "Show"} other links of ${line.viaName}`}
                    className="rounded p-0.5 text-gray-400 hover:bg-stone-100 hover:text-gray-600"
                  >
                    <ChevronDown size={14} className={isOpen ? "" : "-rotate-90"} />
                  </button>
                )}
              </div>
              {isOpen && (
                <div data-testid="connected-via-more" className="ml-3.5 mt-2 space-y-1 border-l-2 border-[#e6e8ee] pl-2.5 text-[12.5px] text-gray-700">
                  {shown.map((item) => (
                    <div key={item.objectId}>
                      {item.name} <span className="text-gray-400">· {item.phrase.toLowerCase()}</span>
                    </div>
                  ))}
                  <a href={href} className="block text-[#3f35b5] hover:underline">
                    {others.length > shown.length ? `+${others.length - shown.length} more · ` : ""}Open {line.viaName}
                  </a>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
