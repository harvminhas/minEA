"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ApiConsumerRef, ApiProviderRef, EventProducerRef, EventSubscriberRef, FlowEndpointRef, MinEAObject } from "@minea/types";
import { objectsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { syncApiRelationships } from "@/lib/api-relationship-utils";
import { syncEventRelationships } from "@/lib/event-relationship-utils";
import { catalogQueryKey, useModelCatalog } from "@/lib/use-model-catalog";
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

export function isIntegrationToolObject(obj: Pick<MinEAObject, "type" | "properties">): boolean {
  if (obj.type === "tool") return true;
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  return props.platform_kind === "integration";
}

export function readConnectionViaName(
  obj: Pick<MinEAObject, "properties">,
  objectsById?: ReadonlyMap<string, MinEAObject>
): string | null {
  const props = (obj.properties ?? {}) as Record<string, unknown>;
  if (typeof props.via_name === "string" && props.via_name.trim()) return props.via_name.trim();
  if (typeof props.via_id === "string" && props.via_id.trim()) {
    const found = objectsById?.get(props.via_id.trim());
    if (found?.name) return found.name;
  }
  const carrier = props.carrier as Record<string, unknown> | undefined;
  if (carrier && typeof carrier === "object") {
    if (typeof carrier.carrier_name === "string" && carrier.carrier_name.trim()) return carrier.carrier_name.trim();
    if (typeof carrier.carrier_id === "string" && carrier.carrier_id.trim()) {
      const found = objectsById?.get(carrier.carrier_id.trim());
      if (found?.name) return found.name;
    }
  }
  return null;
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
  const catalog = useModelCatalog();
  const { options, isLoading } = useFlowEndpointOptions();
  const [kind, setKind] = useState<ConnectionKind>(initialKind);
  const [from, setFrom] = useState<FlowEndpointRef | null>(null);
  const [to, setTo] = useState<FlowEndpointRef | null>(null);
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [bothWays, setBothWays] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [viaId, setViaId] = useState("");
  const [error, setError] = useState("");
  const autoName = connectionName(from, to);

  const integrationTools = useMemo(
    () =>
      (catalog.data?.objects ?? [])
        .filter((o) => isIntegrationToolObject(o))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [catalog.data?.objects]
  );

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

  const createOne = async (
    token: string,
    src: FlowEndpointRef,
    dst: FlowEndpointRef,
    connName: string,
    viaProps: Record<string, unknown>
  ) => {
    if (!orgSlug || !workspaceSlug) throw new Error("Workspace missing");
    if (kind === "flow") {
      return objectsApi.create(orgSlug, workspaceSlug, {
        type: "integration_flow",
        name: connName,
        status: "planned",
        properties: { from: src, to: dst, mechanism: "manual", manual_trigger: "per_transaction", ...viaProps },
      }, token);
    }
    if (kind === "api") {
      const provider: ApiProviderRef = {
        provider_id: src.endpoint_id,
        provider_name: src.endpoint_name,
        provider_kind: src.endpoint_kind === "component" ? "component" : "application",
        ...(src.context_label && src.endpoint_kind === "component" ? { system_name: src.context_label } : {}),
      };
      const consumers: ApiConsumerRef[] = [{ consumer_id: dst.endpoint_id, consumer_name: dst.endpoint_name, consumer_kind: "application" }];
      const api = await objectsApi.create(orgSlug, workspaceSlug, {
        type: "api",
        name: connName,
        properties: { provider, consumers, ...viaProps },
      }, token);
      await syncApiRelationships(orgSlug, workspaceSlug, api.id, provider, consumers, null, token);
      return api;
    }
    const producer: EventProducerRef = {
      producer_id: src.endpoint_id,
      producer_name: src.endpoint_name,
      producer_kind: src.endpoint_kind === "component" ? "component" : src.endpoint_kind === "data_object" ? "data_object" : "application",
    };
    const subscribers: EventSubscriberRef[] = [{
      subscriber_id: dst.endpoint_id,
      subscriber_name: dst.endpoint_name,
      subscriber_kind: dst.endpoint_kind === "component" ? "component" : "application",
    }];
    const event = await objectsApi.create(orgSlug, workspaceSlug, {
      type: "event",
      name: connName,
      properties: { topic: connName, producer, subscribers, ...viaProps },
    }, token);
    await syncEventRelationships(orgSlug, workspaceSlug, event.id, producer, subscribers, null, token);
    return event;
  };

  const save = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      if (!from || !to) throw new Error("Pick From and To");
      const viaObj = viaId ? integrationTools.find((t) => t.id === viaId) ?? null : null;
      const viaProps: Record<string, unknown> = viaObj
        ? {
            via_id: viaObj.id,
            via_name: viaObj.name,
            carrier: { carrier_id: viaObj.id, carrier_name: viaObj.name, carrier_kind: "tool" },
          }
        : {};
      const first = await createOne(token, from, to, name.trim(), viaProps);
      if (bothWays) {
        const revName = connectionName(to, from);
        await createOne(token, to, from, revName, viaProps);
      }
      return first;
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
        <span aria-hidden className="pb-2.5 text-[18px] text-[#8b90a0]">{bothWays ? "↔" : "→"}</span>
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
          onClick={() => { setError(""); save.mutate(); }}
          className="h-[42px] rounded-xl bg-[#5b4ce6] px-4 text-[13px] font-semibold text-white hover:bg-[#4c3ed4] disabled:opacity-40"
        >
          {save.isPending ? "Adding…" : "Add"}
        </button>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[12px]">
        <label htmlFor="connection-name" className="font-medium text-[#6b7289]">Name</label>
        <input
          id="connection-name"
          data-testid="connection-name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setNameEdited(event.target.value.trim().length > 0 && event.target.value !== autoName);
          }}
          placeholder="Fills in from the two systems"
          className="h-8 w-[260px] max-w-full rounded-lg border border-[#e6e8ee] px-2 text-[13px] text-[#1c2230] outline-none focus:border-[#5b4ce6]"
        />
        <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#4b5163] cursor-pointer select-none">
          <input
            type="checkbox"
            data-testid="connection-both-ways"
            checked={bothWays}
            onChange={(e) => setBothWays(e.target.checked)}
            className="accent-[#5b4ce6]"
          />
          Both ways
        </label>
        <button
          type="button"
          data-testid="connection-more-details"
          className="font-medium text-[#3f35b5] hover:underline"
          onClick={() => setShowMore((v) => !v)}
        >
          {showMore ? "Hide details" : "More details"}
        </button>
        <button type="button" className="ml-auto text-[#6b7289] hover:underline" onClick={onClose}>Cancel</button>
      </div>
      {showMore && (
        <div
          data-testid="connection-more-details-panel"
          className="mt-2.5 flex flex-wrap items-center gap-3 rounded-xl border border-[#e6e8ee] bg-[#fafafb] px-3 py-2.5 text-[12px]"
        >
          <label htmlFor="connection-via" className="font-medium text-[#4b5163]">
            Via <span className="font-normal text-[#8b90a0]">(optional)</span>
          </label>
          <select
            id="connection-via"
            data-testid="connection-via"
            value={viaId}
            onChange={(e) => setViaId(e.target.value)}
            className="h-8 min-w-[200px] rounded-lg border border-[#d6d9e4] bg-white px-2 text-[13px] text-[#1c2230] outline-none focus:border-[#5b4ce6]"
          >
            <option value="">Direct (no integration tool)</option>
            {integrationTools.map((tool) => (
              <option key={tool.id} value={tool.id}>
                {tool.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="connection-full-form"
            className="ml-auto font-medium text-[#3f35b5] hover:underline"
            onClick={() => onMoreDetails(kind, from, to, name.trim())}
          >
            Open full form →
          </button>
        </div>
      )}
      {(problem || error) && <p className="mt-2 text-[12px] text-[#b42318]">{problem || error}</p>}
    </div>
  );
}
