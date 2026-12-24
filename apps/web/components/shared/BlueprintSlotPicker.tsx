"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Loader2, Plus, Search, X } from "lucide-react";
import type { MinEAObject } from "@minea/types";
import { cn } from "@/lib/utils";
import { uiTypeLabel } from "@/lib/ui-type-labels";
import type { BlueprintSlotRow } from "@/lib/reference-architectures/slot-mapping";

export type SlotPickerChoice = string; // object id, "__bypassed__", "__na__", "__unmapped__"

interface BlueprintSlotPickerProps {
  slot: BlueprintSlotRow;
  candidates: readonly MinEAObject[];
  canEdit: boolean;
  busy?: boolean;
  onChoose: (value: SlotPickerChoice) => void;
}

interface PickerPos {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
}

/**
 * Searchable slot picker for Blueprint alignment, matching the Blueprint page's
 * "+ Slot system" popover (search input + name on the left, muted type on the right).
 * Rendered in a portal with fixed positioning so a scrollable drawer never clips it,
 * flipping upward when there is more room above the trigger.
 */
export function BlueprintSlotPicker({ slot, candidates, canEdit, busy = false, onChoose }: BlueprintSlotPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<PickerPos | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const el = triggerRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const margin = 12;
      const gap = 6;
      const width = Math.min(Math.max(r.width, 300), window.innerWidth - margin * 2);
      let left = r.right - width; // right-align with the trigger (slots sit on the right)
      if (left + width > window.innerWidth - margin) left = window.innerWidth - margin - width;
      left = Math.max(margin, left);
      const below = window.innerHeight - r.bottom - gap - margin;
      const above = r.top - gap - margin;
      const next: PickerPos =
        below < 230 && above > below
          ? { left, bottom: window.innerHeight - r.top + gap, width, maxHeight: Math.max(180, above) }
          : { left, top: r.bottom + gap, width, maxHeight: Math.max(180, below) };
      setPos((cur) =>
        cur &&
        cur.left === next.left &&
        cur.top === next.top &&
        cur.bottom === next.bottom &&
        cur.width === next.width &&
        cur.maxHeight === next.maxHeight
          ? cur
          : next
      );
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (popRef.current && t && popRef.current.contains(t)) return;
      if (triggerRef.current && t && triggerRef.current.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const filtered = q
    ? candidates.filter(
        (c) => c.name.toLowerCase().includes(q) || uiTypeLabel(c.type, true).toLowerCase().includes(q)
      )
    : candidates;

  const status = slot.status;
  const mappedName = status === "mapped" && slot.targetObject ? slot.targetObject.name : null;
  const hasValue = status !== "unmapped";

  const choose = (value: SlotPickerChoice) => {
    setOpen(false);
    setQuery("");
    onChoose(value);
  };

  const statusLabel =
    status === "mapped" && mappedName
      ? mappedName
      : status === "bypassed"
        ? "Bypassed / Not used"
        : status === "na"
          ? "N/A"
          : "Unmapped";

  if (!canEdit) {
    return (
      <span className="text-[12px] text-[#4b5163]">
        {status === "bypassed" ? "Bypassed" : statusLabel}
      </span>
    );
  }

  return (
    <div className="inline-flex items-center gap-1" data-testid={`slot-control-${slot.blockId}`}>
      <button
        ref={triggerRef}
        type="button"
        data-testid={`slot-trigger-${slot.blockId}`}
        data-slot-status={status}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Slot ${slot.blockName}: ${statusLabel}`}
        disabled={busy}
        onClick={() => {
          setQuery("");
          setOpen((v) => !v);
        }}
        className={cn(
          "inline-flex h-7 max-w-[230px] items-center gap-1.5 rounded-md border px-2 text-[12px] font-medium transition-colors disabled:opacity-60",
          status === "mapped"
            ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:border-emerald-300"
            : status === "bypassed"
              ? "border-red-200 bg-red-50 text-red-800 hover:border-red-300"
              : status === "na"
                ? "border-slate-200 bg-slate-50 text-slate-500 hover:border-slate-300"
                : "border-dashed border-amber-300 bg-amber-50/60 text-amber-900 hover:border-indigo-300 hover:text-indigo-700"
        )}
      >
        {busy ? (
          <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
        ) : status === "unmapped" ? (
          <Plus className="w-3 h-3 shrink-0" />
        ) : null}
        <span className="truncate">{status === "unmapped" ? "Slot system" : statusLabel}</span>
        {status === "mapped" && slot.targetObject && (
          <span className="shrink-0 text-[10px] font-normal text-emerald-700/70">
            {uiTypeLabel(slot.targetObject.type, true)}
          </span>
        )}
        <ChevronDown className="w-3 h-3 shrink-0 opacity-60" />
      </button>

      {hasValue && (
        <button
          type="button"
          data-testid={`slot-unslot-${slot.blockId}`}
          aria-label={`Unslot ${slot.blockName}`}
          title="Unslot"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
            onChoose("__unmapped__");
          }}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[#8b90a0] hover:bg-[#f0f2f7] hover:text-[#b42318] disabled:opacity-50"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {open && pos && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label={`Choose system for ${slot.blockName}`}
            data-testid={`blueprint-slot-picker-${slot.blockId}`}
            onPointerDown={(e) => e.stopPropagation()}
            className="fixed z-[220] flex flex-col rounded-lg border border-indigo-200 bg-white p-2 shadow-xl cursor-default"
            style={{
              left: pos.left,
              top: pos.top,
              bottom: pos.bottom,
              width: pos.width,
              maxHeight: pos.maxHeight,
            }}
          >
            <div className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 shrink-0">
              <Search className="w-3.5 h-3.5 shrink-0 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && filtered.length > 0) {
                    e.preventDefault();
                    choose(filtered[0].id);
                  }
                }}
                placeholder="Search workspace systems…"
                aria-label="Search workspace systems"
                className="w-full bg-transparent text-xs text-slate-800 focus:outline-none"
              />
              <button
                type="button"
                aria-label={query ? "Clear search" : "Close"}
                onClick={() => {
                  if (query) setQuery("");
                  else setOpen(false);
                }}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div role="listbox" className="mt-2 max-h-44 min-h-0 overflow-y-auto divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <div className="py-2 text-center text-[11px] text-slate-400">No matching systems found</div>
              ) : (
                filtered.map((obj) => {
                  const selected = status === "mapped" && slot.targetObject?.id === obj.id;
                  return (
                    <button
                      key={obj.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-testid={`slot-option-${obj.id}`}
                      onClick={() => choose(obj.id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-xs transition-colors hover:bg-indigo-50/60",
                        selected && "bg-indigo-50/70 font-medium text-indigo-900"
                      )}
                    >
                      <span className="truncate">{obj.name}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[10px] text-slate-400">{uiTypeLabel(obj.type, true)}</span>
                        {selected && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-2 shrink-0 space-y-0.5 border-t border-slate-100 pt-1.5">
              <button
                type="button"
                data-testid="slot-mark-bypassed"
                onClick={() => choose("__bypassed__")}
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-red-700 hover:bg-red-50",
                  status === "bypassed" && "bg-red-50 font-medium"
                )}
              >
                Mark as bypassed / not used
                {status === "bypassed" && <Check className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                data-testid="slot-mark-na"
                onClick={() => choose("__na__")}
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-slate-600 hover:bg-slate-50",
                  status === "na" && "bg-slate-100 font-medium"
                )}
              >
                Mark as N/A
                {status === "na" && <Check className="w-3.5 h-3.5" />}
              </button>
              {hasValue && (
                <button
                  type="button"
                  data-testid="slot-unslot-option"
                  onClick={() => choose("__unmapped__")}
                  className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5 text-slate-400" />
                  Unslot / Clear
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
