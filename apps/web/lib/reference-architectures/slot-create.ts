import type { ObjectType } from "@minea/types";

/**
 * Object types offered when a user creates a missing system inline from the
 * Reference Architecture "+ Slot system" picker.
 */
export const QUICK_CREATE_SLOT_TYPES = [
  { type: "application", label: "Application" },
  { type: "cloud_service", label: "Cloud service" },
  { type: "data_store", label: "Data store" },
  { type: "ai_model", label: "AI model" },
  { type: "agent", label: "Agent" },
] as const satisfies ReadonlyArray<{ type: ObjectType; label: string }>;

export type QuickCreateSlotType = (typeof QUICK_CREATE_SLOT_TYPES)[number]["type"];

export const QUICK_CREATE_SLOT_STATUS = "planned" as const;

type Hint = string | RegExp;

// Short abbreviations only match as whole words ("db", "sql"); longer words
// also match compounds and plurals ("PostgreSQL", "databases").
const DATA_STORE_HINTS: Hint[] = [
  /\bsql\b/,
  "database",
  /\bdb\b/,
  "warehouse",
  /\blake\b/,
  "store",
  "redis",
  "cache",
  "registry",
  "vector",
  "mongo",
  "postgres",
  "snowflake",
  "bigquery",
  "cosmos",
];
const AGENT_HINTS: Hint[] = ["agent", "copilot", "assistant", /\bbot\b/, "orchestrator"];
const AI_MODEL_HINTS: Hint[] = [/\bllms?\b/, "model", /\bgpt/, "claude", "gemini", "llama", "embedding"];
const CLOUD_SERVICE_HINTS: Hint[] = [
  "azure",
  /\baws\b/,
  /\bgcp\b/,
  "cloud",
  "gateway",
  "broker",
  "kafka",
  "event hub",
  "eventhub",
  "service bus",
  "servicebus",
  /\bcdn\b/,
  /\bwaf\b/,
  /\biam\b/,
  "entra",
  "okta",
  "guardrail",
  "firewall",
  "kubernetes",
  /\baks\b/,
  /\beks\b/,
];

function matchesAny(text: string, hints: Hint[]): boolean {
  return hints.some((h) => (typeof h === "string" ? text.includes(h) : h.test(text)));
}

/**
 * Picks a sensible default object type for an inline-created system from the
 * typed name and the role it is being slotted into. Data-store hints are checked
 * before generic cloud hints so "Azure SQL Service" in "Managed Database"
 * becomes a data store rather than a cloud service.
 */
export function inferSlotCreateType(roleName: string, query: string): QuickCreateSlotType {
  const text = (String(query ?? "") + " " + String(roleName ?? "")).toLowerCase();
  if (matchesAny(text, DATA_STORE_HINTS)) return "data_store";
  if (matchesAny(text, AGENT_HINTS)) return "agent";
  if (matchesAny(text, AI_MODEL_HINTS)) return "ai_model";
  if (matchesAny(text, CLOUD_SERVICE_HINTS)) return "cloud_service";
  return "application";
}

/** True when a slotted workspace object is planned (not yet active). */
export function isPlannedObject(obj: { status?: string | null } | null | undefined): boolean {
  return obj?.status === "planned";
}
