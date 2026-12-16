"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MinEAObject, Relationship, SuggestedCapabilityLink } from "@minea/types";
import { capabilityMapApi, relationshipsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { applyCatalogWrite, catalogQueryKey } from "@/lib/use-model-catalog";
import { SUPPORTED_BY } from "@/lib/capabilities";
import { buildCapabilityTree } from "@/lib/capability-tree";
import { NodeLinks, useAppLinkWrites } from "@/components/capability-map/CapabilityAppLinkEditor";

/**
 * Map apps: one list. Each capability and each activity under it is a row with the apps linked
 * directly to it (supported_by, the capability or activity as "from", the app as "to").
 */
export function CapabilityAppMapping({
  objects,
  edges,
  onBack,
  onOpen,
}: {
  objects: readonly MinEAObject[];
  edges: readonly Relationship[];
  onBack: () => void;
  onOpen?: (id: string) => void;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const tree = useMemo(() => buildCapabilityTree(objects, edges), [objects, edges]);
  const writes = useAppLinkWrites(objects, edges);
  const query = useQuery({
    queryKey: ["capability-suggest-links", orgSlug, workspaceSlug],
    enabled: Boolean(orgSlug && workspaceSlug),
    queryFn: async () => {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      return capabilityMapApi.suggestLinks(orgSlug!, workspaceSlug!, token);
    },
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
    void queryClient.invalidateQueries({ queryKey: ["capability-map", orgSlug, workspaceSlug] });
    void queryClient.invalidateQueries({ queryKey: ["capability-suggest-links", orgSlug, workspaceSlug] });
  };

  const accept = useMutation({
    mutationFn: async (link: SuggestedCapabilityLink) => {
      const t = await getToken();
      if (!t || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      const app = objects.find((o) => o.id === link.app_id);
      const rel = await relationshipsApi.create(
        orgSlug,
        workspaceSlug,
        { type: SUPPORTED_BY, from_object_id: link.capability_id, from_type: "capability", to_object_id: link.app_id, to_type: (app?.type ?? "application") as "application" },
        t,
      );
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: rel });
      return rel;
    },
    onSuccess: () => refresh(),
    onError: (err) => setError(err instanceof Error ? err.message : "Couldn't link the app"),
  });

  const acceptAll = async (links: SuggestedCapabilityLink[]) => {
    setError("");
    for (const link of links) {
      try {
        await accept.mutateAsync(link);
      } catch {
        break;
      }
    }
  };

  const linked = useMemo(
    () => new Set(edges.filter((edge) => edge.type === SUPPORTED_BY).map((edge) => `${edge.from_object_id}:${edge.to_object_id}`)),
    [edges],
  );
  const suggestions = (query.data?.suggestions ?? []).filter((link) => !linked.has(`${link.capability_id}:${link.app_id}`));
  const domains = tree.filter((domain) => domain.children.length);

  return (
    <div data-testid="capability-app-mapping">
      <div className="mb-3 flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-[22px] font-semibold text-[#1c2230]">Map apps</h2>
          <p className="text-[13px] text-[#6b7289]">
            Each capability and each activity is a row. Add an app on that row, or paste a list of app names into the same field.
          </p>
        </div>
        <button type="button" onClick={onBack} className="inline-flex h-8 items-center rounded-md border border-[#e6e8ee] px-3 text-[12.5px] text-[#4b5163]">
          Back to map
        </button>
      </div>

      {query.isPending ? (
        <p className="mb-3 rounded-lg border border-[#e6e8ee] px-3.5 py-2.5 text-[12.5px] text-[#8b90a0]">Finding suggested links from AI…</p>
      ) : suggestions.length ? (
        <div className="mb-3 overflow-hidden rounded-lg border border-[#e6e8ee]" data-testid="mapping-suggestions">
          <div className="flex items-center gap-2 px-3.5 py-2.5 text-[12.5px] text-[#4b5163]">
            <p className="min-w-0 flex-1">
              <b className="text-[#3f35b5]">{suggestions.length} suggested {suggestions.length === 1 ? "link" : "links"}</b> from AI. {suggestions.length === 1 ? "Review it before it is added." : "Review them before they are added."}
            </p>
            {reviewing && suggestions.length > 1 ? (
              <button type="button" disabled={accept.isPending} onClick={() => void acceptAll(suggestions)} className="font-medium text-[#5b4ce6] hover:underline disabled:opacity-50">
                Add all {suggestions.length}
              </button>
            ) : null}
            <button type="button" data-testid="mapping-review" onClick={() => setReviewing((v) => !v)} className="font-medium text-[#5b4ce6] hover:underline">
              {reviewing ? "Hide" : "Review"}
            </button>
          </div>
          {reviewing
            ? suggestions.map((link) => (
                <div key={`${link.app_id}-${link.capability_id}`} className="flex items-center gap-3 border-t border-[#f3f4f8] px-3.5 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px]">
                      <b>{link.app_name}</b> <span className="text-[#8b90a0]">→</span> <b>{link.capability_name}</b>
                    </div>
                    <div className="text-[11px] text-[#8b90a0]">{link.path} · {link.confidence} confidence</div>
                  </div>
                  <button
                    type="button"
                    disabled={accept.isPending}
                    onClick={() => accept.mutate(link)}
                    className="inline-flex h-7 items-center rounded-md bg-[#5b4ce6] px-2.5 text-[12px] font-semibold text-white disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              ))
            : null}
        </div>
      ) : null}
      {query.data?.warning && <p className="mb-3 text-[12.5px] text-[#9a3412]">{query.data.warning}</p>}
      {error && <p className="mb-3 text-[12.5px] text-[#b42318]">{error}</p>}

      {domains.length ? (
        <div className="overflow-hidden rounded-xl border border-[#e6e8ee]">
          {domains.map((domain) => (
            <section key={domain.id} data-testid={`mapping-domain-${domain.id}`}>
              <div className="border-b border-[#eef0f4] bg-[#fafafb] px-3.5 py-2 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#6b7289]">
                {domain.name}
              </div>
              {domain.children.map((cap) => (
                <div key={cap.id}>
                  <div data-testid={`mapping-capability-${cap.id}`} className="flex items-start gap-3 border-b border-[#f3f4f8] bg-[#fcfcfd] px-3.5 py-2.5">
                    <div className="w-[36%] shrink-0">
                      <p className="text-[9.5px] font-semibold tracking-[0.1em] text-[#8b90a0]">CAPABILITY</p>
                      <button type="button" onClick={() => onOpen?.(cap.id)} className="text-left text-[13px] font-semibold text-[#1c2230] hover:text-[#5b4ce6]">
                        {cap.name}
                      </button>
                    </div>
                    <NodeLinks nodeId={cap.id} name={cap.name} writes={writes} />
                  </div>
                  {cap.children.map((activity) => (
                    <div key={activity.id} data-testid={`mapping-activity-${activity.id}`} className="flex items-start gap-3 border-b border-[#f3f4f8] px-3.5 py-2.5">
                      <div className="w-[36%] shrink-0 pl-4">
                        <button type="button" onClick={() => onOpen?.(activity.id)} className="text-left text-[12.5px] text-[#4b5163] hover:text-[#5b4ce6]">
                          {activity.name}
                        </button>
                      </div>
                      <NodeLinks nodeId={activity.id} name={activity.name} writes={writes} />
                    </div>
                  ))}
                </div>
              ))}
            </section>
          ))}
        </div>
      ) : (
        <p className="rounded-xl border border-[#e6e8ee] px-3.5 py-6 text-[13px] text-[#8b90a0]">Add a capability first, then link apps to it here.</p>
      )}
    </div>
  );
}
