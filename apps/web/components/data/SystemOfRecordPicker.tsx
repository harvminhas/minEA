"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { objectsApi } from "@/lib/api-client";
import { createPortal } from "react-dom";
import { Check, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MinEAObject } from "@minea/types";

export type PickerAnchor = { top: number; bottom: number; left: number; right: number };

/**
 * Compact inline System of Record quick-picker for Data model cards / table cells.
 * Pure presentation: the parent applies the pick optimistically.
 */
export function SystemOfRecordPicker({
  entityName,
  applications,
  currentAppId,
  anchor,
  onPick,
  onClear,
  onClose,
  zIndexClass = "z-[95]",
}: {
  entityName: string;
  applications: MinEAObject[];
  currentAppId: string | null;
  anchor: PickerAnchor;
  onPick: (app: MinEAObject) => void;
  onClear: () => void;
  onClose: () => void;
  /** Stacking class; raise it when the picker opens above a modal (Dialog is z-[110]). */
  zIndexClass?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [query, setQuery] = useState("");
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  // Live server-side search fallback: finds apps that are not in the already-loaded
  // list (e.g. on a later page, or while the full list is still loading).
  const [serverMatches, setServerMatches] = useState<{ q: string; items: MinEAObject[] } | null>(null);
  const [serverSearching, setServerSearching] = useState(false);
  const trimmed = query.trim();

  useEffect(() => {
    if (!trimmed) {
      setServerSearching(false);
      return;
    }
    let cancelled = false;
    setServerSearching(true);
    const timer = setTimeout(async () => {
      try {
        const token = await getToken();
        const res = await objectsApi.list(
          orgSlug,
          workspaceSlug,
          { type: "application", search: trimmed, page_size: 50 },
          token!
        );
        if (!cancelled) setServerMatches({ q: trimmed.toLowerCase(), items: res.items ?? [] });
      } catch {
        // Local filtering still applies if the server search fails.
      } finally {
        if (!cancelled) setServerSearching(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmed, getToken, orgSlug, workspaceSlug]);

  const sorted = useMemo(
    () =>
      [...applications].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
    [applications]
  );
  const localMatches = useMemo(() => {
    const q = trimmed.toLowerCase();
    return q ? sorted.filter((a) => a.name.toLowerCase().includes(q)) : sorted;
  }, [sorted, trimmed]);

  const shown = useMemo(() => {
    const q = trimmed.toLowerCase();
    if (!q || !serverMatches) return localMatches;
    // Only merge results that still match what is typed (ignore stale responses).
    const extra = serverMatches.items.filter(
      (a) =>
        (!a.type || a.type === "application") &&
        a.name.toLowerCase().includes(q) &&
        !localMatches.some((l) => l.id === a.id)
    );
    if (extra.length === 0) return localMatches;
    return [...localMatches, ...extra].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    );
  }, [localMatches, serverMatches, trimmed]);

  const showSearchingHint = Boolean(trimmed) && serverSearching && localMatches.length === 0;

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
  }, [anchor, shown.length]);

  // Focus once the popover is positioned (it is visibility:hidden until then, and hidden inputs can't take focus).
  const positioned = pos !== null;
  useEffect(() => {
    if (positioned) inputRef.current?.focus();
  }, [positioned]);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={`System of Record for ${entityName}`}
      data-testid="sor-picker"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, visibility: pos ? "visible" : "hidden" }}
      className={cn("fixed w-[270px]", zIndexClass, "rounded-xl border border-[#e6e8ee] bg-white p-3 text-left shadow-xl")}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="truncate text-[12px] font-semibold text-[#1c2230]">
          <span className="text-[10px] uppercase tracking-[0.1em] text-[#b45309]">System of Record</span> · {entityName}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded p-0.5 text-[#8b90a0] hover:bg-[#f4f3ff] hover:text-[#1c2230]"
        >
          <X size={13} />
        </button>
      </div>

      <>
          {applications.length === 0 && !trimmed && shown.length === 0 && (
            <p className="px-1 py-1.5 text-[12px] text-[#8b90a0]" data-testid="sor-picker-empty">
              No applications mapped yet
            </p>
          )}
          <div className="relative mb-1.5">
            <Search size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[#8b90a0]" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && shown.length > 0) {
                  e.preventDefault();
                  onPick(shown[0]);
                }
              }}
              placeholder="Search applications…"
              aria-label="Search applications"
              data-testid="sor-picker-search"
              className="h-8 w-full rounded-lg border border-[#e6e8ee] pl-7 pr-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#5b4ce6]/40"
            />
          </div>
          <ul className="max-h-52 overflow-y-auto" role="listbox">
            {shown.map((app) => {
              const on = app.id === currentAppId;
              return (
                <li key={app.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={on}
                    data-testid="sor-picker-option"
                    data-app-id={app.id}
                    onClick={() => onPick(app)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-[#f4f3ff]",
                      on && "font-medium text-[#3f35b5]"
                    )}
                  >
                    <span className="inline-flex h-4 w-4 items-center justify-center text-[#5b4ce6]">
                      {on ? <Check size={13} /> : null}
                    </span>
                    <span className="truncate">{app.name}</span>
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && (trimmed || applications.length > 0) && (
              <li
                className="px-2 py-1.5 text-[12px] text-[#8b90a0]"
                data-testid={showSearchingHint ? "sor-picker-searching" : "sor-picker-no-match"}
              >
                {showSearchingHint ? "Searching…" : "No applications match"}
              </li>
            )}
          </ul>
      </>

      {currentAppId && (
        <button
          type="button"
          onClick={onClear}
          data-testid="sor-picker-clear"
          className="mt-1.5 flex w-full items-center gap-1.5 rounded-lg border-t border-[#eef0f4] px-2 pt-2 pb-1 text-left text-[12px] font-medium text-rose-600 hover:bg-rose-50"
        >
          <X size={12} />
          Clear System of Record
        </button>
      )}
    </div>,
    document.body
  );
}
