"use client";

import { useState } from "react";
import type { SuggestedDomain } from "@minea/types";
import { useTenancy } from "@/lib/tenancy";
import { useAuth } from "@/lib/auth-context";
import { capabilityMapApi } from "@/lib/api-client";
import { CapabilityInterview, type InterviewValues } from "@/components/capability-map/CapabilityInterview";
import { CapabilityReview } from "@/components/capability-map/CapabilityReview";

/**
 * The one first-time path for an empty capability map, shared by Model › Overview,
 * Model › Capabilities and the Capability coverage report:
 * describe the business → Next → AI suggestion → Your domains (1 of 2) →
 * Capabilities and activities (2 of 2) → Use this map. Nothing is saved before Use this map.
 * When the AI returns nothing or fails, the same review opens with no domains and
 * the person adds their own with + Domain.
 */
export function CapabilityOnboarding({ onSaved }: { onSaved: () => void }) {
  const { orgSlug, workspaceSlug } = useTenancy();
  const { getToken } = useAuth();
  const [step, setStep] = useState<"describe" | "review">("describe");
  const [values, setValues] = useState<InterviewValues>({ about: "", website: "" });
  const [suggestion, setSuggestion] = useState<SuggestedDomain[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const [noSuggestion, setNoSuggestion] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const token = async () => {
    const value = await getToken();
    if (!value || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
    return value;
  };

  const next = async (input: InterviewValues) => {
    setValues(input);
    setError("");
    setBusy(true);
    let domains: SuggestedDomain[] = [];
    let note: string | null = null;
    try {
      const result = await capabilityMapApi.suggest(
        orgSlug,
        workspaceSlug,
        { about: input.about, website: input.website || null },
        await token(),
      );
      domains = result.domains ?? [];
      note = result.warning ?? null;
    } catch {
      // A failed suggestion is not a dead end: the review opens empty and the person adds domains.
      domains = [];
    } finally {
      setBusy(false);
    }
    setSuggestion(domains);
    setNoSuggestion(domains.length === 0);
    setWarning(domains.length ? note : null);
    setStep("review");
  };

  const accept = async () => {
    setError("");
    setBusy(true);
    try {
      await capabilityMapApi.accept(orgSlug, workspaceSlug, suggestion, await token());
      setSuggestion([]);
      setStep("describe");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the map");
    } finally {
      setBusy(false);
    }
  };

  if (step === "review") {
    return (
      <CapabilityReview
        domains={suggestion}
        onChange={setSuggestion}
        onAccept={() => void accept()}
        onCancel={() => {
          setSuggestion([]);
          setStep("describe");
          setError("");
        }}
        busy={busy}
        error={error}
        warning={warning}
        noSuggestion={noSuggestion}
        existing={false}
      />
    );
  }

  return <CapabilityInterview busy={busy} error={error} initialValues={values} onSuggest={(input) => void next(input)} />;
}
