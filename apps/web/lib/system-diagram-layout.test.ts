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


import {
  isLegacyColumnLayout,
  polylineHitsRects,
  routeTopEntry,
  segmentHitsRect,
} from "./system-diagram-layout.ts";

test("legacy single-column saved layouts are detected; hand-arranged layouts are kept", () => {
  const column: Record<string, { x: number; y: number }> = { "system-center": { x: 300, y: 0 } };
  for (let i = 0; i < 12; i += 1) column[`link-bo-${i}-outbound`] = { x: 210, y: 180 + i * 180 };
  assert.equal(isLegacyColumnLayout(column), true);

  // Old right column of applications.
  const right: Record<string, { x: number; y: number }> = { "system-center": { x: 300, y: 0 } };
  for (let i = 0; i < 5; i += 1) right[`link-a-${i}-outbound`] = { x: 560, y: -180 + i * 90 };
  assert.equal(isLegacyColumnLayout(right), true);

  // New grid saved after a drag-free expansion save: several distinct x positions.
  const grid: Record<string, { x: number; y: number }> = { "system-center": { x: 300, y: 0 } };
  for (let i = 0; i < 12; i += 1) grid[`link-bo-${i}-outbound`] = { x: -45 + (i % 4) * 230, y: 180 + Math.floor(i / 4) * 120 };
  assert.equal(isLegacyColumnLayout(grid), false);

  // Hand-arranged: nodes spread out.
  const custom = {
    "system-center": { x: 320, y: 10 },
    a: { x: 40, y: 200 },
    b: { x: 310, y: 260 },
    c: { x: 600, y: 190 },
    d: { x: 820, y: 330 },
    e: { x: 150, y: 420 },
  };
  assert.equal(isLegacyColumnLayout(custom), false);

  // Small groups are never treated as legacy.
  assert.equal(isLegacyColumnLayout({ a: { x: 10, y: 0 }, b: { x: 10, y: 90 }, c: { x: 10, y: 180 } }), false);
  assert.equal(isLegacyColumnLayout(undefined), false);
});

test("top-entry routes never run through sibling cards and end on the target top", () => {
  // 4x3 bottom grid under a centre node.
  const cards = [];
  for (let i = 0; i < 12; i += 1) cards.push({ x: -45 + (i % 4) * 230, y: 180 + Math.floor(i / 4) * 120, w: 150, h: 60 });
  const center = { x: 300, y: 0, w: 220, h: 76 };
  const lanes = [156, 270, 390];
  cards.forEach((card, i) => {
    const target = { x: card.x + card.w / 2, y: card.y };
    const obstacles = [center, ...cards.filter((_, j) => j !== i)];
    const pts = routeTopEntry({
      source: { x: 410, y: 76 },
      target,
      lanes,
      preferredLane: lanes[Math.floor(i / 4)]!,
      obstacles,
      kind: "source-bottom",
    });
    assert.equal(polylineHitsRects(pts, obstacles), false, `edge ${i} crosses a card`);
    assert.deepEqual(pts[pts.length - 1], target);
    const prev = pts[pts.length - 2]!;
    assert.ok(prev.y < target.y && Math.abs(prev.x - target.x) < 1, `edge ${i} enters from above`);
  });
});

test("a segment ending on a card's top border is not a hit, one through the card is", () => {
  const card = { x: 0, y: 100, w: 100, h: 60 };
  assert.equal(segmentHitsRect({ x: 50, y: 70 }, { x: 50, y: 100 }, card), false);
  assert.equal(segmentHitsRect({ x: -20, y: 130 }, { x: 150, y: 130 }, card), true);
});
