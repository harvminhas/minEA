import { TOOL_CATALOG } from "@/lib/catalog/tools-catalog";
import { dedupeKey } from "@/lib/setup/add-plan";

export const ADD_BOX_LABEL = "Add applications: type the names, separated by commas or new lines";
export const ADD_BOX_BUTTON = "Add apps";

/** The add box of each Technology page (and the Locations tab), locked to that page's type. */
export type AddBoxKind = "app" | "platform" | "server" | "location" | "data_store";

export const ADD_BOX_COPY: Record<AddBoxKind, { label: string; button: string; placeholder: string; noun: [string, string] }> = {
  app: { label: ADD_BOX_LABEL, button: ADD_BOX_BUTTON, placeholder: "Slack, Zoom, HubSpot", noun: ["app", "apps"] },
  platform: { label: "Add platforms: type the names, separated by commas or new lines", button: "Add platforms", placeholder: "Azure, AWS, Salesforce Platform", noun: ["platform", "platforms"] },
  server: { label: "Add servers & devices: type the names, separated by commas or new lines", button: "Add servers", placeholder: "ESX01, SQL-PROD-02", noun: ["server", "servers"] },
  location: { label: "Add locations: type the names, separated by commas or new lines", button: "Add locations", placeholder: "Head office, Warehouse", noun: ["location", "locations"] },
  data_store: { label: "Add data stores: type the names, separated by commas or new lines", button: "Add data stores", placeholder: "Customer database, Orders warehouse", noun: ["data store", "data stores"] },
};

/** Names in the box (commas, semicolons, new lines, tabs), for the pasted-list line. */
export function namesInBox(text: string): number {
  return new Set(text.split(/[\n\t,;]+/).map((part) => part.trim().toLowerCase()).filter(Boolean)).size;
}

/** Everyday products first; the rest of the catalog (EDI, label printing...) follows in catalog order. */
const COMMON_FIRST = ["Slack", "Zoom Workplace", "Google Workspace", "Microsoft 365", "HubSpot", "Dropbox", "QuickBooks Online", "Salesforce", "Okta", "Shopify"];

/** Common catalog products of this kind the workspace doesn't have yet, in catalog order. */
export function quickAddSuggestions(kind: "app" | "platform" | "server", existingNames: string[], limit = 5): string[] {
  const have = new Set(existingNames.map(dedupeKey).filter(Boolean));
  const out: string[] = [];
  const rank = (name: string) => { const i = COMMON_FIRST.indexOf(name); return i < 0 ? COMMON_FIRST.length : i; };
  const ordered = [...TOOL_CATALOG].sort((a, b) => rank(a.name) - rank(b.name));
  for (const tool of ordered) {
    if (tool.kind !== kind) continue;
    const keys = [tool.name, ...tool.aliases].map(dedupeKey);
    if (keys.some((key) => have.has(key))) continue;
    if (out.some((name) => dedupeKey(name) === dedupeKey(tool.name))) continue;
    out.push(tool.name);
    if (out.length >= limit) break;
  }
  return out;
}

/** Ctrl/Cmd+Enter submits; plain Enter stays a new line, since new lines separate names. */
export function isSubmitKey(event: { key: string; ctrlKey?: boolean; metaKey?: boolean; nativeEvent?: { isComposing?: boolean } }): boolean {
  return event.key === "Enter" && Boolean(event.ctrlKey || event.metaKey) && !event.nativeEvent?.isComposing;
}

export function canSubmitAdd(text: string, saved: boolean): boolean {
  return text.trim().length > 0 && !saved;
}

function namesInText(text: string): Set<string> {
  return new Set(text.split(/[,\n]/).map(dedupeKey).filter(Boolean));
}

/** True when the typed text already names this product (by name or a catalog alias). */
export function textHasName(text: string, name: string): boolean {
  const typed = namesInText(text);
  const tool = TOOL_CATALOG.find((entry) => entry.name === name);
  return [name, ...(tool?.aliases ?? [])].map(dedupeKey).some((key) => typed.has(key));
}

/** A chip types its name: appended after a separator, never overwriting, skipped if already there. */
export function appendChipName(text: string, name: string): string {
  if (textHasName(text, name)) return text;
  if (!text.trim()) return name;
  if (/[\n]\s*$/.test(text)) return `${text.replace(/\s*$/, "")}\n${name}`;
  if (/,\s*$/.test(text)) return `${text.replace(/\s*$/, "")} ${name}`;
  const lines = text.includes("\n") && !text.includes(",");
  return `${text.replace(/\s+$/, "")}${lines ? "\n" : ", "}${name}`;
}
