"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DQ_DIMENSIONS,
  DQ_OVERALL_RATINGS,
  DQ_RATINGS,
  addDataQualityGap,
  dqDimensionLabel,
  dqOverallLabel,
  effectiveDataQuality,
  removeDataQualityGap,
  suggestOverallDataQuality,
  type DataQualityAssessment,
  type DataQualityGap,
  type DqDimensionKey,
  type DqDimensionRating,
  type DqOverallRating,
} from "@/lib/data-quality-assessment";

export type DataQualityPatch = Partial<{
  dq_accuracy: DqDimensionRating | null;
  dq_consistency: DqDimensionRating | null;
  dq_timeliness: DqDimensionRating | null;
  dq_governance: DqDimensionRating | null;
  dq_overall: DqOverallRating | null;
  dq_override_reason: string | null;
  dq_gaps: DataQualityGap[];
}>;

export function DataQualityBadge({
  rating,
  size = "sm",
}: {
  rating: DqOverallRating | null;
  size?: "xs" | "sm";
}) {
  const styles =
    rating === "strong"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200/80"
      : rating === "adequate"
        ? "bg-amber-50 text-amber-800 border-amber-200/80"
        : rating === "at_risk"
          ? "bg-rose-50 text-rose-700 border-rose-200/80"
          : "bg-stone-100 text-stone-600 border-stone-200/80";

  const dot =
    rating === "strong"
      ? "bg-emerald-500"
      : rating === "adequate"
        ? "bg-amber-500"
        : rating === "at_risk"
          ? "bg-rose-500"
          : "bg-stone-400";

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap",
        size === "xs" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs",
        styles
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", dot)} />
      {dqOverallLabel(rating)}
    </span>
  );
}

export function DataQualityAssessmentFields({
  assessment,
  domainName,
  canEdit,
  saving = false,
  savedLabel = null,
  addedBy = null,
  onChange,
}: {
  assessment: DataQualityAssessment;
  domainName: string;
  canEdit: boolean;
  saving?: boolean;
  savedLabel?: string | null;
  addedBy?: string | null;
  onChange: (patch: DataQualityPatch) => void;
}) {
  const [gapDraft, setGapDraft] = useState("");
  const suggested = suggestOverallDataQuality(assessment);
  const effective = effectiveDataQuality(assessment);
  const differsFromSuggestion = Boolean(
    suggested && assessment.dq_overall && assessment.dq_overall !== suggested.rating
  );

  const handleDimensionClick = (key: DqDimensionKey, rating: DqDimensionRating) => {
    if (!canEdit) return;
    const nextVal = assessment[key] === rating ? null : rating;
    onChange({ [key]: nextVal });
  };

  const handleOverallClick = (rating: DqOverallRating) => {
    if (!canEdit) return;
    if (suggested && rating === suggested.rating) {
      onChange({ dq_overall: null, dq_override_reason: "" });
    } else if (assessment.dq_overall === rating) {
      onChange({ dq_overall: null, dq_override_reason: "" });
    } else {
      onChange({ dq_overall: rating });
    }
  };

  const handleAddGap = () => {
    if (!canEdit) return;
    const trimmed = gapDraft.trim();
    if (!trimmed) return;
    onChange({ dq_gaps: addDataQualityGap(assessment.dq_gaps, trimmed, addedBy) });
    setGapDraft("");
  };

  const handleRemoveGap = (gapId: string) => {
    if (!canEdit) return;
    onChange({ dq_gaps: removeDataQualityGap(assessment.dq_gaps, gapId) });
  };

  return (
    <div className="space-y-5" data-testid="data-quality-assessment-fields">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-900">Data quality assessment</h3>
        <div className="text-xs text-gray-400" data-testid="dq-save-status">
          {saving ? "Saving…" : savedLabel ? savedLabel : null}
        </div>
      </div>

      {/* Top Overall Data Quality warm-stone + owl-amber summary box */}
      <div
        className="relative overflow-hidden rounded-xl border border-stone-200/90 bg-[#fafaf9] pl-4 pr-4 py-3.5"
        data-testid="dq-overall-summary"
      >
        <div
          className="absolute inset-y-0 left-0 w-[4px]"
          style={{ background: "linear-gradient(180deg, #b45309 0%, #d97706 100%)" }}
        />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
              Overall data quality
            </div>
            <div className="flex items-center gap-2">
              <DataQualityBadge rating={effective} />
              {differsFromSuggestion && (
                <span className="text-[11px] font-medium text-amber-700">Overridden</span>
              )}
            </div>
            {suggested ? (
              <p className="text-xs text-stone-600" data-testid="dq-suggested-reason">
                Suggested: <span className="font-medium text-stone-800">{dqOverallLabel(suggested.rating)}</span> ({suggested.reason})
              </p>
            ) : (
              <p className="text-xs text-stone-500">
                Rate any dimension below to auto-suggest overall quality.
              </p>
            )}
          </div>

          <div className="flex flex-col items-end gap-1">
            <div className="flex flex-wrap gap-1.5">
              {DQ_OVERALL_RATINGS.map((rating) => {
                const active = effective === rating;
                return (
                  <button
                    key={rating}
                    type="button"
                    disabled={!canEdit}
                    data-testid={`dq-overall-${rating}`}
                    onClick={() => handleOverallClick(rating)}
                    className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                      active
                        ? "bg-[#1c2230] text-white"
                        : "bg-white border border-stone-200 text-stone-600 hover:bg-stone-100",
                      !canEdit && "cursor-default opacity-80"
                    )}
                  >
                    {dqOverallLabel(rating)}
                  </button>
                );
              })}
            </div>
            <span className="text-[11px] text-stone-400">
              Click a value to override the suggestion
            </span>
          </div>
        </div>

        {differsFromSuggestion && (
          <div className="mt-3 pt-2.5 border-t border-stone-200/80">
            <label className="block text-[11px] font-medium text-stone-600 mb-1">
              Override reason (optional)
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={assessment.dq_override_reason}
              onChange={(e) => onChange({ dq_override_reason: e.target.value })}
              placeholder="Why does overall quality differ from the suggestion?"
              data-testid="dq-override-reason"
              className="w-full rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        )}
      </div>

      {/* 2x2 Dimensions Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {DQ_DIMENSIONS.map((dim) => {
          const current = assessment[dim.key];
          return (
            <div
              key={dim.key}
              className="rounded-xl border border-gray-200/90 bg-white p-3.5 flex flex-col justify-between gap-3"
              data-testid={`dq-dim-${dim.key}`}
            >
              <div>
                <h4 className="text-[13px] font-semibold text-gray-900">{dim.label}</h4>
                <p className="mt-0.5 text-xs text-gray-500 leading-relaxed">{dim.subtitle}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DQ_RATINGS.map((rating) => {
                  const selected = current === rating;
                  const activeCls =
                    rating === "strong"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-300 ring-1 ring-emerald-200"
                      : rating === "adequate"
                        ? "bg-amber-50 text-amber-800 border-amber-300 ring-1 ring-amber-200"
                        : "bg-rose-50 text-rose-700 border-rose-300 ring-1 ring-rose-200";
                  return (
                    <button
                      key={rating}
                      type="button"
                      disabled={!canEdit}
                      data-testid={`${dim.key}-${rating}`}
                      onClick={() => handleDimensionClick(dim.key, rating)}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
                        selected
                          ? activeCls
                          : "border-transparent bg-gray-100 text-gray-600 hover:bg-gray-200/80",
                        !canEdit && "cursor-default opacity-80"
                      )}
                    >
                      {dqDimensionLabel(rating)}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Data Quality Gaps & Pain Points */}
      <div className="space-y-2.5 pt-1" data-testid="dq-gaps-section">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
          Data quality gaps &amp; pain points
        </h4>

        {assessment.dq_gaps.length > 0 ? (
          <ul className="space-y-2">
            {assessment.dq_gaps.map((gap) => (
              <li
                key={gap.id}
                className="flex items-start justify-between gap-2 rounded-lg border border-gray-200/80 bg-white px-3 py-2 text-xs text-gray-800"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600" />
                  <div className="min-w-0">
                    <p className="text-[13px] text-gray-800 leading-snug">{gap.text}</p>
                    {(gap.added_by || gap.added_at) && (
                      <p className="mt-0.5 text-[11px] text-gray-400">
                        {gap.added_by ? `Added by ${gap.added_by}` : "Added"}
                        {gap.added_at
                          ? ` · ${new Date(gap.added_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
                          : ""}
                      </p>
                    )}
                  </div>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    aria-label="Remove quality gap"
                    onClick={() => handleRemoveGap(gap.id)}
                    className="shrink-0 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                  >
                    <X size={13} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-gray-400">No quality gaps logged yet.</p>
        )}

        {canEdit && (
          <div className="flex gap-2">
            <input
              type="text"
              value={gapDraft}
              onChange={(e) => setGapDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddGap();
                }
              }}
              placeholder="+ Add a quality gap…"
              data-testid="dq-gap-input"
              className="flex-1 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="button"
              onClick={handleAddGap}
              disabled={!gapDraft.trim()}
              data-testid="dq-gap-add"
              className="rounded-lg bg-[#1c2230] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a3245] disabled:opacity-40"
            >
              Add
            </button>
          </div>
        )}

        <div className="rounded-lg border border-stone-200/80 bg-[#fafaf9] px-3 py-2 text-xs text-stone-600">
          <span className="font-medium text-stone-800">Rolls up to {domainName}.</span>{" "}
          Gaps and ratings feed the Quality lens on the Data model heatmap.
        </div>
      </div>

      <p className="text-[11px] text-gray-400">
        Overall is suggested from the four dimensions — any Weak dimension suggests At risk.
      </p>
    </div>
  );
}
