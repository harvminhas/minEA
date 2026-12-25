"use client";

import { useState } from "react";
import { parseCapabilityNames } from "@/lib/capability-name-list";

/** Empty capability map: add a business domain and its capabilities yourself, without AI. */
export function CapabilityManualSetup({
  busy,
  error,
  onCreate,
  onUseAi,
}: {
  busy?: boolean;
  error?: string;
  onCreate: (domain: string, capabilities: string[]) => void;
  onUseAi: () => void;
}) {
  const [domain, setDomain] = useState("");
  const [caps, setCaps] = useState("");
  const names = parseCapabilityNames(caps);
  const canSubmit = domain.trim().length > 0 && !busy;

  return (
    <section className="mb-4 max-w-[560px] rounded-xl border border-[#e6e8ee] p-5" data-testid="capability-manual-setup">
      <h2 className="text-[15px] font-semibold text-[#1c2230]">Add your capabilities</h2>
      <p className="mt-1 text-[13px] text-[#6b7289]">
        Start with one business domain and the capabilities in it. You can add more domains and activities later.
      </p>
      <form
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSubmit) return;
          onCreate(domain.trim(), names);
        }}
      >
        <label className="mb-3.5 block">
          <span className="mb-1 block text-[12.5px] font-medium text-[#3c4254]">Business domain</span>
          <input
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            autoFocus
            aria-label="Business domain"
            placeholder="e.g. Finance"
            className="w-full rounded-lg border border-[#e6e8ee] px-2.5 py-2 text-[13px] text-[#1c2230] outline-none focus:border-[#5b4ce6]"
          />
        </label>
        <label className="mb-4 block">
          <span className="mb-1 block text-[12.5px] font-medium text-[#3c4254]">
            Capabilities <span className="font-normal text-[#8b90a0]">optional</span>
          </span>
          <textarea
            value={caps}
            onChange={(e) => setCaps(e.target.value)}
            rows={4}
            aria-label="Capabilities"
            placeholder="e.g. Budgeting"
            className="w-full rounded-lg border border-[#e6e8ee] px-2.5 py-2 text-[13px] text-[#1c2230] outline-none focus:border-[#5b4ce6]"
          />
          {names.length > 1 && (
            <span className="mt-1 block text-[12px] text-[#6b7289]" data-testid="capability-manual-count">
              {names.length} capabilities
            </span>
          )}
        </label>
        {error && <p className="mb-3 text-[12.5px] text-[#b42318]">{error}</p>}
        <div className="flex items-center gap-4">
          <button
            type="submit"
            data-testid="capability-manual-create"
            disabled={!canSubmit}
            className="inline-flex h-8 items-center rounded-md bg-[#5b4ce6] px-3 text-[12.5px] font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Adding…" : "Add to map"}
          </button>
          <button
            type="button"
            data-testid="capability-use-ai"
            onClick={onUseAi}
            className="text-[12.5px] font-medium text-[#5b4ce6] hover:underline"
          >
            Use AI instead
          </button>
        </div>
      </form>
    </section>
  );
}
