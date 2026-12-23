"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Check, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import {
  aiApi,
  dataApi,
  type DataModelSuggestion,
} from "@/lib/api-client";
import { isPaidPlan } from "@/lib/plan-features";
import { cn } from "@/lib/utils";
import {
  SystemOfRecordPicker,
  type PickerAnchor,
} from "@/components/data/SystemOfRecordPicker";
import type { MinEAObject } from "@minea/types";

const STARTER_CHIPS: { label: string; prompt: string; primary?: boolean }[] = [
  {
    label: "Draft from my current map",
    prompt: "Draft a logical data model of data domains, core business objects, sensitivity classifications, and likely Systems of Record based on my current mapped applications and capabilities.",
    primary: true,
  },
  {
    label: "Find missing business objects",
    prompt: "Review my current data domains, business objects, and applications and suggest important missing business objects we should track.",
  },
  {
    label: "Classify sensitivity (PII / Financial)",
    prompt: "Review my existing business objects and classify their sensitivity tags (PII, Financial, Confidential, Restricted, Health) where missing.",
  },
  {
    label: "Suggest Systems of Record",
    prompt: "Match my existing business objects to their most likely System of Record from my mapped applications.",
  },
  {
    label: "Organize unassigned business objects",
    prompt: "Assign my unassigned business objects into the best-fitting existing data domains (or propose new domains if needed).",
  },
];

function sensitivityChipClass(tag: string): string {
  const low = tag.toLowerCase();
  if (low === "pii") return "bg-violet-50 text-violet-700 border-violet-200";
  if (low === "financial") return "bg-sky-50 text-sky-700 border-sky-200";
  if (low === "restricted" || low === "regulated") return "bg-rose-50 text-rose-700 border-rose-200";
  return "bg-stone-100 text-stone-700 border-stone-200";
}

interface Props {
  orgPlan: string | undefined | null;
  existingDomains: { id: string; name: string }[];
  /** Full workspace applications list for the inline System of Record picker. */
  applications?: MinEAObject[];
  onClose: () => void;
  onApplied: () => void;
}

export function BuildDataModelWithAiModal({
  orgPlan,
  existingDomains,
  applications = [],
  onClose,
  onApplied,
}: Props) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const paid = isPaidPlan(orgPlan);

  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<DataModelSuggestion[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [hasSearched, setHasSearched] = useState(false);
  // Per-suggestion System of Record overrides (keyed by suggestion id). Absent = AI suggestion as-is;
  // { id: null } = user cleared it, so applying leaves the System of Record untouched.
  const [sorOverrides, setSorOverrides] = useState<Record<string, { id: string | null; name: string | null }>>({});
  const [sorPicker, setSorPicker] = useState<{
    suggestionId: string;
    entityName: string;
    currentAppId: string | null;
    anchor: PickerAnchor;
  } | null>(null);
  // Apps picked via the picker's live server search may not be in the loaded list; keep them for name display.
  const [extraApps, setExtraApps] = useState<MinEAObject[]>([]);

  const effectiveSor = (s: DataModelSuggestion): { id: string | null; name: string | null } => {
    const override = sorOverrides[s.id];
    if (override) return override;
    return { id: s.system_of_record_app_id, name: s.system_of_record_name };
  };

  const runPrompt = async (textToRun: string) => {
    const cleaned = textToRun.trim();
    if (!cleaned || loading) return;
    setPrompt(cleaned);
    setLoading(true);
    setError(null);
    setHasSearched(true);
    try {
      const token = await getToken();
      const res = await aiApi.suggestDataModel(orgSlug, workspaceSlug, cleaned, token!);
      const list = res.suggestions ?? [];
      setSuggestions(list);
      setSelectedIds(new Set(list.map((s) => s.id)));
      setSorOverrides({});
      setSorPicker(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate suggestions.");
      setSuggestions([]);
      setSelectedIds(new Set());
    } finally {
      setLoading(false);
    }
  };

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const dismissId = (id: string) => {
    setSuggestions((prev) => prev.filter((s) => s.id !== id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  // Group suggestions by domain_name, putting new domains first
  const grouped = useMemo(() => {
    const existingNames = new Set(existingDomains.map((d) => d.name.trim().toLowerCase()));
    const map = new Map<
      string,
      { domainName: string; isNewDomain: boolean; items: DataModelSuggestion[] }
    >();

    for (const s of suggestions) {
      const dName = s.domain_name || "Unassigned";
      const key = dName.toLowerCase();
      const isNew =
        s.kind === "new_domain" ||
        (!s.existing_domain_id && !existingNames.has(key) && key !== "unassigned");
      const entry = map.get(key) ?? {
        domainName: dName,
        isNewDomain: isNew,
        items: [],
      };
      if (isNew) entry.isNewDomain = true;
      entry.items.push(s);
      map.set(key, entry);
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.isNewDomain !== b.isNewDomain) return a.isNewDomain ? -1 : 1;
      return a.domainName.localeCompare(b.domainName);
    });
  }, [suggestions, existingDomains]);

  const selectedList = useMemo(
    () => suggestions.filter((s) => selectedIds.has(s.id)),
    [suggestions, selectedIds]
  );
  const selectedNewCount = selectedList.filter((s) => s.kind !== "update_entity").length;
  const selectedUpdateCount = selectedList.filter((s) => s.kind === "update_entity").length;

  const handleApply = async () => {
    if (selectedList.length === 0 || applying) return;
    setApplying(true);
    setError(null);
    try {
      const token = await getToken();
      const domainIdByName = new Map<string, string>(
        existingDomains.map((d) => [d.name.trim().toLowerCase(), d.id])
      );

      // 1. Create any new domains first (explicit new_domain suggestions, or referenced new domains)
      const neededNewDomains = new Set<string>();
      for (const s of selectedList) {
        const dName = (s.domain_name || "").trim();
        if (!dName || dName.toLowerCase() === "unassigned") continue;
        if (s.kind === "new_domain" || (!s.existing_domain_id && !domainIdByName.has(dName.toLowerCase()))) {
          neededNewDomains.add(dName);
        }
      }

      for (const dName of neededNewDomains) {
        const key = dName.toLowerCase();
        if (domainIdByName.has(key)) continue;
        const created = await dataApi.createDomain(
          orgSlug,
          workspaceSlug,
          { name: dName },
          token!
        );
        domainIdByName.set(key, created.id);
      }

      // 2. Create new entities
      for (const s of selectedList) {
        if (s.kind !== "new_entity" || !s.entity_name) continue;
        const targetDomainId =
          s.existing_domain_id ??
          (s.domain_name ? domainIdByName.get(s.domain_name.trim().toLowerCase()) : undefined) ??
          null;
        const sor = effectiveSor(s);
        const created = await dataApi.createEntity(
          orgSlug,
          workspaceSlug,
          {
            name: s.entity_name,
            data_domain_id: targetDomainId,
            sensitivity: s.sensitivity.length > 0 ? s.sensitivity.join(", ") : undefined,
          },
          token!
        );
        if (sor.id) {
          await dataApi.updateEntity(
            orgSlug,
            workspaceSlug,
            created.id,
            { owner_system_id: sor.id },
            token!
          );
          try {
            await dataApi.addEntityLink(
              orgSlug,
              workspaceSlug,
              created.id,
              {
                entity_kind: "application",
                entity_id: sor.id,
                link_kind: "system_of_record",
              },
              token!
            );
          } catch {
            // owner_system_id already recorded managed_by link
          }
        }
      }

      // 3. Apply updates to existing entities
      for (const s of selectedList) {
        if (s.kind !== "update_entity" || !s.existing_entity_id) continue;
        const targetDomainId =
          s.existing_domain_id ??
          (s.domain_name && s.domain_name.toLowerCase() !== "unassigned"
            ? domainIdByName.get(s.domain_name.trim().toLowerCase()) ?? null
            : null);

        const updateBody: {
          data_domain_id?: string | null;
          sensitivity?: string | null;
          owner_system_id?: string | null;
        } = {};
        if (targetDomainId) updateBody.data_domain_id = targetDomainId;
        if (s.sensitivity.length > 0) updateBody.sensitivity = s.sensitivity.join(", ");
        const sor = effectiveSor(s);
        if (sor.id) updateBody.owner_system_id = sor.id;

        if (Object.keys(updateBody).length > 0) {
          await dataApi.updateEntity(
            orgSlug,
            workspaceSlug,
            s.existing_entity_id,
            updateBody,
            token!
          );
        }
        if (sor.id) {
          try {
            await dataApi.addEntityLink(
              orgSlug,
              workspaceSlug,
              s.existing_entity_id,
              {
                entity_kind: "application",
                entity_id: sor.id,
                link_kind: "system_of_record",
              },
              token!
            );
          } catch {
            // owner_system_id already recorded managed_by link
          }
        }
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "data_domain"] }),
        queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "data_object"] }),
        queryClient.invalidateQueries({ queryKey: ["relationships"] }),
        queryClient.invalidateQueries({ queryKey: ["data-entity"] }),
        queryClient.invalidateQueries({ queryKey: ["data-domain"] }),
      ]);
      onApplied();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply changes.");
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !applying) onClose();
      }}
      data-testid="ai-data-model-modal"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-gray-100 px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles size={17} className="text-[#5b4ce6]" />
              <h2 className="text-base font-semibold text-gray-900">Build with AI</h2>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#5b4ce6]">
                PRO
              </span>
            </div>
            <p className="mt-1 text-xs text-gray-500">
              Describe what you want to create or change. AI suggests additions and updates to your Data model — you choose which to apply.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            aria-label="Close"
            className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
          >
            <X size={16} />
          </button>
        </div>

        {/* Free plan upgrade callout */}
        {!paid ? (
          <div className="p-6" data-testid="ai-data-model-upgrade-callout">
            <div className="relative overflow-hidden rounded-xl border border-amber-200/80 bg-[#fafaf9] p-5 pl-6">
              <div
                className="absolute inset-y-0 left-0 w-[4px]"
                style={{ background: "linear-gradient(180deg, #b45309 0%, #d97706 100%)" }}
              />
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Sparkles size={15} className="text-[#5b4ce6]" />
                    <h3 className="text-sm font-semibold text-gray-900">
                      Build &amp; refine your Data model with AI
                    </h3>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                      PRO &amp; BUSINESS
                    </span>
                  </div>
                  <p className="text-xs text-gray-600 leading-relaxed">
                    Available on Pro &amp; Business. Draft a data model from your mapped apps and capabilities, or prompt AI to classify sensitivity, fill gaps, and suggest Systems of Record.
                  </p>
                </div>
                <Link
                  href={`/orgs/${orgSlug}/settings?tab=billing&start=starter`}
                  data-testid="ai-data-model-upgrade-btn"
                  className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[#5b4ce6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4c3ed4] transition-colors"
                >
                  Upgrade to Pro
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Prompt Box */}
            <div className="border-b border-gray-100 px-6 py-4">
              <div className="relative overflow-hidden rounded-xl border border-stone-200/90 bg-[#fafaf9] p-4 pl-5">
                <div
                  className="absolute inset-y-0 left-0 w-[4px]"
                  style={{ background: "linear-gradient(180deg, #b45309 0%, #d97706 100%)" }}
                />
                <label
                  htmlFor="ai-dm-prompt"
                  className="block text-[10px] font-semibold uppercase tracking-wider text-amber-800 mb-2"
                >
                  What would you like to do?
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
                  <textarea
                    id="ai-dm-prompt"
                    rows={2}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        void runPrompt(prompt);
                      }
                    }}
                    placeholder="Describe what you want to create or change…"
                    data-testid="ai-dm-prompt-input"
                    className="flex-1 rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#5b4ce6] resize-none"
                  />
                  <button
                    type="button"
                    onClick={() => void runPrompt(prompt)}
                    disabled={loading || !prompt.trim()}
                    data-testid="ai-dm-suggest-btn"
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#5b4ce6] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#4c3ed4] disabled:opacity-40 transition-colors"
                  >
                    {loading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                    {loading ? "Thinking…" : "Suggest changes"}
                  </button>
                </div>

                {/* One-click starter chips */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-stone-500 mr-0.5">Start with:</span>
                  {STARTER_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      disabled={loading}
                      onClick={() => void runPrompt(chip.prompt)}
                      data-testid={`ai-chip-${chip.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                        chip.primary
                          ? "border-indigo-200 bg-indigo-50/80 text-[#5b4ce6] hover:bg-indigo-100/80"
                          : "border-stone-200 bg-white text-stone-700 hover:bg-stone-100"
                      )}
                    >
                      {chip.primary && <Sparkles size={11} />}
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {error}
                </div>
              )}
            </div>

            {/* Suggestions Body */}
            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
              {loading && (
                <div className="flex flex-col items-center justify-center py-10 text-center text-gray-500">
                  <Loader2 size={22} className="animate-spin text-[#5b4ce6] mb-2" />
                  <p className="text-sm font-medium text-gray-800">Analyzing your Data model &amp; mapped apps…</p>
                  <p className="text-xs text-gray-400 mt-0.5">Drafting targeted additions and updates</p>
                </div>
              )}

              {!loading && !hasSearched && (
                <div className="rounded-xl border border-dashed border-gray-200 py-8 px-4 text-center">
                  <p className="text-sm font-medium text-gray-700">Pick a starter chip above or describe a change</p>
                  <p className="mt-1 text-xs text-gray-400">
                    You can draft a whole model from your mapped apps &amp; capabilities, or tweak specific domains, sensitivity tags, and Systems of Record.
                  </p>
                </div>
              )}

              {!loading && hasSearched && suggestions.length === 0 && !error && (
                <div className="rounded-xl border border-gray-200 bg-gray-50/70 py-8 px-4 text-center">
                  <p className="text-sm font-medium text-gray-700">No changes suggested</p>
                  <p className="mt-1 text-xs text-gray-500">
                    Your model already looks up to date for that request, or try a more specific prompt.
                  </p>
                </div>
              )}

              {!loading && suggestions.length > 0 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="font-semibold text-gray-800">
                      Suggested changes · <span className="font-normal text-gray-500">{suggestions.length} suggestions</span>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-gray-500">
                      <span className="inline-flex items-center gap-1">
                        <span className="rounded-full bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                          + New
                        </span>
                        adds to your model
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="rounded-full bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          ↻ Update
                        </span>
                        changes something existing
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3" data-testid="ai-dm-suggestions-list">
                    {grouped.map((group) => (
                      <div
                        key={group.domainName}
                        className="relative overflow-hidden rounded-xl border border-gray-200 bg-white pl-1"
                      >
                        <div
                          className="absolute inset-y-0 left-0 w-[4px]"
                          style={{
                            background: group.isNewDomain
                              ? "#10b981"
                              : "linear-gradient(180deg, #b45309 0%, #d97706 100%)",
                          }}
                        />
                        <div className="flex items-center justify-between border-b border-gray-100 bg-[#fafaf9] px-4 py-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={cn(
                                "text-[10px] font-bold uppercase tracking-wider",
                                group.isNewDomain ? "text-emerald-700" : "text-amber-800"
                              )}
                            >
                              {group.isNewDomain ? "New data domain" : "Data domain"}
                            </span>
                            <span className="text-xs font-semibold text-gray-900 truncate">
                              {group.domainName}
                            </span>
                            <span className="text-[11px] text-gray-400">
                              {group.items.length} {group.items.length === 1 ? "suggestion" : "suggestions"}
                            </span>
                          </div>
                          {!group.isNewDomain && (
                            <span className="text-[11px] text-gray-400">Existing domain</span>
                          )}
                        </div>

                        <ul className="divide-y divide-gray-100">
                          {group.items.map((item) => {
                            const checked = selectedIds.has(item.id);
                            const isUpdate = item.kind === "update_entity";
                            const prevSens = new Set(item.previous_sensitivity.map((s) => s.toLowerCase()));
                            const addedSens = item.sensitivity.filter((s) => !prevSens.has(s.toLowerCase()));
                            const domainChanged =
                              isUpdate &&
                              item.previous_domain_name &&
                              item.previous_domain_name.toLowerCase() !== item.domain_name.toLowerCase();

                            return (
                              <li
                                key={item.id}
                                data-testid={`ai-suggestion-${item.id}`}
                                className={cn(
                                  "flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors",
                                  !checked && "opacity-60"
                                )}
                              >
                                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleId(item.id)}
                                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#5b4ce6] focus:ring-[#5b4ce6]"
                                  />
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <label className="flex flex-wrap items-center gap-1.5 cursor-pointer">
                                      <span
                                        className={cn(
                                          "inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                                          isUpdate
                                            ? "border-amber-200 bg-amber-50 text-amber-800"
                                            : "border-emerald-200 bg-emerald-50 text-emerald-700"
                                        )}
                                      >
                                        {isUpdate ? (
                                          <>
                                            <RefreshCw size={9} /> Update
                                          </>
                                        ) : (
                                          "+ New"
                                        )}
                                      </span>

                                      {item.kind === "new_domain" ? (
                                        <span className="font-medium text-gray-800">
                                          Data domain: <span className="font-semibold text-gray-900">{item.domain_name}</span>
                                        </span>
                                      ) : (
                                        <span className="font-semibold text-gray-900">{item.entity_name}</span>
                                      )}

                                      {/* Diff / attribute chips */}
                                      {domainChanged && (
                                        <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-600">
                                          Domain: <span className="line-through text-stone-400">{item.previous_domain_name}</span> →{" "}
                                          <span className="font-medium text-stone-800">{item.domain_name}</span>
                                        </span>
                                      )}

                                      {isUpdate
                                        ? addedSens.map((tag) => (
                                            <span
                                              key={tag}
                                              className={cn(
                                                "rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                                                sensitivityChipClass(tag)
                                              )}
                                            >
                                              + {tag}
                                            </span>
                                          ))
                                        : item.sensitivity.map((tag) => (
                                            <span
                                              key={tag}
                                              className={cn(
                                                "rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                                                sensitivityChipClass(tag)
                                              )}
                                            >
                                              {tag}
                                            </span>
                                          ))}

                                    </label>
                                    {item.kind !== "new_domain" && (() => {
                                      const sor = effectiveSor(item);
                                      const overridden = Boolean(sorOverrides[item.id]);
                                      const prevSor = item.previous_system_of_record_name;
                                      const changedFromPrev =
                                        isUpdate &&
                                        Boolean(sor.name) &&
                                        (prevSor ?? "").toLowerCase() !== (sor.name ?? "").toLowerCase();
                                      const openPicker = (el: HTMLElement) => {
                                        const r = el.getBoundingClientRect();
                                        setSorPicker({
                                          suggestionId: item.id,
                                          entityName: item.entity_name ?? item.domain_name,
                                          currentAppId: sor.id,
                                          anchor: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
                                        });
                                      };
                                      return (
                                        <div className="flex flex-wrap items-center gap-1.5" data-testid={`ai-sor-row-${item.id}`}>
                                          <span className="text-[11px] text-stone-500">System of Record:</span>
                                          {changedFromPrev && (
                                            <>
                                              <span className="text-[11px] text-stone-400 line-through">{prevSor ?? "None"}</span>
                                              <span className="text-[11px] text-stone-400">→</span>
                                            </>
                                          )}
                                          {sor.name || sor.id ? (
                                            <button
                                              type="button"
                                              disabled={applying}
                                              onClick={(e) => openPicker(e.currentTarget)}
                                              title="Change System of Record"
                                              data-testid={`ai-sor-chip-${item.id}`}
                                              className="inline-flex items-center gap-1.5 rounded-md border border-black/5 bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-800 hover:border-indigo-200 hover:bg-white"
                                            >
                                              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                                              {sor.name ?? "Selected application"}
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={applying}
                                              onClick={(e) => openPicker(e.currentTarget)}
                                              data-testid={`ai-add-sor-${item.id}`}
                                              className="inline-flex items-center gap-1 rounded-md border border-dashed border-amber-400/90 bg-amber-50/70 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100/70"
                                            >
                                              + System of Record
                                            </button>
                                          )}
                                          {(sor.name || sor.id) && (
                                            <button
                                              type="button"
                                              disabled={applying}
                                              onClick={() =>
                                                setSorOverrides((prev) => ({ ...prev, [item.id]: { id: null, name: null } }))
                                              }
                                              title={
                                                isUpdate
                                                  ? "Don't apply a System of Record change"
                                                  : "Create without a System of Record"
                                              }
                                              data-testid={`ai-sor-clear-${item.id}`}
                                              className="rounded px-1 py-0.5 text-[11px] text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                                            >
                                              Clear
                                            </button>
                                          )}
                                          {overridden && !sor.id && (
                                            <span className="text-[11px] italic text-stone-400" data-testid={`ai-sor-cleared-${item.id}`}>
                                              {isUpdate && prevSor ? `cleared · keeps ${prevSor}` : "cleared"}
                                            </span>
                                          )}
                                          {overridden && sor.id && sor.id !== item.system_of_record_app_id && (
                                            <span className="text-[11px] italic text-stone-400">changed by you</span>
                                          )}
                                        </div>
                                      );
                                    })()}
                                    {item.reason && (
                                      <p className="text-[11px] text-gray-500">{item.reason}</p>
                                    )}
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  aria-label="Dismiss suggestion"
                                  onClick={() => dismissId(item.id)}
                                  className="shrink-0 rounded p-1 text-gray-300 hover:bg-gray-100 hover:text-gray-600"
                                >
                                  <X size={13} />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-gray-100 bg-gray-50/70 px-6 py-3.5">
              <div className="text-xs text-gray-600" data-testid="ai-dm-selection-summary">
                <span className="font-semibold text-gray-900">
                  {selectedList.length} {selectedList.length === 1 ? "change" : "changes"} selected
                </span>
                {selectedList.length > 0 && (
                  <span className="text-gray-500">
                    {" "}({selectedNewCount} new · {selectedUpdateCount} {selectedUpdateCount === 1 ? "update" : "updates"})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={applying}
                  className="rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleApply()}
                  disabled={applying || selectedList.length === 0}
                  data-testid="ai-dm-apply-btn"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#5b4ce6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4c3ed4] disabled:opacity-40 transition-colors"
                >
                  {applying ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  {applying
                    ? "Applying…"
                    : `Apply ${selectedList.length} ${selectedList.length === 1 ? "change" : "changes"}`}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
          {sorPicker && (
        <SystemOfRecordPicker
          entityName={sorPicker.entityName}
          applications={[...applications, ...extraApps.filter((a) => !applications.some((x) => x.id === a.id))]}
          currentAppId={sorPicker.currentAppId}
          anchor={sorPicker.anchor}
          onPick={(app) => {
            setExtraApps((prev) => (prev.some((a) => a.id === app.id) ? prev : [...prev, app]));
            setSorOverrides((prev) => ({ ...prev, [sorPicker.suggestionId]: { id: app.id, name: app.name } }));
            setSorPicker(null);
          }}
          onClear={() => {
            setSorOverrides((prev) => ({ ...prev, [sorPicker.suggestionId]: { id: null, name: null } }));
            setSorPicker(null);
          }}
          onClose={() => setSorPicker(null)}
        />
      )}
</div>
  );
}
