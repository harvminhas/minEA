"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { moneyLabel } from "@/lib/model-catalog";
import type { HomePulse } from "@/lib/home-favorites-data";

export type HomePulseLinks = { spend: string; renewals: string; aging: string; owners: string; health: string };

function Sep() {
  return <span aria-hidden className="hidden h-[3px] w-[3px] rounded-full bg-slate-300 sm:block" />;
}

function HealthRing({ pct }: { pct: number }) {
  const r = 5.5;
  const c = 2 * Math.PI * r;
  const tone = pct >= 85 ? "#10b981" : pct >= 60 ? "#5b4ce6" : "#f59e0b";
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className="-rotate-90">
      <circle cx="7" cy="7" r={r} fill="none" stroke="#e2e8f0" strokeWidth="2" />
      <circle cx="7" cy="7" r={r} fill="none" stroke={tone} strokeWidth="2" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0, Math.min(100, pct)) / 100)} />
    </svg>
  );
}

/** Slim live pulse bar glued under the top nav: the workspace's key numbers, each a link to its breakdown. */
export function HomePulseBar({ pulse, links }: { pulse: HomePulse | null; links: HomePulseLinks }) {
  const v = (value: string) => (pulse ? value : "…");
  const item = "group flex items-center gap-1.5 whitespace-nowrap rounded-md px-1 py-0.5 transition hover:text-slate-900";
  const strong = "font-semibold text-slate-900 group-hover:text-[#5b4ce6]";
  const out = pulse?.outOfSupport ?? 0;
  const health = pulse?.completeness ?? 0;
  return (
    <div className="sticky top-0 z-20 w-full border-b border-slate-200/70 bg-white/85 backdrop-blur-sm" data-testid="home-pulse">
      <div className="mx-auto flex min-h-[42px] max-w-[1100px] flex-wrap items-center justify-center gap-x-4 gap-y-1 px-6 py-1.5 text-[12.5px] tabular-nums text-slate-500">
        <Link href={links.spend} className={item} data-pulse="spend">
          Annual spend <span className={strong}>{v(moneyLabel(pulse?.spend ?? 0))}</span>
          <span className="text-slate-400">/yr</span>
        </Link>
        <Sep />
        <Link href={links.renewals} className={item} data-pulse="renewals">
          Renewals <span className={strong}>{v(String(pulse?.renewals.count ?? 0))}</span>
          {pulse && pulse.renewals.spend > 0 && <span className="text-slate-400">({moneyLabel(pulse.renewals.spend)})</span>}
        </Link>
        <Sep />
        <Link href={links.aging} className={item} data-pulse="aging">
          <span aria-hidden className={"h-1.5 w-1.5 rounded-full " + (out > 0 ? "bg-amber-500" : "bg-slate-300")} />
          <span className={out > 0 ? "font-semibold text-amber-700 group-hover:text-amber-800" : strong}>{v(String(out))}</span>
          <span className={out > 0 ? "text-amber-700/90" : ""}>out of support</span>
        </Link>
        <Sep />
        <Link href={links.owners} className={item} data-pulse="owners">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-slate-400" />
          <span className={strong}>{v(String(pulse?.unowned ?? 0))}</span> unowned apps &amp; infrastructure
        </Link>
        <Sep />
        <Link href={links.health} className={item} data-pulse="health" title={pulse ? pulse.missing + " fields missing. Fill them to get better answers." : undefined}>
          <HealthRing pct={health} />
          Model health <span className={pulse && health < 60 ? "font-semibold text-amber-700" : strong}>{v(health + "%")}</span>
          <ArrowRight size={13} className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-[#5b4ce6]" />
        </Link>
      </div>
    </div>
  );
}
