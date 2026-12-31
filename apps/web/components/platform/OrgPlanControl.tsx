"use client";

import { useEffect, useRef, useState } from "react";
import { platformAdminApi, type AdminUserOrg, type DowngradePreview } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { HAND_PLANS, MIN_DOWNGRADE_REASON, STRIPE_BLOCK, canConfirmDowngrade, changeSummary, isDowngrade, planErrorMessage, planLabel, planSummary, type HandPlan } from "@/lib/platform/manual-plan";

/** Plan button on a /platform/users org line: pick Free / Starter / Business, add a reason, confirm. */
export function OrgPlanControl({ org, onChanged }: { org: AdminUserOrg; onChanged: (message: string) => void }) {
  const { getToken } = useAuth();
  const [open, setOpen] = useState(false);
  const current = org.plan;
  const first = HAND_PLANS.find((plan) => plan !== current) ?? "business";
  const [pick, setPick] = useState<HandPlan>(first);
  const [reason, setReason] = useState("");
  const [confirmName, setConfirmName] = useState("");
  const [preview, setPreview] = useState<{ key: string; data?: DowngradePreview; error?: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const downgrade = !org.subscription && isDowngrade(current, pick);
  const previewKey = `${org.slug}:${current}:${pick}`;
  const loaded = preview?.key === previewKey ? preview : null;
  const impact = loaded?.data;
  const downgradeBlocked = downgrade && (!impact || !canConfirmDowngrade(org.name, confirmName, reason));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLSpanElement>(null);
  // Fixed position: the users table scrolls sideways, which would clip an absolute popover.
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!open || !downgrade) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreview(null);
    void (async () => {
      try {
        const data = await platformAdminApi.downgradePreview(org.slug, pick, (await getToken())!);
        if (!cancelled) setPreview({ key: previewKey, data });
      } catch (err) {
        if (!cancelled) setPreview({ key: previewKey, error: planErrorMessage(err) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, downgrade, org.slug, pick, previewKey, getToken, retry]);

  // The downgrade warning makes the popover taller: move it up when it would run off the screen.
  useEffect(() => {
    if (!open || !downgrade || !panel.current) return;
    const height = panel.current.getBoundingClientRect().height;
    setAt((value) => {
      if (!value) return value;
      const top = Math.max(8, Math.min(value.top, window.innerHeight - height - 8));
      const left = Math.max(8, Math.min(value.left, window.innerWidth - 468));
      return top === value.top && left === value.left ? value : { top, left };
    });
  }, [open, downgrade, preview, error]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    const hide = () => setOpen(false);
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && panel.current?.hasAttribute("data-downgrade") && panel.current.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    window.addEventListener("resize", hide);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", hide);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const save = async () => {
    if (downgradeBlocked) return;
    setSaving(true);
    setError("");
    try {
      const body = downgrade
        ? { plan: pick, reason: reason.trim(), confirm_name: confirmName }
        : { plan: pick, reason: reason.trim() };
      await platformAdminApi.setPlan(org.slug, body, (await getToken())!);
      setOpen(false);
      setReason("");
      setConfirmName("");
      onChanged(`${org.name} is now on ${planLabel(pick)}.`);
    } catch (err) {
      setError(downgrade ? planErrorMessage(err) : (err as Error).message || "Couldn't change the plan.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <span className="inline-block" ref={box}>
      <button
        type="button"
        data-plan-button={org.slug}
        aria-expanded={open}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setAt({ top: rect.bottom + 4, left: Math.max(8, Math.min(rect.left, window.innerWidth - 348)) });
          setOpen((value) => !value);
          setError("");
          setConfirmName("");
          setPick(first);
        }}
        className={`rounded-md border px-1.5 py-0.5 font-medium ${open ? "border-[#5b4ce6] text-[#5b4ce6]" : "border-[#e6e8ee] text-[#1c2230] hover:border-[#5b4ce6]"}`}
      >
        {planLabel(current)} ▾
      </button>
      {open && at && (
        <div ref={panel} role="dialog" aria-label={`Change plan · ${org.name}`} style={{ top: at.top, left: at.left }} data-downgrade={downgrade ? "true" : undefined} className={`fixed z-50 ${downgrade ? "w-[460px] max-w-[calc(100vw-16px)]" : "w-[340px]"} rounded-xl border ${downgrade ? "max-h-[calc(100vh-16px)] overflow-y-auto border-[#f04438]" : "border-[#e6e8ee]"} bg-white p-3 text-[12.5px] shadow-lg`} data-testid="plan-popover">
          <p className="font-semibold text-[#1c2230]">Change plan · {org.name}</p>
          {org.subscription ? (
            <>
              <p className="mt-2 rounded-lg bg-[#fff7ed] px-2.5 py-1.5 text-[11.5px] text-[#b45309]" data-testid="stripe-block">{STRIPE_BLOCK}</p>
              <div className="mt-2.5 flex justify-end">
                <button type="button" onClick={() => setOpen(false)} className="rounded-md px-2.5 py-1 text-[12px] text-[#6b7289]">Close</button>
              </div>
            </>
          ) : (
            <>
              <div className="mt-2 space-y-1">
                {HAND_PLANS.map((plan) => (
                  <label key={plan} className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 ${plan === current ? "cursor-default opacity-60" : "cursor-pointer"} ${plan === pick ? "border-[#5b4ce6] bg-[#f4f3ff]" : "border-[#eef0f4]"}`}>
                    <input type="radio" name={`plan-${org.slug}`} value={plan} checked={plan === pick} disabled={plan === current} onChange={() => { setPick(plan); setConfirmName(""); setError(""); }} className="mt-0.5 accent-[#5b4ce6]" />
                    <span>
                      <span className="font-medium text-[#1c2230]">{planLabel(plan)}</span>
                      {plan === current && <span className="ml-1 text-[#8b90a0]">(current)</span>}
                      <span className="block text-[11.5px] text-[#6b7289]">{planSummary(plan)}</span>
                    </span>
                  </label>
                ))}
              </div>
              {downgrade && (
                <div className="mt-2 rounded-lg border border-[#fecdca] bg-[#fef3f2] px-2.5 py-2 text-[11.5px] text-[#b42318]" data-testid="downgrade-warning">
                  <p className="font-semibold">Warning: downgrading {org.name} to {planLabel(pick)}</p>
                  {!loaded && <p className="mt-1">Checking usage and features…</p>}
                  {loaded?.error && (
                    <p className="mt-1" role="alert">
                      Couldn&apos;t load the impact. {loaded.error}{" "}
                      <button type="button" onClick={() => setRetry((v) => v + 1)} className="font-medium underline">Try again</button>
                    </p>
                  )}
                  {impact && (
                    <>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4" data-testid="downgrade-usage">
                        {impact.usage.map((u, i) => (
                          <li key={u.key + i} className={u.over ? "font-semibold" : ""}>{u.message}</li>
                        ))}
                      </ul>
                      {impact.features_lost.length > 0 ? (
                        <>
                          <p className="mt-1.5 font-semibold">Features lost</p>
                          <p data-testid="downgrade-features">{impact.features_lost.join(", ")}</p>
                        </>
                      ) : (
                        <p className="mt-1.5">{planLabel(current)} and {planLabel(pick)} include the same features; only limits change.</p>
                      )}
                      {impact.additional_reductions.map((r) => (
                        <p key={r} className="mt-1.5">{r}</p>
                      ))}
                      <p className="mt-1.5">Existing data stays. People already editing keep access; nobody new can be added over the licence limit.</p>
                    </>
                  )}
                </div>
              )}
              <input value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} placeholder={downgrade ? "Reason (required, shown in the audit log)" : "Reason (shown in the audit log)"} aria-label="Reason" aria-required={downgrade || undefined} className="mt-2 h-8 w-full rounded-lg border border-[#e6e8ee] px-2 text-[12.5px] text-[#1c2230] outline-none focus:border-[#5b4ce6]" />
              {downgrade ? (
                <>
                  {reason.trim().length < MIN_DOWNGRADE_REASON && (
                    <p className="mt-1 text-[11.5px] text-[#6b7289]">Enter a reason of at least {MIN_DOWNGRADE_REASON} characters.</p>
                  )}
                  <label className="mt-2 block text-[11.5px] text-[#1c2230]">
                    Type <span className="font-semibold">{org.name}</span> to confirm
                    <input value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoComplete="off" data-testid="downgrade-confirm-name" className="mt-1 h-8 w-full rounded-lg border border-[#e6e8ee] px-2 text-[12.5px] text-[#1c2230] outline-none focus:border-[#d92d20]" />
                  </label>
                </>
              ) : (
                <p className="mt-1.5 text-[11.5px] text-[#6b7289]">{changeSummary(current, pick)}</p>
              )}
              {error && <p className="mt-1.5 text-[11.5px] text-[#b42318]" role="alert">{error}</p>}
              <div className="mt-2.5 flex justify-end gap-2">
                <button type="button" onClick={() => setOpen(false)} className="rounded-md px-2.5 py-1 text-[12px] text-[#6b7289]">Cancel</button>
                <button type="button" disabled={saving || pick === current || downgradeBlocked} onClick={() => void save()} data-testid="plan-confirm" className={`rounded-md ${downgrade ? "bg-[#b42318] hover:bg-[#912018]" : "bg-[#5b4ce6]"} px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-60`}>
                  {saving ? "Saving…" : downgrade ? `Downgrade to ${planLabel(pick)}` : `Set to ${planLabel(pick)}`}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </span>
  );
}
