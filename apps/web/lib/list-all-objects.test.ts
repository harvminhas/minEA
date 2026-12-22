import assert from "node:assert/strict";
import { test } from "node:test";
import { listAllObjectsWith, OBJECT_LIST_MAX_PAGE_SIZE } from "./list-all-objects";
import type { MinEAObject, ObjectListResponse } from "@minea/types";

function obj(id: string): MinEAObject {
  return {
    id,
    workspace_id: "ws",
    org_id: "org",
    type: "application",
    name: id,
    tags: [],
    properties: {},
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
}

test("listAllObjects fetches a single page when everything fits", async () => {
  const calls: number[] = [];
  const res = await listAllObjectsWith(
    async (_o, _w, params) => {
      calls.push(params.page ?? 1);
      assert.equal(params.page_size, OBJECT_LIST_MAX_PAGE_SIZE);
      assert.equal(params.type, "application");
      return { items: [obj("a"), obj("b")], total: 2, page: 1, page_size: 200 };
    },
    "org",
    "ws",
    { type: "application" },
    "token"
  );
  assert.deepEqual(calls, [1]);
  assert.deepEqual(res.items.map((i) => i.id), ["a", "b"]);
  assert.equal(res.total, 2);
});

test("listAllObjects loads remaining pages in parallel and dedupes by id", async () => {
  const total = 450;
  const all = Array.from({ length: total }, (_, i) => obj(`app-${i}`));
  const started: number[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const resolvers: Array<() => void> = [];

  const list = async (
    _o: string,
    _w: string,
    params: { page?: number; page_size?: number }
  ): Promise<ObjectListResponse> => {
    const page = params.page ?? 1;
    started.push(page);
    const size = params.page_size ?? 50;
    let items = all.slice((page - 1) * size, page * size);
    if (page > 1) {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => resolvers.push(resolve));
      inFlight -= 1;
    }
    // Simulate a row shifting between pages: page 3 repeats the last item of page 2.
    if (page === 3) items = [all[399], ...items.slice(0, size - 1)];
    return { items, total, page, page_size: size };
  };

  const pending = listAllObjectsWith(list, "org", "ws", { type: "application" }, "token");
  // Let page 1 resolve and pages 2..3 start.
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(started, [1, 2, 3]);
  assert.equal(maxInFlight, 2, "remaining pages should be requested in parallel");
  resolvers.forEach((r) => r());
  const res = await pending;

  const ids = res.items.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, "deduplicated by id");
  assert.equal(ids.length, total, "all 450 apps across 3 pages, duplicate removed");
  for (let i = 0; i < 449; i += 1) assert.ok(ids.includes(`app-${i}`), `missing app-${i}`);
  assert.ok(ids.includes("app-449"), "JD-like last-page item is loaded");
});
