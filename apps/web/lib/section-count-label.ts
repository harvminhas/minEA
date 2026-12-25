/**
 * The count beside a section title. "Applications" + "118 Applications" would repeat the
 * section name, so when every row is the section's own type only the number is shown.
 */
export function sectionCountLabel(sectionTitle: string, described: string): string {
  const match = /^(\d+)\s+(.+)$/.exec(described.trim());
  if (!match) return described;
  const noun = match[2].trim().toLowerCase();
  const title = sectionTitle.trim().toLowerCase();
  if (noun === title || noun + "s" === title || noun === title.replace(/s$/, "")) return match[1];
  return described;
}
