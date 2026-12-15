import { normalizeTerm, type HostingChoice } from "@/lib/setup/match-tools";
import type { ReceiptLine } from "@/lib/setup/add-cards";

type CardObject = { id: string; name: string; type: string; properties?: Record<string, unknown> | null };
type DraftLike = { input: string; tool: { name: string } | null; objectId?: string; choice: HostingChoice; status?: string };

/** The card's "Where does it live?" pick, read back from the saved object's hosting_model. */
export function choiceFromHosting(model: unknown): HostingChoice {
  if (model === "saas" || model === "paas" || model === "self_hosted") return "saas";
  if (model === "own_cloud") return "own_cloud";
  if (model === "on_premise") return "own";
  if (model === "desktop") return "desktop";
  return "unknown";
}

/**
 * Setup wizard: after the shared add panel saved the cards, tie each typed line to the object now in
 * the catalogue (by the matched tool name or the typed name) so the later steps (AI, where, owners)
 * open prefilled and never create the same app twice. Objects created by that save are preferred.
 */
export function draftsFromCards<T extends DraftLike>(drafts: T[], objects: CardObject[], createdIds: string[] = [], idsByInput: Record<string, string> = {}): T[] {
  const fresh = new Set(createdIds);
  const ordered = [...objects].sort((a, b) => Number(fresh.has(b.id)) - Number(fresh.has(a.id)));
  return drafts.map((draft) => {
    const names = new Set([draft.input, draft.tool?.name].filter((name): name is string => Boolean(name)).map(normalizeTerm));
    // The cards saved this line under another name (an AI suggestion, a "Did you mean" pick): tie by id.
    const savedId = idsByInput[normalizeTerm(draft.input)];
    const byId = savedId ? objects.find((object) => object.id === savedId) : undefined;
    const hit = byId ?? ordered.find((object) => (object.type === "application" || object.type === "model") && names.has(normalizeTerm(object.name)));
    if (!hit) return draft;
    const choice = choiceFromHosting(hit.properties?.hosting_model);
    const resolved = { ...draft, objectId: hit.id, choice: choice === "unknown" ? draft.choice : choice };
    // The card answered "Did you mean": the saved name says which way.
    if (draft.status === "weak" || draft.status === "pick") {
      if (draft.tool && normalizeTerm(hit.name) === normalizeTerm(draft.tool.name)) return { ...resolved, status: "matched" };
      if (normalizeTerm(hit.name) === normalizeTerm(draft.input)) return { ...resolved, status: "custom", tool: null };
    }
    return resolved;
  });
}

/**
 * Setup wizard, after the add cards saved: the drafts for the later steps, built only from the lines
 * the cards handled (the receipt's `lines`), never from the pasted text read a second way. Every draft
 * is tied to the record the cards saved or found; a line with no record is left out, so setup can't
 * send it to be created again (which is what showed the red Free-limit error after a save).
 */
export function draftsFromSavedLines<T extends DraftLike>(match: (text: string) => T[], lines: ReceiptLine[], objects: CardObject[], createdIds: string[] = []): T[] {
  if (lines.length === 0) return [];
  const idsByInput = Object.fromEntries(lines.map((line) => [normalizeTerm(line.input), line.objectId]));
  return draftsFromCards(match(lines.map((line) => line.input).join("\n")), objects, createdIds, idsByInput).filter((draft) => Boolean(draft.objectId));
}
