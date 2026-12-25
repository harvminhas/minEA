/**
 * Home Favorites: the per-user, per-workspace shortcuts to Views and Reports pinned on the Ask home page.
 * Pure logic (no React) so the gallery stars, the home grid and the picker share one source of truth.
 * Stored in localStorage only (no server state); missing or broken storage falls back to the defaults.
 */
import { REPORT_REGISTRY, reportCardBody } from "@/lib/reports/home";

export type HomeFavoriteKind = "view" | "report";
export type HomeFavoriteRef = { kind: HomeFavoriteKind; id: string };
export type HomeFavoriteEntry = HomeFavoriteRef & { key: string; title: string; body: string };

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The cards on the Views hub (ids match lib/views-hub/hub.ts HubCardId). */
export const HOME_FAVORITE_VIEWS = [
  { id: "capmap", title: "Capability map", body: "How well the estate supports each part of the business." },
  { id: "ai", title: "AI landscape", body: "Agents and AI features that can see or change sensitive data." },
  { id: "spof", title: "Single points of failure", body: "Servers and platforms with 3 or more things on them." },
  { id: "owners", title: "No owner", body: "Records nobody is accountable for." },
  { id: "hosting", title: "Where things run", body: "Cloud, our servers, people's computers." },
  { id: "impact", title: "Impact analysis", body: "What breaks if a system goes down." },
  { id: "renewals", title: "Renewals coming up", body: "Contracts renewing in the next 90 days." },
  { id: "licences", title: "Idle licences", body: "Seats paid for but not in use." },
  { id: "overlaps", title: "Overlapping tools", body: "Several tools doing the same job." },
] as const;

export const HOME_FAVORITE_REGISTRY: HomeFavoriteEntry[] = [
  ...HOME_FAVORITE_VIEWS.map((view) => ({ kind: "view" as const, id: view.id, key: homeFavoriteKey({ kind: "view", id: view.id }), title: view.title, body: view.body })),
  ...REPORT_REGISTRY.map((report) => ({ kind: "report" as const, id: report.id, key: homeFavoriteKey({ kind: "report", id: report.id }), title: report.title, body: reportCardBody(report) })),
];

/** Out of the box (until the user changes anything): Capability map, Spend, Single points of failure, AI landscape. */
export const DEFAULT_HOME_FAVORITES: readonly HomeFavoriteRef[] = Object.freeze([
  { kind: "view", id: "capmap" },
  { kind: "report", id: "spend" },
  { kind: "view", id: "spof" },
  { kind: "report", id: "ai-landscape" },
]);

export const MAX_HOME_FAVORITES = 8;
export const HOME_FAVORITES_EVENT = "bubomap:home-favorites";

export function homeFavoriteKey(ref: HomeFavoriteRef): string {
  return ref.kind + ":" + ref.id;
}

export function parseHomeFavoriteKey(key: string): HomeFavoriteRef | null {
  const match = /^(view|report):(.+)$/.exec(String(key));
  return match ? { kind: match[1] as HomeFavoriteKind, id: match[2]! } : null;
}

export function homeFavoriteEntry(ref: HomeFavoriteRef): HomeFavoriteEntry | null {
  const key = homeFavoriteKey(ref);
  return HOME_FAVORITE_REGISTRY.find((entry) => entry.key === key) ?? null;
}

/** Scope = user + org + workspace, so favorites never leak between people or workspaces on one browser. */
export function homeFavoritesScope(orgSlug: string | null | undefined, workspaceSlug: string | null | undefined, uid: string | null | undefined): string {
  return (uid || "anon") + ":" + (orgSlug || "-") + ":" + (workspaceSlug || "-");
}

export function homeFavoritesStorageKey(scopeKey: string): string {
  return "bubomap-home-favorites:v1:" + scopeKey;
}

export function isHomeFavorite(list: readonly HomeFavoriteRef[], ref: HomeFavoriteRef): boolean {
  const key = homeFavoriteKey(ref);
  return list.some((item) => homeFavoriteKey(item) === key);
}

/** Known entries only, no duplicates, at most MAX_HOME_FAVORITES, in the saved order. */
export function sanitizeHomeFavorites(value: unknown): HomeFavoriteRef[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const out: HomeFavoriteRef[] = [];
  for (const item of value) {
    const ref = typeof item === "string" ? parseHomeFavoriteKey(item) : item && typeof item === "object" ? (item as HomeFavoriteRef) : null;
    if (!ref || (ref.kind !== "view" && ref.kind !== "report") || typeof ref.id !== "string") continue;
    const entry = homeFavoriteEntry(ref);
    if (!entry || seen.has(entry.key)) continue;
    seen.add(entry.key);
    out.push({ kind: entry.kind, id: entry.id });
    if (out.length >= MAX_HOME_FAVORITES) break;
  }
  return out;
}

function browserStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function defaults(): HomeFavoriteRef[] {
  return DEFAULT_HOME_FAVORITES.map((ref) => ({ ...ref }));
}

/** True once the user has pinned or unpinned anything in this scope (even down to zero). */
export function hasCustomHomeFavorites(scopeKey: string, storage: StorageLike | null = browserStorage()): boolean {
  try {
    return storage?.getItem(homeFavoritesStorageKey(scopeKey)) != null;
  } catch {
    return false;
  }
}

export function loadHomeFavorites(scopeKey: string, storage: StorageLike | null = browserStorage()): HomeFavoriteRef[] {
  if (!storage) return defaults();
  try {
    const raw = storage.getItem(homeFavoritesStorageKey(scopeKey));
    if (raw == null) return defaults();
    return sanitizeHomeFavorites(JSON.parse(raw)) ?? defaults();
  } catch {
    return defaults();
  }
}

function notify(scopeKey: string) {
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
      window.dispatchEvent(new CustomEvent(HOME_FAVORITES_EVENT, { detail: { scopeKey } }));
    }
  } catch {
    /* no window (tests / SSR) */
  }
}

export function saveHomeFavorites(scopeKey: string, list: readonly HomeFavoriteRef[], storage: StorageLike | null = browserStorage()): HomeFavoriteRef[] {
  const clean = sanitizeHomeFavorites(list) ?? [];
  try {
    storage?.setItem(homeFavoritesStorageKey(scopeKey), JSON.stringify(clean.map(homeFavoriteKey)));
  } catch {
    /* quota / private mode: keep the in-memory list */
  }
  notify(scopeKey);
  return clean;
}

/** Pin when not pinned (appended, unless already at the cap), unpin when pinned. Returns the new list. */
export function toggleHomeFavorite(scopeKey: string, ref: HomeFavoriteRef, storage: StorageLike | null = browserStorage()): HomeFavoriteRef[] {
  const current = loadHomeFavorites(scopeKey, storage);
  if (!homeFavoriteEntry(ref)) return current;
  if (isHomeFavorite(current, ref)) {
    const key = homeFavoriteKey(ref);
    return saveHomeFavorites(scopeKey, current.filter((item) => homeFavoriteKey(item) !== key), storage);
  }
  if (current.length >= MAX_HOME_FAVORITES) return current;
  return saveHomeFavorites(scopeKey, [...current, { kind: ref.kind, id: ref.id }], storage);
}

/** Back to the 4 defaults (forgets the customisation). */
export function resetHomeFavorites(scopeKey: string, storage: StorageLike | null = browserStorage()): HomeFavoriteRef[] {
  try {
    storage?.removeItem(homeFavoritesStorageKey(scopeKey));
  } catch {
    /* ignore */
  }
  notify(scopeKey);
  return defaults();
}

/** Picker filter: case-insensitive match on title or description. */
export function filterHomeFavoriteEntries(query: string, kind?: HomeFavoriteKind): HomeFavoriteEntry[] {
  const q = query.trim().toLowerCase();
  return HOME_FAVORITE_REGISTRY.filter((entry) => (!kind || entry.kind === kind) && (!q || entry.title.toLowerCase().includes(q) || entry.body.toLowerCase().includes(q)));
}
