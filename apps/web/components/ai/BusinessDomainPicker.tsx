"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Loader2, Plus, Search, X } from "lucide-react";
import type { MinEAObject } from "@minea/types";
import { cn } from "@/lib/utils";
import { resolveDomain } from "@/lib/capabilities";

interface BusinessDomainPickerProps {
  /** Workspace business_domain records. */
  domains: readonly MinEAObject[];
  /** Currently linked business_domain id (properties.domain_id), if any. */
  selectedDomainId: string | null;
  /** Label shown on the trigger (resolved domain, capability/legacy fallback, or placeholder). */
  displayLabel: string;
  /** True when the agent has any domain (linked, capability-derived or legacy text) that can be cleared. */
  hasValue: boolean;
  canEdit: boolean;
  busy?: boolean;
  onSelect: (domainId: string) => void | Promise<void>;
  /** Creates a real business_domain record and links it. */
  onCreate: (name: string) => void | Promise<void>;
  onClear: () => void | Promise<void>;
}

interface PickerPos {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
}

/**
 * Searchable Business domain picker for the AI agent drawer. Same look and placement
 * behaviour as BlueprintSlotPicker: portal + fixed positioning so the scrollable drawer
 * never clips it, flips upward near the bottom, and Escape / outside-click close only
 * the picker. New domains are only created through the explicit "+ Create" action.
 */
export function BusinessDomainPicker({
  domains,
  selectedDomainId,
  displayLabel,
  hasValue,
  canEdit,
  busy = false,
  onSelect,
  onCreate,
  onClear,
}: BusinessDomainPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<PickerPos | null>(null);
  const [working, setWorking] = useState(false);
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
      const width = Math.min(Math.max(r.width, 260), window.innerWidth - margin * 2);
      let left = r.left;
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
        e.preventDefault();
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

  const sorted = useMemo(
    () => [...domains].filter((d) => d.type === "business_domain").sort((a, b) => a.name.localeCompare(b.name)),
    [domains]
  );
  const q = query.trim().toLowerCase();
  const filtered = q ? sorted.filter((d) => d.name.toLowerCase().includes(q)) : sorted;
  const typed = query.trim().replace(/\s+/g, " ");
  const resolved = typed ? resolveDomain(typed, sorted) : null;
  const canCreate = Boolean(typed && resolved && "create" in resolved);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  const run = async (fn: () => void | Promise<void>) => {
    close();
    setWorking(true);
    try {
      await fn();
    } finally {
      setWorking(false);
    }
  };

  if (!canEdit) {
    return (
      <span
        data-testid="agent-domain-readonly"
        className={cn("text-[12.5px]", hasValue ? "text-[#1c2230]" : "text-[#8b90a0]")}
      >
        {displayLabel}
      </span>
    );
  }

  const isBusy = busy || working;

  return (
    <div className="flex items-center gap-1" data-testid="agent-domain-control">
      <button
        ref={triggerRef}
        type="button"
        data-testid="agent-domain-trigger"
        data-domain-set={hasValue ? "true" : "false"}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={"Business domain: " + displayLabel}
        disabled={isBusy}
        onClick={() => {
          setQuery("");
          setOpen((v) => !v);
        }}
        className={cn(
          "flex h-8 min-w-0 flex-1 items-center justify-between gap-1.5 rounded-lg border px-2.5 text-left text-[12.5px] transition-colors disabled:opacity-60",
          hasValue
            ? "border-[#e2e5ee] bg-white text-[#1c2230] hover:border-[#c9cde0]"
            : "border-dashed border-[#d5d9e5] bg-white text-[#8b90a0] hover:border-[#5b4ce6] hover:text-[#5b4ce6]"
        )}
      >
        <span className="truncate">{displayLabel}</span>
        {isBusy ? (
          <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
        ) : (
          <ChevronDown className="w-3 h-3 shrink-0 opacity-60" />
        )}
      </button>

      {hasValue && (
        <button
          type="button"
          data-testid="agent-domain-clear"
          aria-label="Clear business domain"
          title="Clear business domain"
          disabled={isBusy}
          onClick={(e) => {
            e.stopPropagation();
            void run(onClear);
          }}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#8b90a0] hover:bg-[#f0f2f7] hover:text-[#b42318] disabled:opacity-50"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {open && pos && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label="Choose business domain"
            data-testid="agent-domain-picker"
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
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  if (filtered.length > 0) void run(() => onSelect(filtered[0].id));
                  else if (canCreate) void run(() => onCreate(typed));
                }}
                placeholder="Search business domains…"
                aria-label="Search business domains"
                data-testid="agent-domain-search"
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
                <div className="py-2 text-center text-[11px] text-slate-400">
                  {sorted.length === 0 ? "No business domains yet" : "No matching domains"}
                </div>
              ) : (
                filtered.map((d) => {
                  const selected = d.id === selectedDomainId;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-testid={"agent-domain-option-" + d.id}
                      onClick={() => void run(() => onSelect(d.id))}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-xs transition-colors hover:bg-indigo-50/60",
                        selected && "bg-indigo-50/70 font-medium text-indigo-900"
                      )}
                    >
                      <span className="truncate">{d.name}</span>
                      {selected && <Check className="w-3.5 h-3.5 shrink-0 text-indigo-600" />}
                    </button>
                  );
                })
              )}
            </div>

            {(canCreate || hasValue) && (
              <div className="mt-2 shrink-0 space-y-0.5 border-t border-slate-100 pt-1.5">
                {canCreate && (
                  <button
                    type="button"
                    data-testid="agent-domain-create"
                    onClick={() => void run(() => onCreate(typed))}
                    className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-medium text-indigo-700 hover:bg-indigo-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span className="truncate">Create &quot;{typed}&quot; domain</span>
                  </button>
                )}
                {hasValue && (
                  <button
                    type="button"
                    data-testid="agent-domain-clear-option"
                    onClick={() => void run(onClear)}
                    className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-100"
                  >
                    <X className="w-3.5 h-3.5 text-slate-400" />
                    Clear domain
                  </button>
                )}
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
