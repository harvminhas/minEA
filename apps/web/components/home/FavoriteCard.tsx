"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { AlertTriangle, CalendarClock, Cloud, Copy, DollarSign, FileText, KeyRound, LayoutGrid, Server, ShieldAlert, Sparkles, Star, Timer, UserX, Waypoints, Wrench } from "lucide-react";
import type { FavoriteCardData, FavoriteVisual } from "@/lib/home-favorites-data";

const ICONS: Record<string, { icon: ReactNode; tint: string }> = {
  "view:capmap": { icon: <LayoutGrid size={16} />, tint: "bg-[#f1efff] text-[#5b4ce6]" },
  "report:capability-coverage": { icon: <LayoutGrid size={16} />, tint: "bg-[#f1efff] text-[#5b4ce6]" },
  "report:spend": { icon: <DollarSign size={16} />, tint: "bg-[#ecfdf5] text-[#059669]" },
  "report:infrastructure-cost": { icon: <Server size={16} />, tint: "bg-[#ecfdf5] text-[#059669]" },
  "view:spof": { icon: <Waypoints size={16} />, tint: "bg-[#fff7ed] text-[#c2410c]" },
  "report:single-points": { icon: <Waypoints size={16} />, tint: "bg-[#fff7ed] text-[#c2410c]" },
  "view:ai": { icon: <Sparkles size={16} />, tint: "bg-[#fdf2f8] text-[#db2777]" },
  "report:ai-landscape": { icon: <Sparkles size={16} />, tint: "bg-[#fdf2f8] text-[#db2777]" },
  "view:owners": { icon: <UserX size={16} />, tint: "bg-[#f1f5f9] text-[#475569]" },
  "report:ownership-gaps": { icon: <UserX size={16} />, tint: "bg-[#f1f5f9] text-[#475569]" },
  "view:hosting": { icon: <Cloud size={16} />, tint: "bg-[#f0f9ff] text-[#0284c7]" },
  "report:hosting": { icon: <Cloud size={16} />, tint: "bg-[#f0f9ff] text-[#0284c7]" },
  "view:impact": { icon: <AlertTriangle size={16} />, tint: "bg-[#fef2f2] text-[#dc2626]" },
  "report:impact": { icon: <AlertTriangle size={16} />, tint: "bg-[#fef2f2] text-[#dc2626]" },
  "view:renewals": { icon: <CalendarClock size={16} />, tint: "bg-[#eef2ff] text-[#4f46e5]" },
  "report:renewals": { icon: <CalendarClock size={16} />, tint: "bg-[#eef2ff] text-[#4f46e5]" },
  "view:licences": { icon: <KeyRound size={16} />, tint: "bg-[#fffbeb] text-[#b45309]" },
  "view:overlaps": { icon: <Copy size={16} />, tint: "bg-[#fffbeb] text-[#b45309]" },
  "report:aging": { icon: <Timer size={16} />, tint: "bg-[#fffbeb] text-[#b45309]" },
  "report:end-of-life": { icon: <Timer size={16} />, tint: "bg-[#f1f5f9] text-[#475569]" },
  "report:sensitive-vendors": { icon: <ShieldAlert size={16} />, tint: "bg-[#f1f5f9] text-[#475569]" },
  "report:tech-debt": { icon: <Wrench size={16} />, tint: "bg-[#f1f5f9] text-[#475569]" },
};

export const CARD_SURFACE =
  "rounded-2xl border border-slate-900/[0.06] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-8px_rgba(15,23,42,0.07)]";

const TONES = {
  red: "bg-[#fef2f2] text-[#b42318]",
  amber: "bg-[#fff7ed] text-[#b45309]",
  green: "bg-[#ecfdf5] text-[#047857]",
  neutral: "bg-slate-100 text-slate-600",
} as const;

function Visual({ visual }: { visual: FavoriteVisual }) {
  switch (visual.type) {
    case "coverage":
      return (
        <div>
          {visual.segments ? (
            <div className="flex gap-[3px]" aria-label={visual.covered + " of " + visual.total + " capabilities covered"}>
              {visual.segments.map((segment, index) => (
                <span key={index} className={"h-1.5 min-w-0 flex-1 rounded-full " + (segment === "covered" ? "bg-[#5b4ce6]" : segment === "partial" ? "bg-[#c4bdfa]" : "bg-slate-200")} />
              ))}
            </div>
          ) : (
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full rounded-full bg-[#5b4ce6]" style={{ width: visual.pct + "%" }} />
            </div>
          )}
          <div className="mt-2 flex items-center justify-between text-[12px] tabular-nums">
            <span className="text-slate-500">{visual.pct}% covered</span>
            {visual.gaps > 0 ? <span className="font-medium text-[#c2410c]">{visual.gaps} {visual.gaps === 1 ? "gap" : "gaps"}</span> : <span className="font-medium text-[#047857]">No gaps</span>}
          </div>
        </div>
      );
    case "bars": {
      const max = Math.max(1, ...visual.rows.map((row) => row.value));
      return (
        <div className="space-y-1.5">
          {visual.rows.map((row) => (
            <div key={row.label} className="grid grid-cols-[minmax(0,96px)_1fr_auto] items-center gap-3 text-[12.5px]">
              <span className="truncate text-slate-600" title={row.label}>{row.label}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                <span className="block h-full rounded-full bg-[#7c6ff0]" style={{ width: Math.max(4, (row.value / max) * 100) + "%" }} />
              </span>
              <span className="text-right font-medium tabular-nums text-slate-800">{row.display}</span>
            </div>
          ))}
        </div>
      );
    }
    case "chips":
      return (
        <div className="flex flex-wrap gap-1.5">
          {visual.items.map((item, index) => (
            <span key={index + item} className="max-w-[160px] truncate rounded-lg border border-slate-900/[0.06] bg-slate-50 px-2.5 py-1 text-[12px] font-medium text-slate-600" title={item}>
              {item}
            </span>
          ))}
          {visual.more > 0 && <span className="rounded-lg px-1.5 py-1 text-[12px] text-slate-400">+{visual.more} more</span>}
        </div>
      );
    case "badges":
      return (
        <div className="flex flex-wrap gap-1.5">
          {visual.items.map((item) => (
            <span key={item.text} className={"rounded-full px-2.5 py-1 text-[12px] font-medium " + TONES[item.tone]}>
              {item.text}
            </span>
          ))}
        </div>
      );
    case "list":
      return (
        <ul className="space-y-1.5 text-[12.5px]">
          {visual.rows.map((row, index) => (
            <li key={index + row.name} className="flex items-center justify-between gap-2">
              <span className="truncate text-slate-700" title={row.name}>{row.name}</span>
              {row.tag && <span className="max-w-[55%] shrink-0 truncate rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500" title={row.tag}>{row.tag}</span>}
            </li>
          ))}
        </ul>
      );
    case "split": {
      const total = visual.parts.reduce((sum, part) => sum + part.n, 0) || 1;
      return (
        <div>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-slate-100">
            {visual.parts.map((part) => <span key={part.label} style={{ width: (part.n / total) * 100 + "%", background: part.color }} />)}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-slate-500">
            {visual.parts.map((part) => (
              <span key={part.label} className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: part.color }} />
                {part.label} <span className="font-medium tabular-nums text-slate-800">{part.n}</span>
              </span>
            ))}
          </div>
        </div>
      );
    }
  }
}

/** One bento Favorite card. The star (hover / keyboard focus) unpins without opening the card. */
export function FavoriteCard({ card, onUnpin }: { card: FavoriteCardData; onUnpin: () => void }) {
  const icon = ICONS[card.key] ?? { icon: <FileText size={16} />, tint: "bg-slate-100 text-slate-600" };
  const long = card.metric.length > 12;
  return (
    <div className="group relative" data-testid="favorite-card" data-key={card.key}>
      <Link href={card.href} className={"flex h-full flex-col p-5 transition hover:-translate-y-px hover:shadow-[0_1px_2px_rgba(15,23,42,0.05),0_14px_32px_-10px_rgba(15,23,42,0.14)] " + CARD_SURFACE}>
        <div className="flex items-center gap-2.5">
          <span className={"flex h-8 w-8 shrink-0 items-center justify-center rounded-lg " + icon.tint}>{icon.icon}</span>
          <h3 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-slate-900">{card.title}</h3>
          <span className={"shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium " + (card.kind === "view" ? "bg-[#f1efff] text-[#5b4ce6]" : "bg-slate-100 text-slate-500")}>
            {card.kind === "view" ? "View" : "Report"}
          </span>
        </div>
        <div className="mt-4 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className={(long ? "text-[19px]" : "text-[30px]") + " font-semibold leading-none tracking-tight tabular-nums " + (card.alert ? "text-[#b42318]" : "text-slate-900")}>{card.metric}</span>
          {card.unit && <span className="text-[13px] text-slate-500">{card.unit}</span>}
        </div>
        {card.visual ? (
          <div className="mt-4">
            <Visual visual={card.visual} />
          </div>
        ) : card.detail ? (
          <p className="mt-3 line-clamp-2 text-[12.5px] leading-5 text-slate-500">{card.detail}</p>
        ) : null}
      </Link>
      <button
        type="button"
        aria-label="Remove from favorites"
        title="Remove from favorites"
        data-testid="favorite-unpin"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onUnpin();
        }}
        className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border border-slate-900/[0.08] bg-white text-[#5b4ce6] opacity-0 shadow-sm transition hover:bg-[#f6f5ff] focus:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
      >
        <Star size={13} strokeWidth={1.8} fill="currentColor" />
      </button>
    </div>
  );
}

export function FavoriteCardSkeleton() {
  return (
    <div className={"p-5 " + CARD_SURFACE} aria-hidden>
      <div className="flex items-center gap-2.5">
        <span className="h-8 w-8 animate-pulse rounded-lg bg-slate-100" />
        <span className="h-3 w-32 animate-pulse rounded bg-slate-100" />
      </div>
      <div className="mt-5 h-7 w-24 animate-pulse rounded bg-slate-100" />
      <div className="mt-4 h-1.5 w-full animate-pulse rounded bg-slate-100" />
    </div>
  );
}
