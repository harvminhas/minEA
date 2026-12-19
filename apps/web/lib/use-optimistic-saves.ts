"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  beginOptimistic,
  clearSavedFlash,
  errorMessage,
  failOptimistic,
  isSavedFlash,
  isSaving,
  optimisticError,
  optimisticValue,
  reconcileOptimistic,
  settleOptimistic,
  type OptimisticState,
} from "@/lib/optimistic-save";

export const SAVED_FLASH_MS = 1500;

/**
 * Per-target optimistic saves. `save(key, next, send)` shows `next` immediately, runs `send`
 * (serialized per key so rapid edits reach the server in order), and rolls back to server props if
 * the newest save fails.
 */
export function useOptimisticSaves<T>(equals: (a: T, b: T) => boolean) {
  const [state, setState] = useState<OptimisticState<T>>({});
  const stateRef = useRef(state);
  stateRef.current = state;
  const chains = useRef(new Map<string, Promise<void>>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const equalsRef = useRef(equals);
  equalsRef.current = equals;

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const timer of map.values()) clearTimeout(timer);
    };
  }, []);

  const update = useCallback((fn: (prev: OptimisticState<T>) => OptimisticState<T>) => {
    const next = fn(stateRef.current);
    stateRef.current = next;
    setState(next);
  }, []);

  /** Latest value for `key` (optimistic if present), used to build the next edit from. */
  const current = useCallback((key: string, serverValue: T) => optimisticValue(stateRef.current, key, serverValue), []);

  const save = useCallback(
    (key: string, next: T, send: (value: T) => void | Promise<unknown>) => {
      const begun = beginOptimistic(stateRef.current, key, next);
      update(() => begun.state);
      const seq = begun.seq;
      const prevTimer = timers.current.get(key);
      if (prevTimer) clearTimeout(prevTimer);

      const run = async () => {
        try {
          await send(next);
          update((prev) => settleOptimistic(prev, key, seq));
          const entry = stateRef.current[key];
          if (entry && entry.seq === seq && entry.saved) {
            timers.current.set(
              key,
              setTimeout(() => update((prev) => clearSavedFlash(prev, key, seq)), SAVED_FLASH_MS),
            );
          }
        } catch (caught) {
          update((prev) => failOptimistic(prev, key, seq, errorMessage(caught)));
        }
      };
      const prev = chains.current.get(key) ?? Promise.resolve();
      const chained = prev.then(run, run);
      chains.current.set(key, chained);
      return chained;
    },
    [update],
  );

  /** Call when server props change so settled optimistic values hand back to the props. */
  const reconcile = useCallback(
    (serverValues: Record<string, T>) => {
      update((prev) => reconcileOptimistic(prev, serverValues, equalsRef.current));
    },
    [update],
  );

  return {
    value: (key: string, serverValue: T) => optimisticValue(state, key, serverValue),
    saving: (key: string) => isSaving(state, key),
    saved: (key: string) => isSavedFlash(state, key),
    error: (key: string) => optimisticError(state, key),
    current,
    save,
    reconcile,
  };
}
