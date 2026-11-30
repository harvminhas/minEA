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
  return [
    { id: makeId(), level: 0, text: "" },
    { id: makeId(), level: 1, text: "" },
    { id: makeId(), level: 2, text: "" },
  ];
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
  const inserted: OutlineRow = { id: makeId(), level, text: "" };
  const next = [...rows.slice(0, index + 1), inserted, ...rows.slice(index + 1)];
  return { rows: next, focus: index + 1 };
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
  const cap: OutlineRow = { id: makeId(), level: 1, text: "" };
  const activity: OutlineRow = { id: makeId(), level: 2, text: "" };
  return { rows: [...rows, domain, cap, activity], focus: rows.length };
}
