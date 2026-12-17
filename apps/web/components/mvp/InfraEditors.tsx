"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { MinEAObject, Relationship, RelationshipCreate } from "@minea/types";
import { objectsApi, relationshipsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { applyCatalogWrite, catalogQueryKey, useModelCatalog, type WorkspaceCatalog } from "@/lib/use-model-catalog";
import type { InfraField } from "@/lib/infra/fields";
import { REGISTRY, SECTION_LABEL, type FieldDef, type RecordType } from "@/lib/fields/registry";
import { applyPatch, fieldIsRequired, readField, sameFieldValue, toPatch, type FieldEdge, type FieldRecord } from "@/lib/fields/save";
import { savesWaiting, trackSave } from "@/lib/fields/save-queue";
import { isFieldManagedEdge, relationCreateLabel } from "@/lib/fields/shared-links";
import { formatOwnershipLabel, ownershipIsValid, type OwnershipValue } from "@/lib/owner-fields";
import { displayVendor, formatDate, knownVendors, moneyLabel, rowFromObject, type CatalogRow } from "@/lib/model-catalog";
import { missingBySection } from "@/lib/fields/section-missing";
import { useCollapsedSections } from "@/lib/fields/collapsed-sections";
import { dollarsFromCents, readCostLines, runCents } from "@/lib/cost/math";
import { locationPresence } from "@/lib/infra/locations";
import { readRuntimeInfra } from "@/lib/infra/read";
import { useImpactGraph } from "@/lib/impact/use-impact-graph";
import { actsAsFlag, actsAsLabel, readActsAs } from "@/lib/ai/acts-as";
import { holdsDataLabel, readHoldsData, suggestedHoldsData, toggleHoldsData } from "@/lib/ai/sensitive";
import { emptyTypeHint } from "@/lib/relationship-targets";
import { domainSuggestions, resolveDomain } from "@/lib/capabilities";
import { friendlyError } from "@/lib/row-saving";
import { OWN_LOGIN, OWN_LOGIN_LABEL, SIGN_IN_EDGE, isIdentityProvider, orderSignInChoices, signInCounts, signInSuggestion, toggleSignInPick } from "@/lib/sign-in";
import { infraStatus } from "@/lib/infra/status";
import { OwnershipFields } from "@/components/ownership/OwnershipFields";
import { OwnerPicker } from "@/components/people/OwnerPicker";
import { CostSection } from "@/components/mvp/CostSection";
import { ActsAsPicker } from "@/components/mvp/ActsAsPicker";
import { AiFeaturesSection } from "@/components/mvp/AiFeaturesSection";
import { AddChip } from "@/components/mvp/pills";
import { ModelAccessPopover, ModelFamilyPopover, useFillVendor, vendorToFill } from "@/components/mvp/ModelFieldPickers";
import { usePermissions } from "@/lib/use-permissions";

function stored(object: MinEAObject, key: string): string {
  const value = (object.properties ?? {})[key];
  return typeof value === "string" ? value : "";
}

export function InfraFields({ object, fields }: { object: MinEAObject; fields: InfraField[] }) {
  return (
    <div>
      {fields.map((field) => (
        <InfraControl key={field.key} object={object} field={field} />
      ))}
    </div>
  );
}

export function InfraControl({
  object,
  field,
  compact,
}: {
  object: MinEAObject;
  field: InfraField;
  compact?: boolean;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const current = stored(object, field.key);
  const known = field.options?.some((option) => option.key === current) ?? false;
  const was = field.type === "enum" && current && !known ? current : "";
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(current);

  const save = async (next: string) => {
    setError("");
    const token = await getToken();
    if (!token || !orgSlug || !workspaceSlug) {
      setError("Not signed in");
      return;
    }
    try {
      const saved = await objectsApi.update(
        orgSlug,
        workspaceSlug,
        object.id,
        { properties: { [field.key]: next || null } },
        token
      );
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: saved });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    }
  };

  const control =
    field.type === "enum" ? (
      <select
        aria-label={field.label}
        value={known ? current : ""}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => save(event.target.value)}
        className="h-8 max-w-full rounded-lg border border-[#e6e8ee] bg-white px-2 text-[13px]"
      >
        <option value="">Not set</option>
        {(field.options ?? []).map((option) => (
          <option key={option.key} value={option.key}>{option.label}</option>
        ))}
      </select>
    ) : field.type === "date" ? (
      <input
        aria-label={field.label}
        type="date"
        defaultValue={current}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => save(event.target.value)}
        className="h-8 rounded-lg border border-[#e6e8ee] px-2 text-[13px]"
      />
    ) : (
      <input
        aria-label={field.label}
        value={draft}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== current) save(draft);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            save(draft);
          }
        }}
        className="h-8 w-full rounded-lg border border-[#e6e8ee] px-2 text-[13px]"
      />
    );

  if (compact) {
    return (
      <span onClick={(event) => event.stopPropagation()}>
        {control}
        {error && <span className="mt-1 block text-[11px] text-[#b42318]">{error}</span>}
      </span>
    );
  }

  return (
    <div className="py-1.5" onClick={(event) => event.stopPropagation()}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] text-[#8b90a0]">{field.label}</span>
        {control}
      </div>
      {was && <p className="mt-1 text-right text-[12px] text-[#8b90a0]">Was: {was}</p>}
      {error && <p className="mt-1 text-right text-[12px] text-[#b42318]">{error}</p>}
    </div>
  );
}

export function toFieldEdges(rels: { id: string; type: string; from_object_id: string; from_type: string; to_object_id: string; to_type: string }[]): FieldEdge[] {
  return rels.map((rel) => ({
    id: rel.id,
    type: rel.type,
    from_object_id: rel.from_object_id,
    from_type: rel.from_type,
    to_object_id: rel.to_object_id,
    to_type: rel.to_type,
  }));
}

export function asRecord(object: MinEAObject, edges: FieldEdge[]): FieldRecord {
  return {
    id: object.id,
    type: object.type,
    name: object.name,
    description: object.description,
    status: object.status,
    tags: object.tags ?? [],
    owner: object.owner,
    owner_team_id: object.owner_team_id,
    owner_team_name: object.owner_team_name,
    point_of_contact_id: object.point_of_contact_id,
    point_of_contact_name: object.point_of_contact_name,
    properties: { ...(object.properties ?? {}) },
    edges,
  };
}

function dateLabel(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return value;
  return formatDate(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function displayValue(def: FieldDef, record: FieldRecord, object: MinEAObject, edges: FieldEdge[], names: Map<string, string>): string {
  if (def.editor === "none") {
    if (def.key === "status_calc") return infraStatus(readRuntimeInfra(object), new Date()).label;
    return "";
  }
  const value = readField(def, record, edges);
  if (def.key === "acts_as") return actsAsLabel(value);
  if (def.key === "domain") return typeof value === "string" && value ? names.get(value) ?? "" : "";
  if (def.editor === "owner") {
    const owner = value as OwnershipValue;
    if (!owner.ownerTeamName.trim() && !owner.pointOfContactName.trim()) return "";
    return formatOwnershipLabel(owner.ownerTeamName, owner.pointOfContactName);
  }
  if (def.editor === "tags") return Array.isArray(value) ? value.join(", ") : "";
  if (def.editor === "choices") {
    const values = Array.isArray(value) ? value.map(String) : [];
    return values.map((item) => def.options?.find((option) => option.value === item)?.label ?? item).join(", ");
  }
  if (def.editor === "costLines") {
    const lines = readCostLines({ cost_lines: value });
    if (!lines?.length) return "";
    return `${moneyLabel(dollarsFromCents(runCents(lines)))}/yr`;
  }
  if (def.editor === "relation") {
    const ids = Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
    if (ids.length === 0 && def.key === "vendor") {
      const stored = record.properties.vendor;
      return displayVendor(typeof stored === "string" ? stored : "");
    }
    return ids.map((id) => (id === OWN_LOGIN ? OWN_LOGIN_LABEL : names.get(id) ?? id)).join(", ");
  }
  if (def.editor === "select") {
    const stored = value == null ? "" : String(value);
    return def.options?.find((option) => option.value === stored)?.label ?? stored;
  }
  if (def.editor === "date") return typeof value === "string" && value ? dateLabel(value) : "";
  if (value == null) return "";
  // Numbers (e.g. licence_count saved by Add's owners step) used to render blank.
  if (typeof value === "number") return Number.isFinite(value) ? value.toLocaleString("en-US") : "";
  return typeof value === "string" ? value : "";
}

function emptyInput(def: FieldDef, value: unknown): boolean {
  if (def.editor === "owner") return !ownershipIsValid(value as OwnershipValue);
  if (value == null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export function RecordFields({
  type,
  object,
  edges,
  row,
  omit = [],
  openKey,
  onOpenKey,
}: {
  type: RecordType;
  object: MinEAObject;
  edges: FieldEdge[];
  row?: CatalogRow;
  omit?: string[];
  openKey?: string | null;
  onOpenKey?: (key: string | null) => void;
}) {
  const { canEdit } = usePermissions();
  const catalog = useModelCatalog();
  const names = new Map((catalog.data?.objects ?? []).map((item) => [item.id, item.name]));
  const record = asRecord(object, edges);
  const groups: { section: FieldDef["section"]; fields: FieldDef[] }[] = [];
  for (const def of REGISTRY[type]) {
    if (omit.includes(def.key)) continue;
    if (def.showIf && !def.showIf({ properties: record.properties, type: record.type })) continue;
    // Sign-in for shows on a platform, and elsewhere only on a record others already sign in with.
    if (
      def.key === "sign_in_for" &&
      type !== "platform" &&
      !edges.some((edge) => edge.to_object_id === record.id && edge.type === SIGN_IN_EDGE)
    ) continue;
    const group = groups.find((item) => item.section === def.section);
    if (group) group.fields.push(def);
    else groups.push({ section: def.section, fields: [def] });
  }

  const missingRow = row ?? rowFromObject(object);
  const missingCounts = missingRow ? missingBySection(missingRow.missing, groups, REGISTRY[type]) : {};
  const [collapsed, setCollapsed] = useCollapsedSections();
  // A field opened directly (?focus=, a table's + Add) unfolds its section for this visit
  // only; the user's saved fold stays as it is until they click the header themselves.
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  const openSection = openKey ? groups.find((group) => group.fields.some((def) => def.key === openKey))?.section : undefined;
  useEffect(() => {
    if (!openSection) return;
    setRevealed((current) => (current.has(openSection) ? current : new Set(current).add(openSection)));
  }, [openSection]);

  return (
    <div>
      {groups.map((group, index) => {
        const missing = missingCounts[group.section] ?? 0;
        // A field opened from elsewhere (e.g. the badge or a row action) always shows.
        const open = !collapsed.has(group.section) || revealed.has(group.section) || group.section === openSection;
        const bodyId = `record-section-${record.id}-${group.section}`;
        return (
          <section key={group.section} data-section={group.section} className={index === 0 ? "" : "border-t border-[#eceef3]"}>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => {
                if (revealed.has(group.section)) {
                  setRevealed((current) => {
                    const next = new Set(current);
                    next.delete(group.section);
                    return next;
                  });
                }
                setCollapsed(group.section, open);
              }}
              className="flex w-full items-center gap-1.5 rounded-md py-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5b4ce6]/40"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#8b90a0"
                strokeWidth="2.2"
                aria-hidden="true"
                className={`flex-shrink-0 transition-transform ${open ? "" : "-rotate-90"}`}
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
              <h3 className="text-[13px] font-semibold text-[#1c2230]">{SECTION_LABEL[group.section]}</h3>
              {missing > 0 && <span className="ml-auto text-[12px] text-[#b45309]">{missing} missing</span>}
            </button>
            {open && (
              <div id={bodyId} className="pb-3">
              {group.fields.map((def) =>
                def.editor === "costLines" && row ? (
                  <CostSection key={def.key} row={row} onSaved={() => undefined} readOnly={!canEdit} />
                ) : def.key === "ai_features" ? (
                  <div key={def.key} data-field-key={def.key}>
                    <AiFeaturesSection object={object} edges={edges} names={names} readOnly={!canEdit} />
                  </div>
                ) : (
                  <div key={def.key} data-field-key={def.key}>
                    <InlineField
                      def={def}
                      object={object}
                      edges={edges}
                      names={names}
                      suggestion={def.key === "vendor" ? row?.suggestion : null}
                      forceOpen={openKey === def.key}
                      onCloseEdit={() => onOpenKey?.(null)}
                    />
                  </div>
                )
              )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function InlineField({
  def,
  object,
  edges,
  names,
  suggestion,
  bare,
  forceOpen,
  onCloseEdit,
}: {
  def: FieldDef;
  object: MinEAObject;
  edges: FieldEdge[];
  names?: Map<string, string>;
  suggestion?: string | null;
  bare?: boolean;
  forceOpen?: boolean;
  onCloseEdit?: () => void;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const { canEdit } = usePermissions();
  const queryClient = useQueryClient();
  const catalog = useModelCatalog();
  const impact = useImpactGraph();
  const record = asRecord(object, edges);
  const lookup = names ?? new Map((catalog.data?.objects ?? []).map((item) => [item.id, item.name]));
  const shown = (() => {
    if (def.key === "items_there" || def.key === "apps_affected") {
      const apps = new Set(
        (catalog.data?.rows ?? []).filter((row) => row.kind === "application").map((row) => row.id)
      );
      const presence = locationPresence(object.id, impact.relationships, impact.nodes, impact.edges, apps);
      const count = def.key === "items_there" ? presence.items : presence.apps;
      return count > 0 ? String(count) : "";
    }
    return displayValue(def, record, object, edges, lookup);
  })();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const fillVendor = useFillVendor();
  const [dismissed, setDismissed] = useState(false);
  const cancelRef = useRef(false);
  const dirtyRef = useRef(false);

  const openFromCurrent = () => {
    const current = readField(def, record, edges);
    if (def.key === "domain") setDraft(typeof current === "string" && current ? lookup.get(current) ?? "" : "");
    else setDraft(Array.isArray(current) ? current.join(", ") : current == null ? "" : String(current));
    setError("");
    cancelRef.current = false;
    dirtyRef.current = false;
    setEditing(true);
  };

  useEffect(() => {
    if (!forceOpen || !canEdit) return;
    openFromCurrent();
    // Opens once when the host link asks; a later catalog update must not reset the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceOpen, canEdit]);

  const close = () => {
    setEditing(false);
    setError("");
    onCloseEdit?.();
  };

  const [savingVendor, setSavingVendor] = useState(false);
  const acceptVendor = async (vendorName: string) => {
    if (savingVendor) return;
    setSavingVendor(true);
    try {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      const party = await ensureExternalParty(vendorName, catalog.data?.objects ?? [], orgSlug, workspaceSlug, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: party });
      await persist(party.id, party.name);
    } catch (err) {
      setError(`Couldn't save: ${err instanceof Error ? err.message : "Could not save"}`);
    } finally {
      setSavingVendor(false);
    }
  };

  const persist = async (value: unknown, label?: string) => {
    if (sameFieldValue(readField(def, record, edges), value)) {
      close();
      return;
    }
    if (fieldIsRequired(def, record) && emptyInput(def, value)) {
      setError("Required");
      return;
    }
    const created: Relationship[] = [];
    const preexisting = new Set<string>();
    const deleted: string[] = [];
    let removed: Relationship[] = [];
    let pending: Relationship[] = [];
    let token: string | null = null;
    if (def.editor === "relation") setEditing(false);
    try {
      const typeOf = (id: string) => {
        const fresh =
          orgSlug && workspaceSlug
            ? queryClient.getQueryData<WorkspaceCatalog>(catalogQueryKey(orgSlug, workspaceSlug))
            : undefined;
        const objects = fresh?.objects ?? catalog.data?.objects ?? [];
        return objects.find((item) => item.id === id)?.type;
      };
      const patch = toPatch(
        def,
        value,
        record,
        edges,
        def.key === "vendor" ? label ?? lookup.get(String(Array.isArray(value) ? value[0] : value)) : undefined,
        typeOf
      );
      const applied = applyPatch(record, patch, edges);
      const optimistic = {
        ...object,
        name: applied.name ?? object.name,
        description: applied.description,
        status: (applied.status ?? object.status) as MinEAObject["status"],
        tags: applied.tags ?? [],
        owner: applied.owner ?? undefined,
        owner_team_id: applied.owner_team_id,
        owner_team_name: applied.owner_team_name,
        point_of_contact_id: applied.point_of_contact_id,
        point_of_contact_name: applied.point_of_contact_name,
        properties: applied.properties,
      } as MinEAObject;
      const catalogRels = catalog.data?.relationships ?? [];
      for (const rel of catalogRels) preexisting.add(rel.id);
      removed = (patch.removeRelIds ?? [])
        .map((id) => catalogRels.find((rel) => rel.id === id))
        .filter((rel): rel is Relationship => Boolean(rel));
      pending = (patch.addRel ?? []).map((rel, index) => optimisticRelationship(rel, index, object));
      if (orgSlug && workspaceSlug) {
        if (patch.object) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: optimistic });
        for (const rel of removed) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: rel.id });
        for (const rel of pending) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: rel });
      }
      token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      for (const rel of patch.addRel ?? []) {
        created.push(await relationshipsApi.create(orgSlug, workspaceSlug, rel, token));
      }
      for (const rel of pending) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: rel.id });
      for (const rel of created) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: rel });
      const kept = new Set(created.map((rel) => rel.id));
      for (const id of patch.removeRelIds ?? []) {
        if (kept.has(id)) continue;
        await relationshipsApi.delete(orgSlug, workspaceSlug, id, token);
        deleted.push(id);
      }
      if (patch.object) {
        const body = patch.object;
        const auth = token;
        const saved = await trackSave(object.id, () => objectsApi.update(orgSlug, workspaceSlug, object.id, body, auth));
        if (savesWaiting(object.id) === 0) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: saved });
      }
      if (def.editor === "owner") {
        queryClient.invalidateQueries({ queryKey: ["teams", orgSlug, workspaceSlug] });
        queryClient.invalidateQueries({ queryKey: ["people-teams", orgSlug, workspaceSlug] });
        queryClient.invalidateQueries({ queryKey: ["people-contacts", orgSlug, workspaceSlug] });
      }
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug] });
      queryClient.invalidateQueries({ queryKey: ["object", orgSlug, workspaceSlug, object.id] });
      queryClient.invalidateQueries({ queryKey: ["relationships"] });
      close();
    } catch (err) {
      if (orgSlug && workspaceSlug) {
        if (token && deleted.length === 0) {
          for (const rel of created) {
            // A create that matched a link that was already there returns that link: keep it.
            if (preexisting.has(rel.id)) continue;
            try {
              await relationshipsApi.delete(orgSlug, workspaceSlug, rel.id, token);
            } catch {
              // A failed rollback must not hide the original save error.
            }
            applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: rel.id });
          }
        }
        for (const rel of removed.filter((item) => !deleted.includes(item.id))) {
          applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: rel });
        }
        for (const rel of pending) applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: rel.id });
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object });
        queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
      }
      setError(`Couldn't save: ${friendlyError(err)}`);
    }
  };

  const commitText = (raw: string) => {
    if (cancelRef.current) return;
    if (!dirtyRef.current) {
      close();
      return;
    }
    if (def.key === "domain") {
      void saveDomain(raw);
      return;
    }
    const next = def.editor === "tags" ? raw.split(",").map((item) => item.trim()).filter(Boolean) : raw;
    void persist(next);
  };

  // Domain: free text with suggestions; an unknown name creates the business_domain it points at.
  const saveDomain = async (raw: string) => {
    const resolved = resolveDomain(raw, catalog.data?.objects ?? []);
    if ("clear" in resolved) return persist("");
    if ("id" in resolved) return persist(resolved.id);
    try {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      const created = await objectsApi.create(orgSlug, workspaceSlug, { type: "business_domain", name: resolved.create, properties: {} }, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: created });
      lookup.set(created.id, created.name);
      await persist(created.id);
    } catch (err) {
      setError(`Couldn't save: ${err instanceof Error ? err.message : "Could not save"}`);
    }
  };

  const start = () => {
    if (!canEdit || def.editor === "none" || def.editor === "costLines") return;
    if (def.editor === "custom" && def.key !== "acts_as") return;
    openFromCurrent();
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelRef.current = true;
      close();
    }
    if (event.key === "Enter" && (def.editor !== "longtext" || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      commitText(event.currentTarget.value);
    }
  };

  const valueClass = bare
    ? "truncate text-left text-[18px] font-semibold text-[#1c2230]"
    : "text-right text-[13px] text-[#1c2230]";
  const shared = def.source.kind === "rel" && isFieldManagedEdge(def.source.edge);
  const label = bare ? null : (
    <span className="text-[13px] text-[#6b7289]" title={shared ? "Shown in Relationships" : undefined}>{def.label}</span>
  );
  let editor: ReactNode = null;
  if (editing && def.key === "model_family") {
    editor = (
      <ModelFamilyPopover
        modelName={object.name}
        current={String(readField(def, record, edges) ?? "")}
        onCancel={close}
        onPick={(label, family) => {
          void persist(label);
          // Vendor follows the family only while the model has none; a set vendor is never replaced.
          const hasVendor =
            edges.some((edge) => edge.from_object_id === object.id && edge.type === "supplied_by") ||
            Boolean(String((object.properties ?? {}).vendor ?? "").trim());
          const vendor = vendorToFill(family, hasVendor);
          if (vendor) void fillVendor(object, vendor).catch((err) => setError(`Couldn't set vendor: ${friendlyError(err)}`));
        }}
      />
    );
  } else if (editing && def.editor === "select") {
    editor = (
      <select
        aria-label={def.label}
        autoFocus
        value={String(readField(def, record, edges) ?? "")}
        onChange={(event) => void persist(event.target.value)}
        onBlur={() => close()}
        onKeyDown={(event) => {
          if (event.key === "Escape") close();
        }}
        className="h-8 max-w-[220px] rounded-lg border border-[#e6e8ee] bg-white px-2 text-[13px]"
      >
        <option value="">Not set</option>
        {(def.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    );
  } else if (editing && (def.editor === "text" || def.editor === "number" || def.editor === "date" || def.editor === "tags")) {
    editor = (
      <input
        aria-label={def.label}
        autoFocus
        type={def.editor === "date" ? "date" : def.editor === "number" ? "number" : "text"}
        value={draft}
        onChange={(event) => {
          dirtyRef.current = true;
          setDraft(event.target.value);
        }}
        onBlur={(event) => commitText(event.currentTarget.value)}
        onKeyDown={onKey}
        list={def.key === "domain" ? `domain-suggestions-${object.id}` : undefined}
        placeholder={def.key === "domain" ? "e.g. Sell, Finance" : undefined}
        className="h-8 w-[220px] max-w-full rounded-lg border border-[#e6e8ee] px-2 text-[13px]"
      />
    );
    if (def.key === "domain") {
      editor = (
        <>
          {editor}
          <datalist id={`domain-suggestions-${object.id}`}>
            {domainSuggestions(catalog.data?.objects ?? []).map((name) => <option key={name} value={name} />)}
          </datalist>
        </>
      );
    }
  } else if (editing && def.editor === "longtext") {
    editor = (
      <textarea
        aria-label={def.label}
        autoFocus
        value={draft}
        onChange={(event) => {
          dirtyRef.current = true;
          setDraft(event.target.value);
        }}
        onBlur={(event) => commitText(event.currentTarget.value)}
        onKeyDown={onKey}
        className="min-h-[72px] w-full rounded-lg border border-[#e6e8ee] px-2 py-1 text-[13px]"
      />
    );
  } else if (editing && def.editor === "owner") {
    const current = readField(def, record, edges) as OwnershipValue;
    editor = (
      <OwnerPopover
        value={current}
        required={fieldIsRequired(def, record)}
        onCancel={close}
        onSave={(value) => void persist(value)}
      />
    );
  } else if (editing && def.editor === "ownerRef" && def.ref) {
    const ref = def.ref;
    const stored = record.properties[ref.idKey];
    const id = typeof stored === "string" ? stored : "";
    const kind = ref.kindKey ? (record.properties[ref.kindKey] === "team" ? "team" : "person") : ref.mode === "team" ? "team" : "person";
    const name = String(readField(def, record, edges) ?? "");
    editor = (
      <div className="w-[260px] text-left">
        <OwnerPicker
          mode={ref.mode}
          label={def.label}
          autoFocus
          defaultOpen
          noneLabel="Not set"
          value={id ? { kind, id, name } : null}
          legacyName={id ? null : name}
          onDismiss={close}
          onPick={(pick) => void persist(pick ?? "")}
        />
      </div>
    );
  } else if (editing && def.editor === "choices") {
    editor = (
      <ChoicesPopover
        def={def}
        value={readField(def, record, edges)}
        onCancel={close}
        onSave={(value) => void persist(value)}
      />
    );
  } else if (editing && def.key === "acts_as") {
    editor = (
      <ActsAsPicker
        value={readActsAs(readField(def, record, edges))}
        onCancel={close}
        onSave={(value) => void persist(value)}
      />
    );
  } else if (editing && def.key === "runs_on" && object.type === "ai_model") {
    editor = (
      <ModelAccessPopover
        selfId={object.id}
        selfType={object.type}
        value={readField(def, record, edges)}
        onCancel={close}
        onSave={(value) => void persist(value)}
      />
    );
  } else if (editing && def.editor === "relation" && def.source.kind === "rel") {
    editor = (
      <RelationPopover
        def={def}
        value={readField(def, record, edges)}
        selfId={object.id}
        onCancel={close}
        onSave={(value, label) => void persist(value, label)}
      />
    );
  }

  const actsFlag = !editing && def.key === "acts_as" ? actsAsFlag(readField(def, record, edges)) : null;
  const signInHint =
    def.key === "signs_in_with" && !shown && !editing
      ? signInSuggestion(object, catalog.data?.objects ?? [], catalog.data?.relationships ?? [])
      : null;
  const holdsSuggestion = def.key === "holds_data" && !shown && !editing ? suggestedHoldsData(record) : [];

  return (
    <div className={bare ? "" : "py-1.5"} title={def.readOnlyReason}>
      <div className={bare ? "" : "flex items-start justify-between gap-3"}>
        {label}
        <div className={bare ? "" : "text-right"}>
          {editor ?? (
            shown ? (
              canEdit ? (
                <button type="button" onClick={start} className={valueClass}>
                  {shown}
                </button>
              ) : (
                <span className={valueClass}>{shown}</span>
              )
            ) : !canEdit || def.editor === "none" ? (
              <span className="text-[13px] text-[#b0b4c0]">—</span>
            ) : (
              <AddChip label="Add" onClick={start} />
            )
          )}
          {actsFlag && <p className="mt-1 text-[12px] text-[#b45309]">{actsFlag}</p>}
          {holdsSuggestion.length > 0 && (
            <p className="mt-1 text-[12px] text-[#8b90a0]">
              Suggested from {record.type === "cloud_service" ? "platform type" : "category"}: {holdsDataLabel(holdsSuggestion)}
              {canEdit && (
                <>
                  {" · "}
                  <button type="button" className="text-[#5b4ce6]" onClick={() => void persist(holdsSuggestion)}>Accept</button>
                </>
              )}
            </p>
          )}
          {signInHint && !dismissed && (
            <p className="mt-1 text-[12px] text-[#8b90a0]">
              {signInHint.hint}
              {canEdit && signInHint.provider && (
                <>
                  {": "}
                  <button type="button" className="text-[#5b4ce6]" onClick={() => void persist([signInHint.provider!.id])}>
                    {signInHint.provider.name}
                  </button>
                  {" · "}
                  <button type="button" className="text-[#6b7289]" onClick={() => setDismissed(true)}>Dismiss</button>
                </>
              )}
            </p>
          )}
          {error && <p className="mt-1 text-[12px] text-[#b42318]">{error}</p>}
          {canEdit && def.key === "vendor" && !shown && !editing && suggestion && !dismissed && (
            <p className="mt-1 text-[12px] text-[#8b90a0]">
              Suggested: {suggestion}
              {" · "}
              <button type="button" className="text-[#5b4ce6] disabled:opacity-50" disabled={savingVendor} onClick={() => void acceptVendor(suggestion)}>Accept</button>
              {" · "}
              <button type="button" className="text-[#6b7289]" onClick={() => setDismissed(true)}>Dismiss</button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function optimisticRelationship(rel: RelationshipCreate, index: number, object: MinEAObject): Relationship {
  return {
    id: `optimistic-${index}-${rel.from_object_id}-${rel.to_object_id}`,
    workspace_id: object.workspace_id,
    org_id: object.org_id,
    type: rel.type,
    from_object_id: rel.from_object_id,
    from_type: rel.from_type,
    to_object_id: rel.to_object_id,
    to_type: rel.to_type,
    attributes: rel.attributes ?? {},
    created_at: new Date().toISOString(),
  };
}

function ChoicesPopover({
  def,
  value,
  onSave,
  onCancel,
}: {
  def: FieldDef;
  value: unknown;
  onSave: (value: string[]) => void;
  onCancel: () => void;
}) {
  const holds = def.key === "holds_data";
  const initial = Array.isArray(value) ? value.map(String) : [];
  const [picked, setPicked] = useState<string[]>(holds ? readHoldsData(initial) : initial);
  const toggle = (item: string) =>
    setPicked((current) =>
      holds
        ? toggleHoldsData(readHoldsData(current), item as Parameters<typeof toggleHoldsData>[1])
        : current.includes(item)
          ? current.filter((entry) => entry !== item)
          : (def.options ?? []).map((option) => option.value).filter((entry) => entry === item || current.includes(entry))
    );
  return (
    <div className="relative">
      <button type="button" aria-label="Close" className="fixed inset-0 z-10 cursor-default" onClick={onCancel} />
      <div
        className="absolute right-0 z-20 w-[220px] rounded-lg border border-[#e6e8ee] bg-white p-3 text-left shadow-lg"
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
      >
        {(def.options ?? []).map((option, index) => (
          <label key={option.value} className="flex items-center gap-2 py-1 text-[13px] text-[#1c2230]">
            <input type="checkbox" autoFocus={index === 0} checked={picked.includes(option.value)} onChange={() => toggle(option.value)} />
            {option.label}
          </label>
        ))}
        <div className="mt-2 flex items-center justify-end gap-2">
          <button type="button" className="text-[12px] text-[#6b7289]" onClick={onCancel}>Cancel</button>
          <button type="button" className="rounded-md bg-[#5b4ce6] px-2 py-1 text-[12px] font-semibold text-white" onClick={() => onSave(picked)}>Save</button>
        </div>
      </div>
    </div>
  );
}

function OwnerPopover({
  value,
  required,
  onSave,
  onCancel,
}: {
  value: OwnershipValue;
  required: boolean;
  onSave: (value: OwnershipValue) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Close owner"
        className="fixed inset-0 z-10 cursor-default"
        onClick={() => {
          if (sameFieldValue(value, draft)) onCancel();
          else onSave(draft);
        }}
      />
      <div className="absolute right-0 z-20 w-[280px] rounded-lg border border-[#e6e8ee] bg-white p-3 text-left shadow-lg" onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }}>
        <OwnershipFields value={draft} onChange={setDraft} required={required} keepContactOnTeamChange />
      </div>
    </div>
  );
}

function sameVendorName(left: string, right: string) {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

async function ensureExternalParty(
  name: string,
  objects: MinEAObject[],
  orgSlug: string,
  workspaceSlug: string,
  token: string
) {
  const found = objects.find((item) => item.type === "external_party" && sameVendorName(item.name, name));
  if (found) return found;
  return objectsApi.create(orgSlug, workspaceSlug, { type: "external_party", name: name.trim(), properties: {} }, token);
}

function RelationPopover({
  def,
  value,
  selfId,
  onSave,
  onCancel,
}: {
  def: FieldDef;
  value: unknown;
  selfId: string;
  onSave: (value: unknown, label?: string) => void;
  onCancel: () => void;
}) {
  const source = def.source.kind === "rel" ? def.source : null;
  const catalog = useModelCatalog();
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>(Array.isArray(value) ? value.map(String) : value ? [String(value)] : []);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  if (!source) return null;
  const needle = query.trim().toLowerCase();
  const objects = catalog.data?.objects ?? [];
  const signIn = def.key === "signs_in_with";
  const matching = objects.filter(
    (item) => item.id !== selfId && source.target.includes(item.type) && (!needle || item.name.toLowerCase().includes(needle))
  );
  const choices = signIn ? orderSignInChoices(matching, signInCounts(catalog.data?.relationships ?? []), isIdentityProvider) : matching;
  const showOwnLogin = signIn && (!needle || OWN_LOGIN_LABEL.toLowerCase().includes(needle) || "no sso".includes(needle));
  const partyNames = new Set(
    objects.filter((item) => item.type === "external_party").map((item) => item.name.trim().toLowerCase())
  );
  const textNames = def.key === "vendor"
    ? knownVendors(catalog.data?.rows ?? []).filter(
        (name) => !partyNames.has(name.trim().toLowerCase()) && (!needle || name.toLowerCase().includes(needle))
      )
    : [];
  const creatable =
    source.target.length === 1
      ? source.target.find((target) => target === "cloud_service" || target === "model" || target === "location")
      : undefined;
  const canCreate = def.key === "vendor" || Boolean(creatable);
  const createLabel = relationCreateLabel(source.target, query, [...choices.map((item) => item.name), ...textNames]);
  const noOptions = objects.every((item) => item.id === selfId || !source.target.includes(item.type));
  const choose = (id: string, label?: string) => {
    if (pending) return;
    if (source.single) {
      setQuery("");
      onSave(id, label);
      return;
    }
    if (signIn) {
      setPicked((current) => toggleSignInPick(current, id));
      return;
    }
    setPicked((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  };
  const pickVendorName = async (vendorName: string) => {
    if (pending || !orgSlug || !workspaceSlug) return;
    setPending(true);
    setQuery("");
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const party = await ensureExternalParty(vendorName, objects, orgSlug, workspaceSlug, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: party });
      onSave(party.id, party.name);
    } catch (err) {
      setPending(false);
      setError(err instanceof Error ? err.message : "Could not create");
    }
  };
  const createNamed = async () => {
    const name = query.trim();
    if (!name || !creatable || !orgSlug || !workspaceSlug || pending) return;
    setPending(true);
    setQuery("");
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const created = await objectsApi.create(orgSlug, workspaceSlug, {
        type: creatable,
        name,
        properties: creatable === "location" ? { location_type: "other" } : {},
      }, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: created });
      if (source.single) onSave(created.id);
      else setPicked((current) => [...current, created.id]);
    } catch (err) {
      setPending(false);
      setError(err instanceof Error ? err.message : "Could not create");
    }
  };

  // Esc and click-outside both keep the ticked items, like closing a menu.
  const finish = () => {
    const next = source.single ? (picked[0] ?? "") : picked;
    if (sameFieldValue(value, next)) onCancel();
    else onSave(next);
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Close"
        className="fixed inset-0 z-10 cursor-default"
        onClick={finish}
      />
      <div
        className="absolute right-0 z-20 w-[260px] rounded-lg border border-[#e6e8ee] bg-white p-2 text-left shadow-lg"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          finish();
        }}
      >
        <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={noOptions && canCreate ? "Type a name to create" : "Search"} className="mb-2 h-8 w-full rounded-md border border-[#e6e8ee] px-2 text-[13px]" />
        <div className="max-h-48 space-y-1 overflow-y-auto">
          {showOwnLogin && (
            <button type="button" onClick={() => choose(OWN_LOGIN)} className="block w-full rounded-md border-b border-[#f3f4f8] px-2 py-1.5 text-left text-[13px] hover:bg-[#fafafb]">
              <span className="mr-2">{picked.includes(OWN_LOGIN) ? "✓" : ""}</span>
              {OWN_LOGIN_LABEL}
            </button>
          )}
          {choices.slice(0, 8).map((item) => (
            <button key={item.id} type="button" onClick={() => choose(item.id, def.key === "vendor" ? item.name : undefined)} className="block w-full rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-[#fafafb]">
              {!source.single && <span className="mr-2">{picked.includes(item.id) ? "✓" : ""}</span>}
              {item.name}
            </button>
          ))}
          {textNames.slice(0, 8).map((name) => (
            <button key={name} type="button" disabled={pending} onClick={() => void pickVendorName(name)} className="block w-full rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-[#fafafb] disabled:opacity-50">
              {name}
            </button>
          ))}
          {choices.length === 0 && textNames.length === 0 && !createLabel && !noOptions && !showOwnLogin && (
            <p className="px-2 py-2 text-[12px] text-[#8b90a0]">Nothing matches.</p>
          )}
        </div>
        {noOptions && !canCreate && (
          <p className="px-2 py-2 text-[12px] text-[#8b90a0]">{emptyTypeHint(source.target[0] ?? "")}</p>
        )}
        {createLabel && !pending && (
          <button
            type="button"
            className="mt-2 text-[12px] font-medium text-[#5b4ce6]"
            onClick={() => void (def.key === "vendor" ? pickVendorName(query.trim()) : createNamed())}
          >
            {createLabel}
          </button>
        )}
        {error && <p className="mt-1 text-[12px] text-[#b42318]">{error}</p>}
      </div>
    </div>
  );
}
