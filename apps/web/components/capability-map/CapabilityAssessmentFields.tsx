"use client";

import { useState, type ReactNode } from "react";
import { addAssessmentGap, removeAssessmentGap, type ActivityGap, type AssessmentGap } from "@/lib/capability-notes";
import { cn } from "@/lib/utils";
import {
  BUSINESS_CRITICALITIES,
  POSTURES,
  criticalityLabel,
  postureLabel,
  type BusinessCriticality,
  type CapabilityAssessment,
  type InvestmentPosture,
  type SuggestedPosture,
} from "@/lib/capability-assessment";

export type AssessmentPatch = {
  investment_posture?: InvestmentPosture | null;
  investment_posture_override_reason?: string | null;
  business_criticality?: BusinessCriticality | null;
  technology_fit?: number | null;
  assessment_gaps?: AssessmentGap[];
};

export function CapabilityAssessmentFields({
  assessment,
  suggested,
  canEdit,
  onChange,
  gaps,
  activityGaps = [],
  addedBy = null,
}: {
  assessment: CapabilityAssessment;
  suggested: SuggestedPosture | null;
  canEdit: boolean;
  onChange: (patch: AssessmentPatch) => void;
  /** Capability-level gaps & pain points; omit to hide the column. */
  gaps?: AssessmentGap[];
  /** Read-only gaps rolled up from the capability's activities. */
  activityGaps?: ActivityGap[];
  addedBy?: string | null;
}) {
  const differs = Boolean(suggested && assessment.posture && assessment.posture !== suggested.posture);
  return (
    <div className="mb-5 rounded-xl border border-[#eef0f4] px-3 py-3" data-testid="capability-assessment-fields">
      <div className={cn("grid gap-4", gaps ? "md:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]" : "")}>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Investment posture">
          <div className="flex flex-wrap gap-1">
            {POSTURES.map((item) => (
              <button
                key={item}
                type="button"
                disabled={!canEdit}
                data-testid={`posture-${item}`}
                onClick={() =>
                  onChange({
                    investment_posture: item,
                    investment_posture_override_reason: suggested && item === suggested.posture ? "" : assessment.overrideReason,
                  })
                }
                className={cn(
                  "rounded-full px-2 py-0.5 text-[12px] font-medium",
                  assessment.posture === item ? "bg-[#1c2230] text-white" : "bg-[#f3f4f8] text-[#4b5163]",
                  !canEdit && "cursor-default opacity-80",
                )}
              >
                {postureLabel(item)}
              </button>
            ))}
          </div>
          {suggested ? (
            <p className="mt-1.5 text-[11.5px] text-[#6b7289]">
              Suggested: {postureLabel(suggested.posture)} ({suggested.reason})
            </p>
          ) : (
            <p className="mt-1.5 text-[11.5px] text-[#6b7289]">No suggestion yet — set fit or dispositions first.</p>
          )}
        </Field>
        <Field label="Business criticality">
          <div className="flex flex-wrap gap-1">
            {BUSINESS_CRITICALITIES.map((item) => (
              <button
                key={item}
                type="button"
                disabled={!canEdit}
                data-testid={`criticality-${item}`}
                onClick={() => onChange({ business_criticality: item })}
                className={cn(
                  "rounded-full px-2 py-0.5 text-[12px] font-medium",
                  assessment.businessCriticality === item ? "bg-[#1c2230] text-white" : "bg-[#f3f4f8] text-[#4b5163]",
                  !canEdit && "cursor-default opacity-80",
                )}
              >
                {criticalityLabel(item)}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Technology fit (1–5)">
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((item) => (
              <button
                key={item}
                type="button"
                disabled={!canEdit}
                data-testid={`tech-fit-${item}`}
                onClick={() => onChange({ technology_fit: item })}
                className={cn(
                  "h-7 w-7 rounded-md text-[12.5px] font-semibold",
                  assessment.technologyFit === item ? "bg-[#1c2230] text-white" : "bg-[#f3f4f8] text-[#4b5163]",
                  !canEdit && "cursor-default opacity-80",
                )}
              >
                {item}
              </button>
            ))}
          </div>
          {assessment.technologyFitSource === "default" && assessment.technologyFitDefaultFrom === "nf" ? (
            <p className="mt-1.5 text-[11.5px] text-[#6b7289]">Based on the lowest application scores of the apps used. Click a value to override.</p>
          ) : assessment.technologyFitSource === "default" ? (
            <p className="mt-1.5 text-[11.5px] text-[#6b7289]">Based on the lowest Strong / Adequate / Weak rating of the apps used (Strong 4, Adequate 3, Weak 2).</p>
          ) : null}
        </Field>
      </div>
      {gaps ? (
        <GapsColumn
          gaps={gaps}
          activityGaps={activityGaps}
          canEdit={canEdit}
          onSave={(next) => onChange({ assessment_gaps: next })}
          addedBy={addedBy}
        />
      ) : null}
      </div>
      {differs ? (
        <label className="mt-3 block">
          <span className="text-[11px] font-semibold tracking-[0.08em] text-[#8b90a0]">OVERRIDE REASON (required when posture differs from the suggestion)</span>
          <textarea
            data-testid="posture-override-reason"
            disabled={!canEdit}
            defaultValue={assessment.overrideReason}
            key={assessment.overrideReason}
            onBlur={(event) => onChange({ investment_posture_override_reason: event.target.value })}
            rows={2}
            className="mt-1 w-full rounded-lg border border-[#e6e8ee] px-2.5 py-1.5 text-[13px] outline-none focus:border-[#5b4ce6]"
            placeholder="Why this posture instead of the suggestion?"
          />
        </label>
      ) : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[11px] font-semibold tracking-[0.08em] text-[#8b90a0]">{label.toUpperCase()}</div>
      {children}
    </div>
  );
}

function GapsColumn({
  gaps,
  activityGaps,
  canEdit,
  onSave,
  addedBy,
}: {
  gaps: AssessmentGap[];
  activityGaps: ActivityGap[];
  canEdit: boolean;
  onSave: (next: AssessmentGap[]) => void;
  addedBy: string | null;
}) {
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const submit = () => {
    if (!draft.trim()) return;
    onSave(addAssessmentGap(gaps, draft, addedBy));
    setDraft("");
    setAdding(false);
  };
  const empty = !gaps.length && !activityGaps.length;
  return (
    <div className="md:border-l md:border-[#eef0f4] md:pl-4" data-testid="assessment-gaps">
      <Field label="Gaps & pain points">
        {empty && !adding ? <p className="text-[12px] text-[#8b90a0]">No gaps recorded yet.</p> : null}
        <ul className="space-y-1.5">
          {gaps.map((gap) => (
            <li key={gap.id} className="group flex items-start gap-2 text-[12.5px] text-[#1c2230]" data-testid="assessment-gap">
              <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#d97706]" />
              <span className="min-w-0 flex-1">
                {gap.text}
                {gap.added_by ? <span className="block text-[11px] text-[#8b90a0]">Added by {gap.added_by}</span> : null}
              </span>
              {canEdit ? (
                <button
                  type="button"
                  aria-label={`Remove gap: ${gap.text}`}
                  data-testid="assessment-gap-remove"
                  onClick={() => onSave(removeAssessmentGap(gaps, gap.id))}
                  className="text-[13px] leading-none text-[#b0b4c2] opacity-0 hover:text-[#b42318] group-hover:opacity-100 focus:opacity-100"
                >
                  ×
                </button>
              ) : null}
            </li>
          ))}
          {activityGaps.map((gap, index) => (
            <li key={`${gap.activityId}-${index}`} className="flex items-start gap-2 text-[12.5px] text-[#4b5163]" data-testid="assessment-activity-gap">
              <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#c7cad6]" />
              <span className="min-w-0 flex-1">
                {gap.text}
                <span className="block text-[11px] text-[#8b90a0]">From activity: {gap.activityName}</span>
              </span>
            </li>
          ))}
        </ul>
        {canEdit ? (
          adding ? (
            <div className="mt-2 flex gap-1.5">
              <input
                autoFocus
                value={draft}
                maxLength={500}
                data-testid="assessment-gap-input"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submit();
                  if (event.key === "Escape") { setAdding(false); setDraft(""); }
                }}
                placeholder="Describe a gap or pain point"
                className="min-w-0 flex-1 rounded-md border border-[#e6e8ee] px-2 py-1 text-[12.5px] outline-none focus:border-[#5b4ce6]"
              />
              <button type="button" onClick={submit} data-testid="assessment-gap-save" className="rounded-md bg-[#1c2230] px-2.5 py-1 text-[12px] font-medium text-white">Add</button>
            </div>
          ) : (
            <button type="button" onClick={() => setAdding(true)} data-testid="assessment-gap-add" className="mt-2 text-[12px] font-medium text-[#4a43c9]">
              + Add gap
            </button>
          )
        ) : null}
      </Field>
    </div>
  );
}
