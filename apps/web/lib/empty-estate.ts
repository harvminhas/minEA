/**
 * A brand-new workspace: no applications (or solutions) and no capability map yet.
 * Used for the Day-1 landing (Model > Overview) and the Ask start panel.
 */
export function isEmptyEstate(objects: readonly { type: string }[] | null | undefined): boolean {
  if (!objects) return false;
  let apps = 0;
  let caps = 0;
  for (const o of objects) {
    if (o.type === "application" || o.type === "solution") apps += 1;
    else if (o.type === "business_domain" || o.type === "capability") caps += 1;
  }
  return apps === 0 && caps === 0;
}
