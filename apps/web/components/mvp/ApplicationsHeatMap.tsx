"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { HeatCellPopover, type CellAnchor } from "@/components/mvp/HeatCellPopover";
import type { QuickAttr } from "@/lib/quick-assign";
import type { CatalogRow } from "@/lib/model-catalog";
import { APPLICATION_HOSTING_OPTIONS } from "@/lib/fields/registry";

export type HeatGap = "owner" | "vendor" | "cost" | "renewal" | "lifecycle" | "criticality";
export type HeatFilter = "all" | "incomplete" | "no-owner" | "renewals";

type Cell = { value: string | null; gap?: HeatGap; focus?: string; soon?: boolean };

const HOSTING_LABEL = new Map<string, string>(APPLICATION_HOSTING_OPTIONS.map((option) => [option.value, option.label]));

function hostingText(row: CatalogRow): string | null {
  const raw = String((row.object.properties as Record<string, unknown> | undefined)?.hosting_model ?? "").trim();
  if (!raw) return null;
  return HOSTING_LABEL.get(raw) ?? raw.replace(/_/g, " ");
}

/** The 8 attributes the heatmap tracks for one app, and how many are filled. */
export function appCompleteness(row: CatalogRow, capabilities: string[]) {
  const hosting = hostingText(row);
  const cells: Record<string, Cell> = {
    owner: row.missing.owner ? { value: null, gap: "owner" } : { value: [row.ownerTeam, row.ownerPerson].filter(Boolean).join(" · ") },
    vendor: row.vendor ? { value: row.vendor } : { value: null, gap: "vendor" },
    cost: row.missing.cost ? { value: null, gap: "cost" } : { value: row.annualCostLabel },
    renewal: row.missing.renewal ? { value: null, gap: "renewal" } : { value: row.renewalLabel, soon: row.renewalSoon },
    lifecycle: row.lifecycleLabel ? { value: row.lifecycleLabel } : { value: null, gap: "lifecycle" },
    criticality: row.criticalityLabel ? { value: row.criticalityLabel } : { value: null, gap: "criticality" },
    hosting: hosting ? { value: hosting } : { value: null, focus: "hosting_model" },
    capabilities: capabilities.length ? { value: capabilities.length + " linked" } : { value: null, focus: "capabilities" },
  };
  const filled = Object.values(cells).filter((cell) => cell.value).length;
  return { cells, filled, total: 8, pct: Math.round((filled / 8) * 100) };
}

export function isIncomplete(row: CatalogRow, capabilities: string[]) {
  return appCompleteness(row, capabilities).filled < 8;
}

const AMBER_STRIPE = "before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-[linear-gradient(180deg,#b45309_0%,#d97706_100%)] before:content-['']";

/** Slim single-row KPI strip above the Applications list. */
export function ApplicationsKpiStrip({
  rows,
  caps,
  onReviewIncomplete,
}: {
  rows: CatalogRow[];
  caps: Map<string, string[]>;
  onReviewIncomplete: () => void;
}) {
  const n = rows.length;
  const stats = rows.map((row) => appCompleteness(row, caps.get(row.id) ?? []));
  const pct = n ? Math.round(stats.reduce((sum, s) => sum + s.pct, 0) / n) : 0;
  const noOwner = rows.filter((row) => row.missing.owner).length;
  const renewals = rows.filter((row) => row.renewalSoon).length;
  return (
    <div
      data-testid="apps-kpi-strip"
      className={cn(
        "relative mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 overflow-hidden rounded-xl border border-stone-200 bg-[#fafaf9] py-2.5 pl-5 pr-4 text-[13px] text-[#44403c]",
        AMBER_STRIPE
      )}
    >
      <span><b className="text-[16px] text-[#1c1917]">{n}</b> app{n === 1 ? "" : "s"}</span>
      <span className="flex items-center gap-2">
        <b className="text-[16px] text-[#1c1917]">{pct}%</b> complete
        <span className="h-1.5 w-20 overflow-hidden rounded-full bg-stone-200" aria-hidden>
          <span className="block h-full rounded-full bg-[#d97706]" style={{ width: pct + "%" }} />
        </span>
      </span>
      <span><b className="text-[15px] text-[#b45309]">{noOwner}</b> missing owner</span>
      <span><b className="text-[15px] text-[#c2410c]">{renewals}</b> renewal{renewals === 1 ? "" : "s"} in 90d</span>
      <button type="button" data-testid="apps-review-incomplete" onClick={onReviewIncomplete} className="ml-auto font-semibold text-[#5b4ce6] hover:underline">
        Review incomplete →
      </button>
    </div>
  );
}

export function HeatmapFilterChips({
  rows,
  caps,
  value,
  onChange,
}: {
  rows: CatalogRow[];
  caps: Map<string, string[]>;
  value: HeatFilter;
  onChange: (value: HeatFilter) => void;
}) {
  const chips: { id: HeatFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: rows.length },
    { id: "incomplete", label: "Incomplete only", count: rows.filter((row) => isIncomplete(row, caps.get(row.id) ?? [])).length },
    { id: "no-owner", label: "No owner", count: rows.filter((row) => row.missing.owner).length },
    { id: "renewals", label: "Renewals in 90d", count: rows.filter((row) => row.renewalSoon).length },
  ];
  return (
    <div data-testid="apps-heatmap-chips" className="mb-3 flex flex-wrap gap-1.5">
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          data-testid={"apps-heatmap-chip-" + chip.id}
          aria-pressed={value === chip.id}
          onClick={() => onChange(chip.id)}
          className={cn(
            "rounded-full border px-2.5 py-1 text-[12px]",
            value === chip.id ? "border-[#1c1917] bg-[#1c1917] font-semibold text-white" : "border-[#e6e8ee] text-[#4b5163] hover:border-[#d6d3d1]"
          )}
        >
          {chip.label} ({chip.count})
        </button>
      ))}
    </div>
  );
}

export function matchesHeatFilter(row: CatalogRow, capabilities: string[], filter: HeatFilter) {
  if (filter === "incomplete") return isIncomplete(row, capabilities);
  if (filter === "no-owner") return row.missing.owner;
  if (filter === "renewals") return row.renewalSoon;
  return true;
}

const COLUMNS: { key: string; label: string }[] = [
  { key: "owner", label: "Owner" },
  { key: "vendor", label: "Vendor" },
  { key: "cost", label: "Cost" },
  { key: "renewal", label: "Renewal" },
  { key: "lifecycle", label: "Lifecycle" },
  { key: "criticality", label: "Criticality" },
  { key: "hosting", label: "Hosting" },
  { key: "capabilities", label: "Capabilities" },
];

export function ApplicationsHeatMap({
  rows,
  caps,
  canEdit,
  selectedId,
  total,
  onOpen,
}: {
  rows: CatalogRow[];
  caps: Map<string, string[]>;
  canEdit: boolean;
  selectedId?: string;
  total: number;
  onOpen: (row: CatalogRow) => void;
  onOpenField?: (row: CatalogRow, cell: { gap?: HeatGap; focus?: string }) => void;
}) {
  const [editing, setEditing] = useState<{ row: CatalogRow; attr: QuickAttr; anchor: CellAnchor; hasValue: boolean } | null>(null);
  const openCell = (event: React.MouseEvent<HTMLElement>, row: CatalogRow, attr: QuickAttr, hasValue: boolean) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setEditing({ row, attr, anchor: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }, hasValue });
  };
  return (
    <div data-testid="apps-heatmap">
      <div className="overflow-x-auto rounded-xl border border-stone-200">
        <table className="w-full min-w-[1080px] border-separate border-spacing-0 text-left text-[12.5px]">
          <thead>
            <tr className="text-[11px] uppercase tracking-[0.06em] text-[#78716c]">
              <th className="sticky left-0 z-10 border-b border-stone-200 bg-[#fafaf9] py-2 pl-4 pr-3 font-semibold">Application</th>
              {COLUMNS.map((col) => (
                <th key={col.key} className="border-b border-stone-200 bg-[#fafaf9] px-2 py-2 font-semibold">{col.label}</th>
              ))}
              <th className="border-b border-stone-200 bg-[#fafaf9] px-2 py-2 text-center font-semibold">Complete</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { cells, pct } = appCompleteness(row, caps.get(row.id) ?? []);
              return (
                <tr key={row.id} data-testid="apps-heatmap-row" className={cn(selectedId === row.id && "bg-[#f6f5ff]")}>
                  <td className={cn("sticky left-0 z-10 border-b border-stone-100 bg-[#fafaf9] py-2 pl-4 pr-3", "relative", AMBER_STRIPE)}>
                    <button type="button" onClick={() => onOpen(row)} className="block max-w-[200px] truncate text-left text-[13px] font-semibold text-[#1c1917] hover:text-[#b45309] hover:underline">
                      {row.name}
                    </button>
                    {row.vendor && <div className="max-w-[200px] truncate text-[11px] text-[#78716c]">{row.vendor}</div>}
                  </td>
                  {COLUMNS.map((col) => {
                    const cell = cells[col.key]!;
                    return (
                      <td key={col.key} className="border-b border-stone-100 px-2 py-2 align-middle">
                        {cell.value ? (
                          canEdit ? (
                            <button
                              type="button"
                              data-testid="apps-heatmap-filled"
                              data-field={col.key}
                              title={cell.value}
                              onClick={(event) => openCell(event, row, col.key as QuickAttr, true)}
                              className={cn(
                                "inline-block max-w-[150px] truncate rounded-md border px-2 py-0.5 align-middle font-medium hover:ring-2 hover:ring-[#c9c6f5]",
                                cell.soon ? "border-[#fed7aa] bg-[#fff7ed] text-[#c2410c]" : "border-[#a7f3d0] bg-[#ecfdf5] text-[#047857]"
                              )}
                            >
                              {cell.value}
                            </button>
                          ) : (
                            <span
                              data-testid="apps-heatmap-filled"
                              title={cell.value}
                              className={cn(
                                "inline-block max-w-[150px] truncate rounded-md border px-2 py-0.5 align-middle font-medium",
                                cell.soon ? "border-[#fed7aa] bg-[#fff7ed] text-[#c2410c]" : "border-[#a7f3d0] bg-[#ecfdf5] text-[#047857]"
                              )}
                            >
                              {cell.value}
                            </span>
                          )
                        ) : canEdit ? (
                          <button
                            type="button"
                            data-testid="apps-heatmap-add"
                            data-field={cell.gap ?? cell.focus}
                            onClick={(event) => openCell(event, row, col.key as QuickAttr, false)}
                            className="inline-block rounded-md border border-dashed border-[#fcd34d] bg-[#fffbeb] px-2 py-0.5 font-semibold text-[#b45309] hover:bg-[#fef3c7]"
                          >
                            + Add
                          </button>
                        ) : (
                          <span className="text-[#a8a29e]">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="border-b border-stone-100 px-2 py-2 text-center">
                    <span
                      data-testid="apps-heatmap-pct"
                      className={cn(
                        "inline-block rounded-full px-2 py-0.5 text-[11.5px] font-semibold",
                        pct === 100 ? "bg-[#dcfce7] text-[#15803d]" : pct <= 40 ? "bg-[#ffe4e6] text-[#be123c]" : "bg-[#fef3c7] text-[#b45309]"
                      )}
                    >
                      {pct}%
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {editing && canEdit && (
        <HeatCellPopover
          key={editing.row.id + editing.attr}
          row={rows.find((item) => item.id === editing.row.id) ?? editing.row}
          attr={editing.attr}
          anchor={editing.anchor}
          hasValue={editing.hasValue}
          onClose={() => setEditing(null)}
        />
      )}
      <div className="mt-2 flex flex-wrap items-center gap-4 text-[11.5px] text-[#78716c]">
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-4 rounded border border-[#a7f3d0] bg-[#ecfdf5]" />Filled</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-4 rounded border border-[#fed7aa] bg-[#fff7ed]" />Renews within 90 days</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-4 rounded border border-dashed border-[#fcd34d] bg-[#fffbeb]" />Missing: click + Add to fill</span>
        <span className="ml-auto">{rows.length} of {total} shown</span>
      </div>
    </div>
  );
}
