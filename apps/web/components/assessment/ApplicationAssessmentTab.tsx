"use client";

import { useEffect, useMemo, useState } from "react";
import {
  NONFUNCTIONAL_DIMENSIONS,
  emptyNonfunctionalAssessment,
  nonfunctionalDescriptor,
  parseNonfunctionalAssessment,
  serializeNonfunctionalAssessment,
  type DimensionScore,
  type NonfunctionalAssessment,
  type NonfunctionalDimension,
} from "@minea/types";
import { ConfidenceMark, ScorePips } from "@/components/assessment/ScorePips";
import { ScoreEditorPanel, type ScoreEditorTarget } from "@/components/assessment/ScoreEditorPanel";
import { cn } from "@/lib/utils";
import { useOptimisticSaves } from "@/lib/use-optimistic-saves";
import { AssessmentSaveStatus } from "@/components/assessment/AssessmentSaveStatus";

export function ApplicationAssessmentTab({
  appName,
  properties,
  canEdit,
  onChange,
  pending,
  error,
  className,
}: {
  appName: string;
  properties: Record<string, unknown> | null | undefined;
  canEdit: boolean;
  /** Saves the assessment; reject (throw) so the tab can roll back and show the error. */
  onChange: (next: NonfunctionalAssessment) => void | Promise<unknown>;
  pending?: boolean;
  error?: string | null;
  className?: string;
}) {
  const serverAssessment = parseNonfunctionalAssessment(properties?.nonfunctional_assessment) ?? emptyNonfunctionalAssessment();
  // Optimistic value + saving state while the save is in flight; rolls back to server props on failure.
  const saves = useOptimisticSaves<NonfunctionalAssessment>(sameNonfunctionalAssessment);
  const assessment = saves.value(APP_KEY, serverAssessment);
  const { reconcile } = saves;
  const serverJson = JSON.stringify(serializeNonfunctionalAssessment(serverAssessment));
  useEffect(() => {
    reconcile({ [APP_KEY]: parseNonfunctionalAssessment(properties?.nonfunctional_assessment) ?? emptyNonfunctionalAssessment() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverJson, reconcile]);
  const saving = saves.saving(APP_KEY);
  const saveError = saves.error(APP_KEY);
  const [dimension, setDimension] = useState<NonfunctionalDimension | null>(null);
  const target: ScoreEditorTarget | null = useMemo(() => {
    if (!dimension) return null;
    return {
      title: nonfunctionalDescriptor(dimension).label,
      subtitle: appName,
      descriptor: nonfunctionalDescriptor(dimension),
      value: assessment.scores[dimension] ?? null,
    };
  }, [dimension, appName, assessment]);

  return (
    <div className={cn("px-6 py-4", className)} data-testid="application-assessment">
      <div className="mb-3 flex items-start gap-3" aria-busy={saving || undefined}>
        <p className="max-w-[520px] text-[13px] text-[#5b6170]">
          Rate this application once. A summary appears on every capability that uses it. Vendor, cost, lifecycle, SLA, and criticality stay on the Details tab.
        </p>
        <AssessmentSaveStatus saving={saving} saved={saves.saved(APP_KEY)} testId="application-assessment-save-status" className="mt-0.5 shrink-0" />
      </div>
      <div className="divide-y divide-[#f3f4f8]">
        {NONFUNCTIONAL_DIMENSIONS.map((key) => {
          const item = assessment.scores[key];
          return (
            <button
              key={key}
              type="button"
              disabled={!canEdit}
              data-testid={`nf-dimension-${key}`}
              onClick={() => setDimension(key)}
              className={cn(
                "flex w-full items-start gap-2.5 py-2 text-left",
                canEdit && "hover:bg-[#f6f5ff]",
                !canEdit && "cursor-default",
              )}
            >
              <span className="w-[148px] shrink-0 pt-0.5 text-[13px] font-medium text-[#1c2230]">{nonfunctionalDescriptor(key).label}</span>
              <ScorePips score={item?.score} />
              <ConfidenceMark value={item?.confidence} />
              <span className={cn("text-[11px] font-medium", evidenceLabel(item) ? "text-[#5b4ce6]" : "text-[#b0b4c0]")}>
                {evidenceLabel(item) || "Add evidence"}
              </span>
            </button>
          );
        })}
      </div>
      {saveError ? (
        <p className="mt-3 text-[12.5px] text-red-600" role="alert" data-testid="application-assessment-save-error">
          Could not save: {saveError}
        </p>
      ) : error ? (
        <p className="mt-3 text-[12.5px] text-red-600">{error}</p>
      ) : null}
      {dimension && target ? (
        <ScoreEditorPanel
          target={target}
          canEdit={canEdit}
          pending={pending}
          error={error}
          onClose={() => setDimension(null)}
          onSave={(value) => {
            const base = saves.current(APP_KEY, serverAssessment);
            const next: NonfunctionalAssessment = { scores: { ...base.scores, [dimension]: value } };
            void saves.save(APP_KEY, next, (v) => onChange(v));
            setDimension(null);
          }}
        />
      ) : null}
    </div>
  );
}

const APP_KEY = "application";

export function sameNonfunctionalAssessment(a: NonfunctionalAssessment, b: NonfunctionalAssessment): boolean {
  return JSON.stringify(serializeNonfunctionalAssessment(a)) === JSON.stringify(serializeNonfunctionalAssessment(b));
}

function evidenceLabel(item: DimensionScore | null | undefined): string | undefined {
  const first = item?.evidence?.[0];
  if (!first) return undefined;
  if (first.kind === "link") return "1 link";
  const text = first.text ?? "";
  if (/survey/i.test(text)) return text.length > 22 ? "Survey" : text;
  if (item && item.evidence.length > 1) return `${item.evidence.length} notes`;
  return "1 note";
}

export function nonfunctionalPayload(assessment: NonfunctionalAssessment): Record<string, unknown> {
  return serializeNonfunctionalAssessment(assessment);
}
