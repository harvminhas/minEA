"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { MinEAObject, SuggestedDomain } from "@minea/types";
import { catalogApi, capabilityMapApi, objectsApi, relationshipsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { SUPPORT_TYPES, SUPPORTED_BY } from "@/lib/capabilities";
import { isActivity } from "@/lib/capability-tree";
import {
  addActivityRow,
  addCapabilityRow,
  addDomainRow,
  addRowAfter,
  describePaste,
  emptyOutline,
  hasChildren,
  indentRow,
  lockOutlineToDomain,
  outdentRow,
  outlineForDomain,
  pasteIntoRow,
  previewFromRows,
  removeBlock,
  removeRow,
  rowsToDomains,
  setRowText,
  type OutlineLevel,
  type OutlineRow,
} from "@/lib/capability-outline";
import { Dialog } from "@/components/ui/Dialog";
import { applyCatalogWrite, catalogQueryKey, shapeCatalog, type WorkspaceCatalog } from "@/lib/use-model-catalog";
import { cn } from "@/lib/utils";

export type AddPanelMode = "area" | "capability";

const KIND: Record<OutlineLevel, string> = { 0: "Domain", 1: "Capability", 2: "Activity" };
const PLACEHOLDER: Record<OutlineLevel, string> = {
  0: "e.g. Customer service",
  1: "Capability name",
  2: "Activity name",
};
// Level pills: the domain stands out, the capability is a quiet chip, the activity is plain text.
const PILL: Record<OutlineLevel, string> = {
  0: "rounded bg-[#ece9ff] px-1.5 py-px font-semibold text-[#3f35b5]",
  1: "rounded bg-[#eef0f4] px-1.5 py-px font-semibold text-[#4b5163]",
  2: "font-medium text-[#8b90a0]",
};
const INDENT = 28;

const norm = (value: string) => value.trim().replace(/\s+/g, " ");
const key = (value: string) => norm(value).toLowerCase();

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export function CapabilityAddPanel({
  objects,
  domainSuggestions,
  initialMode = "area",
  domain: fixedDomain,
  onCancel,
  onSaved,
  onError,
}: {
  objects: readonly MinEAObject[];
  domainSuggestions: string[];
  initialMode?: AddPanelMode;
  /** Set when adding capabilities to an existing domain: the domain row is fixed and no other domain is added. */
  domain?: { id: string; name: string } | null;
  onCancel: () => void;
  onSaved: () => void;
  onError?: (message: string) => void;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const locked = fixedDomain ?? null;
  const [mode, setMode] = useState<AddPanelMode>(locked ? "area" : initialMode);
  const [rows, setRowsState] = useState<OutlineRow[]>(() => (locked ? outlineForDomain(locked.name) : emptyOutline()));
  const [focus, setFocus] = useState(locked ? 1 : 0);
  const lockedName = locked?.name;
  const setRows = useCallback(
    (update: OutlineRow[] | ((current: OutlineRow[]) => OutlineRow[])) => {
      setRowsState((current) => {
        const next = typeof update === "function" ? update(current) : update;
        return lockedName === undefined ? next : lockOutlineToDomain(next, lockedName);
      });
    },
    [lockedName],
  );
  const [lastPaste, setLastPaste] = useState<{ message: string; before: OutlineRow[]; after: OutlineRow[]; ids: string[] } | null>(null);
  const [capName, setCapName] = useState("");
  const [domain, setDomain] = useState("");
  const [activities, setActivities] = useState<string[]>([""]);
  const [appIds, setAppIds] = useState<string[]>([]);
  const [newApp, setNewApp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rowRefs = useRef<Array<HTMLInputElement | null>>([]);
  const activityRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    rowRefs.current[focus]?.focus();
  }, [focus, rows.length]);

  // The Undo paste line only stays while the outline is exactly as the paste left it.
  useEffect(() => {
    // Compare contents: in domain mode the outline is rebuilt on every change, so identity differs.
    if (lastPaste && JSON.stringify(rows) !== JSON.stringify(lastPaste.after)) setLastPaste(null);
  }, [rows, lastPaste]);

  const apps = useMemo(
    () =>
      objects
        .filter((object) => SUPPORT_TYPES.includes(object.type))
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name)),
    [objects],
  );
  const preview = useMemo(() => previewFromRows(rows), [rows]);
  const capActivities = activities.map((item) => norm(item)).filter(Boolean);
  const capReady = Boolean(norm(capName)) && capActivities.length > 0;
  const selectedApps = [
    ...apps.filter((app) => appIds.includes(app.id)),
    ...appIds.filter((id) => id.startsWith("new:")).map((id) => ({ id, name: id.slice(4), type: "application" })),
  ];

  const fail = (message: string) => {
    setError(message);
    onError?.(message);
  };

  const token = async () => {
    const value = await getToken();
    if (!value || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
    return value;
  };

  const refreshCatalog = async (t: string): Promise<WorkspaceCatalog> => {
    const body = await catalogApi.get(orgSlug!, workspaceSlug!, t);
    const next = shapeCatalog(body);
    queryClient.setQueryData<WorkspaceCatalog>(catalogQueryKey(orgSlug!, workspaceSlug!), next);
    await queryClient.invalidateQueries({ queryKey: ["capability-map", orgSlug, workspaceSlug] });
    await queryClient.invalidateQueries({ queryKey: ["capability-map-status", orgSlug, workspaceSlug] });
    return next;
  };

  const onRowKey = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (locked && index === 0) {
      // The existing domain can't be edited or moved here.
      if (event.key === "Enter") {
        event.preventDefault();
        setFocus(Math.min(1, rows.length - 1));
      } else if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
      }
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      setRows((current) => (event.shiftKey ? outdentRow(current, index) : indentRow(current, index)));
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      setRows((current) => {
        const row = current[index];
        if (row && !norm(row.text) && row.level > 0) {
          return outdentRow(current, index);
        }
        if (row && !norm(row.text)) return current;
        const next = addRowAfter(current, index);
        setFocus(next.focus);
        return next.rows;
      });
      return;
    }
    if (event.key === "Backspace" && !rows[index]?.text && index > 0) {
      event.preventDefault();
      // In a domain, the empty capability row stays, so there is always somewhere to type.
      if (locked && index === 1 && rows.length === 2) return;
      const next = removeRow(rows, index);
      setRows(next.rows);
      setFocus(next.focus);
      return;
    }
    if (event.key === "ArrowUp" && index > 0) {
      event.preventDefault();
      setFocus(index - 1);
    }
    if (event.key === "ArrowDown" && index < rows.length - 1) {
      event.preventDefault();
      setFocus(index + 1);
    }
  };

  const onRowPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    if (locked && index === 0) {
      event.preventDefault();
      return;
    }
    const text = event.clipboardData.getData("text");
    // One plain name pastes into the row as usual. Anything with a line break or a tab is a list.
    if (!/[\r\n\t]/.test(text)) return;
    event.preventDefault();
    const input = event.currentTarget;
    const result = pasteIntoRow(rows, index, text, {
      selection: { start: input.selectionStart ?? input.value.length, end: input.selectionEnd ?? input.value.length },
    });
    if (result.kind === "none") return;
    setRows(result.rows);
    setFocus(result.focus);
    const message = describePaste(result);
    const had = new Set(rows.map((row) => row.id));
    const ids = result.rows.filter((row) => !had.has(row.id) || (row.id === rows[index]?.id && !norm(rows[index]!.text))).map((row) => row.id);
    // The domain mode reshapes the pasted rows, so remember the outline as it will be shown.
    const after = locked ? lockOutlineToDomain(result.rows, locked.name) : result.rows;
    setLastPaste(message ? { message, before: rows, after, ids } : null);
  };

  const undoPaste = () => {
    if (!lastPaste) return;
    setRows(lastPaste.before);
    setFocus(locked ? 1 : 0);
    setLastPaste(null);
  };

  const removeAt = (index: number) => {
    const next = removeBlock(rows, index);
    setRows(next.rows);
    setFocus(next.focus);
  };

  const addAppChip = (raw: string, existingId?: string) => {
    const name = norm(raw);
    if (!name && !existingId) return;
    if (existingId) {
      setAppIds((ids) => (ids.includes(existingId) ? ids : [...ids, existingId]));
      setNewApp("");
      return;
    }
    const match = apps.find((app) => key(app.name) === key(name));
    if (match) {
      setAppIds((ids) => (ids.includes(match.id) ? ids : [...ids, match.id]));
    } else {
      const id = `new:${name}`;
      setAppIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
    }
    setNewApp("");
  };

  const save = async () => {
    setError("");
    setBusy(true);
    try {
      const t = await token();
      let domains: SuggestedDomain[] = [];
      let createdWithoutDomain: { capId: string; activityIds: string[] } | null = null;
      if (mode === "area") {
        if (preview.error || preview.capabilities === 0) {
          throw new Error(preview.error || "Add at least one capability under a domain.");
        }
        domains = rowsToDomains(rows);
        await capabilityMapApi.accept(orgSlug!, workspaceSlug!, domains, t);
      } else {
        const name = norm(capName);
        if (!name || !capActivities.length) {
          throw new Error("Add a capability name and at least one activity.");
        }
        const domainName = norm(domain);
        if (domainName) {
          domains = [{ name: domainName, capabilities: [{ name, activities: capActivities }] }];
          await capabilityMapApi.accept(orgSlug!, workspaceSlug!, domains, t);
        } else {
          const cap = await objectsApi.create(
            orgSlug!,
            workspaceSlug!,
            { type: "capability", name, status: "active", properties: {} },
            t,
          );
          applyCatalogWrite(queryClient, orgSlug!, workspaceSlug!, { object: cap });
          const activityIds: string[] = [];
          for (const [index, activityName] of capActivities.entries()) {
            const act = await objectsApi.create(
              orgSlug!,
              workspaceSlug!,
              {
                type: "capability",
                name: activityName,
                status: "active",
                properties: { parent_id: cap.id, order_index: index },
              },
              t,
            );
            applyCatalogWrite(queryClient, orgSlug!, workspaceSlug!, { object: act });
            activityIds.push(act.id);
          }
          createdWithoutDomain = { capId: cap.id, activityIds };
        }
      }
      const catalog = await refreshCatalog(t);
      const activityIds = createdWithoutDomain
        ? createdWithoutDomain.activityIds
        : findCreatedActivityIds(catalog.objects, domains);
      const fallbackCapId = createdWithoutDomain?.capId ?? findCreatedCapabilityIds(catalog.objects, domains)[0];
      const linkTargets = activityIds.length ? activityIds : fallbackCapId ? [fallbackCapId] : [];
      if (mode === "capability" && selectedApps.length && linkTargets.length) {
        const resolvedApps: { id: string; type: string }[] = [];
        for (const app of selectedApps) {
          if (app.id.startsWith("new:")) {
            const created = await objectsApi.create(
              orgSlug!,
              workspaceSlug!,
              { type: "application", name: app.name, status: "active", properties: {} },
              t,
            );
            applyCatalogWrite(queryClient, orgSlug!, workspaceSlug!, { object: created });
            resolvedApps.push({ id: created.id, type: created.type });
          } else {
            resolvedApps.push({ id: app.id, type: app.type });
          }
        }
        const fresh = queryClient.getQueryData<WorkspaceCatalog>(catalogQueryKey(orgSlug!, workspaceSlug!));
        const existing = fresh?.relationships ?? catalog.relationships;
        for (const app of resolvedApps) {
          for (const activityId of linkTargets) {
            const already = existing.some(
              (rel) =>
                rel.type === SUPPORTED_BY &&
                rel.from_object_id === activityId &&
                rel.to_object_id === app.id,
            );
            if (already) continue;
            const rel = await relationshipsApi.create(
              orgSlug!,
              workspaceSlug!,
              {
                type: SUPPORTED_BY,
                from_object_id: activityId,
                from_type: "capability",
                to_object_id: app.id,
                to_type: app.type as "application",
              },
              t,
            );
            applyCatalogWrite(queryClient, orgSlug!, workspaceSlug!, { relationship: rel });
          }
        }
        await refreshCatalog(t);
      }
      onSaved();
    } catch (err) {
      fail(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  const areaDisabled = busy || Boolean(preview.error) || preview.capabilities === 0;
  const capDisabled = busy || !capReady;

  const addUnder = (kind: "capability" | "activity" | "domain", index?: number) => {
    setRows((current) => {
      const next =
        kind === "capability"
          ? addCapabilityRow(current, index ?? 0)
          : kind === "activity"
            ? addActivityRow(current, index ?? 0)
            : addDomainRow(current);
      setFocus(next.focus);
      return next.rows;
    });
  };

  return (
    <Dialog
      title={locked ? "Add capabilities" : "Add to the map"}
      labelledBy="capability-add-title"
      testId="capability-add-panel"
      size="lg"
      onClose={onCancel}
      description={
        locked
          ? `Add capabilities and their activities to ${locked.name}. Nothing is saved until you add them.`
          : mode === "area"
          ? "Write the domain, its capabilities and their activities together. Nothing is saved until you add it."
          : "Add the capability and what happens under it together. You can link apps now, or later from Map apps."
      }
      footer={
        <>
          {error ? <p className="mr-auto text-[12.5px] text-[#b42318]">{error}</p> : null}
          <button type="button" onClick={onCancel} className="h-8 px-2 text-[13px] text-[#6b7289]">
            Cancel
          </button>
          <button
            type="button"
            data-testid="capability-add-save"
            disabled={mode === "area" ? areaDisabled : capDisabled}
            onClick={() => void save()}
            className="h-8 rounded-lg bg-[#5b4ce6] px-3 text-[13px] font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Adding…" : locked ? "Add capabilities" : mode === "area" ? "Add to the map" : "Add this capability"}
          </button>
        </>
      }
    >
      {locked ? null : (
      <div className="mb-3 inline-flex rounded-lg bg-[#f3f4f8] p-0.5 text-[12.5px]" role="tablist" aria-label="What to add">
        {([
          ["area", "A whole area"],
          ["capability", "One capability"],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mode === id}
            data-testid={`capability-add-mode-${id}`}
            onClick={() => setMode(id)}
            className={cn("rounded-md px-2.5 py-1", mode === id ? "bg-white font-semibold text-[#1c2230] shadow-sm" : "text-[#4b5163]")}
          >
            {label}
          </button>
        ))}
      </div>
      )}

      {mode === "area" ? (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(220px,1fr)]">
          <div>
            <div className="overflow-hidden rounded-lg border border-[#e6e8ee]">
              {rows.map((row, index) => {
                const children = hasChildren(rows, index);
                const filled = Boolean(norm(row.text));
                return (
                  <div key={row.id}>
                    <div
                      className={cn(
                        "relative flex items-center gap-2 border-t border-[#f0f1f5] py-1 pr-2 first:border-t-0",
                        row.level === 0 && "bg-[#f7f6ff]",
                        row.level > 0 && lastPaste?.ids.includes(row.id) && "bg-[#f3f1ff]",
                        "focus-within:shadow-[inset_0_0_0_2px_#c9c2ff]",
                      )}
                      style={{ paddingLeft: 10 + row.level * INDENT }}
                      data-testid="capability-outline-row"
                      data-level={row.level}
                    >
                      {Array.from({ length: row.level }, (_, depth) => (
                        <span
                          key={depth}
                          aria-hidden
                          className={cn("absolute inset-y-0 w-px", depth === 0 ? "bg-[#d7dbe6]" : "bg-[#e3e6ee]")}
                          style={{ left: 10 + (depth + 1) * INDENT - 14 }}
                        />
                      ))}
                      <span className="w-[84px] shrink-0">
                        <span className={cn("inline-block text-[10.5px] uppercase tracking-[0.05em]", PILL[row.level])}>{KIND[row.level]}</span>
                      </span>
                      <input
                        ref={(node) => {
                          rowRefs.current[index] = node;
                        }}
                        value={row.text}
                        aria-label={KIND[row.level]}
                        placeholder={PLACEHOLDER[row.level]}
                        readOnly={Boolean(locked) && index === 0}
                        aria-readonly={Boolean(locked) && index === 0 ? true : undefined}
                        onChange={(event) => setRows((current) => setRowText(current, index, event.target.value))}
                        onFocus={() => setFocus(index)}
                        onKeyDown={(event) => onRowKey(index, event)}
                        onPaste={(event) => onRowPaste(index, event)}
                        className={cn(
                          "h-8 min-w-0 flex-1 bg-transparent text-[13.5px] text-[#1c2230] outline-none placeholder:text-[#9aa0ae]",
                          row.level === 0 && "font-semibold",
                          locked && index === 0 && "cursor-default",
                        )}
                      />
                      {row.level === 0 && children ? (
                        <button
                          type="button"
                          data-testid="outline-add-capability"
                          className="shrink-0 text-[12px] font-medium text-[#5b4ce6] hover:underline"
                          onClick={() => addUnder("capability", index)}
                        >
                          + Capability
                        </button>
                      ) : null}
                      {row.level === 1 && filled ? (
                        <button
                          type="button"
                          data-testid="outline-add-activity"
                          className="shrink-0 text-[12px] font-medium text-[#5b4ce6] hover:underline"
                          onClick={() => addUnder("activity", index)}
                        >
                          + Activity
                        </button>
                      ) : null}
                      {filled && !(locked && index === 0) ? (
                        <button
                          type="button"
                          data-testid="outline-remove-row"
                          aria-label={`Remove ${KIND[row.level].toLowerCase()} ${norm(row.text)}`}
                          className="w-[18px] shrink-0 text-center text-[14px] leading-none text-[#b4b8c4] hover:text-[#b42318]"
                          onClick={() => removeAt(index)}
                        >
                          ×
                        </button>
                      ) : (
                        <span className="w-[18px] shrink-0" aria-hidden />
                      )}
                    </div>
                    {row.level === 0 && !children ? (
                      <div className="relative border-t border-[#f0f1f5] py-1.5 pr-2" style={{ paddingLeft: 10 + INDENT }}>
                        <span aria-hidden className="absolute inset-y-0 w-px bg-[#d7dbe6]" style={{ left: 10 + INDENT - 14 }} />
                        <button
                          type="button"
                          data-testid="outline-add-capability"
                          className="text-[12.5px] font-medium text-[#5b4ce6] hover:underline"
                          onClick={() => addUnder("capability", index)}
                        >
                          + Capability
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {lastPaste ? (
              <div
                data-testid="capability-outline-undo"
                className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[#dcd7fb] bg-[#f7f6ff] px-2.5 py-1.5 text-[12.5px] text-[#3c4254]"
              >
                <span>{lastPaste.message}</span>
                <button type="button" onClick={undoPaste} className="shrink-0 whitespace-nowrap font-semibold text-[#5b4ce6] hover:underline">
                  Undo paste
                </button>
              </div>
            ) : null}
            {locked ? null : (
            <div className="mt-2">
              <button
                type="button"
                data-testid="outline-add-domain"
                className="text-[13px] font-medium text-[#5b4ce6] hover:underline"
                onClick={() => addUnder("domain")}
              >
                + Another domain
              </button>
            </div>
            )}
            <p className="mt-1.5 text-[11.5px] text-[#6b7289]">
              Paste a list or spreadsheet columns into any row. The lines go in at that row&apos;s level.
            </p>
            <p className="mt-0.5 text-[11px] text-[#8b90a0]">
              <kbd className="rounded border border-[#e6e8ee] bg-[#fafafb] px-1 py-0.5 font-sans text-[10.5px]">Enter</kbd> adds another row at the same level ·{" "}
              <kbd className="rounded border border-[#e6e8ee] bg-[#fafafb] px-1 py-0.5 font-sans text-[10.5px]">Tab</kbd> moves it one level in ·{" "}
              <kbd className="rounded border border-[#e6e8ee] bg-[#fafafb] px-1 py-0.5 font-sans text-[10.5px]">Shift+Tab</kbd> moves it one level out
            </p>
          </div>
          <Preview
            title="Will be added"
            summary={`${plural(preview.domains, "domain", "domains")} · ${plural(preview.capabilities, "capability", "capabilities")} · ${plural(preview.activities, "activity", "activities")}`}
            hint={preview.tree.length === 0 ? "As you add names, the area appears here." : preview.error}
            tree={preview.tree.map((domainRow) => ({
              name: domainRow.name,
              items: domainRow.capabilities.map((cap) => ({ name: cap.name, activities: cap.activities })),
            }))}
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(220px,1fr)]">
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-[#4b5163]">Capability name</span>
              <input
                value={capName}
                onChange={(event) => setCapName(event.target.value)}
                aria-label="Capability name"
                autoFocus
                className="h-9 w-full rounded-lg border border-[#e6e8ee] px-2.5 text-[13.5px] outline-none focus:border-[#5b4ce6]"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-[#4b5163]">
                Domain <span className="font-normal text-[#8b90a0]">or type a new one</span>
              </span>
              <input
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
                aria-label="Domain"
                list="capability-add-domain-suggestions"
                className="h-9 w-full rounded-lg border border-[#e6e8ee] px-2.5 text-[13.5px] outline-none focus:border-[#5b4ce6]"
              />
              <datalist id="capability-add-domain-suggestions">
                {domainSuggestions.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </label>
            <div>
              <span className="mb-1 block text-[12px] font-medium text-[#4b5163]">
                Activities <span className="font-normal text-[#8b90a0]">Enter adds another</span>
              </span>
              <div className="rounded-lg border border-[#e6e8ee]">
                {activities.map((item, index) => (
                  <div key={index} className="flex items-center gap-2 border-t border-[#f3f4f8] first:border-t-0 px-2">
                    <span className="w-5 text-right text-[11px] text-[#8b90a0]">{index + 1}</span>
                    <input
                      ref={(node) => {
                        activityRefs.current[index] = node;
                      }}
                      value={item}
                      aria-label={`Activity ${index + 1}`}
                      onChange={(event) => setActivities((current) => current.map((row, i) => (i === index ? event.target.value : row)))}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          setActivities((current) => {
                            const next = [...current.slice(0, index + 1), "", ...current.slice(index + 1)];
                            window.setTimeout(() => activityRefs.current[index + 1]?.focus(), 0);
                            return next;
                          });
                        }
                        if (event.key === "Backspace" && !item && activities.length > 1) {
                          event.preventDefault();
                          setActivities((current) => current.filter((_, i) => i !== index));
                          window.setTimeout(() => activityRefs.current[Math.max(0, index - 1)]?.focus(), 0);
                        }
                      }}
                      className="h-8 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none"
                    />
                  </div>
                ))}
              </div>
            </div>
            <div>
              <span className="mb-1 block text-[12px] font-medium text-[#4b5163]">
                Supported by <span className="font-normal text-[#8b90a0]">optional</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedApps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => setAppIds((ids) => ids.filter((id) => id !== app.id))}
                    className="inline-flex items-center gap-1 rounded-full bg-[#ece9ff] px-2.5 py-0.5 text-[12.5px] font-medium text-[#3f35b5]"
                  >
                    {app.name} <span aria-hidden>×</span>
                  </button>
                ))}
                <input
                  value={newApp}
                  onChange={(event) => setNewApp(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addAppChip(newApp);
                    }
                  }}
                  list="capability-add-app-suggestions"
                  placeholder="+ Add an app"
                  aria-label="Supported by"
                  className="h-8 min-w-[140px] flex-1 rounded-full border border-dashed border-[#d6d3f0] px-2.5 text-[12.5px] outline-none focus:border-[#5b4ce6]"
                />
                <datalist id="capability-add-app-suggestions">
                  {apps.map((app) => (
                    <option key={app.id} value={app.name} />
                  ))}
                </datalist>
              </div>
            </div>
          </div>
          <Preview
            title="Will be added"
            summary={`${plural(1, "capability", "capabilities")} · ${plural(capActivities.length, "activity", "activities")}${selectedApps.length ? ` · linked to ${selectedApps.map((app) => app.name).join(", ")}` : ""}`}
            hint={!norm(capName) ? "Add a capability name." : capActivities.length === 0 ? "Add at least one activity." : null}
            tree={[
              {
                name: norm(domain) || "No domain yet",
                items: [{ name: norm(capName) || "Capability", activities: capActivities }],
              },
            ]}
          />
        </div>
      )}
    </Dialog>
  );
}

function Preview({
  title,
  summary,
  hint,
  tree,
}: {
  title: string;
  summary: string;
  hint: string | null;
  tree: { name: string; items: { name: string; activities: string[] }[] }[];
}) {
  return (
    <div className="rounded-lg border border-[#eef0f4] bg-[#fafafb] p-3" data-testid="capability-add-preview">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#8b90a0]">{title}</h3>
      <p className="mt-1.5 text-[13px] text-[#1c2230]">{summary}</p>
      {tree.length === 0 ? (
        <p className="mt-2 text-[12.5px] text-[#8b90a0]">{hint}</p>
      ) : (
        <div className="mt-2 space-y-1 text-[12.5px]">
          {tree.map((domain) => (
            <div key={domain.name}>
              <div className="font-semibold text-[#1c2230]">{domain.name}</div>
              {domain.items.map((item) => (
                <div key={item.name} className="border-l border-[#d7dbe6] pl-3">
                  <div className="text-[#3c4254]">{item.name}</div>
                  {item.activities.map((activity) => (
                    <div key={activity} className="border-l border-[#e6e8ee] pl-3 text-[#6b7289]">
                      {activity}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {hint && tree.length > 0 ? <p className="mt-2 text-[12.5px] text-[#9a3412]">{hint}</p> : null}
    </div>
  );
}

export function findCreatedCapabilityIds(objects: readonly MinEAObject[], domains: SuggestedDomain[]): string[] {
  const ids: string[] = [];
  for (const domain of domains) {
    const domainObj = objects.find((object) => object.type === "business_domain" && key(object.name) === key(domain.name));
    for (const cap of domain.capabilities) {
      const found = objects.find(
        (object) =>
          object.type === "capability" &&
          key(object.name) === key(cap.name) &&
          !isActivity(object.properties) &&
          (!domainObj || String(object.properties?.domain_id ?? "") === domainObj.id),
      );
      if (found) ids.push(found.id);
    }
  }
  return ids;
}

export function findCreatedActivityIds(objects: readonly MinEAObject[], domains: SuggestedDomain[]): string[] {
  const ids: string[] = [];
  for (const domain of domains) {
    const domainObj = objects.find((object) => object.type === "business_domain" && key(object.name) === key(domain.name));
    for (const cap of domain.capabilities) {
      const capObj = objects.find(
        (object) =>
          object.type === "capability" &&
          key(object.name) === key(cap.name) &&
          !isActivity(object.properties) &&
          (!domainObj || String(object.properties?.domain_id ?? "") === domainObj.id),
      );
      if (!capObj) continue;
      for (const activity of cap.activities) {
        const found = objects.find(
          (object) =>
            object.type === "capability" &&
            key(object.name) === key(activity) &&
            String(object.properties?.parent_id ?? "") === capObj.id,
        );
        if (found) ids.push(found.id);
      }
    }
  }
  return ids;
}
