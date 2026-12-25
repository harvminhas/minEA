"use client";

import { useRef, useState } from "react";
import { useCompanyContext } from "@/lib/use-company-context";
import type { SuggestedDomain } from "@minea/types";
import { useTenancy } from "@/lib/tenancy";
import { useAuth } from "@/lib/auth-context";
import { capabilityMapApi } from "@/lib/api-client";
import { CapabilityInterview, type InterviewValues } from "@/components/capability-map/CapabilityInterview";
import { CapabilityReview } from "@/components/capability-map/CapabilityReview";
import { CapabilityManualSetup } from "@/components/capability-map/CapabilityManualSetup";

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
  const [step, setStep] = useState<"describe" | "review" | "manual">("describe");
  const saved = useCompanyContext();
  const [values, setValues] = useState<InterviewValues>({ about: "", website: "" });
  const started = useRef(false);
  // Pre-fill from the company context saved on Model > Overview (until the person has suggested a map).
  const savedValues: InterviewValues = {
    about: saved.data.companyContext,
    website: saved.data.companyWebsite,
  };
  const interviewInitial = started.current ? values : { about: values.about || savedValues.about, website: values.website || savedValues.website };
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
    started.current = true;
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

  const createManually = async (domain: string, capabilities: string[]) => {
    setError("");
    setBusy(true);
    try {
      await capabilityMapApi.accept(
        orgSlug,
        workspaceSlug,
        [{ name: domain, capabilities: capabilities.map((name) => ({ name, activities: [] })) }],
        await token(),
      );
      setStep("describe");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add the domain");
    } finally {
      setBusy(false);
    }
  };

  if (step === "manual") {
    return (
      <CapabilityManualSetup
        busy={busy}
        error={error}
        onCreate={(domain, capabilities) => void createManually(domain, capabilities)}
        onUseAi={() => {
          setError("");
          setStep("describe");
        }}
      />
    );
  }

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

  return <CapabilityInterview key={saved.loaded ? "context-loaded" : "context-loading"} busy={busy} error={error} initialValues={interviewInitial} onSuggest={(input) => void next(input)} onSkipAi={() => { setError(""); setStep("manual"); }} />;
}
