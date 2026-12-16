"use client";

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ApiConsumerRef, ApiProviderRef, EventProducerRef, EventSubscriberRef, FlowEndpointRef } from "@minea/types";
import { objectsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { syncApiRelationships } from "@/lib/api-relationship-utils";
import { syncEventRelationships } from "@/lib/event-relationship-utils";
import { catalogQueryKey } from "@/lib/use-model-catalog";
import { FlowEndpointSelect, useFlowEndpointOptions } from "@/components/integration/FlowEndpointSelect";

export type ConnectionKind = "flow" | "api" | "event";

const KINDS: { key: ConnectionKind; label: string }[] = [
  { key: "flow", label: "Flow" },
  { key: "api", label: "API" },
  { key: "event", label: "Event" },
];

export function connectionName(from: FlowEndpointRef | null, to: FlowEndpointRef | null): string {
  if (!from || !to) return "";
  return `${from.endpoint_name} → ${to.endpoint_name}`;
}

const FIELD =
  "h-[42px] w-full appearance-none rounded-xl border-2 border-[#c9c3f7] bg-white px-3 text-[14px] text-[#1c2230] shadow-sm outline-none focus:border-[#5b4ce6]";

/** Inline "Add a connection": pick From and To, the name fills in as "From → To". */
export function ConnectionAddPanel({
  initialKind = "flow",
  onClose,
  onCreated,
  onMoreDetails,
}: {
  initialKind?: ConnectionKind;
  onClose: () => void;
  onCreated: (kind: ConnectionKind) => void;
  /** Opens the full form for this kind, carrying over From, To and the name. */
  onMoreDetails: (kind: ConnectionKind, from: FlowEndpointRef | null, to: FlowEndpointRef | null, name: string) => void;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const { options, isLoading } = useFlowEndpointOptions();
  const [kind, setKind] = useState<ConnectionKind>(initialKind);
  const [from, setFrom] = useState<FlowEndpointRef | null>(null);
  const [to, setTo] = useState<FlowEndpointRef | null>(null);
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [error, setError] = useState("");
  const autoName = connectionName(from, to);

  useEffect(() => {
    if (!nameEdited) setName(autoName);
  }, [autoName, nameEdited]);

  const problem = (() => {
    if (!from || !to) return "";
    if (from.endpoint_id === to.endpoint_id) return "Pick two different systems.";
    if (kind === "api" && from.endpoint_kind !== "application" && from.endpoint_kind !== "component") return "An API is provided by an application.";
    if (kind === "event" && !["application", "component", "data_object"].includes(from.endpoint_kind)) return "An event is published by an application.";
    return "";
  })();
  const canSave = Boolean(from && to && name.trim() && !problem);

  const save = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      if (!from || !to) throw new Error("Pick From and To");
      if (kind === "flow") {
        return objectsApi.create(orgSlug, workspaceSlug, {
          type: "integration_flow",
          name: name.trim(),
          status: "planned",
          properties: { from, to, mechanism: "manual", manual_trigger: "per_transaction" },
        }, token);
      }
      if (kind === "api") {
        const provider: ApiProviderRef = {
          provider_id: from.endpoint_id,
          provider_name: from.endpoint_name,
          provider_kind: from.endpoint_kind === "component" ? "component" : "application",
          ...(from.context_label && from.endpoint_kind === "component" ? { system_name: from.context_label } : {}),
        };
        const consumers: ApiConsumerRef[] = [{ consumer_id: to.endpoint_id, consumer_name: to.endpoint_name, consumer_kind: "application" }];
        const api = await objectsApi.create(orgSlug, workspaceSlug, { type: "api", name: name.trim(), properties: { provider, consumers } }, token);
        await syncApiRelationships(orgSlug, workspaceSlug, api.id, provider, consumers, null, token);
        return api;
      }
      const producer: EventProducerRef = {
        producer_id: from.endpoint_id,
        producer_name: from.endpoint_name,
        producer_kind: from.endpoint_kind === "component" ? "component" : from.endpoint_kind === "data_object" ? "data_object" : "application",
      };
      const subscribers: EventSubscriberRef[] = [{
        subscriber_id: to.endpoint_id,
        subscriber_name: to.endpoint_name,
        subscriber_kind: to.endpoint_kind === "component" ? "component" : "application",
      }];
      const event = await objectsApi.create(orgSlug, workspaceSlug, { type: "event", name: name.trim(), properties: { topic: name.trim(), producer, subscribers } }, token);
      await syncEventRelationships(orgSlug, workspaceSlug, event.id, producer, subscribers, null, token);
      return event;
    },
    onSuccess: () => {
      if (orgSlug && workspaceSlug) void queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
      onCreated(kind);
    },
    onError: (err: Error) => setError(err.message || "Could not add the connection"),
  });

  return (
    <div
      className="mb-4"
      data-testid="connection-add-panel"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <p className="mb-1.5 text-[13px] font-semibold text-[#1c2230]">Add a connection</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <label className="mb-1 block text-[12px] font-medium text-[#4b5163]">From</label>
          <div className="[&_select]:h-[42px] [&_select]:rounded-xl [&_select]:border-2 [&_select]:border-[#c9c3f7] [&_select]:text-[14px]" data-testid="connection-from">
            <FlowEndpointSelect value={from} onChange={setFrom} options={options} placeholder={isLoading ? "Loading…" : "Pick a system"} disabled={isLoading} />
          </div>
        </div>
        <span aria-hidden className="pb-2.5 text-[18px] text-[#8b90a0]">→</span>
        <div className="min-w-[200px] flex-1">
          <label className="mb-1 block text-[12px] font-medium text-[#4b5163]">To</label>
          <div className="[&_select]:h-[42px] [&_select]:rounded-xl [&_select]:border-2 [&_select]:border-[#c9c3f7] [&_select]:text-[14px]" data-testid="connection-to">
            <FlowEndpointSelect value={to} onChange={setTo} options={options} placeholder={isLoading ? "Loading…" : "Pick a system"} disabled={isLoading} />
          </div>
        </div>
        <div className="w-[130px]">
          <label htmlFor="connection-kind" className="mb-1 block text-[12px] font-medium text-[#4b5163]">Kind</label>
          <select id="connection-kind" data-testid="connection-kind" value={kind} onChange={(event) => setKind(event.target.value as ConnectionKind)} className={FIELD}>
            {KINDS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </div>
        <button
          type="button"
          data-testid="connection-add-submit"
          disabled={!canSave || save.isPending}
          onClick={() => save.mutate()}
          className="h-[42px] shrink-0 rounded-xl bg-[#5b4ce6] px-4 text-[14px] font-semibold text-white disabled:cursor-not-allowed disabled:bg-[#c9c3f7]"
        >
          Add connection
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-[#6b7289]">
        <label htmlFor="connection-name">Name</label>
        <input
          id="connection-name"
          data-testid="connection-name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setNameEdited(event.target.value.trim().length > 0);
          }}
          placeholder="Fills in from the two systems"
          className="h-8 w-[280px] max-w-full rounded-lg border border-[#e6e8ee] px-2 text-[13px] text-[#1c2230] outline-none focus:border-[#5b4ce6]"
        />
        <button type="button" className="font-medium text-[#3f35b5] hover:underline" onClick={() => onMoreDetails(kind, from, to, name.trim())}>
          More details
        </button>
        <button type="button" className="ml-auto text-[#6b7289] hover:underline" onClick={onClose}>Cancel</button>
      </div>
      {(problem || error) && <p className="mt-2 text-[12px] text-[#b42318]">{problem || error}</p>}
    </div>
  );
}
