/** Assessment optimistic saves: per-card saving state, newest-edit wins, rollback on failure. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  beginOptimistic,
  clearSavedFlash,
  failOptimistic,
  isSavedFlash,
  isSaving,
  optimisticError,
  optimisticValue,
  reconcileOptimistic,
  settleOptimistic,
  type OptimisticState,
} from "./optimistic-save.ts";

type A = { score: number };
const eq = (a: A, b: A) => a.score === b.score;

test("an edit shows immediately and marks only its own card as saving", () => {
  let s: OptimisticState<A> = {};
  const r = beginOptimistic(s, "rel-1", { score: 4 });
  s = r.state;
  assert.equal(r.seq, 1);
  assert.deepEqual(optimisticValue(s, "rel-1", { score: 1 }), { score: 4 });
  assert.equal(isSaving(s, "rel-1"), true);
  assert.deepEqual(optimisticValue(s, "rel-2", { score: 2 }), { score: 2 });
  assert.equal(isSaving(s, "rel-2"), false);
});

test("rapid consecutive edits: an older response settling does not clear Saving… or clobber the newer value", () => {
  let s: OptimisticState<A> = {};
  const first = beginOptimistic(s, "rel-1", { score: 3 });
  const second = beginOptimistic(first.state, "rel-1", { score: 5 });
  s = second.state;
  assert.equal(second.seq, 2);
  s = settleOptimistic(s, "rel-1", first.seq);
  assert.equal(isSaving(s, "rel-1"), true, "second save still in flight");
  assert.equal(isSavedFlash(s, "rel-1"), false);
  assert.deepEqual(optimisticValue(s, "rel-1", { score: 1 }), { score: 5 });
  s = settleOptimistic(s, "rel-1", second.seq);
  assert.equal(isSaving(s, "rel-1"), false);
  assert.equal(isSavedFlash(s, "rel-1"), true);
  s = clearSavedFlash(s, "rel-1", second.seq);
  assert.equal(isSavedFlash(s, "rel-1"), false);
});

test("a stale failure after a newer edit does not roll back the newer value", () => {
  let s: OptimisticState<A> = {};
  const first = beginOptimistic(s, "rel-1", { score: 3 });
  const second = beginOptimistic(first.state, "rel-1", { score: 5 });
  s = failOptimistic(second.state, "rel-1", first.seq, "boom");
  assert.deepEqual(optimisticValue(s, "rel-1", { score: 1 }), { score: 5 });
  assert.equal(optimisticError(s, "rel-1"), null);
});

test("when the newest save fails, the card rolls back to server props and keeps the error", () => {
  let s: OptimisticState<A> = {};
  const only = beginOptimistic(s, "rel-1", { score: 3 });
  s = failOptimistic(only.state, "rel-1", only.seq, "Network error");
  assert.deepEqual(optimisticValue(s, "rel-1", { score: 1 }), { score: 1 });
  assert.equal(optimisticError(s, "rel-1"), "Network error");
  assert.equal(isSaving(s, "rel-1"), false);
  // The next edit clears the error and shows optimistically again.
  s = beginOptimistic(s, "rel-1", { score: 2 }).state;
  assert.equal(optimisticError(s, "rel-1"), null);
  assert.deepEqual(optimisticValue(s, "rel-1", { score: 1 }), { score: 2 });
});

test("settled optimistic values hand back to server props once they catch up", () => {
  let s: OptimisticState<A> = {};
  const only = beginOptimistic(s, "rel-1", { score: 4 });
  s = settleOptimistic(only.state, "rel-1", only.seq);
  // While the Saved flash shows, keep the entry.
  assert.equal(reconcileOptimistic(s, { "rel-1": { score: 4 } }, eq), s);
  s = clearSavedFlash(s, "rel-1", only.seq);
  assert.deepEqual(reconcileOptimistic(s, { "rel-1": { score: 1 } }, eq), s, "props not caught up yet");
  assert.deepEqual(reconcileOptimistic(s, { "rel-1": { score: 4 } }, eq), {});
});
