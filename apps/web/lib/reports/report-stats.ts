/** The headline figure on each Reports gallery card (also used by Home Favorites), from live workspace data. */
import type { MinEAObject, Relationship } from "@minea/types";
import { catalogStats, moneyLabel, type CatalogRow } from "@/lib/model-catalog";
import { hostingMap, infraCost, popularCards, singlePoints, topHostLine, type HomeEdge } from "@/lib/reports/home";
import { coverageCardCopy } from "@/lib/reports/capability-coverage";
import { aiLandscape, type AiLandscape } from "@/lib/ai/landscape";
import { countLabel } from "@/lib/labels";

export type ReportStat = { value: string; detail: string; alert?: boolean };

export type ReportStatsInput = {
  rows: CatalogRow[];
  edges: HomeEdge[];
  objects: readonly MinEAObject[];
  relationships: readonly Relationship[];
  today?: Date;
  /** Precomputed landscape (callers usually memoise it). */
  ai?: AiLandscape;
};

export function reportStatsContext(input: ReportStatsInput) {
  const today = input.today ?? new Date();
  return {
    rows: input.rows,
    edges: input.edges,
    objects: input.objects,
    relationships: input.relationships,
    cards: popularCards(input.rows, input.edges, today),
    cost: infraCost(input.rows),
    hosts: hostingMap(input.rows, input.edges),
    spof: singlePoints(input.rows, input.edges, today),
    ai: input.ai ?? aiLandscape({ objects: input.objects, relationships: input.relationships }),
  };
}

export type ReportStatsContext = ReturnType<typeof reportStatsContext>;

export function reportStat(id: string, ctx: ReportStatsContext): ReportStat {
  const { rows, edges, cards, cost, hosts, spof, ai } = ctx;
  if (id === "renewals") return cards.renewals;
  if (id === "spend") return { value: cards.spend.value, detail: cards.spend.detail };
  if (id === "infrastructure-cost") return { value: moneyLabel(cost.total), detail: "/ yr · platforms " + moneyLabel(cost.platforms) + " · servers " + moneyLabel(cost.servers) };
  if (id === "impact") return { value: topHostLine(rows, edges), detail: "" };
  if (id === "capability-coverage") return coverageCardCopy(ctx.objects, ctx.relationships, rows);
  if (id === "aging") return cards.aging;
  if (id === "hosting") return { value: countLabel(hosts.hosts, "host", "hosts"), detail: hosts.unlinked + " app" + (hosts.unlinked === 1 ? "" : "s") + " with no host linked" };
  if (id === "end-of-life") {
    const retiring = catalogStats(rows).endOfLife.length;
    return { value: retiring ? retiring + " items" : "Nothing is retiring", detail: "" };
  }
  if (id === "single-points") return spof.length ? { value: String(spof.length), detail: spof.map((item) => item.name).join(", "), alert: true } : { value: "None found", detail: "" };
  if (id === "ai-landscape") {
    return {
      value: countLabel(ai.places, "place", "places"),
      detail: countLabel(ai.flags.length, "flag", "flags") + " · " + moneyLabel(ai.spend.total) + " / yr",
      alert: ai.highFlags > 0,
    };
  }
  if (id === "ownership-gaps") return cards.ownership;
  if (id === "sensitive-vendors") return { value: "Not tracked yet", detail: "" };
  return { value: "Open the tech debt view", detail: "" };
}

/** Where a report card opens (Tech debt lives on its own view). */
export function reportHref(basePath: string, id: string): string {
  return id === "tech-debt" ? basePath + "/views/tech-debt" : basePath + "/reports/" + id;
}
