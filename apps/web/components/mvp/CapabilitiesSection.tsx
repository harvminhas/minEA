"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { SuggestedDomain } from "@minea/types";
import { cn } from "@/lib/utils";
import { useTenancy } from "@/lib/tenancy";
import { useAuth } from "@/lib/auth-context";
import {
  capabilityLensFrom,
  capabilityMapHref,
  capabilityOpenPath,
  capabilityPanelFrom,
  capabilityWorkspaceFrom,
  type CapabilityMapQuery,
} from "@/lib/capability-detail";
import { CapabilityExecutiveView, type ExecutiveLens } from "@/components/capability-map/CapabilityExecutiveView";
import { capabilityMapApi } from "@/lib/api-client";
import { catalogQueryKey, useModelCatalog } from "@/lib/use-model-catalog";
import { usePermissions } from "@/lib/use-permissions";
import { capabilityDomainFrom, capabilityViewFrom, type CapabilityView } from "@/lib/capabilities";
import {
  NO_DOMAIN,
  capabilityRows,
  domainSuggestions,
  groupByDomain,
} from "@/lib/capabilities";
import { isActivity } from "@/lib/capability-tree";
import { l2Capabilities } from "@/lib/capability-assessment";
import { CapabilityInterview, type InterviewValues } from "@/components/capability-map/CapabilityInterview";
import { CapabilityReview } from "@/components/capability-map/CapabilityReview";
import { CapabilityHeatMap } from "@/components/capability-map/CapabilityHeatMap";
import { CapabilityAppMapping } from "@/components/capability-map/CapabilityAppMapping";
import { CapabilityAddPanel, type AddPanelMode } from "@/components/capability-map/CapabilityAddPanel";
import { CapabilityStructureEditor } from "@/components/capability-map/CapabilityStructureEditor";
import { InlineCreate, InlineRename, StructureKebab, useStructureActions } from "@/components/capability-map/StructureActions";
import { scrollAncestorToTop } from "@/lib/scroll-ancestor";
import { ArrowRight, Pencil, Plus, Trash2 } from "lucide-react";

type Mode = "none" | "add" | "interview" | "review" | "mapping" | "edit";

export function CapabilitiesSection({ selectedId }: { selectedId?: string }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { basePath, orgSlug, workspaceSlug } = useTenancy();
  const { getToken } = useAuth();
  const { canCreate } = usePermissions();
  const queryClient = useQueryClient();
  const catalog = useModelCatalog();
  const objects = useMemo(() => catalog.data?.objects ?? [], [catalog.data]);
  const edges = useMemo(() => catalog.data?.relationships ?? [], [catalog.data]);
  const catalogRows = useMemo(() => catalog.data?.rows ?? [], [catalog.data]);
  const rows = useMemo(() => capabilityRows(objects, edges), [objects, edges]);
  const l2Count = useMemo(() => l2Capabilities(objects).length, [objects]);
  const structure = useStructureActions(objects);
  const groups = useMemo(() => groupByDomain(rows), [rows]);
  const gaps = rows.filter((row) => row.gap).length;
  const [mode, setMode] = useState<Mode>("none");
  const [addMode, setAddMode] = useState<AddPanelMode>("area");
  const [gapsOnly, setGapsOnly] = useState(false);
  const [view, setView] = useState<CapabilityView>("map");
  const [suggestion, setSuggestion] = useState<SuggestedDomain[]>([]);
  const [suggestWarning, setSuggestWarning] = useState<string | null>(null);
  const [suggestExisting, setSuggestExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setView(capabilityViewFrom(window.location.search)), []);
  const focusDomainId = capabilityDomainFrom(searchParams.toString());
  const focusDomainName = focusDomainId ? objects.find((item) => item.id === focusDomainId)?.name ?? null : null;
  const workspace = capabilityWorkspaceFrom(searchParams.toString());
  const panelId = capabilityPanelFrom(searchParams.toString());
  const lens = capabilityLensFrom(searchParams.toString()) as ExecutiveLens;
  const pushMap = (query: CapabilityMapQuery) => router.push(capabilityMapHref(basePath, query));
  const mapQuery = (overrides: CapabilityMapQuery = {}): CapabilityMapQuery => ({
    workspace,
    domain: focusDomainId,
    cap: workspace === "executive" ? panelId : null,
    view: workspace === "architect" && view === "list" ? "list" : undefined,
    lens: workspace === "executive" ? lens : undefined,
    ...overrides,
  });
  const openCapability = (id: string) => router.push(capabilityOpenPath(basePath, id, objects));
  const openDomain = (id: string) => pushMap(mapQuery({ domain: id, cap: null }));
  const openCapPanel = (id: string, domainId: string | null) =>
    pushMap(mapQuery({ workspace: "executive", domain: focusDomainId || domainId, cap: id }));
  const closePanel = () => pushMap(mapQuery({ cap: null }));
  const clearDomainFocus = () => pushMap(mapQuery({ domain: null, cap: null }));
  const setWorkspace = (next: "executive" | "architect") =>
    pushMap(mapQuery({ workspace: next, cap: next === "executive" ? panelId : null, view: next === "architect" && view === "list" ? "list" : undefined, lens: next === "executive" ? lens : undefined }));
  const refreshMap = () => {
    void queryClient.invalidateQueries({ queryKey: ["capability-map", orgSlug, workspaceSlug] });
    void queryClient.invalidateQueries({ queryKey: ["capability-map-status", orgSlug, workspaceSlug] });
    void queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
  };

  const token = async () => {
    const value = await getToken();
    if (!value || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
    return value;
  };
  const suggest = async (values: InterviewValues, existing: boolean) => {
    setError("");
    setBusy(true);
    try {
      const result = await capabilityMapApi.suggest(
        orgSlug,
        workspaceSlug,
        {
          about: values.about,
          website: values.website || null,
        },
        await token(),
      );
      setSuggestion(result.domains);
      setSuggestWarning(result.warning ?? null);
      setSuggestExisting(existing || result.mode === "activities");
      if (!result.domains.length) {
        setError(result.warning || "No suggestion came back. Try a bit more detail, or add one capability yourself.");
        return;
      }
      setMode("review");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't suggest a map");
    } finally {
      setBusy(false);
    }
  };

  const accept = async () => {
    setError("");
    setBusy(true);
    try {
      await capabilityMapApi.accept(orgSlug, workspaceSlug, suggestion, await token());
      refreshMap();
      setSuggestion([]);
      setMode("none");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the map");
    } finally {
      setBusy(false);
    }
  };

  const empty = !catalog.isLoading && rows.length === 0;
  const domainGroups = focusDomainName ? groups.filter((group) => group.domain === focusDomainName) : groups;
  const shownGroups = gapsOnly ? domainGroups.map((group) => ({ ...group, rows: group.rows.filter((row) => row.gap) })).filter((group) => group.rows.length) : domainGroups;
  // The model shell's <main> keeps its scroll across map ↔ record navigation, and
  // scrolling a domain tile into view tucked the page title under the top nav.
  useEffect(() => {
    scrollAncestorToTop(rootRef.current);
  }, [focusDomainId]);
  const flat = groups.length === 1 && groups[0]!.domain === NO_DOMAIN;
  const focused = mode === "review" || mode === "mapping" || mode === "edit" || mode === "interview";
  // Empty-map interview lives in mode "none"; hide the page-top error so it only appears under the form.
  const interviewVisible = mode === "interview" || (empty && mode === "none" && canCreate);

  return (
    <div ref={rootRef} className="px-6 py-5" data-testid="capabilities-section">
      {structure.dialogs}
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#8b90a0]">WHAT THE BUSINESS DOES</p>
          <h1 className="text-[22px] font-semibold text-[#1c2230]">
            Capability map <span className="text-[14px] font-normal text-[#8b90a0]" data-testid="capability-map-count">{l2Count}</span>
          </h1>
          {workspace === "executive" && !empty && !focused ? (
            <p className="mt-0.5 text-[13.5px] text-[#6b7289]">How well the estate supports each part of the business</p>
          ) : null}
        </div>
        {!empty && !focused && (
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg bg-[#f3f4f8] p-0.5 text-[12.5px]" role="tablist" aria-label="Capability workspace">
              {([
                ["executive", "Executive view"],
                ["architect", "Architect workspace"],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={workspace === id}
                  data-testid={`capability-workspace-${id}`}
                  onClick={() => setWorkspace(id)}
                  className={cn("rounded-md px-2.5 py-1", workspace === id ? "bg-white font-semibold text-[#1c2230] shadow-sm" : "text-[#4b5163]")}
                >
                  {label}
                </button>
              ))}
            </div>
            {workspace === "architect" ? (
              <div className="flex rounded-lg border border-[#e6e8ee] p-0.5 text-[12px]" role="tablist" aria-label="Capability view">
                {(["map", "list"] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    role="tab"
                    aria-selected={view === item}
                    data-testid={`capability-view-${item}`}
                    onClick={() => {
                      setView(item);
                      pushMap(mapQuery({ view: item }));
                    }}
                    className={cn("rounded-md px-2.5 py-1", view === item ? "bg-[#ece9ff] font-semibold text-[#3f35b5]" : "text-[#4b5163]")}
                  >
                    {item === "map" ? "Map" : "List"}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
        {canCreate && !focused && (
          <div className="flex items-center gap-2">
            {!empty ? (
              <>
            <button type="button" onClick={() => { setError(""); setMode("interview"); }} className="rounded-lg border border-[#e6e8ee] px-3 py-1.5 text-[13px] font-medium text-[#3f35b5]">
              Suggest activities
            </button>
            <button type="button" onClick={() => setMode("mapping")} className="rounded-lg border border-[#e6e8ee] px-3 py-1.5 text-[13px] font-medium text-[#3f35b5]">
              Map apps
            </button>
            <button type="button" onClick={() => setMode("edit")} className="rounded-lg border border-[#e6e8ee] px-3 py-1.5 text-[13px] font-medium text-[#3f35b5]">
              Edit structure
            </button>
              </>
            ) : null}
            <button type="button" onClick={() => {
              if (mode === "add") setMode("none");
              else { setAddMode("area"); setError(""); setMode("add"); }
            }} className="rounded-lg bg-[#5b4ce6] px-3 py-1.5 text-[13px] font-semibold text-white">
              + Add
            </button>
          </div>
        )}
      </div>
      {error && !interviewVisible && mode !== "review" && <p className="mb-3 text-[12px] text-[#b42318]">{error}</p>}

      {mode === "add" && canCreate && (
        <CapabilityAddPanel
          objects={objects}
          domainSuggestions={domainSuggestions(objects)}
          initialMode={addMode}
          onCancel={() => setMode("none")}
          onSaved={() => {
            refreshMap();
            setMode("none");
          }}
          onError={setError}
        />
      )}

      {empty && mode === "none" && (
        <div data-testid="capabilities-empty">
          {canCreate ? (
            <CapabilityInterview busy={busy} error={error} onSuggest={(values) => void suggest(values, false)} onAddYourself={() => { setAddMode("capability"); setMode("add"); }} />
          ) : (
            <p className="text-[13px] text-[#6b7289]">No capabilities yet.</p>
          )}
        </div>
      )}

      {mode === "interview" && (
        <CapabilityInterview
          existing={!empty}
          busy={busy}
          error={error}
          onSuggest={(values) => void suggest(values, !empty)}
          onAddYourself={canCreate ? () => { setAddMode("capability"); setMode("add"); } : undefined}
        />
      )}

      {mode === "review" && (
        <CapabilityReview
          domains={suggestion}
          onChange={setSuggestion}
          onAccept={() => void accept()}
          onCancel={() => {
            setSuggestion([]);
            setMode(empty ? "none" : "none");
            setError("");
          }}
          busy={busy}
          error={error}
          warning={suggestWarning}
          existing={suggestExisting}
        />
      )}

      {mode === "mapping" && (
        <CapabilityAppMapping objects={objects} edges={edges} onBack={() => setMode("none")} onOpen={openCapability} />
      )}

      {mode === "edit" && (
        <CapabilityStructureEditor objects={objects} onBack={() => setMode("none")} structure={structure} />
      )}

      {rows.length > 0 && !focused && (
        <div className="mb-3 flex items-center gap-2 text-[13px] text-[#6b7289]" data-testid="capability-map-breadcrumb">
          {focusDomainName ? (
            <>
              <button type="button" onClick={clearDomainFocus} className="font-medium text-[#4a43c9]">
                All domains
              </button>
              <span className="text-[#c0c3cc]">/</span>
              <strong className="font-semibold text-[#1c2230]">{focusDomainName}</strong>
            </>
          ) : (
            <strong className="font-semibold text-[#1c2230]">All domains</strong>
          )}
        </div>
      )}

      {rows.length > 0 && workspace === "executive" && !focused && (
        <div data-testid="capability-map-view">
          <CapabilityExecutiveView
            objects={objects}
            edges={edges}
            rows={catalogRows}
            basePath={basePath}
            focusDomainId={focusDomainId}
            selectedId={panelId}
            lens={lens}
            onLens={(next) => pushMap(mapQuery({ lens: next }))}
            onOpenCap={openCapPanel}
            onOpenDomain={openDomain}
            onClosePanel={closePanel}
          />
        </div>
      )}

      {rows.length > 0 && workspace === "architect" && view === "map" && !focused && (
        <div data-testid="capability-map-view">
          <CapabilityHeatMap
            objects={objects}
            edges={edges}
            rows={catalogRows}
            onOpen={openCapability}
            onOpenDomain={openDomain}
            focusDomainId={focusDomainId}
            structure={structure}
          />
        </div>
      )}

      {rows.length > 0 && workspace === "architect" && view === "list" && !focused && (
        <>
          <div className="mb-2 flex items-center gap-3 text-[12px]">
            {gaps > 0 ? (
              <button
                type="button"
                data-testid="capability-gaps"
                onClick={() => setGapsOnly((value) => !value)}
                className={cn("rounded-full border px-2.5 py-0.5", gapsOnly ? "border-[#c2410c] bg-[#fff7ed] text-[#c2410c]" : "border-[#fed7aa] text-[#c2410c]")}
              >
                {gaps} with no app{gapsOnly ? " · show all" : ""}
              </button>
            ) : (
              <span className="text-[#15803d]">Every capability has an app</span>
            )}
          </div>
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#eef0f4] text-[12px] text-[#8b90a0]">
                <th className="h-11 px-2 font-medium">Name</th>
                <th className="h-11 px-2 font-medium">Supported by</th>
                <th className="h-11 px-2 font-medium">Owner</th>
              </tr>
            </thead>
            {shownGroups.map((group) => {
              const byId = new Map(objects.map((object) => [object.id, object]));
              const children = new Map<string, typeof group.rows>();
              const top: typeof group.rows = [];
              for (const row of group.rows) {
                const parent = byId.get(row.id)?.properties?.parent_id;
                if (isActivity(byId.get(row.id)?.properties) && typeof parent === "string" && parent) {
                  children.set(parent, [...(children.get(parent) ?? []), row]);
                } else {
                  top.push(row);
                }
              }
              return (
                <tbody key={group.domain} id={focusDomainName === group.domain ? "capability-domain-focus-group" : undefined} data-testid="capability-group">
                  {!flat && (
                    <tr className="group">
                      <td colSpan={3} className="px-2 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8b90a0]">
                        <span className="inline-flex items-center gap-2">
                          {(() => {
                            const domainObj = objects.find((item) => item.type === "business_domain" && item.name === group.domain);
                            if (domainObj && structure.renamingId === domainObj.id) {
                              return (
                                <InlineRename
                                  value={domainObj.name}
                                  editing
                                  ariaLabel="Domain name"
                                  className="text-[12px] normal-case tracking-normal"
                                  onClose={() => structure.setRenamingId(null)}
                                  onSave={(name) => structure.rename(domainObj.id, name)}
                                />
                              );
                            }
                            if (domainObj && structure.canEdit) {
                              return (
                                <button
                                  type="button"
                                  data-testid={`list-domain-name-${domainObj.id}`}
                                  className="uppercase tracking-[0.12em]"
                                  onClick={(event) => { event.stopPropagation(); structure.setRenamingId(domainObj.id); }}
                                >
                                  {group.domain}
                                </button>
                              );
                            }
                            return <span>{group.domain}</span>;
                          })()}
                          <span className="font-normal">{group.rows.length}</span>
                          {(() => {
                            const domainObj = objects.find((item) => item.type === "business_domain" && item.name === group.domain);
                            if (!domainObj) return null;
                            return (
                              <>
                                {structure.canCreate ? (
                                  <button
                                    type="button"
                                    data-testid={`list-add-capability-${domainObj.id}`}
                                    className="normal-case tracking-normal font-medium text-[#5b4ce6] hover:underline"
                                    onClick={(event) => { event.stopPropagation(); structure.addCapability(domainObj.id); }}
                                  >
                                    + Capability
                                  </button>
                                ) : null}
                                <StructureKebab
                                  align="start"
                                  testId={`structure-menu-domain-${domainObj.id}`}
                                  ariaLabel={`Actions for ${domainObj.name}`}
                                  items={[
                                    { label: "Rename", icon: <Pencil size={14} />, hidden: !structure.canEdit, onClick: () => structure.setRenamingId(domainObj.id) },
                                    { label: "Add capability", icon: <Plus size={14} />, hidden: !structure.canCreate, onClick: () => structure.addCapability(domainObj.id) },
                                    { label: "Delete domain…", icon: <Trash2 size={14} />, variant: "danger", hidden: !structure.canDelete, onClick: () => structure.openDelete({ id: domainObj.id, kind: "domain", name: domainObj.name }) },
                                  ]}
                                />
                              </>
                            );
                          })()}
                        </span>
                      </td>
                    </tr>
                  )}
                  {structure.draft?.kind === "capability" && domainObjId(objects, group.domain) === structure.draft.domainId ? (
                    <tr data-testid="structure-create-capability-row">
                      <td colSpan={3} className="px-2 py-2" onClick={(event) => event.stopPropagation()}>
                        <InlineCreate
                          ariaLabel="New capability name"
                          placeholder="Capability name"
                          testId="structure-create-capability"
                          className="text-[13px]"
                          pending={structure.pending}
                          error={structure.error}
                          onCancel={structure.cancelDraft}
                          onSave={(name) => structure.commitDraft(name)}
                        />
                      </td>
                    </tr>
                  ) : null}
                  {top.map((row) => (
                    <ListRows key={row.id} row={row} childrenRows={children.get(row.id) ?? []} selectedId={selectedId} onOpen={openCapability} objects={objects} structure={structure} />
                  ))}
                </tbody>
              );
            })}
          </table>
        </>
      )}
    </div>
  );
}


function domainObjId(objects: readonly { id: string; type: string; name: string }[], name: string) {
  return objects.find((item) => item.type === "business_domain" && item.name === name)?.id ?? null;
}

function ListRows({
  row,
  childrenRows,
  selectedId,
  onOpen,
  objects,
  structure,
}: {
  row: { id: string; name: string; owner: string; supportedBy: { id: string; name: string }[]; gap: boolean };
  childrenRows: { id: string; name: string; owner: string; supportedBy: { id: string; name: string }[]; gap: boolean }[];
  selectedId?: string;
  onOpen: (id: string) => void;
  objects: readonly { id: string; type: string; name: string; properties?: Record<string, unknown> | null }[];
  structure: ReturnType<typeof useStructureActions>;
}) {
  return (
    <>
      <ListRow row={row} indent={false} selectedId={selectedId} onOpen={onOpen} objects={objects} structure={structure} />
      {childrenRows.map((child) => (
        <ListRow key={child.id} row={child} indent selectedId={selectedId} onOpen={onOpen} objects={objects} structure={structure} />
      ))}
      {structure.draft?.kind === "activity" && structure.draft.parentId === row.id ? (
        <tr data-testid="structure-create-activity-row" onClick={(event) => event.stopPropagation()}>
          <td className="px-2 py-2 pl-8" colSpan={3}>
            <InlineCreate
              ariaLabel="New activity name"
              placeholder="Activity name"
              testId="structure-create-activity"
              className="text-[13px]"
              pending={structure.pending}
              error={structure.error}
              onCancel={structure.cancelDraft}
              onSave={(name) => structure.commitDraft(name)}
            />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function ListRow({
  row,
  indent,
  selectedId,
  onOpen,
  objects,
  structure,
}: {
  row: { id: string; name: string; owner: string; supportedBy: { id: string; name: string }[]; gap: boolean };
  indent: boolean;
  selectedId?: string;
  onOpen: (id: string) => void;
  objects: readonly { id: string; type: string; name: string; properties?: Record<string, unknown> | null }[];
  structure: ReturnType<typeof useStructureActions>;
}) {
  const object = objects.find((item) => item.id === row.id);
  const activity = isActivity(object?.properties);
  const domainId = typeof object?.properties?.domain_id === "string" ? object.properties.domain_id : null;
  const parentId = typeof object?.properties?.parent_id === "string" ? object.properties.parent_id : null;
  const renaming = structure.renamingId === row.id;
  return (
    <tr
      onClick={() => onOpen(row.id)}
      className={cn("group cursor-pointer border-b border-[#f3f4f8] hover:bg-[#fafafb]", selectedId === row.id && "bg-[#f6f5ff]")}
    >
      <td className={cn("px-2 py-3 font-medium text-[#1c2230]", indent && "pl-8 font-normal")}>
        <span className="inline-flex items-center gap-2">
          {renaming ? (
            <span onClick={(event) => event.stopPropagation()}>
              <InlineRename
                value={row.name}
                editing
                ariaLabel={activity ? "Activity name" : "Capability name"}
                className="text-[13px]"
                onClose={() => structure.setRenamingId(null)}
                onSave={(name) => structure.rename(row.id, name)}
              />
            </span>
          ) : structure.canEdit ? (
            <button
              type="button"
              data-testid={activity ? `list-activity-name-${row.id}` : `list-capability-name-${row.id}`}
              className="text-left"
              onClick={(event) => { event.stopPropagation(); structure.setRenamingId(row.id); }}
            >
              {row.name}
            </button>
          ) : (
            <span>{row.name}</span>
          )}
          {!activity && structure.canCreate ? (
            <button
              type="button"
              data-testid={`list-add-activity-${row.id}`}
              className="text-[12px] font-medium text-[#5b4ce6] hover:underline"
              onClick={(event) => { event.stopPropagation(); structure.addActivity(row.id, domainId); }}
            >
              + Activity
            </button>
          ) : null}
          <StructureKebab
            align="start"
            testId={activity ? `structure-menu-activity-${row.id}` : `structure-menu-capability-${row.id}`}
            ariaLabel={`Actions for ${row.name}`}
            items={
              activity
                ? [
                    { label: "Rename", icon: <Pencil size={14} />, hidden: !structure.canEdit, onClick: () => structure.setRenamingId(row.id) },
                    { label: "Move to another capability…", icon: <ArrowRight size={14} />, hidden: !structure.canEdit, onClick: () => structure.openMove({ id: row.id, kind: "activity", name: row.name, domainId, parentId }) },
                    { label: "Delete activity…", icon: <Trash2 size={14} />, variant: "danger", hidden: !structure.canDelete, onClick: () => structure.openDelete({ id: row.id, kind: "activity", name: row.name, domainId, parentId }) },
                  ]
                : [
                    { label: "Rename", icon: <Pencil size={14} />, hidden: !structure.canEdit, onClick: () => structure.setRenamingId(row.id) },
                    { label: "Move to another domain…", icon: <ArrowRight size={14} />, hidden: !structure.canEdit, onClick: () => structure.openMove({ id: row.id, kind: "capability", name: row.name, domainId }) },
                    { label: "Add activity", icon: <Plus size={14} />, hidden: !structure.canCreate, onClick: () => structure.addActivity(row.id, domainId) },
                    { label: "Delete capability…", icon: <Trash2 size={14} />, variant: "danger", hidden: !structure.canDelete, onClick: () => structure.openDelete({ id: row.id, kind: "capability", name: row.name, domainId }) },
                  ]
            }
          />
        </span>
      </td>
      <td className="px-2 py-3">
        {row.gap ? (
          <span className="rounded-full bg-[#fff7ed] px-2 py-0.5 text-[11px] font-semibold text-[#c2410c]">No app</span>
        ) : (
          <span className="flex flex-wrap gap-1">
            {row.supportedBy.map((app) => (
              <span key={app.id} className="rounded-full bg-[#f3f4f8] px-2 py-0.5 text-[12px] text-[#3c4254]">{app.name}</span>
            ))}
          </span>
        )}
      </td>
      <td className="px-2 py-3">{row.owner || <span className="text-[#b0b4c0]">—</span>}</td>
    </tr>
  );
}
