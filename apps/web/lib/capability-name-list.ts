/** One name, or a pasted list (new lines, commas or semicolons), deduped case-insensitively. */
export function parseCapabilityNames(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[\r\n,;]+/)) {
    const name = part.replace(/^[-•*\d.)\s]+/, "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}
