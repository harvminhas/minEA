"use client";

import Link from "next/link";
import { useCallback, useMemo, useRef, useState } from "react";
import { Plus, Star } from "lucide-react";
import { useHomeFavorites } from "@/lib/use-home-favorites";
import { homeFavoriteCard, type HomeFavoritesContext } from "@/lib/home-favorites-data";
import { FavoriteCard, FavoriteCardSkeleton, CARD_SURFACE } from "@/components/home/FavoriteCard";
import { FavoritesPicker } from "@/components/home/FavoritesPicker";

/** Favorites on the Ask home page: the user's pinned Views and Reports as live bento cards. */
export function HomeFavorites({ basePath, context }: { basePath: string; context: HomeFavoritesContext | null }) {
  const favorites = useHomeFavorites();
  const [open, setOpen] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const cards = useMemo(
    () => (context ? favorites.list.flatMap((ref) => homeFavoriteCard(basePath, ref, context) ?? []) : []),
    [context, favorites.list, basePath],
  );
  const loading = !context || !favorites.ready;
  const count = favorites.list.length;

  return (
    <section className="mt-14 w-full max-w-[860px]" data-testid="home-favorites">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h2 className="text-[14px] font-semibold text-slate-900">Favorites</h2>
          <span className="text-[12.5px] tabular-nums text-slate-400">{count} pinned</span>
        </div>
        <div className="relative flex items-center gap-4 text-[13px]">
          <Link href={basePath + "/views"} className="text-slate-500 transition hover:text-slate-900">
            All views
          </Link>
          <Link href={basePath + "/reports"} className="text-slate-500 transition hover:text-slate-900">
            All reports
          </Link>
          <button
            ref={addRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            data-testid="favorites-add"
            onClick={() => setOpen((value) => !value)}
            className="flex items-center gap-1 rounded-lg border border-slate-900/[0.08] bg-white px-2.5 py-1 font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:border-slate-900/[0.16] hover:text-slate-900"
          >
            <Plus size={13} /> Add
          </button>
          {open && <FavoritesPicker pinned={favorites.has} onToggle={favorites.toggle} onReset={favorites.reset} onClose={close} anchor={addRef} />}
        </div>
      </div>
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {Array.from({ length: Math.max(2, Math.min(count || 4, 4)) }, (_, index) => <FavoriteCardSkeleton key={index} />)}
        </div>
      ) : cards.length === 0 ? (
        <div className={"flex flex-col items-center px-6 py-8 text-center " + CARD_SURFACE} data-testid="favorites-empty">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f1efff] text-[#5b4ce6]">
            <Star size={15} strokeWidth={1.8} />
          </span>
          <p className="mt-3 text-[14px] font-medium text-slate-800">Nothing pinned yet</p>
          <p className="mt-1 text-[13px] text-slate-500">Pin the views and reports you check most, or star them on Views and Reports.</p>
          <div className="mt-4 flex items-center gap-3 text-[13px]">
            <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1 rounded-lg bg-[#5b4ce6] px-3 py-1.5 font-medium text-white hover:bg-[#4c3ed6]">
              <Plus size={13} /> Add
            </button>
            <button type="button" onClick={favorites.reset} className="font-medium text-[#5b4ce6] hover:text-[#4c3ed6]">
              Reset to defaults
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {cards.map((card) => (
            <FavoriteCard key={card.key} card={card} onUnpin={() => favorites.toggle({ kind: card.kind, id: card.id })} />
          ))}
        </div>
      )}
    </section>
  );
}
