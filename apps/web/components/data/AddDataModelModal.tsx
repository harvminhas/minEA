"use client";

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Plus, X } from "lucide-react";
import type { MinEAObject, ObjectListResponse } from "@minea/types";
import { Dialog } from "@/components/ui/Dialog";
import { OwnerPicker, type OwnerPick } from "@/components/people/OwnerPicker";
import { SensitivityTagPicker } from "@/components/data/SensitivityTagPicker";
import { SystemOfRecordPicker, type PickerAnchor } from "@/components/data/SystemOfRecordPicker";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { dataApi, objectsApi } from "@/lib/api-client";
import {
  addEntitiesToDomainRollup,
  applySorSetToCache,
  dataModelRelationshipsKey,
  dataObjectListKey,
  entityDetailToObject,
  insertEntitiesIntoList,
} from "@/lib/data-model-cache";
import { parseBusinessObjectPaste, parseDomainPaste } from "@/lib/data-model-paste";
import type { SorApp } from "@/lib/entity-sor";
import { cn } from "@/lib/utils";

export type AddDataModelStep = "domains" | "objects";

const UNASSIGNED = "";
const NEW_DOMAIN_PREFIX = "new:";

interface DomainCard {
  key: string;
  name: string;
  owner: OwnerPick | null;
  duplicate: boolean;
}

interface ObjectCard {
  key: string;
  name: string;
  /** "" = Unassigned, a domain id, or "new:<name>" for a domain named in the paste that doesn't exist yet. */
  domain: string;
  sensitivity: string;
  /** Systems of Record (a business object can be mastered in several systems). */
  sors: SorApp[];
  description: string;
  showDescription: boolean;
  duplicate: boolean;
}

let seq = 0;
const nextKey = () => `dm-${Date.now().toString(36)}-${++seq}`;
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function anchorOf(el: HTMLElement): PickerAnchor {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
}

/**
 * Add Apps-style "Add from list" for the Data model: one input per step, pasted lists turn into
 * staging cards (optional owner for domains; domain, sensitivity, System of Record and description
 * for business objects), then everything is created in one go.
 */
export function AddDataModelModal({
  initialStep = "domains",
  initialDomainId = null,
  lockedDomainId = null,
  domains,
  existingObjectNames,
  applications,
  onClose,
  onChanged,
}: {
  initialStep?: AddDataModelStep;
  /** Pre-select this domain on business object cards. */
  initialDomainId?: string | null;
  /**
   * Domain-scoped mode (opened from a domain rail or the domain detail drawer): every business object
   * is added under this domain, the tab bar and per-card Domain pickers are hidden.
   */
  lockedDomainId?: string | null;
  domains: { id: string; name: string }[];
  existingObjectNames: string[];
  applications: MinEAObject[];
  onClose: () => void;
  /** Called after anything was created so the page can refresh. */
  onChanged: () => void;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();

  const [step, setStep] = useState<AddDataModelStep>(initialStep);
  const [domainInput, setDomainInput] = useState("");
  const [objectInput, setObjectInput] = useState("");
  const [domainCards, setDomainCards] = useState<DomainCard[]>([]);
  const [objectCards, setObjectCards] = useState<ObjectCard[]>([]);
  /** Domains created in step 1 during this modal session (offered for continuation). */
  const [createdDomains, setCreatedDomains] = useState<{ id: string; name: string }[]>([]);
  const [domainsDone, setDomainsDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extraApps, setExtraApps] = useState<MinEAObject[]>([]);
  const [sorPicker, setSorPicker] = useState<{ target: string; name: string; currentAppId: string | null; currentAppIds?: string[]; anchor: PickerAnchor } | null>(null);
  const [allDomain, setAllDomain] = useState<string>("__pick__");
  /** Domain pre-selected on new cards (from the opener, or the single domain just created in step 1). */
  const [preferredDomainId, setPreferredDomainId] = useState<string | null>(initialDomainId);
  /** Set when continuing from the domains success state: the modal stays focused on business objects. */
  const [continuedFromDomains, setContinuedFromDomains] = useState(false);
  const scoped = Boolean(lockedDomainId);
  const lockedDomainName = lockedDomainId ? domains.find((d) => d.id === lockedDomainId)?.name ?? null : null;
  const domainInputRef = useRef<HTMLInputElement>(null);
  const objectInputRef = useRef<HTMLInputElement>(null);

  // Domains available in selects: existing + just created.
  const allDomains = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of domains) map.set(d.id, d.name);
    for (const d of createdDomains) map.set(d.id, d.name);
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [domains, createdDomains]);

  const domainIdByName = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of allDomains) m.set(norm(d.name), d.id);
    return m;
  }, [allDomains]);

  const existingDomainNames = useMemo(
    () => [...allDomains.map((d) => d.name), ...domainCards.map((c) => c.name)],
    [allDomains, domainCards]
  );

  useEffect(() => {
    setTimeout(() => (step === "domains" ? domainInputRef.current : objectInputRef.current)?.focus(), 30);
  }, [step]);

  // ── Step 1: domains ────────────────────────────────────────────────────────
  const stageDomains = (text: string) => {
    const parsed = parseDomainPaste(text, allDomains.map((d) => d.name));
    if (parsed.length === 0) return;
    setDomainCards((prev) => {
      const have = new Set(prev.map((c) => norm(c.name)));
      const add = parsed
        .filter((p) => !have.has(norm(p.name)))
        .map((p) => ({ key: nextKey(), name: p.name, owner: null, duplicate: p.duplicateExisting }));
      return [...prev, ...add];
    });
    setDomainInput("");
    setError(null);
  };

  const onDomainPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!/[\r\n\t,;]/.test(pasted)) return;
    e.preventDefault();
    stageDomains([domainInput, pasted].filter(Boolean).join("\n"));
  };

  const newDomainCards = domainCards.filter((c) => !c.duplicate && c.name.trim());

  const createDomains = async () => {
    if (newDomainCards.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    let token: string | null = null;
    try {
      token = await getToken();
    } catch {
      token = null;
    }
    const results = await Promise.allSettled(
      newDomainCards.map(async (card) => {
        const created = await dataApi.createDomain(
          orgSlug,
          workspaceSlug,
          { name: card.name.trim(), ...(card.owner ? { owning_team: card.owner.name } : {}) },
          token!
        );
        if (card.owner) {
          try {
            await objectsApi.update(
              orgSlug,
              workspaceSlug,
              created.id,
              { owner_team_id: card.owner.id, owner_team_name: card.owner.name },
              token!
            );
          } catch {
            // owning_team text is already saved; the id link can be set from the domain details.
          }
        }
        return { card, created };
      })
    );
    const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const failedKeys = new Set(newDomainCards.filter((_, i) => results[i].status === "rejected").map((c) => c.key));
    if (ok.length > 0) {
      const rows: MinEAObject[] = ok.map(({ card, created }) => ({
        id: created.id,
        workspace_id: created.workspace_id,
        org_id: created.org_id,
        type: "data_domain",
        name: created.name,
        description: created.description ?? null,
        status: null,
        tags: [],
        properties: { ...(card.owner ? { owning_team: card.owner.name } : {}) },
        ...(card.owner ? { owner_team_id: card.owner.id, owner_team_name: card.owner.name } : {}),
        created_at: created.created_at,
        updated_at: created.updated_at,
      }));
      queryClient.setQueryData<ObjectListResponse>(["objects", orgSlug, workspaceSlug, "data_domain"], (old) => {
        if (!old) return old;
        const ids = new Set(old.items.map((o) => o.id));
        const fresh = rows.filter((r) => !ids.has(r.id));
        return { ...old, items: [...old.items, ...fresh], total: (old.total ?? old.items.length) + fresh.length };
      });
      setCreatedDomains((prev) => [...prev, ...ok.map(({ created }) => ({ id: created.id, name: created.name }))]);
      onChanged();
    }
    setBusy(false);
    if (failedKeys.size > 0) {
      const firstErr = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      setError(`Couldn't add ${failedKeys.size} domain${failedKeys.size === 1 ? "" : "s"}: ${firstErr?.reason instanceof Error ? firstErr.reason.message : "Please try again"}`);
      setDomainCards((prev) => prev.filter((c) => failedKeys.has(c.key)));
      return;
    }
    setDomainCards([]);
    setDomainsDone(true);
  };

  const continueToObjects = () => {
    if (createdDomains.length === 1) setPreferredDomainId(createdDomains[0].id);
    setContinuedFromDomains(true);
    setDomainsDone(false);
    setStep("objects");
  };

  // ── Step 2: business objects ───────────────────────────────────────────────
  const resolveDomainValue = (domainName: string | null): string => {
    if (domainName) {
      const id = domainIdByName.get(norm(domainName));
      return id ?? `${NEW_DOMAIN_PREFIX}${domainName.trim()}`;
    }
    return lockedDomainId ?? preferredDomainId ?? UNASSIGNED;
  };

  const stageObjects = (text: string) => {
    const { rows } = parseBusinessObjectPaste(text, {
      knownDomainNames: allDomains.map((d) => d.name),
      existingObjectNames,
      fixedDomain: scoped || Boolean(preferredDomainId),
    });
    if (rows.length === 0) return;
    setObjectCards((prev) => {
      const have = new Set(prev.map((c) => norm(c.name)));
      const add: ObjectCard[] = rows
        .filter((p) => !have.has(norm(p.name)))
        .map((p) => ({
          key: nextKey(),
          name: p.name,
          // Domain-scoped mode: a Domain column in the paste is ignored; everything goes under the locked domain.
          domain: scoped ? lockedDomainId! : resolveDomainValue(p.domainName),
          sensitivity: "",
          sors: [],
          description: p.description ?? "",
          showDescription: Boolean(p.description),
          duplicate: p.duplicateExisting,
        }));
      return [...prev, ...add];
    });
    setObjectInput("");
    setError(null);
  };

  const onObjectPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!/[\r\n\t]/.test(pasted) && !(pasted.includes(",") && !objectInput)) return;
    e.preventDefault();
    stageObjects([objectInput, pasted].filter(Boolean).join("\n"));
  };

  const updateCard = (key: string, patch: Partial<ObjectCard>) =>
    setObjectCards((prev) => prev.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  const newObjectCards = objectCards.filter((c) => !c.duplicate && c.name.trim());

  /** Domain names referenced by cards that don't exist yet. */
  const pendingNewDomains = useMemo(() => {
    const names = new Map<string, string>();
    for (const c of objectCards) {
      if (c.domain.startsWith(NEW_DOMAIN_PREFIX)) {
        const n = c.domain.slice(NEW_DOMAIN_PREFIX.length);
        names.set(norm(n), n);
      }
    }
    return [...names.values()];
  }, [objectCards]);

  const createObjects = async () => {
    if (newObjectCards.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    let token: string | null = null;
    try {
      token = await getToken();
    } catch {
      token = null;
    }
    try {
      // Create any domains named in the paste that don't exist yet.
      const createdByName = new Map<string, string>();
      const needed = new Set(
        newObjectCards.filter((c) => c.domain.startsWith(NEW_DOMAIN_PREFIX)).map((c) => c.domain.slice(NEW_DOMAIN_PREFIX.length))
      );
      if (needed.size > 0) {
        const made = await Promise.all(
          [...needed].map(async (name) => {
            const d = await dataApi.createDomain(orgSlug, workspaceSlug, { name }, token!);
            return { name, id: d.id, detail: d };
          })
        );
        for (const m of made) createdByName.set(norm(m.name), m.id);
        queryClient.setQueryData<ObjectListResponse>(["objects", orgSlug, workspaceSlug, "data_domain"], (old) => {
          if (!old) return old;
          const ids = new Set(old.items.map((o) => o.id));
          const fresh: MinEAObject[] = made
            .filter((m) => !ids.has(m.id))
            .map((m) => ({
              id: m.id,
              workspace_id: m.detail.workspace_id,
              org_id: m.detail.org_id,
              type: "data_domain",
              name: m.detail.name,
              description: m.detail.description ?? null,
              status: null,
              tags: [],
              properties: {},
              created_at: m.detail.created_at,
              updated_at: m.detail.updated_at,
            }));
          return { ...old, items: [...old.items, ...fresh], total: (old.total ?? old.items.length) + fresh.length };
        });
      }
      const domainIdFor = (c: ObjectCard): string | null => {
        if (!c.domain) return null;
        if (c.domain.startsWith(NEW_DOMAIN_PREFIX)) return createdByName.get(norm(c.domain.slice(NEW_DOMAIN_PREFIX.length))) ?? null;
        return c.domain;
      };

      const listKey = dataObjectListKey(orgSlug, workspaceSlug);
      const relKey = dataModelRelationshipsKey(orgSlug, workspaceSlug);
      const results = await Promise.allSettled(
        newObjectCards.map(async (c) => {
          const domainId = domainIdFor(c);
          const created = await dataApi.createEntity(
            orgSlug,
            workspaceSlug,
            {
              name: c.name.trim(),
              data_domain_id: domainId,
              ...(c.description.trim() ? { description: c.description.trim() } : {}),
              ...(c.sensitivity ? { sensitivity: c.sensitivity } : {}),
            },
            token!
          );
          if (c.sors.length > 0) {
            await dataApi.updateEntity(
              orgSlug,
              workspaceSlug,
              created.id,
              { owner_system_ids: c.sors.map((a) => a.id) },
              token!
            );
          }
          return { card: c, created, domainId };
        })
      );
      const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      insertEntitiesIntoList(
        queryClient,
        listKey,
        ok.map(({ created, domainId }) => entityDetailToObject(created, domainId))
      );
      for (const { card, created } of ok) {
        if (card.sors.length > 0) applySorSetToCache(queryClient, relKey, listKey, created.id, card.sors);
      }
      // Keep each domain detail drawer's "Business objects in this domain" list in sync without refetching.
      const byDomain = new Map<string, { id: string; name: string }[]>();
      for (const { created, domainId } of ok) {
        if (!domainId) continue;
        byDomain.set(domainId, [...(byDomain.get(domainId) ?? []), { id: created.id, name: created.name }]);
      }
      for (const [domainId, items] of byDomain) {
        addEntitiesToDomainRollup(queryClient, ["data-domain", orgSlug, workspaceSlug, domainId], items);
      }
      if (ok.length > 0) onChanged();
      const failed = newObjectCards.filter((_, i) => results[i].status === "rejected");
      setBusy(false);
      if (failed.length > 0) {
        const failedKeys = new Set(failed.map((f) => f.key));
        const firstErr = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
        setError(`Couldn't add ${failed.map((f) => f.name).join(", ")}: ${firstErr?.reason instanceof Error ? firstErr.reason.message : "Please try again"}`);
        setObjectCards((prev) => prev.filter((c) => failedKeys.has(c.key) || c.duplicate));
        return;
      }
      onClose();
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Please try again");
    }
  };

  const cardSors = (target: string): SorApp[] =>
    target === "__all__" ? [] : objectCards.find((c) => c.key === target)?.sors ?? [];

  const setCardSors = (target: string, sors: SorApp[]) => {
    if (target === "__all__") {
      setObjectCards((prev) => prev.map((c) => ({ ...c, sors })));
    } else {
      updateCard(target, { sors });
    }
  };

  const onSorToggle = (app: MinEAObject, next: boolean) => {
    if (!sorPicker) return;
    const target = sorPicker.target;
    setExtraApps((prev) => (prev.some((a) => a.id === app.id) ? prev : [...prev, app]));
    if (target === "__all__") {
      // "Set for all": toggle within the union shown in the picker.
      const union = sorPicker.currentAppIds ?? [];
      const ids = next ? [...union.filter((id) => id !== app.id), app.id] : union.filter((id) => id !== app.id);
      const nameOf = (id: string) =>
        [...applications, ...extraApps, app].find((a) => a.id === id)?.name ?? "Selected application";
      const sors = ids.map((id) => ({ id, name: nameOf(id) }));
      setObjectCards((prev) => prev.map((c) => ({ ...c, sors })));
      setSorPicker((prev) => (prev ? { ...prev, currentAppIds: ids } : prev));
      return;
    }
    const current = cardSors(target);
    const sors = next
      ? current.some((a) => a.id === app.id)
        ? current
        : [...current, { id: app.id, name: app.name }]
      : current.filter((a) => a.id !== app.id);
    setCardSors(target, sors);
    setSorPicker((prev) => (prev ? { ...prev, currentAppIds: sors.map((a) => a.id) } : prev));
  };

  const onSorClear = () => {
    if (!sorPicker) return;
    setCardSors(sorPicker.target, []);
    setSorPicker((prev) => (prev ? { ...prev, currentAppIds: [] } : prev));
  };

  const openSor = (target: string, name: string, ids: string[], el: HTMLElement) =>
    setSorPicker({ target, name, currentAppId: ids[0] ?? null, currentAppIds: ids, anchor: anchorOf(el) });

  const domainSelect = (value: string, onChange: (v: string) => void, testId: string, placeholder?: string) => (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      data-testid={testId}
      aria-label="Data domain"
      className="h-7 max-w-[190px] rounded-md border border-stone-200 bg-white px-1.5 text-[12px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#5b4ce6]/40"
    >
      {placeholder !== undefined && (
        <option value="__pick__" disabled>
          {placeholder}
        </option>
      )}
      <option value={UNASSIGNED}>Unassigned</option>
      {allDomains.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name}
        </option>
      ))}
      {pendingNewDomains.map((n) => (
        <option key={n} value={`${NEW_DOMAIN_PREFIX}${n}`}>
          {n} (new)
        </option>
      ))}
    </select>
  );
  const sorChip = (sors: SorApp[], target: string, name: string, testId: string) => (
    <div className="flex flex-wrap items-center justify-end gap-1" data-testid={testId + "-chips"}>
      {sors.map((a) => (
        <span
          key={a.id}
          data-testid={testId + "-chip-" + a.id}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-stone-200 bg-white px-2 text-[12px] font-medium text-gray-700"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
          <button
            type="button"
            onClick={(e) => openSor(target, name, sors.map((x) => x.id), e.currentTarget)}
            title="Change Systems of Record"
            className="max-w-[150px] truncate hover:text-[#5b4ce6]"
          >
            {a.name}
          </button>
          <button
            type="button"
            aria-label={"Remove " + a.name}
            data-testid={testId + "-remove-" + a.id}
            onClick={() =>
              target === "__all__"
                ? setObjectCards((prev) => prev.map((c) => ({ ...c, sors: c.sors.filter((x) => x.id !== a.id) })))
                : updateCard(target, { sors: sors.filter((x) => x.id !== a.id) })
            }
            className="rounded text-gray-400 hover:text-rose-600"
          >
            <X size={11} />
          </button>
        </span>
      ))}
      {sors.length > 0 ? (
        <button
          type="button"
          onClick={(e) => openSor(target, name, sors.map((x) => x.id), e.currentTarget)}
          data-testid={testId}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-dashed border-indigo-300 px-2 text-[12px] font-medium text-[#5b4ce6] hover:bg-indigo-50"
        >
          + Add
        </button>
      ) : (
        <button
          type="button"
          onClick={(e) => openSor(target, name, [], e.currentTarget)}
          data-testid={testId}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-dashed border-amber-400/90 bg-amber-50/70 px-2 text-[12px] font-medium text-amber-800 hover:bg-amber-100/70"
        >
          + System of Record
        </button>
      )}
    </div>
  );

  const enterStages = (e: KeyboardEvent<HTMLInputElement>, value: string, stage: (t: string) => void) => {
    if (e.key === "Enter") {
      e.preventDefault();
      stage(value);
    }
  };

  const inputClass =
    "min-w-0 flex-1 rounded-xl border-2 border-[#c9c3f7] bg-white px-3 py-2 text-[14px] text-gray-900 shadow-sm outline-none placeholder:text-gray-400 focus:border-[#5b4ce6]";

  const tabs = (
    <div className="mb-4 inline-flex rounded-lg border border-stone-200 bg-[#fafaf9] p-0.5" role="tablist">
      {(
        [
          { id: "domains", label: "Data domains" },
          { id: "objects", label: "Business objects" },
        ] as const
      ).map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={step === t.id}
          onClick={() => {
            setStep(t.id);
            setError(null);
          }}
          data-testid={`add-dm-tab-${t.id}`}
          className={cn(
            "rounded-md px-3 py-1 text-xs font-medium transition-colors",
            step === t.id ? "bg-white text-gray-900 shadow-xs ring-1 ring-stone-200" : "text-gray-500 hover:text-gray-800"
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );

  const footer =
    step === "domains" ? (
      domainsDone ? (
        <>
          <button
            type="button"
            onClick={onClose}
            data-testid="add-dm-done"
            className="rounded-lg border border-stone-200 px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-stone-50"
          >
            Done
          </button>
          <button
            type="button"
            onClick={() => {
              continueToObjects();
            }}
            data-testid="add-dm-continue-objects"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#5b4ce6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4c3ed4]"
          >
            Add business objects
            <ArrowRight size={13} />
          </button>
        </>
      ) : (
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-xs font-medium text-gray-500 hover:bg-gray-100">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void createDomains()}
            disabled={newDomainCards.length === 0 || busy}
            data-testid="add-dm-create-domains"
            className="rounded-lg bg-[#5b4ce6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4c3ed4] disabled:opacity-40"
          >
            {busy ? "Adding…" : `Add ${newDomainCards.length || ""} domain${newDomainCards.length === 1 ? "" : "s"}`.replace(/\s+/g, " ")}
          </button>
        </>
      )
    ) : (
      <>
        <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-xs font-medium text-gray-500 hover:bg-gray-100">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void createObjects()}
          disabled={newObjectCards.length === 0 || busy}
          data-testid="add-dm-create-objects"
          className="rounded-lg bg-[#5b4ce6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4c3ed4] disabled:opacity-40"
        >
          {busy
            ? "Adding…"
            : `Add ${newObjectCards.length || ""} business object${newObjectCards.length === 1 ? "" : "s"}`.replace(/\s+/g, " ")}
        </button>
      </>
    );

  return (
    <>
      <Dialog
        title={
          step === "domains"
            ? "Add data domains"
            : scoped
              ? "Add business objects" + (lockedDomainName ? " · " + lockedDomainName : "")
              : "Add business objects"
        }
        onClose={onClose}
        size="lg"
        testId="add-data-model-modal"
        footer={footer}
      >
        {!scoped && !continuedFromDomains && initialStep !== "domains" && tabs}

        {step === "domains" && domainsDone && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-4" data-testid="add-dm-domains-created">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-800">
              <Check size={15} />
              Added {createdDomains.length} data domain{createdDomains.length === 1 ? "" : "s"}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {createdDomains.map((d) => (
                <span key={d.id} className="rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[12px] text-emerald-800">
                  {d.name}
                </span>
              ))}
            </div>
          </div>
        )}

        {step === "domains" && !domainsDone && (
          <div data-testid="add-dm-domains-step">
            <div className="flex items-start gap-2">
              <input
                ref={domainInputRef}
                type="text"
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                onPaste={onDomainPaste}
                onKeyDown={(e) => enterStages(e, domainInput, stageDomains)}
                placeholder="Data domain name"
                aria-label="Data domain name"
                data-testid="add-dm-domain-input"
                className={inputClass}
              />
              <button
                type="button"
                onClick={() => stageDomains(domainInput)}
                disabled={!domainInput.trim()}
                data-testid="add-dm-domain-stage"
                className="shrink-0 rounded-xl bg-[#5b4ce6] px-4 py-2 text-[14px] font-semibold text-white disabled:bg-[#c9c3f7]"
              >
                Add
              </button>
            </div>

            {domainCards.length > 0 && (
              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2" data-testid="add-dm-domain-cards">
                {domainCards.map((card) => (
                  <div
                    key={card.key}
                    data-testid="add-dm-domain-card"
                    data-duplicate={card.duplicate ? "true" : "false"}
                    className={cn(
                      "rounded-xl border bg-white p-3 shadow-sm",
                      card.duplicate ? "border-stone-200 bg-stone-50 opacity-80" : "border-[#e6e8ee]"
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={card.name}
                        onChange={(e) => {
                          const name = e.target.value;
                          setDomainCards((prev) =>
                            prev.map((c) =>
                              c.key === card.key
                                ? { ...c, name, duplicate: allDomains.some((d) => norm(d.name) === norm(name)) }
                                : c
                            )
                          );
                        }}
                        aria-label="Data domain name"
                        data-testid="add-dm-domain-card-name"
                        className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[13.5px] font-semibold text-gray-900 hover:border-stone-200 focus:border-[#5b4ce6] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setDomainCards((prev) => prev.filter((c) => c.key !== card.key))}
                        aria-label={`Remove ${card.name}`}
                        className="rounded p-1 text-gray-400 hover:bg-stone-100 hover:text-gray-700"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {card.duplicate ? (
                      <p className="mt-1 px-1.5 text-[11px] text-amber-700" data-testid="add-dm-domain-duplicate">
                        Already exists — won&apos;t be added again
                      </p>
                    ) : (
                      <div className="mt-2 px-1">
                        <OwnerPicker
                          mode="team"
                          label={`Owner of ${card.name}`}
                          placeholder="Owner (optional)"
                          noneLabel="No owner"
                          compact
                          value={card.owner}
                          onPick={(pick) =>
                            setDomainCards((prev) => prev.map((c) => (c.key === card.key ? { ...c, owner: pick } : c)))
                          }
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {step === "objects" && (
          <div data-testid="add-dm-objects-step">
            <div className="flex items-start gap-2">
              <input
                ref={objectInputRef}
                type="text"
                value={objectInput}
                onChange={(e) => setObjectInput(e.target.value)}
                onPaste={onObjectPaste}
                onKeyDown={(e) => enterStages(e, objectInput, stageObjects)}
                placeholder="Business object name"
                aria-label="Business object name"
                data-testid="add-dm-object-input"
                className={inputClass}
              />
              <button
                type="button"
                onClick={() => stageObjects(objectInput)}
                disabled={!objectInput.trim()}
                data-testid="add-dm-object-stage"
                className="shrink-0 rounded-xl bg-[#5b4ce6] px-4 py-2 text-[14px] font-semibold text-white disabled:bg-[#c9c3f7]"
              >
                Add
              </button>
            </div>

            {objectCards.length >= 2 && (
              <div
                className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-stone-200 bg-[#fafaf9] px-3 py-2 text-[12px] text-stone-600"
                data-testid="add-dm-set-all"
              >
                <span className="font-semibold text-stone-700">Set for all:</span>
                {!scoped &&
                  domainSelect(
                  allDomain,
                  (v) => {
                    setAllDomain(v);
                    setObjectCards((prev) => prev.map((c) => ({ ...c, domain: v })));
                  },
                  "add-dm-set-all-domain",
                  "Data domain…"
                )}
                {sorChip([], "__all__", "all business objects", "add-dm-set-all-sor")}
              </div>
            )}

            {objectCards.length > 0 && (
              <div className="mt-3 space-y-2.5" data-testid="add-dm-object-cards">
                {objectCards.map((card) => (
                  <div
                    key={card.key}
                    data-testid="add-dm-object-card"
                    data-duplicate={card.duplicate ? "true" : "false"}
                    className={cn(
                      "rounded-xl border bg-white p-3 shadow-sm",
                      card.duplicate ? "border-stone-200 bg-stone-50 opacity-80" : "border-[#e6e8ee]"
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={card.name}
                        onChange={(e) =>
                          updateCard(card.key, {
                            name: e.target.value,
                            duplicate: existingObjectNames.some((n) => norm(n) === norm(e.target.value)),
                          })
                        }
                        aria-label="Business object name"
                        data-testid="add-dm-object-card-name"
                        className="min-w-[160px] flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[13.5px] font-semibold text-gray-900 hover:border-stone-200 focus:border-[#5b4ce6] focus:outline-none"
                      />
                      {!card.duplicate &&
                        !scoped &&
                        domainSelect(card.domain, (v) => updateCard(card.key, { domain: v }), `add-dm-object-domain-${card.key}`)}
                      <button
                        type="button"
                        onClick={() => setObjectCards((prev) => prev.filter((c) => c.key !== card.key))}
                        aria-label={`Remove ${card.name}`}
                        className="rounded p-1 text-gray-400 hover:bg-stone-100 hover:text-gray-700"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {card.duplicate ? (
                      <p className="mt-1 px-1.5 text-[11px] text-amber-700" data-testid="add-dm-object-duplicate">
                        Already exists — won&apos;t be added again
                      </p>
                    ) : (
                      <>
                        <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-2 px-1">
                          <div data-testid={`add-dm-object-sensitivity-${card.key}`}>
                            <SensitivityTagPicker value={card.sensitivity} onChange={(next) => updateCard(card.key, { sensitivity: next })} />
                          </div>
                          <div className="ml-auto">{sorChip(card.sors, card.key, card.name || "business object", `add-dm-object-sor-${card.key}`)}</div>
                        </div>
                        <div className="mt-2 px-1">
                          {card.showDescription ? (
                            <input
                              type="text"
                              value={card.description}
                              onChange={(e) => updateCard(card.key, { description: e.target.value })}
                              placeholder="Description"
                              aria-label={`Description of ${card.name}`}
                              data-testid="add-dm-object-description"
                              className="w-full rounded-md border border-stone-200 px-2 py-1 text-[12px] text-gray-700 placeholder:text-gray-400 focus:border-[#5b4ce6] focus:outline-none"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => updateCard(card.key, { showDescription: true })}
                              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-stone-500 hover:text-[#5b4ce6]"
                            >
                              <Plus size={11} /> Description
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 text-xs text-rose-600" data-testid="add-dm-error">
            {error}
          </p>
        )}
      </Dialog>

      {sorPicker && (
        <SystemOfRecordPicker
          entityName={sorPicker.name}
          applications={[...applications, ...extraApps.filter((a) => !applications.some((x) => x.id === a.id))]}
          currentAppId={sorPicker.currentAppId}
          anchor={sorPicker.anchor}
          zIndexClass="z-[130]"
          multiple
          selectedIds={sorPicker.currentAppIds ?? []}
          onToggle={onSorToggle}
          onPick={(app) => onSorToggle(app, true)}
          onClear={onSorClear}
          onClose={() => setSorPicker(null)}
        />
      )}
    </>
  );
}

