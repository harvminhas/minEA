/** Capability "Gaps & pain points" (properties.assessment_gaps) and "Notes & context" (properties.notes). */
import { parseFunctionalAssessment } from "@minea/types";
import type { AppLink } from "@/lib/capability-detail";

export type AssessmentGap = { id: string; text: string; added_at?: string | null; added_by?: string | null };
export type ActivityGap = { activityId: string; activityName: string; text: string };

export function parseAssessmentGaps(raw: unknown): AssessmentGap[] {
  if (!Array.isArray(raw)) return [];
  const out: AssessmentGap[] = [];
  raw.forEach((entry, index) => {
    if (typeof entry === "string") {
      if (entry.trim()) out.push({ id: `gap-${index}`, text: entry.trim() });
      return;
    }
    if (entry && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const text = typeof record.text === "string" ? record.text.trim() : "";
      if (!text) return;
      out.push({
        id: typeof record.id === "string" && record.id ? record.id : `gap-${index}`,
        text,
        added_at: typeof record.added_at === "string" ? record.added_at : null,
        added_by: typeof record.added_by === "string" ? record.added_by : null,
      });
    }
  });
  return out;
}

export function addAssessmentGap(gaps: readonly AssessmentGap[], text: string, addedBy: string | null, now = new Date()): AssessmentGap[] {
  const trimmed = text.trim().slice(0, 500);
  if (!trimmed) return [...gaps];
  const id = `gap-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  return [...gaps, { id, text: trimmed, added_at: now.toISOString(), added_by: addedBy }];
}

export function removeAssessmentGap(gaps: readonly AssessmentGap[], id: string): AssessmentGap[] {
  return gaps.filter((gap) => gap.id !== id);
}

/** Gaps recorded on an activity's apps (functional assessment), shown read-only as "From activity: …". */
export function activityGapsFor(
  activities: readonly { id: string; name: string }[],
  linksByTarget: Map<string, AppLink[]>,
): ActivityGap[] {
  const out: ActivityGap[] = [];
  for (const activity of activities) {
    const seen = new Set<string>();
    for (const link of linksByTarget.get(activity.id) ?? []) {
      const gaps = parseFunctionalAssessment(link.attributes?.functional_assessment)?.gaps ?? [];
      for (const text of gaps) {
        const key = text.trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({ activityId: activity.id, activityName: activity.name, text: text.trim() });
      }
    }
  }
  return out;
}

export function capabilityNotes(properties: Record<string, unknown> | null | undefined): string {
  const raw = properties?.notes;
  return typeof raw === "string" ? raw : "";
}
