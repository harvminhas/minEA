"use client";

import { useState } from "react";

export type InterviewValues = {
  about: string;
  website: string;
};

/**
 * First time (empty map): the one way in. The person describes the business, presses Next,
 * and reviews the suggested domains → capabilities → activities before anything is saved.
 * existing: "Suggest activities" under a map that already has content.
 */
export function CapabilityInterview({
  existing,
  busy,
  error,
  initialValues,
  onSuggest,
  onSkipAi,
}: {
  existing?: boolean;
  busy?: boolean;
  error?: string;
  initialValues?: InterviewValues;
  onSuggest: (values: InterviewValues) => void;
  /** Empty map only: switch to adding domains and capabilities by hand. */
  onSkipAi?: () => void;
}) {
  const [about, setAbout] = useState(initialValues?.about ?? "");
  const [website, setWebsite] = useState(initialValues?.website ?? "");
  const canSubmit = about.trim().length > 0 && !busy;

  return (
    <section className="mb-4 max-w-[560px] rounded-xl border border-[#e6e8ee] p-5" data-testid="capability-interview">
      <h2 className="text-[15px] font-semibold text-[#1c2230]">
        {existing ? "Suggest activities under your map" : "Tell us about your business"}
      </h2>
      <p className="mt-1 text-[13px] text-[#6b7289]">
        {existing
          ? "We'll only propose Level 3 activities under the domains and capabilities you already have. Nothing is saved until you use this map."
          : "We'll suggest a starting map from what you do. You can change names later."}
      </p>
      {!existing && (
        <p className="mt-2 text-[13px] text-[#6b7289]" data-testid="capability-interview-guide">
          Your map is built as domains, then the capabilities in each domain, then the activities under each capability.
        </p>
      )}
      <form
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSubmit) return;
          onSuggest({ about: about.trim(), website: website.trim() });
        }}
      >
        <label className="mb-3.5 block">
          <span className="mb-1 block text-[12.5px] font-medium text-[#3c4254]">
            What does the company do? <span className="font-normal text-[#8b90a0]">One or two sentences is enough.</span>
          </span>
          <textarea
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            rows={3}
            required
            aria-label="What does the company do?"
            className="w-full rounded-lg border border-[#e6e8ee] px-2.5 py-2 text-[13px] text-[#1c2230] outline-none focus:border-[#5b4ce6]"
            placeholder="e.g. Regional outpatient clinic group. We run 12 clinics and bill insurers and patients."
          />
        </label>
        <label className="mb-4 block">
          <span className="mb-1 block text-[12.5px] font-medium text-[#3c4254]">
            Website <span className="font-normal text-[#8b90a0]">optional — we'll only read the public page</span>
          </span>
          <input
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            placeholder="https://"
            aria-label="Website"
            className="w-full rounded-lg border border-[#e6e8ee] px-2.5 py-2 text-[13px] outline-none focus:border-[#5b4ce6]"
          />
        </label>
        {error && <p className="mb-3 text-[12.5px] text-[#b42318]">{error}</p>}
        <button
          type="submit"
          data-testid="capability-interview-next"
          disabled={!canSubmit}
          className="inline-flex h-8 items-center rounded-md bg-[#5b4ce6] px-3 text-[12.5px] font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Suggesting…" : existing ? "Suggest activities" : "Next"}
        </button>
        {onSkipAi && !existing && (
          <button
            type="button"
            data-testid="capability-skip-ai"
            disabled={busy}
            onClick={onSkipAi}
            className="ml-2 inline-flex h-8 items-center rounded-md border border-[#e6e8ee] bg-white px-3 text-[12.5px] font-medium text-[#3c4254] hover:bg-[#f7f8fa] disabled:opacity-50"
          >
            Skip AI — add manually
          </button>
        )}
      </form>
      <p className="mt-4 text-[12px] text-[#8b90a0]">
        {existing ? "Nothing is saved until you use the suggestion." : "Nothing is saved until you confirm the map on the last step."}
      </p>
    </section>
  );
}
