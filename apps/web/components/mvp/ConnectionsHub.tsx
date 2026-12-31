"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { FlowList } from "@/components/integration/FlowList";
import { ApiList } from "@/components/integration/ApiList";
import { EventList } from "@/components/integration/EventList";
import { CreateFlowPanel } from "@/components/integration/CreateFlowPanel";
import { CreateApiPanel } from "@/components/integration/CreateApiPanel";
import { CreateEventPanel } from "@/components/integration/CreateEventPanel";
import { useTenancy } from "@/lib/tenancy";
import type { FlowEndpointRef } from "@minea/types";
import {
  ConnectionAddPanel,
  readConnectionViaName,
  type ConnectionKind,
} from "@/components/mvp/ConnectionAddPanel";
import { usePermissions } from "@/lib/use-permissions";
import { catalogQueryKey, useModelCatalog } from "@/lib/use-model-catalog";
import {
  CONNECTIONS_TYPE_LABEL,
  connectionsPath,
  type ConnectionsType,
} from "@/lib/model-legacy-paths";
import { cn } from "@/lib/utils";

const TYPES: ConnectionsType[] = ["flows", "apis", "events"];

function asType(value: string | null): ConnectionsType | "all" {
  if (value && (TYPES as string[]).includes(value)) return value as ConnectionsType;
  return "all";
}

export function ConnectionsHub() {
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const { canCreate } = usePermissions();
  const router = useRouter();
  const searchParams = useSearchParams();
  const type = asType(searchParams.get("type"));
  const open = searchParams.get("open");
  const catalog = useModelCatalog();
  const queryClient = useQueryClient();
  const items = catalog.data?.connections ?? [];
  const objectsById = useMemo(
    () => new Map((catalog.data?.objects ?? []).map((o) => [o.id, o])),
    [catalog.data?.objects]
  );

  const matches = (itemType: string, wanted: ConnectionsType) =>
    labelFor(itemType) === CONNECTIONS_TYPE_LABEL[wanted] ||
    itemType === wanted ||
    itemType === wanted.slice(0, -1) ||
    (wanted === "flows" && itemType === "integration_flow");
  const filtered = type === "all" ? items : items.filter((item) => matches(item.type, type));
  const count = (wanted: ConnectionsType) => {
    const map: Record<ConnectionsType, string> = {
      flows: "integration_flow",
      apis: "api",
      events: "event",
    };
    return items.filter((item) => item.type === map[wanted] || String(item.type) === wanted).length;
  };
  const setType = (next: ConnectionsType | "all") => {
    router.replace(connectionsPath(basePath, next === "all" ? null : next, open));
  };

  const hrefFor = (itemType: string, id: string) => {
    if (itemType === "api") return `${basePath}/integration/apis?open=${encodeURIComponent(id)}`;
    if (itemType === "event") return `${basePath}/integration/events?open=${encodeURIComponent(id)}`;
    return `${basePath}/integration/flows?open=${encodeURIComponent(id)}`;
  };

  const [creating, setCreating] = useState<ConnectionsType | null>(null);
  const [adding, setAdding] = useState(false);
  const [prefill, setPrefill] = useState<{ from: FlowEndpointRef | null; to: FlowEndpointRef | null; name: string } | null>(null);

  const startCreate = () => {
    setPrefill(null);
    setAdding(true);
  };

  const panelKind: ConnectionKind = type === "apis" ? "api" : type === "events" ? "event" : "flow";

  const onCreated = (created: ConnectionsType) => {
    setCreating(null);
    setAdding(false);
    setPrefill(null);
    if (orgSlug && workspaceSlug) {
      void queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
      void queryClient.invalidateQueries({ queryKey: ["integration", created] });
      void queryClient.invalidateQueries({ queryKey: ["objects"] });
    }
  };

  const openMoreDetails = (kind: ConnectionKind, from: FlowEndpointRef | null, to: FlowEndpointRef | null, name: string) => {
    setAdding(false);
    setPrefill({ from, to, name });
    setCreating(kind === "api" ? "apis" : kind === "event" ? "events" : "flows");
  };

  return (
    <div className="px-6 py-5" data-testid="connections-hub">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8b90a0]">How systems talk</p>
          <h1 className="text-[22px] font-semibold text-[#1c2230]">
            Connections <span className="text-[14px] font-normal text-[#8b90a0]">{items.length}</span>
          </h1>
        </div>
        {canCreate && (
          <button
            type="button"
            data-testid="connections-add"
            onClick={startCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#5b4ce6] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#4c3ed4]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        )}
      </div>

      {adding && (
        <ConnectionAddPanel
          initialKind={panelKind}
          onClose={() => setAdding(false)}
          onCreated={(kind) => onCreated(kind === "api" ? "apis" : kind === "event" ? "events" : "flows")}
          onMoreDetails={openMoreDetails}
        />
      )}

      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Connection type">
        <Tab active={type === "all"} onClick={() => setType("all")} label="All" count={items.length} />
        {TYPES.map((item) => (
          <Tab
            key={item}
            active={type === item}
            onClick={() => setType(item)}
            label={CONNECTIONS_TYPE_LABEL[item]}
            count={count(item)}
          />
        ))}
      </div>

      {type === "flows" && <FlowList />}
      {type === "apis" && <ApiList />}
      {type === "events" && <EventList />}
      {type === "all" && (
        <div className="divide-y divide-[#f0f1f5] overflow-hidden rounded-xl border border-[#e6e8ee]">
          {filtered.length === 0 && (
            <div className="px-4 py-8 text-center">
              <p className="text-[13px] text-[#8b90a0]">No connections yet.</p>
              {canCreate && (
                <button
                  type="button"
                  onClick={startCreate}
                  className="mt-2 text-[13px] font-medium text-[#5b4ce6] hover:underline"
                >
                  {addLabel(type)}
                </button>
              )}
            </div>
          )}
          {filtered.map((item) => {
            const viaName = readConnectionViaName(item, objectsById);
            return (
              <Link
                key={item.id}
                href={hrefFor(item.type, item.id)}
                className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] hover:bg-[#fafafb]"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="font-medium text-[#1c2230]">{item.name}</span>
                  {viaName && (
                    <span
                      data-testid="connection-via-badge"
                      className="inline-flex items-center rounded-full bg-[#fef3c7] px-2 py-0.5 text-[11px] font-medium text-[#92400e]"
                    >
                      via {viaName}
                    </span>
                  )}
                </div>
                <span className="text-[#8b90a0] shrink-0">{labelFor(item.type)}</span>
              </Link>
            );
          })}
        </div>
      )}

      {creating === "flows" && (
        <CreateFlowPanel
          initialFrom={prefill?.from ?? null}
          initialTo={prefill?.to ?? null}
          initialName={prefill?.name ?? ""}
          onClose={() => setCreating(null)}
          onSuccess={() => onCreated("flows")}
        />
      )}
      {creating === "apis" && (
        <CreateApiPanel
          initialName={prefill?.name ?? ""}
          initialProvider={
            prefill?.from && (prefill.from.endpoint_kind === "application" || prefill.from.endpoint_kind === "component")
              ? { provider_id: prefill.from.endpoint_id, provider_name: prefill.from.endpoint_name, provider_kind: prefill.from.endpoint_kind }
              : null
          }
          initialConsumers={prefill?.to ? [{ consumer_id: prefill.to.endpoint_id, consumer_name: prefill.to.endpoint_name, consumer_kind: "application" }] : undefined}
          onClose={() => setCreating(null)}
          onSuccess={() => onCreated("apis")}
        />
      )}
      {creating === "events" && (
        <CreateEventPanel
          initialName={prefill?.name ?? ""}
          initialProducer={
            prefill?.from && ["application", "component", "data_object"].includes(prefill.from.endpoint_kind)
              ? { producer_id: prefill.from.endpoint_id, producer_name: prefill.from.endpoint_name, producer_kind: prefill.from.endpoint_kind as "application" | "component" | "data_object" }
              : null
          }
          initialSubscribers={
            prefill?.to
              ? [{ subscriber_id: prefill.to.endpoint_id, subscriber_name: prefill.to.endpoint_name, subscriber_kind: prefill.to.endpoint_kind === "component" ? "component" : "application" }]
              : undefined
          }
          onClose={() => setCreating(null)}
          onSuccess={() => onCreated("events")}
        />
      )}
    </div>
  );
}

function addLabel(type: ConnectionsType | "all"): string {
  if (type === "all") return "Add a connection";
  if (type === "apis") return "Add an API";
  if (type === "events") return "Add an event";
  return "Add a flow";
}

function labelFor(type: string): string {
  if (type === "api" || type === "apis") return "API";
  if (type === "event" || type === "events") return "Event";
  return "Flow";
}

function Tab({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors",
        active ? "bg-[#1c2230] text-white" : "border border-[#e6e8ee] bg-white text-[#4b5163] hover:bg-[#f6f7fa]",
      )}
    >
      {label}
      <span className={active ? "text-white/70" : "text-[#8b90a0]"}>{count}</span>
    </button>
  );
}
