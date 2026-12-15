import type { SuggestedCapability, SuggestedDomain } from "@minea/types";

export type OutlineLevel = 0 | 1 | 2;

export type OutlineRow = {
  id: string;
  level: OutlineLevel;
  text: string;
};

export type OutlinePreview = {
  domains: number;
  capabilities: number;
  activities: number;
  tree: { name: string; capabilities: { name: string; activities: string[] }[] }[];
  error: string | null;
};

const norm = (value: string) => value.trim().replace(/\s+/g, " ");

let rowSeq = 0;
export function nextOutlineId(): string {
  rowSeq += 1;
  return `outline-${rowSeq}`;
}

export function emptyOutline(makeId: () => string = nextOutlineId): OutlineRow[] {
  return [{ id: makeId(), level: 0, text: "" }];
}

/** Adding capabilities to an existing domain: that domain's row, then one empty capability row. */
export function outlineForDomain(name: string, makeId: () => string = nextOutlineId): OutlineRow[] {
  return [
    { id: makeId(), level: 0, text: name },
    { id: makeId(), level: 1, text: "" },
  ];
}

/**
 * Keep the outline under one existing domain: the first row stays that domain, and anything
 * pasted or moved out as another domain becomes a capability of it (its children move in too).
 */
export function lockOutlineToDomain(rows: OutlineRow[], name: string): OutlineRow[] {
  if (!rows.length) return outlineForDomain(name);
  const [first, ...rest] = rows;
  const next: OutlineRow[] = [{ ...first!, level: 0, text: name }];
  let inOtherDomain = false;
  for (const row of rest) {
    if (row.level === 0) {
      inOtherDomain = true;
      next.push({ ...row, level: 1 });
    } else if (inOtherDomain) {
      next.push({ ...row, level: Math.min(2, row.level + 1) as OutlineLevel });
    } else {
      next.push(row);
    }
  }
  if (!next.some((row) => row.level === 1)) next.push({ id: nextOutlineId(), level: 1, text: "" });
  return repairLevels(next);
}

function leadingIndent(line: string): number {
  const tabs = line.match(/^\t+/)?.[0].length ?? 0;
  if (tabs) return tabs;
  const spaces = line.match(/^ +/)?.[0].length ?? 0;
  return Math.floor(spaces / 2);
}

function looksLikeHeader(cells: string[]): boolean {
  const joined = cells.map((cell) => cell.trim().toLowerCase());
  return joined[0] === "domain" && joined.some((cell) => cell.startsWith("capabilit"));
}

function splitTableLine(line: string): string[] | null {
  if (line.includes("\t")) {
    return line.split("\t").map((cell) => cell.trim());
  }
  // Spreadsheet copy sometimes uses commas. Require at least two commas so
  // ordinary sentences are not treated as columns.
  if ((line.match(/,/g) ?? []).length >= 2) {
    return line.split(",").map((cell) => cell.trim());
  }
  return null;
}

function looksLikeTable(lines: string[]): boolean {
  const sampled = lines.slice(0, 8);
  if (sampled.length === 0) return false;
  const first = splitTableLine(sampled[0]!);
  if (!first || first.filter(Boolean).length < 2) return false;
  if (looksLikeHeader(first)) return true;
  const tabulated = sampled.filter((line) => {
    const cells = splitTableLine(line);
    return Boolean(cells && cells.filter(Boolean).length >= 2);
  });
  return tabulated.length >= Math.ceil(sampled.length / 2);
}

function rowsFromTable(lines: string[], makeId: () => string): OutlineRow[] {
  const rows: OutlineRow[] = [];
  let start = 0;
  const first = splitTableLine(lines[0] ?? "");
  if (first && looksLikeHeader(first)) start = 1;
  let lastDomain = "";
  let lastCap = "";
  for (const line of lines.slice(start)) {
    const cells = splitTableLine(line) ?? [line];
    const domain = norm(cells[0] ?? "");
    const capability = norm(cells[1] ?? "");
    const activity = norm(cells[2] ?? "");
    if (!domain && !capability && !activity) continue;
    if (domain && domain !== lastDomain) {
      rows.push({ id: makeId(), level: 0, text: domain });
      lastDomain = domain;
      lastCap = "";
    }
    if (capability && capability !== lastCap) {
      if (!lastDomain && domain) {
        lastDomain = domain;
      }
      if (rows.length === 0) {
        rows.push({ id: makeId(), level: 0, text: domain || capability });
        lastDomain = domain || capability;
        if (!domain) continue;
      }
      rows.push({ id: makeId(), level: 1, text: capability });
      lastCap = capability;
    }
    if (activity) {
      if (!lastCap && capability) lastCap = capability;
      if (rows.every((row) => row.level !== 1)) {
        // Activity without a capability — treat the middle or the activity's
        // predecessor as a capability if we can, otherwise skip the activity.
        continue;
      }
      rows.push({ id: makeId(), level: 2, text: activity });
    }
  }
  return rows.length ? rows : emptyOutlineWith(makeId);
}

function emptyOutlineWith(makeId: () => string): OutlineRow[] {
  return emptyOutline(makeId);
}

function rowsFromIndented(lines: string[], makeId: () => string): OutlineRow[] {
  const raw = lines
    .map((line) => ({ indent: leadingIndent(line), text: norm(line) }))
    .filter((line) => line.text);
  if (!raw.length) return emptyOutlineWith(makeId);
  const minIndent = Math.min(...raw.map((line) => line.indent));
  const rows: OutlineRow[] = [];
  for (const line of raw) {
    const level = Math.min(2, Math.max(0, line.indent - minIndent)) as OutlineLevel;
    rows.push({ id: makeId(), level, text: line.text });
  }
  return repairLevels(rows);
}

/** Keep domain → capability → activity nesting valid after a paste or indent. */
export function repairLevels(rows: OutlineRow[]): OutlineRow[] {
  let seenDomain = false;
  let seenCap = false;
  return rows.map((row) => {
    let level = row.level;
    if (level === 0) {
      seenDomain = true;
      seenCap = false;
    } else if (level === 1) {
      if (!seenDomain) {
        level = 0;
        seenDomain = true;
        seenCap = false;
      } else {
        seenCap = true;
      }
    } else if (level === 2) {
      if (!seenDomain) {
        level = 0;
        seenDomain = true;
        seenCap = false;
      } else if (!seenCap) {
        level = 1;
        seenCap = true;
      }
    }
    return { ...row, level };
  });
}

export function parsePastedText(text: string, makeId: () => string = nextOutlineId): OutlineRow[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.replace(/ +$/, ""));
  const nonempty = lines.filter((line) => line.trim());
  if (!nonempty.length) return emptyOutlineWith(makeId);
  if (looksLikeTable(nonempty)) return repairLevels(rowsFromTable(nonempty, makeId));
  return rowsFromIndented(nonempty, makeId);
}

export function rowsToDomains(rows: OutlineRow[]): SuggestedDomain[] {
  const domains: SuggestedDomain[] = [];
  let currentDomain: SuggestedDomain | null = null;
  let currentCap: SuggestedCapability | null = null;
  for (const row of repairLevels(rows)) {
    const name = norm(row.text);
    if (!name) continue;
    if (row.level === 0) {
      currentDomain = { name, capabilities: [] };
      currentCap = null;
      domains.push(currentDomain);
    } else if (row.level === 1) {
      if (!currentDomain) {
        currentDomain = { name: "No domain", capabilities: [] };
        domains.push(currentDomain);
      }
      currentCap = { name, activities: [] };
      currentDomain.capabilities.push(currentCap);
    } else {
      if (!currentDomain) {
        currentDomain = { name: "No domain", capabilities: [] };
        domains.push(currentDomain);
      }
      if (!currentCap) {
        currentCap = { name, activities: [] };
        currentDomain.capabilities.push(currentCap);
        continue;
      }
      currentCap.activities.push(name);
    }
  }
  return domains;
}

export function previewFromRows(rows: OutlineRow[]): OutlinePreview {
  const filled = rows.filter((row) => norm(row.text));
  if (!filled.length) {
    return { domains: 0, capabilities: 0, activities: 0, tree: [], error: null };
  }
  const tree = rowsToDomains(rows).map((domain) => ({
    name: domain.name,
    capabilities: domain.capabilities.map((cap) => ({ name: cap.name, activities: cap.activities })),
  }));
  const domains = tree.length;
  const capabilities = tree.reduce((sum, domain) => sum + domain.capabilities.length, 0);
  const activities = tree.reduce(
    (sum, domain) => sum + domain.capabilities.reduce((inner, cap) => inner + cap.activities.length, 0),
    0,
  );
  const error =
    capabilities === 0
      ? "Add at least one capability under a domain."
      : null;
  return { domains, capabilities, activities, tree, error };
}

export function canIndent(rows: OutlineRow[], index: number): boolean {
  if (index <= 0 || index >= rows.length) return false;
  const row = rows[index]!;
  const prev = rows[index - 1]!;
  if (row.level >= 2) return false;
  return row.level <= prev.level;
}

export function indentRow(rows: OutlineRow[], index: number): OutlineRow[] {
  if (!canIndent(rows, index)) return rows;
  const next = rows.map((row, i) => (i === index ? { ...row, level: (row.level + 1) as OutlineLevel } : row));
  return repairLevels(next);
}

export function canOutdent(rows: OutlineRow[], index: number): boolean {
  return Boolean(rows[index] && rows[index]!.level > 0);
}

export function outdentRow(rows: OutlineRow[], index: number): OutlineRow[] {
  if (!canOutdent(rows, index)) return rows;
  const next = rows.map((row, i) => (i === index ? { ...row, level: (row.level - 1) as OutlineLevel } : row));
  return repairLevels(next);
}

export function setRowText(rows: OutlineRow[], index: number, text: string): OutlineRow[] {
  return rows.map((row, i) => (i === index ? { ...row, text } : row));
}

export function addRowAfter(rows: OutlineRow[], index: number, makeId: () => string = nextOutlineId): { rows: OutlineRow[]; focus: number } {
  const current = rows[index];
  const level = current?.level ?? 0;
  const after = current ? lastDescendantIndex(rows, index) : index;
  const inserted: OutlineRow = { id: makeId(), level, text: "" };
  const next = [...rows.slice(0, after + 1), inserted, ...rows.slice(after + 1)];
  return { rows: next, focus: after + 1 };
}

export function removeRow(rows: OutlineRow[], index: number): { rows: OutlineRow[]; focus: number } {
  if (rows.length <= 1) {
    return { rows: [{ ...rows[0]!, text: "", level: 0 }], focus: 0 };
  }
  const next = rows.filter((_, i) => i !== index);
  return { rows: repairLevels(next), focus: Math.max(0, index - 1) };
}

export function lastDescendantIndex(rows: OutlineRow[], index: number): number {
  const level = rows[index]?.level ?? 0;
  let end = index;
  for (let i = index + 1; i < rows.length; i++) {
    if (rows[i]!.level <= level) break;
    end = i;
  }
  return end;
}

function enclosingIndex(rows: OutlineRow[], index: number, level: OutlineLevel): number {
  let i = Math.min(Math.max(index, 0), Math.max(0, rows.length - 1));
  while (i > 0 && rows[i]!.level > level) i -= 1;
  return rows[i]?.level === level ? i : -1;
}

export function addCapabilityRow(rows: OutlineRow[], index: number, makeId: () => string = nextOutlineId): { rows: OutlineRow[]; focus: number } {
  const domain = enclosingIndex(rows, index, 0);
  if (domain < 0) return { rows, focus: index };
  const after = lastDescendantIndex(rows, domain);
  const inserted: OutlineRow = { id: makeId(), level: 1, text: "" };
  const next = [...rows.slice(0, after + 1), inserted, ...rows.slice(after + 1)];
  return { rows: next, focus: after + 1 };
}

export function addActivityRow(rows: OutlineRow[], index: number, makeId: () => string = nextOutlineId): { rows: OutlineRow[]; focus: number } {
  const cap = enclosingIndex(rows, index, 1);
  if (cap < 0) return { rows, focus: index };
  const after = lastDescendantIndex(rows, cap);
  const inserted: OutlineRow = { id: makeId(), level: 2, text: "" };
  const next = [...rows.slice(0, after + 1), inserted, ...rows.slice(after + 1)];
  return { rows: next, focus: after + 1 };
}

export function addDomainRow(rows: OutlineRow[], makeId: () => string = nextOutlineId): { rows: OutlineRow[]; focus: number } {
  const domain: OutlineRow = { id: makeId(), level: 0, text: "" };
  return { rows: [...rows, domain], focus: rows.length };
}

/** Remove a row and everything nested beneath it. Never leaves the outline empty. */
export function removeBlock(rows: OutlineRow[], index: number, makeId: () => string = nextOutlineId): { rows: OutlineRow[]; focus: number } {
  if (!rows[index]) return { rows, focus: 0 };
  const end = lastDescendantIndex(rows, index);
  const next = [...rows.slice(0, index), ...rows.slice(end + 1)];
  if (next.length === 0) return { rows: emptyOutline(makeId), focus: 0 };
  return { rows: repairLevels(next), focus: Math.max(0, Math.min(index - 1, next.length - 1)) };
}

export function hasChildren(rows: OutlineRow[], index: number): boolean {
  return lastDescendantIndex(rows, index) > index;
}

// ---------------------------------------------------------------------------
// Pasting into a row
// ---------------------------------------------------------------------------

export type PasteResult = {
  rows: OutlineRow[];
  /** Row to focus: the last row the paste added, or the target row for a single name. */
  focus: number;
  /** "name" = one name put into the row, "list" = lines, "columns" = spreadsheet columns, "none" = nothing to paste. */
  kind: "name" | "list" | "columns" | "none";
  added: { domains: number; capabilities: number; activities: number };
  /** The domain or capability the pasted rows were put under, when they all sit under one. */
  under: string | null;
};

const LEVEL_WORDS: Record<string, OutlineLevel> = {
  domain: 0,
  domains: 0,
  capability: 1,
  capabilities: 1,
  activity: 2,
  activities: 2,
};

const BULLET = /^[•·▪◦‣*\-–]\s+/;

function pasteLines(text: string): string[] {
  return text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim());
}

function tableCells(line: string): string[] | null {
  return splitTableLine(line);
}

function headerLevels(cells: string[]): OutlineLevel[] | null {
  const named = cells.filter((cell) => cell.trim());
  if (named.length < 2) return null;
  const levels: OutlineLevel[] = [];
  for (const cell of cells) {
    const level = LEVEL_WORDS[cell.trim().toLowerCase()];
    if (level === undefined) {
      if (cell.trim()) return null;
      continue;
    }
    levels.push(level);
  }
  return levels.length === named.length ? levels : null;
}

type ColumnRow = { level: OutlineLevel; text: string; underTarget: boolean };

/**
 * Map spreadsheet columns to rows. Repeated parent cells (or blank ones) are not repeated. A first
 * column that is the target domain, or blank, keeps the rows under that domain; any other first
 * column value starts a new domain.
 */
function rowsFromColumns(lines: string[], levels: OutlineLevel[], skipFirst: boolean, domainName: string): ColumnRow[] {
  const out: ColumnRow[] = [];
  const path: string[] = levels.map(() => "");
  const hasDomainColumn = levels[0] === 0;
  if (hasDomainColumn) path[0] = domainName;
  let underTarget = true;
  let diverged = false;
  for (const line of lines.slice(skipFirst ? 1 : 0)) {
    const cells = (tableCells(line) ?? [line]).map(norm);
    diverged = false;
    for (let i = 0; i < levels.length; i++) {
      const text = cells[i] ?? "";
      if (!diverged && (!text || text.toLowerCase() === path[i]!.toLowerCase())) continue;
      if (!text) {
        path[i] = "";
        continue;
      }
      diverged = true;
      path[i] = text;
      for (let j = i + 1; j < path.length; j++) path[j] = "";
      const level = levels[i]!;
      if (level === 0) {
        if (text.toLowerCase() === domainName.toLowerCase() && domainName) {
          underTarget = true;
          continue;
        }
        underTarget = false;
      }
      out.push({ level, text, underTarget });
    }
  }
  return out;
}

function enclosingAt(rows: OutlineRow[], index: number, level: number): number {
  let i = Math.min(Math.max(index, 0), Math.max(0, rows.length - 1));
  while (i > 0 && rows[i]!.level > level) i -= 1;
  return rows[i] && rows[i]!.level <= level ? i : 0;
}

/** Where rows of the given level go after a target row: past the end of the target's block at that level. */
function insertAfterIndex(rows: OutlineRow[], target: number, firstLevel: number): number {
  const anchor = enclosingAt(rows, target, Math.min(firstLevel, rows[target]!.level));
  return lastDescendantIndex(rows, anchor);
}

function countAdded(rows: OutlineRow[], ids: Set<string>) {
  const added = { domains: 0, capabilities: 0, activities: 0 };
  for (const row of rows) {
    if (!ids.has(row.id)) continue;
    if (row.level === 0) added.domains += 1;
    else if (row.level === 1) added.capabilities += 1;
    else added.activities += 1;
  }
  return added;
}

function finishPaste(rows: OutlineRow[], ids: Set<string>, kind: "list" | "columns"): PasteResult {
  const repaired = repairLevels(rows);
  const pasted = repaired.map((row, i) => (ids.has(row.id) ? i : -1)).filter((i) => i >= 0);
  const first = pasted[0] ?? 0;
  const last = pasted[pasted.length - 1] ?? 0;
  const added = countAdded(repaired, ids);
  // Name the parent only when every pasted row sits beneath it.
  let under: string | null = null;
  const firstLevel = repaired[first]?.level ?? 0;
  if (firstLevel > 0) {
    for (let i = first - 1; i >= 0; i--) {
      if (repaired[i]!.level < firstLevel) {
        const parentLevel = repaired[i]!.level;
        if (pasted.every((p) => repaired[p]!.level > parentLevel)) under = norm(repaired[i]!.text) || null;
        break;
      }
    }
  }
  return { rows: repaired, focus: last, kind, added, under };
}

/**
 * Paste text into the row at `index`. The pasted lines take that row's level, lines indented further
 * nest beneath, existing rows are never removed, and an empty target row is filled by the first line.
 * Spreadsheet columns (two or more) map to domain, capability and activity.
 */
export function pasteIntoRow(
  rows: OutlineRow[],
  index: number,
  text: string,
  options: { makeId?: () => string; selection?: { start: number; end: number } } = {},
): PasteResult {
  const makeId = options.makeId ?? nextOutlineId;
  const target = rows[index];
  const none: PasteResult = {
    rows,
    focus: Math.max(0, index),
    kind: "none",
    added: { domains: 0, capabilities: 0, activities: 0 },
    under: null,
  };
  if (!target) return none;
  const lines = pasteLines(text);
  if (!lines.length) return none;

  const firstCells = tableCells(lines[0]!);
  const isTable =
    lines.length === 1
      ? lines[0]!.includes("\t") && Boolean(firstCells && firstCells.filter((cell) => cell.trim()).length >= 2)
      : looksLikeTable(lines);

  // One name (including one with a trailing line break): put it in the row.
  if (lines.length === 1 && !isTable) {
    const name = norm(lines[0]!.replace(BULLET, "").trim());
    const current = target.text;
    const start = options.selection?.start ?? current.length;
    const end = options.selection?.end ?? current.length;
    const joined = current ? `${current.slice(0, start)}${name}${current.slice(end)}` : name;
    return {
      ...none,
      rows: rows.map((row, i) => (i === index ? { ...row, text: joined } : row)),
      kind: "name",
    };
  }

  const targetEmpty = !norm(target.text);
  const ids = new Set<string>();

  if (isTable) {
    const headerCells = (tableCells(lines[0]!) ?? []).map((cell) => cell.trim());
    const header = headerLevels(headerCells);
    const columnCount = Math.max(...lines.map((line) => (tableCells(line) ?? [line]).length));
    let levels: OutlineLevel[];
    if (header && header.every((level, i) => i === 0 || level > header[i - 1]!)) {
      levels = header;
    } else if (columnCount >= 3) {
      levels = [0, 1, 2];
    } else {
      levels = target.level === 0 ? [0, 1] : [1, 2];
    }
    const domainIndex = enclosingAt(rows, index, 0);
    const domainName = norm(rows[domainIndex]?.text ?? "");
    const parsed = rowsFromColumns(lines, levels, Boolean(header), targetEmpty && target.level === 0 ? "" : domainName);
    if (!parsed.length) return none;
    const make = (row: ColumnRow): OutlineRow => {
      const created: OutlineRow = { id: makeId(), level: row.level, text: row.text };
      ids.add(created.id);
      return created;
    };
    const under = parsed.filter((row) => row.underTarget).map(make);
    const fresh = parsed.filter((row) => !row.underTarget).map(make);

    let next = rows;
    if (under.length) {
      if (targetEmpty && target.level > 0) {
        ids.delete(under[0]!.id);
        under[0] = { ...under[0]!, id: target.id };
        ids.add(target.id);
        next = [...rows.slice(0, index), ...under, ...rows.slice(index + 1)];
      } else {
        const at = insertAfterIndex(rows, index, under[0]!.level);
        next = [...rows.slice(0, at + 1), ...under, ...rows.slice(at + 1)];
      }
    } else if (fresh.length && targetEmpty && target.level > 0) {
      next = rows.filter((row) => row.id !== target.id);
    }
    if (fresh.length) {
      if (!under.length && targetEmpty && target.level === 0) {
        const at = next.findIndex((row) => row.id === target.id);
        ids.delete(fresh[0]!.id);
        fresh[0] = { ...fresh[0]!, id: target.id };
        ids.add(target.id);
        next = [...next.slice(0, at), ...fresh, ...next.slice(at + 1)];
      } else {
        next = [...next, ...fresh];
      }
    }
    return finishPaste(next, ids, "columns");
  }

  // Plain list: indentation shows nesting, relative to the least-indented line.
  const raw = lines.map((line) => ({ indent: leadingIndent(line), text: norm(line.trim().replace(BULLET, "")) })).filter((line) => line.text);
  if (!raw.length) return none;
  const minIndent = Math.min(...raw.map((line) => line.indent));
  const parsed: OutlineRow[] = raw.map((line) => {
    const level = Math.min(2, target.level + Math.max(0, line.indent - minIndent)) as OutlineLevel;
    const created: OutlineRow = { id: makeId(), level, text: line.text };
    ids.add(created.id);
    return created;
  });
  let next: OutlineRow[];
  if (targetEmpty) {
    ids.delete(parsed[0]!.id);
    parsed[0] = { ...parsed[0]!, id: target.id };
    ids.add(target.id);
    next = [...rows.slice(0, index), ...parsed, ...rows.slice(index + 1)];
  } else {
    const at = insertAfterIndex(rows, index, parsed[0]!.level);
    next = [...rows.slice(0, at + 1), ...parsed, ...rows.slice(at + 1)];
  }
  return finishPaste(next, ids, "list");
}

/** "Pasted 4 capabilities under Finance." — null when nothing was added as rows. */
export function describePaste(result: PasteResult): string | null {
  if (result.kind === "none" || result.kind === "name") return null;
  const { domains, capabilities, activities } = result.added;
  const parts: string[] = [];
  if (domains) parts.push(`${domains} ${domains === 1 ? "domain" : "domains"}`);
  if (capabilities) parts.push(`${capabilities} ${capabilities === 1 ? "capability" : "capabilities"}`);
  if (activities) parts.push(`${activities} ${activities === 1 ? "activity" : "activities"}`);
  if (!parts.length) return null;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]!;
  const where = result.under && !domains ? ` under ${result.under}` : "";
  const how = result.kind === "columns" ? ", using the spreadsheet columns" : "";
  return `Pasted ${list}${where}${how}.`;
}

// ---------------------------------------------------------------------------
// Pasting into the review step (Capabilities and activities)
// ---------------------------------------------------------------------------

/** True when pasted text is more than one plain name: it has a line break or a tab (spreadsheet columns). */
export function isBulkPaste(text: string): boolean {
  return /[\r\n\t]/.test(text);
}

export type ReviewPasteResult = {
  kind: PasteResult["kind"];
  /** The review after the paste. For one name or nothing to paste this is the review as it was. */
  domains: SuggestedDomain[];
  /** For one name: the text the field should now hold. */
  draft: string;
  /** "Pasted 2 capabilities and 3 activities under Patient care." — null when nothing was added as rows. */
  message: string | null;
};

type Original = { kind: "domain"; value: SuggestedDomain } | { kind: "capability"; value: SuggestedCapability } | { kind: "activity"; value: string };

const TARGET_ID = "review-target";

/**
 * Paste into the capability name field (capIndex null) or an activity name field of one capability on the
 * review step, with the same parser as Add to the map. The review is laid out as outline rows with the open
 * field as an extra row at the end of its block, so the paste lands there; nothing existing is removed.
 */
export function pasteIntoReview(
  domains: SuggestedDomain[],
  domainIndex: number,
  capIndex: number | null,
  draft: string,
  text: string,
  selection?: { start: number; end: number },
  /** Gives a domain added by the paste its icon and colour, as + Domain does. */
  decorate: (domain: SuggestedDomain) => SuggestedDomain = (domain) => domain,
): ReviewPasteResult {
  const unchanged: ReviewPasteResult = { kind: "none", domains, draft, message: null };
  const originals = new Map<string, Original>();
  const rows: OutlineRow[] = [];
  const bulkDraft = norm(draft);
  const target = (level: 1 | 2, plain: boolean): OutlineRow => ({ id: TARGET_ID, level, text: plain ? draft : bulkDraft });

  // An activity field takes names only: lines and tab-separated cells are all activities.
  const lines = capIndex === null ? text : text.split(/[\r\n\t]+/).map((line) => line.trim()).filter(Boolean).join("\n");

  const build = (plainTarget: boolean) => {
    rows.length = 0;
    originals.clear();
    let targetIndex = -1;
    domains.forEach((domain, di) => {
      const domainId = `review-d${di}`;
      originals.set(domainId, { kind: "domain", value: domain });
      rows.push({ id: domainId, level: 0, text: domain.name });
      domain.capabilities.forEach((cap, ci) => {
        const capId = `review-c${di}-${ci}`;
        originals.set(capId, { kind: "capability", value: cap });
        rows.push({ id: capId, level: 1, text: cap.name });
        cap.activities.forEach((act, ai) => {
          const actId = `review-a${di}-${ci}-${ai}`;
          originals.set(actId, { kind: "activity", value: act });
          rows.push({ id: actId, level: 2, text: act });
        });
        if (di === domainIndex && capIndex === ci) {
          targetIndex = rows.length;
          rows.push(target(2, plainTarget));
        }
      });
      if (di === domainIndex && capIndex === null) {
        targetIndex = rows.length;
        rows.push(target(1, plainTarget));
      }
    });
    return targetIndex;
  };

  if (!domains[domainIndex] || (capIndex !== null && !domains[domainIndex]!.capabilities[capIndex])) return unchanged;

  // First ask with the field's own text, so one name is put in at the caret.
  let targetIndex = build(true);
  const asName = pasteIntoRow(rows, targetIndex, lines, { selection });
  if (asName.kind === "none") return unchanged;
  if (asName.kind === "name") {
    return { kind: "name", domains, draft: asName.rows[targetIndex]?.text ?? draft, message: null };
  }

  // A list or columns: what was typed in the field stays as its own row, and the paste goes after it.
  targetIndex = build(false);
  const result = pasteIntoRow(rows, targetIndex, lines);
  if (result.kind === "none" || result.kind === "name") return unchanged;

  const out: SuggestedDomain[] = [];
  let currentDomain: SuggestedDomain | null = null;
  let currentCap: SuggestedCapability | null = null;
  for (const row of result.rows) {
    const original = originals.get(row.id);
    const name = norm(row.text);
    if (row.level === 0) {
      if (original?.kind === "domain") {
        currentDomain = { ...original.value, capabilities: [] };
        out.push(currentDomain);
      } else if (name) {
        // A pasted domain that is already in the review adds to it rather than appearing twice.
        const same = out.find((domain) => domain.name.trim().toLowerCase() === name.toLowerCase());
        currentDomain = same ?? decorate({ name, capabilities: [] as SuggestedCapability[] });
        if (!same) out.push(currentDomain);
      }
      currentCap = null;
    } else if (row.level === 1) {
      if (!currentDomain || (!original && !name)) continue;
      currentCap = original?.kind === "capability" ? { ...original.value, activities: [] } : { name, activities: [] };
      currentDomain.capabilities.push(currentCap);
    } else {
      if (!currentCap || (!original && !name)) continue;
      currentCap.activities.push(original?.kind === "activity" ? original.value : name);
    }
  }
  return { kind: result.kind, domains: out, draft: "", message: describePaste(result) };
}
