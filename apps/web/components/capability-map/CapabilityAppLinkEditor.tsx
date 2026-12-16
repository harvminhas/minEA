"use client";

import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { MinEAObject, Relationship } from "@minea/types";
import { objectsApi, relationshipsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { SUPPORTED_BY } from "@/lib/capabilities";
import type { TreeNode } from "@/lib/capability-tree";
import {
  describeLinkResult,
  directLinks,
  linkableApps,
  planLinks,
  splitAppNames,
  suggestApps,
  type LinkableApp,
} from "@/lib/capability-app-links";
import { isBulkPaste } from "@/lib/capability-outline";
import { applyCatalogWrite, catalogQueryKey } from "@/lib/use-model-catalog";
import { cn } from "@/lib/utils";

type Writes = {
  apps: LinkableApp[];
  appById: Map<string, LinkableApp>;
  edges: readonly Relationship[];
  link: (nodeId: string, apps: LinkableApp[]) => Promise<void>;
  unlink: (relationship: Relationship) => Promise<void>;
  createApps: (names: string[]) => Promise<LinkableApp[]>;
};

/**
 * Link and unlink apps on the capability map. Same create call as the app's "This app supports these
 * activities" checklist: supported_by, the capability or activity as "from", the app as "to", no attributes.
 */
export function useAppLinkWrites(objects: readonly MinEAObject[], edges: readonly Relationship[]): Writes {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const apps = useMemo(() => linkableApps(objects), [objects]);
  const appById = useMemo(() => new Map(apps.map((app) => [app.id, app])), [apps]);

  const token = async () => {
    const value = await getToken();
    if (!value || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
    return value;
  };
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
    void queryClient.invalidateQueries({ queryKey: ["capability-map", orgSlug, workspaceSlug] });
    void queryClient.invalidateQueries({ queryKey: ["capability-suggest-links", orgSlug, workspaceSlug] });
  };

  return {
    apps,
    appById,
    edges,
    link: async (nodeId, toLink) => {
      const t = await token();
      try {
        for (const app of toLink) {
          const rel = await relationshipsApi.create(
            orgSlug!,
            workspaceSlug!,
            { type: SUPPORTED_BY, from_object_id: nodeId, from_type: "capability", to_object_id: app.id, to_type: app.type as "application" },
            t,
          );
          applyCatalogWrite(queryClient, orgSlug!, workspaceSlug!, { relationship: rel });
        }
      } finally {
        refresh();
      }
    },
    unlink: async (relationship) => {
      const t = await token();
      await relationshipsApi.delete(orgSlug!, workspaceSlug!, relationship.id, t);
      applyCatalogWrite(queryClient, orgSlug!, workspaceSlug!, { removeRelationshipId: relationship.id });
      refresh();
    },
    createApps: async (names) => {
      const t = await token();
      const created: LinkableApp[] = [];
      for (const name of names) {
        const app = await objectsApi.create(orgSlug!, workspaceSlug!, { type: "application", name, properties: {} }, t);
        applyCatalogWrite(queryClient, orgSlug!, workspaceSlug!, { object: app });
        created.push({ id: app.id, name: app.name, type: app.type });
      }
      return created;
    },
  };
}

/** One capability tile in Edit mapping: apps on the capability itself, then each activity with its apps. */
export function MappingTile({ node, writes }: { node: TreeNode; writes: Writes }) {
  return (
    <div id={`heat-node-${node.id}`} data-testid={`mapping-tile-${node.id}`} className="flex flex-col rounded-xl border border-[#e6e8ee] bg-white p-3 text-left">
      <p className="text-[13.5px] font-semibold text-[#1c2230]">{node.name}</p>
      <div className="mt-2 rounded-lg border border-[#ebe7ff] bg-[#f7f5ff] p-2">
        <p className="mb-1 text-[11px] font-medium text-[#5b4ce6]">Apps linked to this capability</p>
        <NodeLinks nodeId={node.id} name={node.name} writes={writes} empty={node.children.length ? "No apps linked on the capability itself" : "No apps linked"} />
      </div>
      {node.children.length ? (
        <>
          <p className="mb-1 mt-3 text-[10.5px] font-semibold tracking-[0.12em] text-[#8b90a0]">ACTIVITIES</p>
          <ul className="space-y-2 border-l border-[#eef0f4] pl-2.5">
            {node.children.map((child) => (
              <li key={child.id} data-testid={`mapping-activity-${child.id}`}>
                <p className="mb-1 text-[12px] text-[#334155]">{child.name}</p>
                <NodeLinks nodeId={child.id} name={child.name} writes={writes} empty="No apps linked" />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function NodeLinks({ nodeId, name, writes, empty }: { nodeId: string; name: string; writes: Writes; empty: string }) {
  const links = useMemo(() => directLinks(writes.edges, nodeId, writes.appById), [writes.edges, nodeId, writes.appById]);
  const linkedIds = useMemo(() => new Set(links.map((l) => l.app.id)), [links]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState("");
  return (
    <div>
      {links.length ? (
        <div className="mb-1 flex flex-wrap gap-1" data-testid={`mapping-chips-${nodeId}`}>
          {links.map(({ relationship, app }) => (
            <span key={app.id} data-testid="mapping-chip" className="inline-flex items-center gap-1 rounded-full bg-[#ede9fe] py-0.5 pl-2 pr-1 text-[12px] text-[#3f35b5]">
              {app.name}
              <button
                type="button"
                aria-label={`Remove ${app.name} from ${name}`}
                disabled={removing === relationship.id}
                className="rounded-full px-1 leading-none text-[#6d5fd6] hover:bg-[#ddd6fe] hover:text-[#3f35b5] disabled:opacity-40"
                onClick={async () => {
                  setError("");
                  setRemoving(relationship.id);
                  try {
                    await writes.unlink(relationship);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Couldn't remove the link");
                  } finally {
                    setRemoving(null);
                  }
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="mb-1 text-[11.5px] italic text-[#8b90a0]">{empty}</p>
      )}
      <AddAppField nodeId={nodeId} name={name} linkedIds={linkedIds} writes={writes} />
      {error ? <p className="mt-1 text-[11.5px] text-[#b42318]">{error}</p> : null}
    </div>
  );
}

function AddAppField({ nodeId, name, linkedIds, writes }: { nodeId: string; name: string; linkedIds: ReadonlySet<string>; writes: Writes }) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const [unknown, setUnknown] = useState<string[]>([]);
  const names = useMemo(() => splitAppNames(text), [text]);
  const list = names.length > 1;
  const suggestions = useMemo(
    () => (list || busy ? [] : suggestApps(text, writes.apps, linkedIds)),
    [list, busy, text, writes.apps, linkedIds],
  );

  const run = async (toLink: LinkableApp[], alreadyLinked: string[], fromList: boolean) => {
    if (toLink.length) await writes.link(nodeId, toLink);
    setDone(describeLinkResult({ linked: toLink.length, alreadyLinked, fromList }));
  };

  const submit = async (picked?: LinkableApp) => {
    if (busy) return;
    setError("");
    setDone("");
    setUnknown([]);
    const fromList = !picked && names.length > 1;
    const plan = picked
      ? { toLink: linkedIds.has(picked.id) ? [] : [picked], alreadyLinked: linkedIds.has(picked.id) ? [picked.name] : [], unknown: [] }
      : planLinks(names, writes.apps, linkedIds);
    if (!plan.toLink.length && !plan.alreadyLinked.length && !plan.unknown.length) return;
    setBusy(true);
    try {
      await run(plan.toLink, plan.alreadyLinked, fromList);
      setUnknown(plan.unknown);
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't link the app");
    } finally {
      setBusy(false);
    }
  };

  const addUnknown = async () => {
    if (busy || !unknown.length) return;
    setBusy(true);
    setError("");
    try {
      const created = await writes.createApps(unknown);
      await run(created, [], false);
      setUnknown([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add the apps");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative" onClick={(event) => event.stopPropagation()}>
      <textarea
        ref={inputRef}
        rows={list ? Math.min(names.length, 6) : 1}
        value={text}
        disabled={busy}
        aria-label={`Add an app to ${name}`}
        data-testid={`mapping-add-${nodeId}`}
        placeholder="+ Add an app"
        className={cn(
          "block w-full resize-none rounded-md border bg-white px-2 py-1 text-[12px] leading-[18px] text-[#1c2230] outline-none placeholder:text-[#8b90a0]",
          list || focused ? "border-[#5b4ce6]" : "border-dashed border-[#d5d8e0]",
          busy && "opacity-60",
        )}
        onFocus={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 120)}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
          setDone("");
          setError("");
        }}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData("text");
          if (!isBulkPaste(pasted)) return;
          event.preventDefault();
          const joined = splitAppNames([text, pasted].filter(Boolean).join("\n")).join("\n");
          setText(joined);
          setDone("");
          setUnknown([]);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && suggestions.length) {
            event.preventDefault();
            setActive((i) => (i + 1) % suggestions.length);
          } else if (event.key === "ArrowUp" && suggestions.length) {
            event.preventDefault();
            setActive((i) => (i - 1 + suggestions.length) % suggestions.length);
          } else if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            const exact = names.length === 1 && writes.apps.some((app) => app.name.toLowerCase() === names[0]!.toLowerCase());
            void submit(!exact && suggestions.length ? suggestions[active] : undefined);
          } else if (event.key === "Escape") {
            setText("");
          }
        }}
      />
      {focused && suggestions.length ? (
        <ul role="listbox" className="absolute z-30 mt-1 max-h-44 w-full overflow-y-auto rounded-md border border-[#e6e8ee] bg-white py-1 shadow-lg">
          {suggestions.map((app, i) => (
            <li key={app.id}>
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void submit(app)}
                className={cn("w-full px-2.5 py-1.5 text-left text-[12.5px] text-[#334155] hover:bg-[#f5f3ff]", i === active && "bg-[#f5f3ff]")}
              >
                {app.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {list && !busy ? (
        <p className="mt-1 text-[11.5px] text-[#4a43c9]">
          {names.length} app names detected. Press <kbd className="rounded border border-[#d5d8e0] bg-white px-1 text-[10.5px]">Enter</kbd> to link all {names.length}
        </p>
      ) : null}
      {busy ? <p className="mt-1 text-[11.5px] text-[#6b7289]">Linking…</p> : null}
      {done ? <p className="mt-1 text-[11.5px] text-[#15803d]" data-testid="mapping-result">{done}</p> : null}
      {unknown.length && !busy ? (
        <p className="mt-1 text-[11.5px] text-[#b45309]" data-testid="mapping-unknown">
          Not found, so not linked: {unknown.join(", ")}.{" "}
          <button type="button" className="font-medium text-[#5b4ce6] hover:underline" onClick={() => void addUnknown()}>
            {unknown.length === 1 ? "Add it as a new app" : `Add them as ${unknown.length} new apps`}
          </button>
        </p>
      ) : null}
      {error ? <p className="mt-1 text-[11.5px] text-[#b42318]">{error}</p> : null}
    </div>
  );
}
