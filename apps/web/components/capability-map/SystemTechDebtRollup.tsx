"use client";

import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import type { ObjectTechDebtSummary, ObjectTechDebtSystem, ProductTechDebtItem } from "@minea/types";
import { CreateTechDebtPanel } from "@/components/risk/CreateTechDebtPanel";
import { TechDebtDetailLoader } from "@/components/risk/ObjectTechDebtTab";
import { Dialog } from "@/components/ui/Dialog";
import { objectsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { recordOpenPath } from "@/lib/record-href";
import { useTenancy } from "@/lib/tenancy";
import { TECH_DEBT_SEVERITY_LABEL, TECH_DEBT_STATUS_LABEL, SEVERITY_STYLE } from "@/lib/tech-debt-utils";
import {
  asHostKind,
  legacyBannerText,
  orderedSystems,
  rollupLevelNoun,
  severityCounts,
  systemNoun,
  type RollupLevel,
} from "@/lib/tech-debt-rollup";
import { cn } from "@/lib/utils";

function SeverityTag({ severity }: { severity: string }) {
  const style = SEVERITY_STYLE[severity] ?? SEVERITY_STYLE.medium;
  return (
    <span className={cn("rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase", style.border, style.bg, style.text)}>
      {TECH_DEBT_SEVERITY_LABEL[severity] ?? severity}
    </span>
  );
}

function DebtRow({ item, onOpen }: { item: ProductTechDebtItem; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="rollup-debt-item"
      className="grid w-full grid-cols-[84px_1fr_110px_190px] items-center gap-3 border-t border-[#f1f2f6] px-4 py-2.5 text-left hover:bg-[#fafafb]"
    >
      <span><SeverityTag severity={item.severity || "medium"} /></span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-semibold text-[#1c2230]">{item.name}</span>
        <span className="block text-[11px] text-[#8b90a0]">{item.debt_type_label} · {item.age_days}d open</span>
      </span>
      <span className="text-[12px] text-[#4b5163]">{TECH_DEBT_STATUS_LABEL[item.debt_status || "open"] ?? "Open"}</span>
      <span className="truncate text-right text-[11.5px] text-[#6b7289]">
        {item.remediation ? <span className="text-[#4f46e5]">{item.remediation.roadmap_title}</span> : item.owner?.trim() ? `Open · ${item.owner}` : "Unassigned"}
      </span>
    </button>
  );
}

/**
 * Tech debt on a capability, activity or domain: read-only, rolled up from the systems that support it
 * (and what they run on). Debt is added on the system itself, from here or from the system's page.
 */
export function SystemTechDebtRollup({
  level,
  objectName,
  summary,
  isLoading,
  onRefresh,
  linkSystem,
}: {
  level: RollupLevel;
  objectName: string;
  summary: ObjectTechDebtSummary | undefined;
  isLoading: boolean;
  onRefresh: () => void;
  /** "No supporting systems yet": where to link one. */
  linkSystem?: { label: string; href?: string; onClick?: () => void };
}) {
  const { basePath, orgSlug, workspaceSlug } = useTenancy();
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [addOn, setAddOn] = useState<ObjectTechDebtSystem | null>(null);
  const [openDebt, setOpenDebt] = useState<string | null>(null);
  const [moving, setMoving] = useState<ProductTechDebtItem | null>(null);
  const [deleting, setDeleting] = useState<ProductTechDebtItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const systems = orderedSystems(summary);
  const legacy = summary?.legacy_direct_items ?? [];
  const items = summary?.items ?? [];
  const openCount = summary?.open_count ?? 0;
  const noun = rollupLevelNoun(level);

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["object-tech-debt", orgSlug, workspaceSlug] });
    void queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "tech_debt"] });
    onRefresh();
  };

  const run = async (work: (token: string) => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      await work(token);
      refreshAll();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <p className="text-[13px] text-[#8b90a0]">Loading tech debt…</p>;

  const addButton = (system: ObjectTechDebtSystem, label = `+ Add on ${systemNoun(system.kind)}`) => (
    <button
      type="button"
      data-testid={`rollup-add-on-${system.id}`}
      onClick={() => setAddOn(system)}
      className="whitespace-nowrap rounded-md border border-[#e6e8ee] bg-white px-2.5 py-1 text-[12px] font-medium text-[#3f35b5] hover:bg-[#f4f3ff]"
    >
      {label}
    </button>
  );

  return (
    <div data-testid="tech-debt-rollup">
      <h2 className="text-[15px] font-semibold text-[#1c2230]">Tech debt on supporting systems</h2>
      <p className="mt-0.5 text-[12.5px] text-[#6b7289]">
        Open items logged on the apps, platforms and servers that support {objectName}
        {level === "capability" ? " and its activities" : level === "domain" ? "’s capabilities and activities" : ""}.
      </p>

      {systems.length > 0 && openCount > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px]" data-testid="rollup-counts">
          <span className="rounded-full border border-[#e6e8ee] px-2.5 py-0.5 text-[#3c4254]"><b>{openCount}</b> open item{openCount === 1 ? "" : "s"}</span>
          {severityCounts(items).map(({ severity, count }) => {
            const style = SEVERITY_STYLE[severity] ?? SEVERITY_STYLE.medium;
            return (
              <span key={severity} className={cn("rounded-full border px-2.5 py-0.5", style.border, style.bg, style.text)}>
                <b>{count}</b> {(TECH_DEBT_SEVERITY_LABEL[severity] ?? severity).toLowerCase()}
              </span>
            );
          })}
          <span className="ml-auto text-[#8b90a0]">Read-only · from {systems.length} supporting system{systems.length === 1 ? "" : "s"}</span>
        </div>
      ) : null}

      {legacy.length > 0 ? (
        <div className="mt-3 rounded-lg border border-[#fde68a] bg-[#fffbeb] px-4 py-2.5" data-testid="legacy-debt-banner">
          <p className="text-[12.5px] text-[#78350f]">
            <b>{legacyBannerText(legacy.length, level)}</b> Nothing is deleted.
          </p>
          <ul className="mt-1.5 space-y-1">
            {legacy.map((item) => (
              <li key={item.id} className="flex items-center gap-2 text-[12.5px]" data-testid="legacy-debt-item">
                <SeverityTag severity={item.severity || "medium"} />
                <button type="button" onClick={() => setOpenDebt(item.id)} className="min-w-0 flex-1 truncate text-left text-[#1c2230]">
                  {item.name}
                </button>
                <button type="button" data-testid="legacy-move" onClick={() => { setError(""); setMoving(item); }} className="rounded-md border border-[#e6e8ee] bg-white px-2 py-0.5 text-[12px] font-medium text-[#3f35b5]">
                  Move to a system…
                </button>
                <button type="button" data-testid="legacy-delete" onClick={() => { setError(""); setDeleting(item); }} className="px-1 text-[12px] text-[#8b90a0] hover:text-[#b42318]">
                  Delete…
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {systems.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-[#d7dbe6] bg-[#fcfcfd] px-4 py-4" data-testid="rollup-empty-no-systems">
          <p className="text-[13.5px] font-semibold text-[#1c2230]">No systems support this {noun} yet</p>
          <p className="mt-0.5 text-[12.5px] text-[#6b7289]">Link the apps, platforms or servers that support it, and their tech debt will show here.</p>
          {linkSystem ? (
            linkSystem.href ? (
              <Link href={linkSystem.href} className="mt-2.5 inline-flex rounded-md border border-[#e6e8ee] bg-white px-2.5 py-1 text-[12px] font-medium text-[#3f35b5]">{linkSystem.label}</Link>
            ) : (
              <button type="button" onClick={linkSystem.onClick} className="mt-2.5 inline-flex rounded-md border border-[#e6e8ee] bg-white px-2.5 py-1 text-[12px] font-medium text-[#3f35b5]">{linkSystem.label}</button>
            )
          ) : null}
        </div>
      ) : openCount === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-[#d7dbe6] bg-[#fcfcfd] px-4 py-4" data-testid="rollup-empty-no-debt">
          <p className="text-[13.5px] font-semibold text-[#1c2230]">No open tech debt on the systems that support this {noun}</p>
          <p className="mt-0.5 text-[12.5px] text-[#6b7289]">
            {systems.length} supporting system{systems.length === 1 ? "" : "s"} checked: {systems.map((s) => s.name).join(", ")}. Log debt on the system it affects.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">{systems.map((system) => <span key={system.id}>{addButton(system, `+ Add on ${system.name}`)}</span>)}</div>
        </div>
      ) : (
        <div className="mt-1">
          {systems.map((system) => {
            const href = recordOpenPath(basePath, { id: system.id, object: { type: system.kind } });
            return (
              <section key={system.id} className="mt-2.5 overflow-hidden rounded-xl border border-[#e6e8ee] bg-white" data-testid={`rollup-system-${system.role}`}>
                <div className="flex items-center gap-3 bg-[#fbfbfd] px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <span className="text-[14px] font-semibold text-[#1c2230]">{system.name}</span>
                    <span className="ml-1.5 text-[11.5px] text-[#8b90a0]">{system.kind_label}</span>
                    <p className="text-[11.5px] text-[#6b7289]">{system.context}</p>
                  </div>
                  {href ? (
                    <Link href={href} data-testid={`rollup-open-${system.id}`} className="whitespace-nowrap text-[12px] font-medium text-[#4a43c9]">
                      Open {systemNoun(system.kind)} →
                    </Link>
                  ) : null}
                  {addButton(system)}
                </div>
                {system.items.length ? (
                  system.items.map((item) => <DebtRow key={item.id} item={item} onOpen={() => setOpenDebt(item.id)} />)
                ) : (
                  <p className="border-t border-[#f1f2f6] px-4 py-2 text-[12px] text-[#8b90a0]">No open tech debt.</p>
                )}
              </section>
            );
          })}
        </div>
      )}

      {error && !moving && !deleting ? <p className="mt-3 text-[12px] text-[#b42318]">{error}</p> : null}

      {addOn ? (
        <CreateTechDebtPanel
          scopedObject={{ object_id: addOn.id, object_name: addOn.name, object_kind: asHostKind(addOn.kind) }}
          onClose={() => setAddOn(null)}
          onSuccess={() => {
            setAddOn(null);
            refreshAll();
          }}
        />
      ) : null}

      {openDebt ? (
        <TechDebtDetailLoader debtId={openDebt} onClose={() => setOpenDebt(null)} onUpdate={refreshAll} onDelete={refreshAll} />
      ) : null}

      {moving ? (
        <Dialog
          title="Move to a system"
          description={<>Tech debt now lives on the system it affects. Pick where “{moving.name}” belongs; nothing else changes.</>}
          onClose={() => setMoving(null)}
          testId="legacy-move-dialog"
        >
          {systems.length ? (
            <ul className="space-y-1.5">
              {systems.map((system) => (
                <li key={system.id}>
                  <button
                    type="button"
                    disabled={busy}
                    data-testid={`legacy-move-to-${system.id}`}
                    onClick={async () => {
                      const ok = await run((token) => objectsApi.moveTechDebt(orgSlug, workspaceSlug, moving.id, system.id, token));
                      if (ok) setMoving(null);
                    }}
                    className="flex w-full items-center justify-between rounded-lg border border-[#e6e8ee] px-3 py-2 text-left text-[13px] hover:border-[#c9c4f5] hover:bg-[#f8f7ff] disabled:opacity-60"
                  >
                    <span className="font-medium text-[#1c2230]">{system.name}</span>
                    <span className="text-[11.5px] text-[#8b90a0]">{system.kind_label}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-[#6b7289]">Link a supporting system to this {noun} first, then move the item onto it.</p>
          )}
          {error ? <p className="mt-2 text-[12px] text-[#b42318]">{error}</p> : null}
        </Dialog>
      ) : null}

      {deleting ? (
        <Dialog
          title="Delete tech debt item?"
          description={<>“{deleting.name}” will be deleted. This can’t be undone.</>}
          onClose={() => setDeleting(null)}
          testId="legacy-delete-dialog"
          size="sm"
          footer={
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeleting(null)} className="rounded-lg border border-[#e6e8ee] px-3 py-1.5 text-[13px]">Cancel</button>
              <button
                type="button"
                disabled={busy}
                data-testid="legacy-delete-confirm"
                onClick={async () => {
                  const ok = await run((token) => objectsApi.delete(orgSlug, workspaceSlug, deleting.id, token));
                  if (ok) setDeleting(null);
                }}
                className="rounded-lg bg-[#b42318] px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-60"
              >
                Delete
              </button>
            </div>
          }
        >
          {error ? <p className="text-[12px] text-[#b42318]">{error}</p> : null}
        </Dialog>
      ) : null}
    </div>
  );
}
