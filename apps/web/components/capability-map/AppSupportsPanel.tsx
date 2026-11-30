"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { MinEAObject, Relationship } from "@minea/types";
import { relationshipsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { SUPPORTED_BY } from "@/lib/capabilities";
import { buildCapabilityTree } from "@/lib/capability-tree";
import { applyCatalogWrite, catalogQueryKey } from "@/lib/use-model-catalog";
import { cn } from "@/lib/utils";

export function AppSupportsPanel({
  app,
  objects,
  edges,
  onClose,
  onSaved,
}: {
  app: { id: string; name: string; type: string };
  objects: readonly MinEAObject[];
  edges: readonly Relationship[];
  onClose?: () => void;
  onSaved?: () => void;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const tree = useMemo(() => buildCapabilityTree(objects, edges), [objects, edges]);
  const existing = useMemo(() => {
    const ids = new Set<string>();
    for (const rel of edges) {
      if (rel.type !== SUPPORTED_BY || rel.to_object_id !== app.id) continue;
      ids.add(rel.from_object_id);
    }
    return ids;
  }, [edges, app.id]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(existing));
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list: { domain: string; capability: string; id: string; name: string; kind: "activity" | "capability" }[] = [];
    for (const domain of tree) {
      for (const cap of domain.children) {
        if (cap.children.length) {
          for (const activity of cap.children) {
            list.push({ domain: domain.name, capability: cap.name, id: activity.id, name: activity.name, kind: "activity" });
          }
        } else {
          list.push({ domain: domain.name, capability: cap.name, id: cap.id, name: cap.name, kind: "capability" });
        }
      }
    }
    if (!needle) return list;
    return list.filter((row) =>
      row.name.toLowerCase().includes(needle) ||
      row.capability.toLowerCase().includes(needle) ||
      row.domain.toLowerCase().includes(needle),
    );
  }, [tree, query]);

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const save = async () => {
    if (!orgSlug || !workspaceSlug) return;
    setBusy(true);
    setError("");
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const toAdd = [...selected].filter((id) => !existing.has(id));
      const toRemove = [...existing].filter((id) => !selected.has(id));
      for (const id of toAdd) {
        const rel = await relationshipsApi.create(
          orgSlug,
          workspaceSlug,
          {
            type: SUPPORTED_BY,
            from_object_id: id,
            from_type: "capability",
            to_object_id: app.id,
            to_type: app.type as "application",
          },
          token,
        );
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: rel });
      }
      for (const id of toRemove) {
        const rel = edges.find(
          (item) => item.type === SUPPORTED_BY && item.from_object_id === id && item.to_object_id === app.id,
        );
        if (!rel) continue;
        await relationshipsApi.delete(orgSlug, workspaceSlug, rel.id, token);
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: rel.id });
      }
      void queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
      void queryClient.invalidateQueries({ queryKey: ["capability-map", orgSlug, workspaceSlug] });
      void queryClient.invalidateQueries({ queryKey: ["capability-suggest-links", orgSlug, workspaceSlug] });
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the links");
    } finally {
      setBusy(false);
    }
  };

  let lastGroup = "";
  return (
    <div className="rounded-xl border border-[#e6e8ee] bg-white p-3" data-testid="app-supports-panel">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#1c2230]">What does {app.name} support?</h3>
          <p className="text-[12.5px] text-[#6b7289]">Tick the activities this app supports.</p>
        </div>
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Close" className="px-1 text-[16px] leading-none text-[#8b90a0]">
            ×
          </button>
        ) : null}
      </div>
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search activities"
        aria-label="Search activities"
        className="mb-2 h-8 w-full rounded-md border border-[#e6e8ee] px-2 text-[12.5px] outline-none focus:border-[#5b4ce6]"
      />
      <div className="max-h-72 overflow-auto rounded-md border border-[#f3f4f8]">
        {rows.length === 0 ? (
          <p className="px-2.5 py-3 text-[12.5px] text-[#8b90a0]">No activities to link yet. Add some on the map first.</p>
        ) : (
          rows.map((row) => {
            const group = `${row.domain} · ${row.capability}`;
            const showGroup = group !== lastGroup;
            lastGroup = group;
            return (
              <div key={row.id}>
                {showGroup ? (
                  <div className="sticky top-0 bg-[#fafafb] px-2.5 py-1 text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#8b90a0]">
                    {group}
                  </div>
                ) : null}
                <label className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-[13px] hover:bg-[#fafafe]">
                  <input
                    type="checkbox"
                    checked={selected.has(row.id)}
                    onChange={() => toggle(row.id)}
                    className="rounded border-[#c7c9d1]"
                  />
                  <span className={cn(selected.has(row.id) && "font-medium text-[#1c2230]")}>{row.name}</span>
                </label>
              </div>
            );
          })
        )}
      </div>
      {error ? <p className="mt-2 text-[12.5px] text-[#b42318]">{error}</p> : null}
      <div className="mt-3 flex items-center justify-end gap-2">
        {onClose ? (
          <button type="button" onClick={onClose} className="h-8 px-2 text-[13px] text-[#6b7289]">
            Cancel
          </button>
        ) : null}
        <button
          type="button"
          data-testid="app-supports-save"
          disabled={busy}
          onClick={() => void save()}
          className="h-8 rounded-lg bg-[#5b4ce6] px-3 text-[13px] font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save links"}
        </button>
      </div>
    </div>
  );
}
