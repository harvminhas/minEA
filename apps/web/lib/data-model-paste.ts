/**
 * Paste parsing for the Data model "Add from list" onboarding (Data domains and Business objects).
 * Pure helpers: no React, no API. Excel copies cells as tab-separated text and rows as new lines.
 */

export interface DomainPasteRow {
  name: string;
  /** A Data domain with this name already exists in the workspace. */
  duplicateExisting: boolean;
}

export interface BusinessObjectPasteRow {
  name: string;
  /** Domain name parsed from a Domain column (null when the paste had none). */
  domainName: string | null;
  description: string | null;
  /** A Business object with this name already exists in the workspace. */
  duplicateExisting: boolean;
}

export type BusinessObjectPasteLayout =
  | "single"
  | "object_description"
  | "domain_object"
  | "domain_object_description";

const HEADER_WORDS = new Set([
  "name",
  "names",
  "domain",
  "domains",
  "data domain",
  "data domains",
  "domain name",
  "business object",
  "business objects",
  "business object name",
  "object",
  "objects",
  "entity",
  "entities",
  "data entity",
  "data entities",
  "entity name",
  "description",
  "descriptions",
  "desc",
  "owner",
  "owning team",
]);

function cleanCell(raw: string): string {
  let s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1).replace(/""/g, '"').trim();
  // Strip list bullets / numbering ("- Customer", "1. Customer", "• Customer").
  s = s.replace(/^(?:[-•*·]+|\d+[.)])\s+/, "").trim();
  return s;
}

function norm(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function isHeaderWord(s: string): boolean {
  return HEADER_WORDS.has(norm(s).replace(/[_-]+/g, " "));
}

/** Split pasted text into rows, keeping empty cells so column positions stay meaningful. */
function rowsOf(text: string): string[][] {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => line.split("\t").map(cleanCell))
    .filter((cells) => cells.some(Boolean));
}

function isHeaderRow(cells: string[]): boolean {
  const filled = cells.filter(Boolean);
  return filled.length > 0 && filled.every(isHeaderWord);
}

/** Non-empty cells in order, with their original column index. */
function filledWithIndex(cells: string[]): { value: string; index: number }[] {
  return cells.map((value, index) => ({ value, index })).filter((c) => Boolean(c.value));
}

/** Parse a pasted list of Data domain names (one per line; extra tab columns are ignored). */
export function parseDomainPaste(text: string, existingDomainNames: string[] = []): DomainPasteRow[] {
  const existing = new Set(existingDomainNames.map(norm));
  const seen = new Set<string>();
  const out: DomainPasteRow[] = [];
  const rows = rowsOf(text);
  rows.forEach((cells, i) => {
    const filled = cells.filter(Boolean);
    if (filled.length === 0) return;
    if (isHeaderRow(cells) && i === 0) return;
    // A single column may also be comma/semicolon separated ("Customer, Finance").
    const names = filled.length === 1 ? filled[0].split(/[,;]+/).map(cleanCell).filter(Boolean) : [filled[0]];
    for (const name of names) {
      if (isHeaderWord(name) && rows.length > 1 && i === 0) continue;
      const key = norm(name);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, duplicateExisting: existing.has(key) });
    }
  });
  return out;
}

/**
 * Decide how a tab-separated Business object paste is laid out.
 * - 3+ columns: Domain | Business object | Description
 * - 2 columns: Domain | Business object when column 1 matches a known domain, or (when not opened
 *   from a domain) column 1 repeats across rows as a grouping; otherwise Business object | Description.
 */
export function detectBusinessObjectPasteLayout(
  rows: string[][],
  knownDomainNames: string[],
  fixedDomain = false
): BusinessObjectPasteLayout {
  const multi = rows.filter((r) => r.filter(Boolean).length >= 2);
  if (multi.length === 0) return "single";
  if (rows.some((r) => r.filter(Boolean).length >= 3)) return "domain_object_description";
  const known = new Set(knownDomainNames.map(norm));
  const firstCols = multi.map((r) => norm(r[0] || r.filter(Boolean)[0]));
  // Domain-scoped mode: the domain is fixed, so a 2-column paste is always Business object | Description,
  // even when a description happens to repeat a known domain name.
  if (!fixedDomain && firstCols.some((c) => known.has(c))) return "domain_object";
  if (!fixedDomain && firstCols.length >= 2 && new Set(firstCols).size < firstCols.length) return "domain_object";
  return "object_description";
}

export function parseBusinessObjectPaste(
  text: string,
  opts: {
    knownDomainNames?: string[];
    existingObjectNames?: string[];
    /** Opened from a domain rail: a fixed domain is pre-selected on every card. */
    fixedDomain?: boolean;
  } = {}
): { rows: BusinessObjectPasteRow[]; layout: BusinessObjectPasteLayout } {
  const knownDomainNames = opts.knownDomainNames ?? [];
  const known = new Set(knownDomainNames.map(norm));
  const existing = new Set((opts.existingObjectNames ?? []).map(norm));
  let rows = rowsOf(text);
  // Drop header rows (first row always; later rows only if every cell is a header word).
  rows = rows.filter((r, i) => !(isHeaderRow(r) && (i === 0 || r.filter(Boolean).length > 1)));

  const layout = detectBusinessObjectPasteLayout(rows, knownDomainNames, Boolean(opts.fixedDomain));
  const seen = new Set<string>();
  const out: BusinessObjectPasteRow[] = [];
  const push = (name: string, domainName: string | null, description: string | null) => {
    if (!name) return;
    const key = norm(name);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name, domainName: domainName || null, description: description || null, duplicateExisting: existing.has(key) });
  };

  for (const cells of rows) {
    const filled = filledWithIndex(cells);
    if (filled.length === 0) continue;

    if (filled.length === 1) {
      const pieces = layout === "single" ? filled[0].value.split(/[,;]+/).map(cleanCell).filter(Boolean) : [filled[0].value];
      for (const piece of pieces) {
        // In a Domain | BO paste, a lone cell that is a known domain is noise, not an object.
        if (layout !== "single" && layout !== "object_description" && known.has(norm(piece))) continue;
        push(piece, null, null);
      }
      continue;
    }

    if (layout === "domain_object_description") {
      if (filled.length >= 3) {
        push(filled[1].value, filled[0].value, filled.slice(2).map((c) => c.value).join(" "));
      } else if (known.has(norm(filled[0].value)) || filled[1].index >= 2) {
        // Domain | BO (description cell empty) — or Domain | (blank) | Description, skipped.
        if (filled[1].index === 1) push(filled[1].value, filled[0].value, null);
      } else {
        push(filled[0].value, null, filled[1].value);
      }
    } else if (layout === "domain_object") {
      push(filled[1].value, filled[0].value, filled.length > 2 ? filled.slice(2).map((c) => c.value).join(" ") : null);
    } else {
      push(filled[0].value, null, filled.slice(1).map((c) => c.value).join(" "));
    }
  }
  return { rows: out, layout };
}

/** True when the text looks like a pasted list (several lines or spreadsheet columns). */
export function looksLikeList(text: string): boolean {
  return /[\r\n\t,;]/.test(text);
}
