/** Blueprints (stored as reference architectures) included on the Free plan (paid packs are unlimited). Mirrors
 * PLAN_MAX_REFERENCE_ARCHITECTURES in apps/api/app/services/plan_features.py. */
export const FREE_MAX_REFERENCE_ARCHITECTURES = 1;

/** True only on Free once the org already has its 1 blueprint. */
export function isFreeRefArchCapReached(plan: string | null | undefined, existingCount: number): boolean {
  return (plan ?? "free").trim().toLowerCase() === "free" && existingCount >= FREE_MAX_REFERENCE_ARCHITECTURES;
}

export const FREE_REF_ARCH_CAP_NOTICE =
  "Free plan includes 1 reference architecture. Open or delete your existing one, or upgrade in Plan & billing to create more.";

/** Description under "Free plan includes 1 blueprint" in the Hub's upgrade callout (plural for 2+ blueprints). */
export function freeRefArchCapDescription(existingCount: number): string {
  const existing = existingCount > 1 ? "existing reference architectures" : "your existing reference architecture";
  return `Open or delete ${existing} to draw another, or upgrade for unlimited reference architectures.`;
}

export const FREE_REF_ARCH_CAP_TOOLTIP = "Free plan includes 1 reference architecture";
