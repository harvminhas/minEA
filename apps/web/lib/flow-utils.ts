import { sensitivityHasPii } from "@/lib/data-quality-assessment";
import type {
  FlowCarrierRef,
  FlowEndpointCatalog,
  FlowEndpointEntity,
  FlowEndpointKind,
  FlowEndpointRef,
  FlowEndpointSide,
  FlowEntitySelection,
  FlowMechanism,
  FlowManualTrigger,
  FlowSystemSelection,
  IntegrationFlowProperties,
  MinEAObject,
} from "@minea/types";

export const INTEGRATION_LAYER_COLOR = "#14b8a6";

export const FLOW_MECHANISMS: { value: FlowMechanism; label: string }[] = [
  { value: "api_realtime", label: "API (real-time)" },
  { value: "event_driven", label: "Event-driven" },
  { value: "batch_scheduled", label: "Batch / scheduled" },
  { value: "no_code_ipaas", label: "No-code / iPaaS (Zapier, Make, etc.)" },
  { value: "manual", label: "Manual (human-executed)" },
  { value: "file_based", label: "File-based" },
];

export const FLOW_MANUAL_TRIGGERS: { value: FlowManualTrigger; label: string }[] = [
  { value: "per_transaction", label: "Per transaction" },
  { value: "scheduled", label: "Scheduled" },
  { value: "ad_hoc", label: "Ad hoc" },
];

export const FLOW_MECHANISM_LABEL = Object.fromEntries(
  FLOW_MECHANISMS.map((m) => [m.value, m.label])
) as Record<FlowMechanism, string>;

export const FLOW_MANUAL_TRIGGER_LABEL = Object.fromEntries(
  FLOW_MANUAL_TRIGGERS.map((t) => [t.value, t.label])
) as Record<FlowManualTrigger, string>;

export function flowUsesDashedConnector(mechanism?: FlowMechanism): boolean {
  return mechanism === "manual" || mechanism === "no_code_ipaas";
}

export function flowConnectorEdgeStyle(mechanism?: FlowMechanism) {
  return {
    stroke: "#64748b",
    strokeWidth: 1.5,
    ...(flowUsesDashedConnector(mechanism) ? { strokeDasharray: "6 4" } : {}),
  };
}

export function formatFlowEndpointLabel(ref?: FlowEndpointRef | null): string {
  if (!ref) return "—";
  if (ref.context_label?.trim()) {
    return `${ref.endpoint_name} (${ref.context_label.trim()})`;
  }
  return ref.endpoint_name;
}

export function flowFromLine(props: IntegrationFlowProperties): string {
  if (props.from) return formatFlowEndpointLabel(props.from);
  return flowSourceLine(props);
}

export function flowToLine(props: IntegrationFlowProperties): string {
  if (props.to) return formatFlowEndpointLabel(props.to);
  return flowDestinationLine(props);
}

export function flowManualOwnerCaption(flow: MinEAObject): string | null {
  const props = (flow.properties ?? {}) as IntegrationFlowProperties;
  if (props.mechanism !== "manual") return null;
  return props.manual_owner?.trim() || flow.owner?.trim() || null;
}

export function flowMechanismLabel(props: IntegrationFlowProperties): string {
  if (props.mechanism) return FLOW_MECHANISM_LABEL[props.mechanism] ?? props.mechanism;
  if (props.protocol) return FLOW_PROTOCOL_LABEL[props.protocol] ?? props.protocol;
  return "—";
}

export function flowHasV2Endpoints(props: IntegrationFlowProperties): boolean {
  return Boolean(props.from && props.to);
}

export type FlowDiagramEndpointItem = {
  label: string;
  isSystem: boolean;
};

export function flowDiagramEndpointItem(ref: FlowEndpointRef): FlowDiagramEndpointItem {
  return {
    label: formatFlowEndpointLabel(ref),
    isSystem:
      isFlowSystemEndpointKind(ref.endpoint_kind) || ref.endpoint_kind === "component",
  };
}

/** Normalized source/destination lists for diagrams (v2 from/to or legacy sides). */
export function flowDiagramEndpointSides(props: IntegrationFlowProperties): {
  sources: FlowDiagramEndpointItem[];
  destinations: FlowDiagramEndpointItem[];
} {
  if (props.from || props.to) {
    return {
      sources: props.from ? [flowDiagramEndpointItem(props.from)] : [],
      destinations: props.to ? [flowDiagramEndpointItem(props.to)] : [],
    };
  }

  return {
    sources: [
      ...(props.sources?.systems ?? []).map((s) => ({ label: s.system_name, isSystem: true })),
      ...(props.sources?.entities ?? []).map((e) => ({ label: e.entity_name, isSystem: false })),
    ],
    destinations: [
      ...(props.destinations?.systems ?? []).map((s) => ({ label: s.system_name, isSystem: true })),
      ...(props.destinations?.entities ?? []).map((e) => ({ label: e.entity_name, isSystem: false })),
    ],
  };
}

export function flowHasConfiguredEndpoints(props: IntegrationFlowProperties): boolean {
  const { sources, destinations } = flowDiagramEndpointSides(props);
  return sources.length > 0 || destinations.length > 0;
}

export function flowEndpointChipLabels(
  props: IntegrationFlowProperties
): { key: string; label: string }[] {
  if (props.from || props.to) {
    return [
      ...(props.from
        ? [{ key: `from-${props.from.endpoint_id}`, label: formatFlowEndpointLabel(props.from) }]
        : []),
      ...(props.to
        ? [{ key: `to-${props.to.endpoint_id}`, label: formatFlowEndpointLabel(props.to) }]
        : []),
    ];
  }

  return [
    ...(props.sources?.systems ?? []).map((s) => ({
      key: `src-sys-${s.system_id}`,
      label: s.system_name,
    })),
    ...(props.sources?.entities ?? []).map((e) => ({
      key: `src-ent-${e.entity_id}`,
      label: e.entity_name,
    })),
    ...(props.destinations?.systems ?? []).map((s) => ({
      key: `dst-sys-${s.system_id}`,
      label: s.system_name,
    })),
    ...(props.destinations?.entities ?? []).map((e) => ({
      key: `dst-ent-${e.entity_id}`,
      label: e.entity_name,
    })),
  ];
}

export function encodeFlowEndpointOption(ref: FlowEndpointRef): string {
  return `${ref.endpoint_kind}|${ref.endpoint_id}`;
}

export function decodeFlowEndpointOption(
  value: string,
  options: FlowEndpointRef[]
): FlowEndpointRef | null {
  return options.find((o) => encodeFlowEndpointOption(o) === value) ?? null;
}

export function isFlowSystemEndpointKind(kind: FlowEndpointKind): boolean {
  return kind === "application" || kind === "solution" || kind === "technical_capability";
}

export const FLOW_PROTOCOLS = [
  { value: "rest_api", label: "REST API" },
  { value: "graphql", label: "GraphQL" },
  { value: "grpc", label: "gRPC" },
  { value: "jdbc", label: "JDBC" },
  { value: "file", label: "File transfer" },
];

export const FLOW_FORMATS = [
  { value: "json", label: "JSON" },
  { value: "xml", label: "XML" },
  { value: "csv", label: "CSV" },
  { value: "avro", label: "Avro" },
  { value: "parquet", label: "Parquet" },
];

export const FLOW_FREQUENCIES = [
  { value: "realtime", label: "Real-time" },
  { value: "batch", label: "Batch" },
  { value: "scheduled", label: "Scheduled" },
  { value: "event_driven", label: "Event-driven" },
];

export const FLOW_AUTH = [
  { value: "oauth2", label: "OAuth 2.0" },
  { value: "api_key", label: "API key" },
  { value: "basic", label: "Basic auth" },
  { value: "mutual_tls", label: "Mutual TLS" },
  { value: "none", label: "None" },
];

export const FLOW_DIRECTIONS = [
  { value: "one_way", label: "One-way" },
  { value: "bidirectional", label: "Bidirectional" },
];

export const FLOW_STATUSES = [
  { value: "planned", label: "Draft" },
  { value: "active", label: "Active" },
  { value: "retiring", label: "Retiring" },
];

export const FLOW_CRITICALITY = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "critical", label: "Critical" },
];

export const FLOW_PROTOCOL_LABEL = Object.fromEntries(FLOW_PROTOCOLS.map((p) => [p.value, p.label]));
export const FLOW_AUTH_LABEL = Object.fromEntries(FLOW_AUTH.map((a) => [a.value, a.label]));
export const FLOW_CRITICALITY_LABEL = Object.fromEntries(FLOW_CRITICALITY.map((c) => [c.value, c.label]));

export function formatFlowSubtitle(protocolOrMechanism?: string, mechanism?: FlowMechanism): string {
  if (mechanism) {
    const label = FLOW_MECHANISM_LABEL[mechanism];
    return label ? `Flow · ${label}` : "Flow";
  }
  const label = protocolOrMechanism ? (FLOW_PROTOCOL_LABEL[protocolOrMechanism] ?? protocolOrMechanism) : null;
  return label ? `Flow · ${label}` : "Flow";
}

export function formatEndpointSideLine(
  systems: FlowSystemSelection[],
  entities: FlowEntitySelection[]
): string {
  const count = systems.length + entities.length;
  if (count === 0) return "—";
  const first = systems[0]?.system_name ?? entities[0]?.entity_name;
  if (!first) return String(count);
  return `${count} · ${first}`;
}

export function flowSourceLine(props: IntegrationFlowProperties): string {
  return formatEndpointSideLine(
    props.sources?.systems ?? [],
    props.sources?.entities ?? []
  );
}

export function flowDestinationLine(props: IntegrationFlowProperties): string {
  return formatEndpointSideLine(
    props.destinations?.systems ?? [],
    props.destinations?.entities ?? []
  );
}

export const CLASSIFICATION_LEVELS = [
  "public",
  "internal",
  "confidential",
  "core",
  "reference",
  "pii",
  "restricted",
] as const;

const CLASSIFICATION_RANK: Record<string, number> = {
  public: 0,
  internal: 1,
  core: 2,
  reference: 2,
  confidential: 3,
  pii: 4,
  restricted: 5,
};

export function emptyEndpointSide(): FlowEndpointSide {
  return { systems: [], entities: [] };
}

export function entityHasPii(entity: FlowEndpointEntity): boolean {
  return sensitivityHasPii(entity.sensitivity, entity.classification);
}

export function entityClassification(entity: FlowEndpointEntity): string | null {
  if (sensitivityHasPii(entity.sensitivity)) return "pii";
  return entity.classification ?? null;
}

export function isEntityCoveredByWildcard(
  entity: FlowEndpointEntity,
  systems: FlowSystemSelection[]
): boolean {
  if (!entity.system_id) return false;
  return systems.some((s) => s.system_id === entity.system_id);
}

export function resolveSideEntities(
  side: FlowEndpointSide,
  catalog: FlowEndpointCatalog
): FlowEndpointEntity[] {
  const explicitIds = new Set(side.entities.map((e) => e.entity_id));
  const fromWildcards = catalog.entities.filter(
    (e) => e.system_id && side.systems.some((s) => s.system_id === e.system_id) && !explicitIds.has(e.id)
  );
  const explicit = side.entities
    .map((sel) => catalog.entities.find((e) => e.id === sel.entity_id))
    .filter((e): e is FlowEndpointEntity => !!e);
  return [...explicit, ...fromWildcards];
}

export function countSideEntities(side: FlowEndpointSide, catalog: FlowEndpointCatalog): number {
  return resolveSideEntities(side, catalog).length;
}

export function inheritedClassification(
  sources: FlowEndpointSide,
  destinations: FlowEndpointSide,
  catalog: FlowEndpointCatalog
): { level: string; piiLabels: string[]; hasWildcard: boolean } {
  const allEntities = [
    ...resolveSideEntities(sources, catalog),
    ...resolveSideEntities(destinations, catalog),
  ];
  const hasWildcard = sources.systems.length > 0 || destinations.systems.length > 0;

  let maxRank = -1;
  let level = "internal";
  const piiLabels: string[] = [];

  for (const entity of allEntities) {
    const cls = entityClassification(entity);
    if (cls) {
      const rank = CLASSIFICATION_RANK[cls] ?? 0;
      if (rank > maxRank) {
        maxRank = rank;
        level = cls === "pii" ? "restricted" : cls;
      }
    }
    if (entityHasPii(entity) && entity.system_name) {
      piiLabels.push(`${entity.system_name} · ${entity.name}`);
    }
  }

  if (hasWildcard && maxRank < CLASSIFICATION_RANK.restricted) {
    level = "restricted";
  }

  return { level, piiLabels, hasWildcard };
}

export type GroupedEndpointChip = {
  systemId: string;
  systemName: string;
  items: Array<{ id: string; name: string; wildcard?: boolean }>;
};

/**
 * Build display groups from a side selection — no catalog needed.
 * Wildcard systems show "All entities" chip.
 * Individual entities (from non-wildcard systems) are grouped by their system.
 */
export function groupSideChips(side: FlowEndpointSide): GroupedEndpointChip[] {
  const groups = new Map<string, GroupedEndpointChip>();

  for (const sys of side.systems) {
    groups.set(sys.system_id, {
      systemId: sys.system_id,
      systemName: sys.system_name.toUpperCase(),
      items: [{ id: `all-${sys.system_id}`, name: "All entities", wildcard: true }],
    });
  }

  for (const ent of side.entities) {
    const key = ent.system_id ?? "unassigned";
    if (!groups.has(key)) {
      groups.set(key, {
        systemId: key,
        systemName: (ent.system_name ?? "Unassigned").toUpperCase(),
        items: [],
      });
    }
    groups.get(key)!.items.push({ id: ent.entity_id, name: ent.entity_name });
  }

  return Array.from(groups.values()).filter((g) => g.items.length > 0);
}

export function selectionSummary(side: FlowEndpointSide, catalog: FlowEndpointCatalog): string {
  const systemCount = side.systems.length;
  const entityCount = side.entities.length;
  const covered = countSideEntities(side, catalog);
  const parts: string[] = [];
  if (systemCount) parts.push(`${systemCount} system${systemCount === 1 ? "" : "s"} selected`);
  if (entityCount) parts.push(`${entityCount} entit${entityCount === 1 ? "y" : "ies"} also selected`);
  if (systemCount && covered) parts.push(`covers ${covered} entit${covered === 1 ? "y" : "ies"}`);
  return parts.join(" · ") || "Select at least one system to continue";
}

export function toEntitySelection(entity: FlowEndpointEntity): FlowEntitySelection {
  return {
    entity_id: entity.id,
    entity_name: entity.name,
    system_id: entity.system_id,
    system_name: entity.system_name,
  };
}

export function toSystemSelection(
  system: FlowEndpointCatalog["systems"][number]
): FlowSystemSelection {
  return {
    system_id: system.id,
    system_name: system.name,
    wildcard: true,
  };
}

export function carrierKeyFromRef(carrier: FlowCarrierRef | null | undefined): string {
  if (!carrier?.carrier_id) return "";
  return `registered:${carrier.carrier_id}`;
}

export function carrierRefFromKey(
  key: string,
  registeredCarriers: Array<{ id: string; name: string }>
): FlowCarrierRef | null {
  if (!key || key === "__register__") return null;
  if (!key.startsWith("registered:")) return null;
  const id = key.slice(11);
  const carrier = registeredCarriers.find((c) => c.id === id);
  if (!carrier) return null;
  return { carrier_id: carrier.id, carrier_name: carrier.name };
}
