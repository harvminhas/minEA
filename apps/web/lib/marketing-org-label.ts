import { orgsApi } from "@/lib/api-client";
import { parseAppPath } from "@/lib/last-app-path";

/** Signed in, but the org name isn't known (yet, or the person has no org): the button says where it goes. */
export const GO_TO_ORG_LABEL = "Go to your org";

/** Label for the signed-in top-right marketing button: the org name, or the fallback. */
export function orgButtonLabel(orgName: string | null | undefined): string {
  const name = orgName?.trim();
  return name ? name : GO_TO_ORG_LABEL;
}

/** Org slug from the remembered last app path in the persisted app store (same memory /home uses). */
export function rememberedOrgSlug(storage: Pick<Storage, "getItem"> | null | undefined): string | null {
  try {
    const raw = storage?.getItem("minea-app-store");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { state?: { lastAppPath?: unknown } };
    const path = parsed?.state?.lastAppPath;
    if (typeof path !== "string") return null;
    return parseAppPath(path)?.orgSlug ?? null;
  } catch {
    return null;
  }
}

/** The org /home will open: the remembered org when still a member, otherwise the first org. */
export function pickOrgName(
  orgs: readonly { slug: string; name: string }[] | null | undefined,
  rememberedSlug: string | null,
): string | null {
  if (!orgs || orgs.length === 0) return null;
  const remembered = rememberedSlug ? orgs.find((org) => org.slug === rememberedSlug) : undefined;
  return (remembered ?? orgs[0]!).name ?? null;
}

let cached: { name: string | null } | null = null;

let generation = 0;

export function clearOrgNameCache(): void {
  cached = null;
  generation++;
}

/** One lightweight /orgs read per page load (shared by every button instance). */
export async function loadOrgName(getToken: () => Promise<string | null>): Promise<string | null> {
  if (cached) return cached.name;
  const started = generation;
  const token = await getToken();
  if (!token) return null;
  const orgs = await orgsApi.list(token);
  const remembered = typeof window !== "undefined" ? rememberedOrgSlug(window.localStorage) : null;
  const name = pickOrgName(orgs, remembered);
  if (started === generation) cached = { name };
  return name;
}
