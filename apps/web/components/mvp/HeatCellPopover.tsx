"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { useModelCatalog } from "@/lib/use-model-catalog";
import { OwnerPicker } from "@/components/people/OwnerPicker";
import type { CatalogRow } from "@/lib/model-catalog";
import { capabilitiesOf } from "@/lib/capabilities";
import { parseQuickAmount, QUICK_AMOUNT_HINT } from "@/lib/cost/quick-cost";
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
import { Chips, VendorPickerList } from "@/components/mvp/QuickAssignModal";

export type CellAnchor = { top: number; bottom: number; left: number; right: number };

/** Compact floating editor for one Heatmap cell, kept inside the viewport. */
export function HeatCellPopover({
  row,
  attr,
  anchor,
  hasValue,
  onClose,
}: {
  row: CatalogRow;
  attr: QuickAttr;
  anchor: CellAnchor;
  hasValue: boolean;
  onClose: () => void;
}) {
  const { getToken, user } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const catalog = useModelCatalog();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [capQuery, setCapQuery] = useState("");

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const margin = 8;
    let left = anchor.left;
    if (left + width > window.innerWidth - margin) left = Math.max(margin, window.innerWidth - margin - width);
    let top = anchor.bottom + 4;
    if (top + height > window.innerHeight - margin) top = Math.max(margin, anchor.top - height - 4);
    setPos({ top, left });
  }, [anchor, attr, saving]);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const save = async (value: QuickValue, close = true) => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      const ctx = { orgSlug, workspaceSlug, token, queryClient, actor: user?.uid || "user" };
      let next = value;
      if (value.attr === "vendor" && value.party && !value.party.id) {
        const party = await ensureVendor(value.party.name, catalog.data?.objects ?? [], ctx);
        next = { attr: "vendor", party: { id: party.id, name: party.name } };
      }
      const fresh = catalog.data?.objects.find((object) => object.id === row.id) ?? row.object;
      await applyQuickValue(fresh, next, catalog.data?.relationships ?? [], ctx);
      invalidateAfterQuick(queryClient, orgSlug, workspaceSlug);
      if (close) onClose();
    } catch (err) {
      setError("Couldn't save: " + (err instanceof Error ? err.message : "Could not save"));
    } finally {
      setSaving(false);
    }
  };

  const objects = catalog.data?.objects ?? [];
  const rels = catalog.data?.relationships ?? [];
  const allCaps = capabilitiesOf(objects);
  const linkedCaps = new Set(rels.filter((rel) => rel.type === "supported_by" && rel.to_object_id === row.id).map((rel) => rel.from_object_id));
  const shownCaps = allCaps.filter((cap) => cap.name.toLowerCase().includes(capQuery.trim().toLowerCase()));
  const renewalRaw = String((row.object.properties as Record<string, unknown> | undefined)?.contract_renewal ?? "").slice(0, 10);

  const commitCost = () => {
    const cents = parseQuickAmount(draft);
    if (cents === null || cents === "invalid") {
      setError(QUICK_AMOUNT_HINT);
      return;
    }
    void save({ attr: "cost", cents });
  };

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={QUICK_ATTR_LABEL[attr] + " for " + row.name}
      data-testid="heat-cell-popover"
      data-attr={attr}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? "visible" : "hidden" }}
      className="fixed z-[95] w-[270px] rounded-xl border border-[#e6e8ee] bg-white p-3 text-left shadow-xl"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="truncate text-[12px] font-semibold text-[#1c2230]">
          <span className="text-[10px] uppercase tracking-[0.1em] text-[#b45309]">{QUICK_ATTR_LABEL[attr]}</span> · {row.name}
        </p>
        {hasValue && (attr === "owner" || attr === "vendor" || attr === "renewal") && (
          <button
            type="button"
            data-testid="heat-cell-clear"
            onClick={() => void save(attr === "owner" ? { attr: "owner", pick: null } : attr === "vendor" ? { attr: "vendor", party: null } : { attr: "renewal", value: null })}
            className="text-[11.5px] text-[#6b7289] hover:underline"
          >
            Clear
          </button>
        )}
      </div>
      {attr === "owner" && (
        <div data-testid="heat-owner-picker">
          <OwnerPicker mode="both" label="Owner" defaultOpen autoFocus placeholder="Search people or teams…" onPick={(pick) => { if (pick) void save({ attr: "owner", pick }); }} onDismiss={() => undefined} />
        </div>
      )}
      {attr === "vendor" && <VendorPickerList compact value={null} onPick={(party) => void save({ attr: "vendor", party })} />}
      {attr === "hosting" && <Chips options={HOSTING_CHIPS} value={String((row.object.properties as Record<string, unknown>)?.hosting_model ?? "")} onPick={(value) => void save({ attr: "hosting", value })} />}
      {attr === "lifecycle" && <Chips options={LIFECYCLE_CHIPS} value={row.lifecycle} onPick={(value) => void save({ attr: "lifecycle", value })} />}
      {attr === "criticality" && <Chips options={CRITICALITY_CHIPS} value={row.criticality} onPick={(value) => void save({ attr: "criticality", value })} />}
      {attr === "renewal" && (
        <div className="flex items-center gap-2">
          <input
            type="date"
            autoFocus
            data-testid="heat-renewal-input"
            defaultValue={renewalRaw}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (draft || renewalRaw)) void save({ attr: "renewal", value: draft || renewalRaw });
            }}
            className="h-8 flex-1 rounded-lg border border-[#e6e8ee] px-2 text-[13px]"
          />
          <button type="button" data-testid="heat-renewal-save" onClick={() => { if (draft || renewalRaw) void save({ attr: "renewal", value: draft || renewalRaw }); }} className="rounded-lg bg-[#5b4ce6] px-2.5 py-1 text-[12.5px] font-semibold text-white">Save</button>
        </div>
      )}
      {attr === "cost" && (
        <div className="flex items-center gap-2">
          <input
            autoFocus
            data-testid="heat-cost-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") commitCost(); }}
            placeholder="$ annual cost"
            className="h-8 flex-1 rounded-lg border border-[#e6e8ee] px-2 text-[13px]"
          />
          <button type="button" data-testid="heat-cost-save" onClick={commitCost} className="rounded-lg bg-[#5b4ce6] px-2.5 py-1 text-[12.5px] font-semibold text-white">Save</button>
        </div>
      )}
      {attr === "capabilities" && (
        <div data-testid="heat-capabilities">
          <input value={capQuery} onChange={(event) => setCapQuery(event.target.value)} placeholder="Search capabilities…" aria-label="Search capabilities" className="mb-1.5 h-8 w-full rounded-lg border border-[#e6e8ee] px-2 text-[13px]" />
          <ul className="max-h-52 overflow-y-auto">
            {shownCaps.map((cap) => {
              const on = linkedCaps.has(cap.id);
              const type = objects.find((object) => object.id === cap.id)?.type ?? "capability";
              return (
                <li key={cap.id}>
                  <button
                    type="button"
                    data-testid="heat-capability-option"
                    aria-pressed={on}
                    onClick={() => void save({ attr: "capabilities", capabilityId: cap.id, capabilityType: type, linked: !on }, false)}
                    className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-[#f4f3ff]", on && "font-medium text-[#3f35b5]")}
                  >
                    <span className={cn("inline-flex h-4 w-4 items-center justify-center rounded border text-[10px]", on ? "border-[#5b4ce6] bg-[#5b4ce6] text-white" : "border-[#d5d8e0]")}>{on ? "✓" : ""}</span>
                    <span className="truncate">{cap.name}</span>
                  </button>
                </li>
              );
            })}
            {shownCaps.length === 0 && <li className="px-2 py-1.5 text-[12px] text-[#8b90a0]">No capabilities match</li>}
          </ul>
          <p className="mt-1 text-[11px] text-[#8b90a0]">Tick to link, untick to unlink. Esc to close.</p>
        </div>
      )}
      {saving && <p className="mt-1 text-[11.5px] text-[#6b7289]">Saving…</p>}
      {error && <p role="alert" className="mt-1 text-[11.5px] text-[#b42318]">{error}</p>}
    </div>,
    document.body
  );
}
