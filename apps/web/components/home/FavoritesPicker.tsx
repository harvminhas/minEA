"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Check, Search, Star } from "lucide-react";
import { filterHomeFavoriteEntries, MAX_HOME_FAVORITES, type HomeFavoriteEntry, type HomeFavoriteRef } from "@/lib/home-favorites";

/** "+ Add" popover: filter, then tick Views and Reports to pin them to home. */
export function FavoritesPicker({
  pinned,
  onToggle,
  onReset,
  onClose,
  anchor,
}: {
  pinned: (ref: HomeFavoriteRef) => boolean;
  onToggle: (ref: HomeFavoriteRef) => void;
  onReset: () => void;
  onClose: () => void;
  /** The button that opened it (clicks on it are not "outside"). */
  anchor?: RefObject<HTMLElement | null>;
}) {
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const views = filterHomeFavoriteEntries(query, "view");
  const reports = filterHomeFavoriteEntries(query, "report");
  const count = [...filterHomeFavoriteEntries("")].filter((entry) => pinned(entry)).length;
  const full = count >= MAX_HOME_FAVORITES;

  // Bring the whole popover into view (the page scrolls inside the app frame).
  useEffect(() => {
    const el = box.current;
    if (!el || typeof el.scrollIntoView !== "function") return;
    const rect = el.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 8) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (box.current?.contains(target) || anchor?.current?.contains(target)) return;
      onClose();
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
  }, [onClose, anchor]);

  const column = (label: string, items: HomeFavoriteEntry[]) => (
    <div className="min-w-0 p-2">
      <p className="px-2 pb-1 pt-1 text-[11px] font-semibold tracking-[0.12em] text-slate-400">{label}</p>
      {items.length === 0 && <p className="px-2 py-2 text-[12.5px] text-slate-400">No matches</p>}
      {items.map((entry) => {
        const on = pinned(entry);
        const blocked = full && !on;
        return (
          <button
            key={entry.key}
            type="button"
            role="checkbox"
            aria-checked={on}
            data-key={entry.key}
            disabled={blocked}
            title={blocked ? "Up to " + MAX_HOME_FAVORITES + " favorites. Unpin one first." : entry.body}
            onClick={() => onToggle(entry)}
            className={"flex w-full items-center gap-2.5 rounded-lg px-2 py-[5px] text-left text-[13px] transition " + (on ? "bg-[#f6f5ff] text-slate-900" : "text-slate-600 hover:bg-slate-50") + (blocked ? " cursor-not-allowed opacity-50" : "")}
          >
            <span className={"flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition " + (on ? "border-[#5b4ce6] bg-[#5b4ce6] text-white" : "border-slate-300 bg-white")}>
              {on && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="min-w-0 flex-1 truncate">{entry.title}</span>
            <Star size={13} strokeWidth={1.8} className={on ? "text-[#5b4ce6]" : "text-slate-300"} fill={on ? "currentColor" : "none"} />
          </button>
        );
      })}
    </div>
  );

  return (
    <div
      ref={box}
      role="dialog"
      aria-label="Add favorites"
      data-testid="favorites-picker"
      className="absolute right-0 top-full z-40 mt-2 w-[min(560px,calc(100vw-32px))] scroll-mb-6 overflow-hidden rounded-2xl border border-slate-900/[0.07] bg-white text-left shadow-[0_24px_48px_-16px_rgba(15,23,42,0.25)]"
    >
      <div className="border-b border-slate-100 p-3">
        <label className="flex h-9 items-center gap-2 rounded-xl border border-[#c9c3fb] px-3 shadow-[0_0_0_4px_rgba(91,76,230,0.08)]">
          <Search size={14} className="text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter Views & Reports…"
            className="h-full flex-1 bg-transparent text-[13px] text-slate-800 outline-none placeholder:text-slate-400"
          />
        </label>
      </div>
      <div className="grid max-h-[320px] grid-cols-2 divide-x divide-slate-100 overflow-y-auto">
        {column("VIEWS", views)}
        {column("REPORTS", reports)}
      </div>
      <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-[12px] text-slate-400">
        <span>
          {count} pinned{full ? " (max " + MAX_HOME_FAVORITES + ")" : ""} · Only you see your favorites
        </span>
        <button type="button" onClick={onReset} className="font-medium text-[#5b4ce6] hover:text-[#4c3ed6]">
          Reset to defaults
        </button>
      </div>
    </div>
  );
}
