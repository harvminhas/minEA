import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bottomGridPositions,
  COMPACT_GROUP_CAP,
  gridColumnsFor,
  gridPositions,
} from "./system-diagram-layout.ts";

test("small groups stay in one column, large groups use up to 4 columns", () => {
  assert.equal(gridColumnsFor(1), 1);
  assert.equal(gridColumnsFor(3), 1);
  assert.ok(gridColumnsFor(4) >= 2);
  assert.equal(gridColumnsFor(10), 4);
  assert.equal(gridColumnsFor(30), 4);
});

test("grid positions never stack more than 4 rows for 12 nodes and stay unique", () => {
  const pos = bottomGridPositions(12, { centerX: 300, startY: 180, colStep: 230, rowStep: 90 });
  assert.equal(pos.length, 12);
  assert.equal(new Set(pos.map((p) => p.x + ":" + p.y)).size, 12);
  assert.equal(new Set(pos.map((p) => p.y)).size, 3);
  const side = gridPositions(10, { anchorX: 560, centerY: 0, colStep: 240, rowStep: 90, growRight: true });
  assert.equal(new Set(side.map((p) => p.x + ":" + p.y)).size, 10);
});

