/** Pick-or-create a person or team from People & teams: the rows the owner picker shows for what was typed. */

export type OwnerKind = "person" | "team";
export type OwnerPickerMode = OwnerKind | "both";

/** What a picker holds: a person or team by id (name is only a display fallback). */
export type OwnerPick = { kind: OwnerKind; id: string; name: string };

type PersonLike = { id: string; name: string; email?: string | null; title?: string | null; team_name?: string | null };
type TeamLike = { id: string; name: string };

export type OwnerRow =
  | { type: "none"; label: string }
  | { type: "header"; label: string }
  | { type: "option"; kind: OwnerKind; id: string; name: string; hint: string }
  | { type: "create"; kind: OwnerKind; name: string };

/** One spelling per name: case and extra spaces don't make a different person or team. */
export function ownerNameKey(name: string | null | undefined): string {
  return (name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** The name as it will be saved ("  sales   ops " → "sales ops"). */
export function cleanOwnerName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/** Names (or emails) containing what was typed; names starting with it first, then A–Z. */
export function matchOwners<T extends { name: string; email?: string | null }>(list: T[], q: string, limit = 8): T[] {
  const k = ownerNameKey(q);
  const hits = list.filter((item) => !k || ownerNameKey(item.name).includes(k) || (item.email ?? "").toLowerCase().includes(k));
  return hits
    .sort((a, b) => {
      if (k) {
        const sa = ownerNameKey(a.name).startsWith(k) ? 0 : 1;
        const sb = ownerNameKey(b.name).startsWith(k) ? 0 : 1;
        if (sa !== sb) return sa - sb;
      }
      return a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

/** The existing record whose name is exactly what was typed (ignoring case and spaces), if any. */
export function exactOwner<T extends { name: string }>(list: T[], q: string): T | undefined {
  const k = ownerNameKey(q);
  return k ? list.find((item) => ownerNameKey(item.name) === k) : undefined;
}

/** The rows to show for what was typed: matches grouped by kind, then + New person / + New team for a new name. */
export function ownerRows({
  mode,
  people,
  teams,
  q,
  excludeIds = [],
  noneLabel,
  allowCreate = true,
  limit = 8,
}: {
  mode: OwnerPickerMode;
  people: PersonLike[];
  teams: TeamLike[];
  q: string;
  excludeIds?: string[];
  noneLabel?: string;
  allowCreate?: boolean;
  limit?: number;
}): OwnerRow[] {
  const rows: OwnerRow[] = [];
  const typed = cleanOwnerName(q);
  if (noneLabel && !typed) rows.push({ type: "none", label: noneLabel });
  const skip = new Set(excludeIds);
  const showPeople = mode !== "team";
  const showTeams = mode !== "person";
  const personHits = showPeople ? matchOwners(people.filter((p) => !skip.has(p.id)), typed, limit) : [];
  const teamHits = showTeams ? matchOwners(teams.filter((t) => !skip.has(t.id)), typed, limit) : [];
  const grouped = mode === "both";
  if (personHits.length) {
    if (grouped) rows.push({ type: "header", label: "People" });
    for (const p of personHits) rows.push({ type: "option", kind: "person", id: p.id, name: p.name, hint: p.title || p.team_name || p.email || "" });
  }
  if (teamHits.length) {
    if (grouped) rows.push({ type: "header", label: "Teams" });
    for (const t of teamHits) rows.push({ type: "option", kind: "team", id: t.id, name: t.name, hint: "" });
  }
  if (allowCreate && typed) {
    // An exact name that already exists (even one excluded here) is picked, never created twice.
    if (showPeople && !exactOwner(people, typed)) rows.push({ type: "create", kind: "person", name: typed });
    if (showTeams && !exactOwner(teams, typed)) rows.push({ type: "create", kind: "team", name: typed });
  }
  return rows;
}

/** Rows a click or Enter can choose (not headers). */
export function choosableRows(rows: OwnerRow[]): Exclude<OwnerRow, { type: "header" }>[] {
  return rows.filter((row): row is Exclude<OwnerRow, { type: "header" }> => row.type !== "header");
}

/** What the closed picker shows: the picked record's current name, else old text marked as not in People. */
export function ownerDisplay({
  value,
  people,
  teams,
  legacyName,
}: {
  value: { kind: OwnerKind; id: string; name?: string | null } | null | undefined;
  people: PersonLike[];
  teams: TeamLike[];
  legacyName?: string | null;
}): { text: string; legacy: boolean } | null {
  if (value?.id) {
    const list: { id: string; name: string }[] = value.kind === "team" ? teams : people;
    const hit = list.find((item) => item.id === value.id);
    const name = hit?.name ?? value.name ?? "";
    if (name) return { text: name, legacy: false };
  }
  const old = legacyName?.trim();
  if (old) return { text: `${old} (not in People)`, legacy: true };
  return null;
}
