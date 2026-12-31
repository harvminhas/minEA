import { setupApi } from "@/lib/api-client";
import type { SystemDiagramDepth } from "./system-diagram";

/** A system whose live current-state diagram this user has drawn. */
export interface DrawnSystemDiagram {
  systemId: string;
  depth: SystemDiagramDepth;
  drawnAt: string;
}

const MAX_DRAWN = 50;

export function drawnSystemsStorageKey(orgSlug: string, workspaceSlug: string): string {
  return "bubomap:system-diagrams:" + orgSlug + ":" + workspaceSlug;
}

export function normalizeDrawnSystems(raw: unknown): DrawnSystemDiagram[] {
  if (!Array.isArray(raw)) return [];
  const out: DrawnSystemDiagram[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const systemId = typeof rec.systemId === "string" ? rec.systemId : "";
    if (!systemId || seen.has(systemId)) continue;
    seen.add(systemId);
    out.push({
      systemId,
      depth: rec.depth === 1 ? 1 : 2,
      drawnAt: typeof rec.drawnAt === "string" ? rec.drawnAt : "",
    });
  }
  return out.slice(0, MAX_DRAWN);
}

/** Most recently drawn first; drawing the same system again moves it to the top and updates its depth. */
export function upsertDrawnSystem(
  list: readonly DrawnSystemDiagram[],
  systemId: string,
  depth: SystemDiagramDepth,
  drawnAt = new Date().toISOString()
): DrawnSystemDiagram[] {
  return [{ systemId, depth, drawnAt }, ...list.filter((d) => d.systemId !== systemId)].slice(0, MAX_DRAWN);
}

function readLocal(orgSlug: string, workspaceSlug: string): DrawnSystemDiagram[] {
  try {
    const raw = window.localStorage.getItem(drawnSystemsStorageKey(orgSlug, workspaceSlug));
    return raw ? normalizeDrawnSystems(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function writeLocal(orgSlug: string, workspaceSlug: string, list: DrawnSystemDiagram[]) {
  try {
    window.localStorage.setItem(drawnSystemsStorageKey(orgSlug, workspaceSlug), JSON.stringify(list));
  } catch {
    // Browser storage unavailable; the server copy is the source of truth.
  }
}

/**
 * The list lives in the existing per-user workspace_memberships.setup JSON (no migration).
 * A browser copy is kept as a fallback when that column can't be read or written.
 */
export async function loadDrawnSystems(orgSlug: string, workspaceSlug: string, token: string): Promise<DrawnSystemDiagram[]> {
  try {
    const setup = await setupApi.get(orgSlug, workspaceSlug, token);
    if (Array.isArray(setup.systemDiagrams)) {
      const list = normalizeDrawnSystems(setup.systemDiagrams);
      writeLocal(orgSlug, workspaceSlug, list);
      return list;
    }
  } catch {
    // fall through to the browser copy
  }
  return readLocal(orgSlug, workspaceSlug);
}

export async function rememberDrawnSystem(
  orgSlug: string,
  workspaceSlug: string,
  token: string,
  systemId: string,
  depth: SystemDiagramDepth
): Promise<DrawnSystemDiagram[]> {
  const current = await loadDrawnSystems(orgSlug, workspaceSlug, token);
  const next = upsertDrawnSystem(current, systemId, depth);
  writeLocal(orgSlug, workspaceSlug, next);
  try {
    const saved = await setupApi.save(orgSlug, workspaceSlug, { systemDiagrams: next }, token);
    if (Array.isArray(saved.systemDiagrams)) return normalizeDrawnSystems(saved.systemDiagrams);
  } catch {
    // keep the browser copy
  }
  return next;
}
