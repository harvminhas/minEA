/**
 * Optimistic-save bookkeeping for assessment edits.
 *
 * Each save target (an app scorecard on an activity, keyed by relationship id, or the application
 * itself) keeps its own entry:
 * - `value`: what the UI shows while a save is in flight (or until the server props catch up).
 * - `inFlight`: how many saves for this target have not settled yet, so "Saving…" stays until the
 *   last one finishes.
 * - `seq`: a per-target sequence number. Only the newest edit may settle the entry, so a slow
 *   earlier response can never overwrite or roll back a newer edit.
 * - `error`: the message from the newest failed save (the entry is rolled back to server props).
 * - `saved`: briefly true after the newest save succeeded, for a subtle "Saved" flash.
 */
export type OptimisticEntry<T> = {
  value: T;
  inFlight: number;
  seq: number;
  error: string | null;
  saved: boolean;
  /** True after the newest save failed: show server props again, plus `error`. */
  rolledBack: boolean;
};

export type OptimisticState<T> = Record<string, OptimisticEntry<T>>;

/** Record a new optimistic edit for `key`; returns the next state and this edit's sequence number. */
export function beginOptimistic<T>(state: OptimisticState<T>, key: string, value: T): { state: OptimisticState<T>; seq: number } {
  const prev = state[key];
  const seq = (prev?.seq ?? 0) + 1;
  return {
    seq,
    state: { ...state, [key]: { value, inFlight: (prev?.inFlight ?? 0) + 1, seq, error: null, saved: false, rolledBack: false } },
  };
}

/** A save settled successfully. Stale (superseded) responses only decrement the in-flight count. */
export function settleOptimistic<T>(state: OptimisticState<T>, key: string, seq: number): OptimisticState<T> {
  const entry = state[key];
  if (!entry) return state;
  const inFlight = Math.max(0, entry.inFlight - 1);
  if (seq !== entry.seq) return { ...state, [key]: { ...entry, inFlight } };
  return { ...state, [key]: { ...entry, inFlight, saved: inFlight === 0, error: null, rolledBack: false } };
}

/** A save failed. If it is the newest edit, drop the optimistic value (roll back to server props) and keep the error. */
export function failOptimistic<T>(state: OptimisticState<T>, key: string, seq: number, message: string): OptimisticState<T> {
  const entry = state[key];
  if (!entry) return state;
  const inFlight = Math.max(0, entry.inFlight - 1);
  if (seq !== entry.seq) return { ...state, [key]: { ...entry, inFlight } };
  if (inFlight > 0) return { ...state, [key]: { ...entry, inFlight } };
  return { ...state, [key]: { ...entry, inFlight: 0, saved: false, error: message, rolledBack: true } as OptimisticEntry<T> };
}

/** The value to display: the optimistic one while present and not rolled back, otherwise the server value. */
export function optimisticValue<T>(state: OptimisticState<T>, key: string, serverValue: T): T {
  const entry = state[key];
  if (!entry || entry.rolledBack) return serverValue;
  return entry.value;
}

export function isSaving<T>(state: OptimisticState<T>, key: string): boolean {
  return (state[key]?.inFlight ?? 0) > 0;
}

export function isSavedFlash<T>(state: OptimisticState<T>, key: string): boolean {
  const entry = state[key];
  return Boolean(entry && entry.saved && entry.inFlight === 0);
}

export function optimisticError<T>(state: OptimisticState<T>, key: string): string | null {
  return state[key]?.error ?? null;
}

/** Clear the "Saved" flash for `key` (if it is still the same settled edit). */
export function clearSavedFlash<T>(state: OptimisticState<T>, key: string, seq: number): OptimisticState<T> {
  const entry = state[key];
  if (!entry || entry.seq !== seq || !entry.saved) return state;
  return { ...state, [key]: { ...entry, saved: false } };
}

/**
 * Drop settled entries whose server props now equal the optimistic value (props caught up), so later
 * changes from elsewhere show through. Entries still in flight are kept.
 */
export function reconcileOptimistic<T>(
  state: OptimisticState<T>,
  serverValues: Record<string, T>,
  equals: (a: T, b: T) => boolean,
): OptimisticState<T> {
  let changed = false;
  const next: OptimisticState<T> = { ...state };
  for (const [key, entry] of Object.entries(state)) {
    if (entry.inFlight > 0) continue;
    const server = serverValues[key];
    if (entry.rolledBack) continue; // keep the error visible until the next edit
    if (server !== undefined && equals(server, entry.value) && !entry.saved) {
      delete next[key];
      changed = true;
    }
  }
  return changed ? next : state;
}

export function errorMessage(caught: unknown, fallback = "Could not save assessment"): string {
  return caught instanceof Error && caught.message ? caught.message : fallback;
}
