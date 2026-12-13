"use client";

import type { ObjectTechDebtSummary } from "@minea/types";
import { InlineText } from "@/components/people/InlineText";
import { SEVERITY_STYLE, TECH_DEBT_SEVERITY_LABEL } from "@/lib/tech-debt-utils";
import { systemsWithDebt, topDebtItem } from "@/lib/tech-debt-rollup";
import { cn } from "@/lib/utils";

/** Overview "Notes & context": free text kept on the capability (properties.notes). */
export function CapabilityNotesBlock({
  notes,
  canEdit,
  onSave,
}: {
  notes: string;
  canEdit: boolean;
  onSave?: (value: string) => void;
}) {
  return (
    <div className="rounded-xl border border-[#eef0f4] px-3 py-2.5" data-testid="capability-notes">
      <div className="mb-1 text-[11px] font-semibold tracking-[0.08em] text-[#8b90a0]">NOTES &amp; CONTEXT</div>
      {canEdit && onSave ? (
        <InlineText
          label="Notes & context"
          value={notes}
          placeholder="Add context: decisions, history, who to ask"
          multiline
          onSave={onSave}
          className="w-full whitespace-pre-wrap text-[12.5px] text-[#4b5163]"
        />
      ) : (
        <p className={cn("whitespace-pre-wrap text-[12.5px]", notes ? "text-[#4b5163]" : "text-[#8b90a0]")}>{notes || "No notes yet."}</p>
      )}
    </div>
  );
}

/** Overview summary of tech debt rolled up from supporting systems; "View →" opens the Tech debt tab. */
export function TechDebtSummaryCard({ summary, onView }: { summary?: ObjectTechDebtSummary; onView: () => void }) {
  const count = summary?.open_count ?? 0;
  const top = topDebtItem(summary?.items ?? []);
  const systems = systemsWithDebt(summary);
  const style = top ? SEVERITY_STYLE[top.severity || "medium"] ?? SEVERITY_STYLE.medium : null;
  return (
    <div className="rounded-xl border border-[#eef0f4] px-3 py-2.5" data-testid="capability-debt-card">
      <div className="mb-1 flex items-center">
        <span className="text-[11px] font-semibold tracking-[0.08em] text-[#8b90a0]">TECH DEBT</span>
        <button type="button" onClick={onView} data-testid="capability-debt-card-view" className="ml-auto text-[12px] font-medium text-[#4a43c9]">
          View →
        </button>
      </div>
      {count ? (
        <>
          <p className="text-[13px] text-[#1c2230]"><b className="text-[18px]">{count}</b> open on supporting systems</p>
          {top && style ? (
            <p className="mt-1 flex items-center gap-1.5 truncate text-[12px] text-[#4b5163]">
              <span className={cn("rounded border px-1 py-px text-[9.5px] font-bold uppercase", style.border, style.bg, style.text)}>
                {TECH_DEBT_SEVERITY_LABEL[top.severity || "medium"] ?? top.severity}
              </span>
              <span className="truncate">{top.name}</span>
            </p>
          ) : null}
          {systems.length ? <p className="mt-1 truncate text-[11.5px] text-[#8b90a0]">On {systems.join(", ")}</p> : null}
        </>
      ) : (
        <p className="text-[12.5px] text-[#8b90a0]">No open tech debt on supporting systems.</p>
      )}
    </div>
  );
}
