"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { useModelCatalog } from "@/lib/use-model-catalog";
import { OwnerPicker } from "@/components/people/OwnerPicker";
import type { OwnerPick } from "@/lib/owner-picker";
import type { CatalogRow } from "@/lib/model-catalog";
import {
  CRITICALITY_CHIPS,
  HOSTING_CHIPS,
  LIFECYCLE_CHIPS,
  QUICK_ATTR_LABEL,
  applyQuickValue,
  ensureVendor,
  invalidateAfterQuick,
  type QuickAttr,
  type QuickValue,
} from "@/lib/quick-assign";
import { appCompleteness } from "@/components/mvp/ApplicationsHeatMap";

export const QUICK_ASSIGN_ATTRS: QuickAttr[] = ["owner", "hosting", "lifecycle", "criticality", "vendor"];

export function Chips({ options, value, onPick }: { options: { value: string; label: string }[]; value: string | null; onPick: (value: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          data-testid={"quick-chip-" + option.value}
          onClick={() => onPick(option.value)}
          className={cn(
            "rounded-full border px-3 py-1 text-[13px]",
            value === option.value ? "border-[#5b4ce6] bg-[#ece9ff] font-semibold text-[#3f35b5]" : "border-[#e6e8ee] text-[#4b5163] hover:border-[#c9c6f5]"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function VendorPickerList({ value, onPick, compact }: { value: { id: string; name: string } | null; onPick: (party: { id: string; name: string }) => void; compact?: boolean }) {
  const catalog = useModelCatalog();
  const [query, setQuery] = useState("");
  const vendors = useMemo(() => {
    const seen = new Map<string, { id: string; name: string }>();
    for (const object of catalog.data?.objects ?? []) {
      if (object.type === "external_party") seen.set(object.name.trim().toLowerCase(), { id: object.id, name: object.name });
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [catalog.data?.objects]);
  const shown = vendors.filter((vendor) => vendor.name.toLowerCase().includes(query.trim().toLowerCase()));
  const exact = vendors.some((vendor) => vendor.name.trim().toLowerCase() === query.trim().toLowerCase());
  return (
    <div data-testid="quick-vendor-picker">
      <input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search vendors…"
        aria-label="Search vendors"
        className="mb-1.5 h-8 w-full rounded-lg border border-[#e6e8ee] px-2 text-[13px] outline-none focus:border-[#5b4ce6]"
      />
      <ul className={cn("overflow-y-auto", compact ? "max-h-48" : "max-h-40")}>
        {shown.map((vendor) => (
          <li key={vendor.id}>
            <button
              type="button"
              onClick={() => onPick(vendor)}
              className={cn("flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-[#f4f3ff]", value?.id === vendor.id && "bg-[#ece9ff] font-medium text-[#3f35b5]")}
            >
              {vendor.name}
              {value?.id === vendor.id && <span>✓</span>}
            </button>
          </li>
        ))}
        {shown.length === 0 && !query.trim() && <li className="px-2 py-1.5 text-[12px] text-[#8b90a0]">No vendors yet</li>}
      </ul>
      {query.trim() && !exact && (
        <button type="button" data-testid="quick-vendor-new" onClick={() => onPick({ id: "", name: query.trim() })} className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-[13px] font-medium text-[#5b4ce6] hover:bg-[#f4f3ff]">
          + Add new vendor “{query.trim()}”
        </button>
      )}
    </div>
  );
}

export function QuickAssignModal({
  initialAttr,
  rows,
  caps,
  onClose,
}: {
  initialAttr: QuickAttr;
  rows: CatalogRow[];
  caps: Map<string, string[]>;
  onClose: () => void;
}) {
  const { getToken, user } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const catalog = useModelCatalog();
  const [attr, setAttr] = useState<QuickAttr>(initialAttr);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [owner, setOwner] = useState<OwnerPick | null>(null);
  const [vendor, setVendor] = useState<{ id: string; name: string } | null>(null);
  const [chip, setChip] = useState<string | null>(null);
  const [tab, setTab] = useState<"missing" | "all" | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  const label = QUICK_ATTR_LABEL[attr];
  const missingOf = (row: CatalogRow) => !appCompleteness(row, caps.get(row.id) ?? []).cells[attr]?.value;
  const currentOf = (row: CatalogRow) => appCompleteness(row, caps.get(row.id) ?? []).cells[attr]?.value ?? null;
  const missingCount = rows.filter(missingOf).length;
  const activeTab = tab ?? (missingCount > 0 ? "missing" : "all");
  const listed = rows
    .filter((row) => activeTab === "all" || missingOf(row))
    .filter((row) => !filter.trim() || row.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const hasValue = attr === "owner" ? Boolean(owner) : attr === "vendor" ? Boolean(vendor) : Boolean(chip);
  const allShownSelected = listed.length > 0 && listed.every((row) => selected.has(row.id));

  const switchAttr = (next: QuickAttr) => {
    setAttr(next);
    setSwitchOpen(false);
    setOwner(null);
    setVendor(null);
    setChip(null);
    setTab(null);
    setSelected(new Set());
    setFeedback("");
    setError("");
  };

  const save = async (close: boolean) => {
    if (!hasValue || selected.size === 0 || saving) return;
    setSaving(true);
    setError("");
    try {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      const ctx = { orgSlug, workspaceSlug, token, queryClient, actor: user?.uid || "user" };
      let value: QuickValue;
      if (attr === "owner") value = { attr: "owner", pick: owner };
      else if (attr === "vendor") {
        const party = vendor!.id ? vendor! : await ensureVendor(vendor!.name, catalog.data?.objects ?? [], ctx);
        value = { attr: "vendor", party: { id: party.id, name: party.name } };
      } else value = { attr: attr as "hosting" | "lifecycle" | "criticality", value: chip };
      const rels = catalog.data?.relationships ?? [];
      const targets = rows.filter((row) => selected.has(row.id));
      const results = await Promise.allSettled(targets.map((row) => applyQuickValue(row.object, value, rels, ctx)));
      invalidateAfterQuick(queryClient, orgSlug, workspaceSlug);
      const failed = results.filter((result) => result.status === "rejected").length;
      const ok = results.length - failed;
      if (failed) {
        setError("Updated " + ok + " of " + results.length + " apps. " + failed + " couldn't be saved; try again.");
        return;
      }
      if (close) {
        onClose();
        return;
      }
      setFeedback("Updated " + ok + " app" + (ok === 1 ? "" : "s"));
      setSelected(new Set());
      setOwner(null);
      setVendor(null);
      setChip(null);
    } catch (err) {
      setError("Couldn't save: " + (err instanceof Error ? err.message : "Could not save"));
    } finally {
      setSaving(false);
    }
  };

  const n = selected.size;
  return createPortal(
    <>
      <div className="fixed inset-0 z-[80] bg-black/30" onClick={saving ? undefined : onClose} />
      <div role="dialog" aria-modal="true" aria-label={"Quickly assign " + label} data-testid="quick-assign-modal" className="fixed left-1/2 top-1/2 z-[90] flex max-h-[90vh] w-full max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl bg-white shadow-xl">
        <div className="relative flex items-start gap-3 border-b border-stone-200 bg-[#fafaf9] py-3 pl-5 pr-4 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-[linear-gradient(180deg,#b45309_0%,#d97706_100%)] before:content-['']">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#b45309]">Mass update</p>
            <h3 className="text-[17px] font-semibold text-[#1c1917]">Quickly assign {label}</h3>
          </div>
          <div className="relative">
            <button type="button" data-testid="quick-assign-switch" onClick={() => setSwitchOpen((open) => !open)} className="flex items-center gap-1 rounded-lg border border-[#e6e8ee] bg-white px-2.5 py-1 text-[12.5px] text-[#3c4254]">
              {label} <ChevronDown size={13} />
            </button>
            {switchOpen && (
              <div className="absolute right-0 z-10 mt-1 w-36 rounded-lg border border-[#e6e8ee] bg-white py-1 shadow-lg">
                {QUICK_ASSIGN_ATTRS.map((item) => (
                  <button key={item} type="button" onClick={() => switchAttr(item)} className={cn("block w-full px-3 py-1.5 text-left text-[13px] hover:bg-[#f6f7f9]", item === attr && "font-semibold text-[#3f35b5]")}>
                    {QUICK_ATTR_LABEL[item]}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1 text-[#6b7289] hover:bg-[#f4f5f8]"><X size={16} /></button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <p className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-[#1c2230]">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#5b4ce6] text-[11px] text-white">1</span> Pick the {label.toLowerCase()}
          </p>
          {attr === "owner" && (
            <div data-testid="quick-owner-picker">
              {owner && (
                <p className="mb-1.5 text-[13px] text-[#3f35b5]">
                  <span className="rounded-full bg-[#ece9ff] px-2 py-0.5 font-medium">{owner.name}</span>
                </p>
              )}
              <OwnerPicker mode="both" label="Owner" defaultOpen autoFocus placeholder="Search people or teams…" onPick={(pick) => { setOwner(pick); setFeedback(""); }} />
            </div>
          )}
          {attr === "vendor" && (
            <>
              {vendor && <p className="mb-1.5 text-[13px]"><span className="rounded-full bg-[#ece9ff] px-2 py-0.5 font-medium text-[#3f35b5]">{vendor.name}</span></p>}
              <VendorPickerList value={vendor} onPick={(party) => { setVendor(party); setFeedback(""); }} />
            </>
          )}
          {attr === "hosting" && <Chips options={HOSTING_CHIPS} value={chip} onPick={(value) => { setChip(value); setFeedback(""); }} />}
          {attr === "lifecycle" && <Chips options={LIFECYCLE_CHIPS} value={chip} onPick={(value) => { setChip(value); setFeedback(""); }} />}
          {attr === "criticality" && <Chips options={CRITICALITY_CHIPS} value={chip} onPick={(value) => { setChip(value); setFeedback(""); }} />}

          <p className="mt-5 flex items-center gap-2 text-[13px] font-semibold text-[#1c2230]">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#5b4ce6] text-[11px] text-white">2</span> Pick applications to assign
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-[#e6e8ee] p-0.5 text-[12px]">
              <button type="button" data-testid="quick-tab-missing" onClick={() => setTab("missing")} className={cn("rounded-md px-2 py-1", activeTab === "missing" && "bg-[#f3f4f8] font-semibold")}>Missing {label.toLowerCase()} ({missingCount})</button>
              <button type="button" data-testid="quick-tab-all" onClick={() => setTab("all")} className={cn("rounded-md px-2 py-1", activeTab === "all" && "bg-[#f3f4f8] font-semibold")}>All apps ({rows.length})</button>
            </div>
            <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter apps…" aria-label="Filter apps" className="h-8 w-[140px] rounded-lg border border-[#e6e8ee] px-2 text-[12.5px] outline-none focus:border-[#5b4ce6]" />
            <button
              type="button"
              data-testid="quick-select-all"
              onClick={() => setSelected((current) => {
                const next = new Set(current);
                if (allShownSelected) listed.forEach((row) => next.delete(row.id));
                else listed.forEach((row) => next.add(row.id));
                return next;
              })}
              className="ml-auto text-[12px] font-medium text-[#5b4ce6] hover:underline"
            >
              {allShownSelected ? "Clear" : "Select all shown"}
            </button>
          </div>
          <ul className="mt-2 max-h-[260px] overflow-y-auto rounded-lg border border-[#eef0f4]">
            {listed.map((row) => {
              const on = selected.has(row.id);
              const current = currentOf(row);
              return (
                <li key={row.id}>
                  <label data-testid="quick-app-row" className={cn("flex cursor-pointer items-center gap-2 border-b border-[#f3f4f8] px-3 py-1.5 text-[13px]", on && "bg-[#f4f2ff]")}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => setSelected((current) => {
                        const next = new Set(current);
                        if (next.has(row.id)) next.delete(row.id);
                        else next.add(row.id);
                        return next;
                      })}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium text-[#1c2230]">{row.name}</span>
                    {row.hostingLabel && <span className="rounded-full bg-[#f3f4f8] px-2 py-0.5 text-[11px] text-[#4b5163]">{row.hostingLabel}</span>}
                    {current ? (
                      <span className="max-w-[140px] truncate rounded-full border border-[#a7f3d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] text-[#047857]">{current}</span>
                    ) : (
                      <span className="rounded-full bg-[#fffbeb] px-2 py-0.5 text-[11px] text-[#b45309]">No {label.toLowerCase()}</span>
                    )}
                  </label>
                </li>
              );
            })}
            {listed.length === 0 && <li className="px-3 py-4 text-center text-[12.5px] text-[#8b90a0]">No apps here.</li>}
          </ul>
          {error && <p role="alert" className="mt-2 text-[12.5px] text-[#b42318]">{error}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[#eef0f4] px-5 py-3">
          <span data-testid="quick-assign-status" className={cn("mr-auto text-[12.5px]", feedback ? "font-semibold text-[#047857]" : "text-[#6b7289]")}>
            {feedback ? "✓ " + feedback : n + " app" + (n === 1 ? "" : "s") + " selected"}
          </span>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-[13px] text-[#4b5163]">Cancel</button>
          <button type="button" data-testid="quick-apply-another" disabled={!hasValue || n === 0 || saving} onClick={() => void save(false)} className="rounded-lg border border-[#e6e8ee] px-3 py-1.5 text-[13px] font-medium text-[#3c4254] disabled:opacity-50">
            Apply &amp; assign another
          </button>
          <button type="button" data-testid="quick-apply" disabled={!hasValue || n === 0 || saving} onClick={() => void save(true)} className="rounded-lg bg-[#5b4ce6] px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50">
            {saving ? "Saving…" : "Apply to " + n + " app" + (n === 1 ? "" : "s")}
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
