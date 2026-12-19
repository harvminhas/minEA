"use client";

import { cn } from "@/lib/utils";

/**
 * Subtle save feedback for assessment edits: a tiny spinner + "Saving…" while a save is in flight,
 * then a brief muted "Saved" once it settles. Always rendered (fixed height) so the header never jumps.
 */
export function AssessmentSaveStatus({
  saving,
  saved,
  testId,
  className,
}: {
  saving: boolean;
  saved: boolean;
  testId?: string;
  className?: string;
}) {
  return (
    <span
      className={cn("inline-flex h-4 min-w-0 items-center gap-1 text-[11.5px] font-medium text-[#6b6f99]", className)}
      role="status"
      aria-live="polite"
      data-testid={testId}
      data-state={saving ? "saving" : saved ? "saved" : "idle"}
    >
      {saving ? (
        <>
          <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-[#c9cbe6] border-t-[#5b4ce6]" aria-hidden="true" />
          Saving…
        </>
      ) : saved ? (
        <span className="text-[#6b7289]">Saved</span>
      ) : null}
    </span>
  );
}
