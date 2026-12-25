"use client";

import { useMemo, type ReactNode } from "react";
import type { MinEAObject, Relationship } from "@minea/types";
import { catalogStats, type CatalogRow } from "@/lib/model-catalog";
import type { HomeEdge } from "@/lib/reports/home";
import { modelPath, reportPath } from "@/lib/mvp-paths";
import { countLabel } from "@/lib/labels";
import { homeFavoritesContext, homePulse } from "@/lib/home-favorites-data";
import { HomePulseBar } from "@/components/home/HomePulseBar";
import { AskComposer } from "@/components/home/AskComposer";
import { PromptLinks } from "@/components/home/PromptLinks";
import { HomeFavorites } from "@/components/home/HomeFavorites";
import { isEmptyEstate } from "@/lib/empty-estate";
import Link from "next/link";

/**
 * The Ask home page for a workspace that is set up: pulse bar, centred composer with prompt links,
 * then the user's Favorites. Calm canvas; the important numbers sit in the pulse bar and the cards.
 */
export function AskHome({
  basePath,
  orgName,
  loaded,
  rows,
  objects,
  effective,
  relationships,
  edges,
  prompts,
  draft,
  onDraft,
  onSubmit,
  onAdd,
  children,
}: {
  basePath: string;
  orgName: string;
  /** False until the catalogue arrives (never show zero counts for an estate that hasn't loaded). */
  loaded: boolean;
  rows: CatalogRow[];
  objects: readonly MinEAObject[];
  effective?: readonly MinEAObject[];
  relationships: readonly Relationship[];
  edges: HomeEdge[];
  prompts: string[];
  draft: string;
  onDraft: (value: string) => void;
  onSubmit: (value: string) => void;
  onAdd?: () => void;
  children?: ReactNode;
}) {
  const stats = catalogStats(rows);
  const infra = rows.filter((row) => row.kind !== "application").length;
  const pulse = useMemo(() => (loaded ? homePulse(rows) : null), [loaded, rows]);
  // Brand-new workspace: nothing to ask about yet, so offer a start panel instead of renewal prompts.
  const emptyEstate = loaded && isEmptyEstate(objects);
  const context = useMemo(
    () => (loaded ? homeFavoritesContext({ rows, edges, objects, effective, relationships }) : null),
    [loaded, rows, edges, objects, effective, relationships],
  );

  return (
    <div className="relative min-h-full bg-[#f7f8fa]" data-testid="ask-home">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(60%_100%_at_50%_0%,rgba(91,76,230,0.09),rgba(91,76,230,0.03)_45%,transparent_75%)]" />
      <div className="relative">
        <HomePulseBar
          pulse={pulse}
          links={{
            spend: reportPath(basePath, "spend"),
            renewals: reportPath(basePath, "renewals"),
            aging: reportPath(basePath, "aging"),
            owners: reportPath(basePath, "ownership-gaps"),
            health: modelPath(basePath, "applications"),
          }}
        />
        <div className="mx-auto flex max-w-[920px] flex-col items-center px-6 pb-20 pt-14">
          <h1 className="text-center text-[34px] font-semibold tracking-[-0.02em] text-slate-900">What do you want to know?</h1>
          <p className="mt-2 max-w-full text-center text-[13.5px] text-slate-400">
            {!loaded ? (
              <span data-testid="ask-header-loading">{orgName} · Loading your estate…</span>
            ) : (
              <>
                {orgName} · {countLabel(stats.systems, "app", "apps")} · {infra} infra · {countLabel(stats.vendorCount, "vendor", "vendors")}
              </>
            )}
          </p>
          <div className="mt-7 flex w-full flex-col items-center">
            <AskComposer draft={draft} onDraft={onDraft} onSubmit={onSubmit} onAdd={onAdd} />
            {!emptyEstate && <PromptLinks prompts={prompts} onPick={onSubmit} />}
          </div>
          {children}
          {emptyEstate ? (
            <section
              data-testid="ask-empty-start"
              className="mt-10 w-full max-w-[720px] rounded-2xl border border-[#e6e8ee] bg-white px-6 py-6 text-center shadow-sm"
            >
              <h2 className="text-[17px] font-semibold text-slate-900">Set up your workspace</h2>
              <p className="mt-1 text-[13.5px] text-slate-500">
                Add your apps first. Once they are in, Ask can answer questions about renewals, cost and owners.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Link
                  href={modelPath(basePath, "applications")}
                  data-testid="ask-empty-add-apps"
                  className="inline-flex h-9 items-center rounded-lg bg-[#5b4ce6] px-4 text-[13px] font-semibold text-white hover:bg-[#4c3ed4]"
                >
                  Add your apps
                </Link>
                <Link
                  href={modelPath(basePath, "overview")}
                  data-testid="ask-empty-overview"
                  className="inline-flex h-9 items-center rounded-lg border border-[#e6e8ee] bg-white px-4 text-[13px] font-medium text-[#3c4254] hover:bg-[#f7f8fa]"
                >
                  Go to Model overview
                </Link>
              </div>
            </section>
          ) : (
            <HomeFavorites basePath={basePath} context={context} />
          )}
        </div>
      </div>
    </div>
  );
}
