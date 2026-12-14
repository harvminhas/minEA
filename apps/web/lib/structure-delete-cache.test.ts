import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import type { MinEAObject, Relationship } from "@minea/types";
import { applyCatalogWrite, catalogQueryKey, handleCatalogWrite, mergeFreshCatalog, shapeCatalog, withStructureDescendants, type WorkspaceCatalog } from "./use-model-catalog.ts";
import { objectsApi } from "./api-client.ts";
import { buildCapabilityTree } from "./capability-tree.ts";
import { resetCatalogWriteMemory } from "./catalog-write-bus.ts";

beforeEach(() => resetCatalogWriteMemory());

const obj = (id: string, type: string, name: string, properties: Record<string, unknown> = {}) =>
  ({ id, type, name, properties, workspace_id: "w", org_id: "o", updated_at: "2026-12-14T00:00:00Z" }) as unknown as MinEAObject;
const link = (id: string, from: string, to: string) =>
  ({ id, type: "supported_by", from_object_id: from, from_type: "capability", to_object_id: to, to_type: "application", attributes: {} }) as unknown as Relationship;

// Finance: cap F1 (act A1, A2), cap F2 (act A3). People: cap P1 (act B1).
const world = () => [
  obj("fin", "business_domain", "Finance"),
  obj("ppl", "business_domain", "People"),
  obj("f1", "capability", "F1", { domain_id: "fin" }),
  obj("f2", "capability", "F2", { domain_id: "fin" }),
  obj("a1", "capability", "A1", { domain_id: "fin", parent_id: "f1" }),
  obj("a2", "capability", "A2", { parent_id: "f1" }),
  obj("a3", "capability", "A3", { domain_id: "fin", parent_id: "f2" }),
  obj("p1", "capability", "P1", { domain_id: "ppl" }),
  obj("b1", "capability", "B1", { domain_id: "ppl", parent_id: "p1" }),
  obj("app", "application", "Ledger"),
];
const ids = (objects: readonly MinEAObject[]) => objects.map((o) => o.id).sort();
const noDomain = (cat: WorkspaceCatalog) =>
  buildCapabilityTree(cat.objects, cat.relationships, cat.rows).find((n) => n.id === "no-domain")?.children.map((c) => c.name) ?? [];

describe("withStructureDescendants", () => {
  it("a domain takes its capabilities and their activities (by parent_id)", () => {
    assert.deepEqual(withStructureDescendants(world(), "fin").sort(), ["a1", "a2", "a3", "f1", "f2", "fin"]);
  });
  it("a capability takes its activities; an activity and an app are alone", () => {
    assert.deepEqual(withStructureDescendants(world(), "f1").sort(), ["a1", "a2", "f1"]);
    assert.deepEqual(withStructureDescendants(world(), "a1"), ["a1"]);
    assert.deepEqual(withStructureDescendants(world(), "app"), ["app"]);
  });
  it("an activity follows its parent, not its own domain_id", () => {
    const objects = [...world(), obj("x", "capability", "X", { domain_id: "fin", parent_id: "p1" })];
    assert.ok(!withStructureDescendants(objects, "fin").includes("x"));
    assert.ok(withStructureDescendants(objects, "ppl").includes("x"));
  });
});

describe("cached catalog after a structure delete", () => {
  it("deleting a domain removes its capabilities, activities and their links; no No domain group", () => {
    const qc = new QueryClient();
    const key = catalogQueryKey("o", "w");
    qc.setQueryData(key, shapeCatalog({ objects: world(), relationships: [link("l1", "a1", "app"), link("l2", "b1", "app")] }));
    applyCatalogWrite(qc, "o", "w", { removeId: "fin" });
    const after = qc.getQueryData<WorkspaceCatalog>(key)!;
    assert.deepEqual(ids(after.objects), ["app", "b1", "p1", "ppl"]);
    assert.deepEqual(after.relationships.map((r) => r.id), ["l2"]);
    assert.deepEqual(noDomain(after), []);
    assert.ok(after.objects.some((o) => o.id === "app"), "apps stay");
  });

  it("deleting a capability removes its activities only", () => {
    const qc = new QueryClient();
    const key = catalogQueryKey("o", "w");
    qc.setQueryData(key, shapeCatalog({ objects: world(), relationships: [] }));
    applyCatalogWrite(qc, "o", "w", { removeId: "f1" });
    assert.deepEqual(ids(qc.getQueryData<WorkspaceCatalog>(key)!.objects), ["a3", "app", "b1", "f2", "fin", "p1", "ppl"]);
  });

  it("the delete reported by objectsApi.delete removes descendants too (every delete path)", async () => {
    const qc = new QueryClient();
    const key = catalogQueryKey("o", "w");
    qc.setQueryData(key, shapeCatalog({ objects: world(), relationships: [] }));
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(null, { status: 204 })) as typeof fetch;
    const { onCatalogWrite } = await import("./catalog-write-bus.ts");
    const off = onCatalogWrite((write) => handleCatalogWrite(qc, write, () => undefined));
    try {
      await objectsApi.delete("o", "w", "fin", "t");
    } finally {
      off();
      globalThis.fetch = realFetch;
    }
    const after = qc.getQueryData<WorkspaceCatalog>(key)!;
    assert.deepEqual(ids(after.objects), ["app", "b1", "p1", "ppl"]);
    assert.deepEqual(noDomain(after), []);
  });
});

describe("mergeFreshCatalog and deletes", () => {
  it("does not bring back children the server deleted with their domain", () => {
    const before = shapeCatalog({ objects: world(), relationships: [] });
    // Old behaviour left the children in the cache; even then the merge must drop them.
    const stale = shapeCatalog({ objects: world().filter((o) => o.id !== "fin"), relationships: [] });
    const server = shapeCatalog({ objects: world().filter((o) => !["fin", "f1", "f2", "a1", "a2", "a3"].includes(o.id)), relationships: [] });
    const merged = mergeFreshCatalog(stale, server, () => false, () => false, () => false, () => false);
    assert.deepEqual(ids(merged.objects), ["app", "b1", "p1", "ppl"]);
    assert.equal(before.objects.length, 10);
  });

  it("keeps an object this tab just created that the refetch has not returned yet", () => {
    const created = obj("new", "capability", "New cap", { domain_id: "ppl" });
    const qc = new QueryClient();
    const key = catalogQueryKey("o", "w");
    qc.setQueryData(key, shapeCatalog({ objects: world(), relationships: [] }));
    applyCatalogWrite(qc, "o", "w", { object: created });
    const merged = mergeFreshCatalog(qc.getQueryData<WorkspaceCatalog>(key), shapeCatalog({ objects: world(), relationships: [] }));
    assert.ok(merged.objects.some((o) => o.id === "new"));
  });

  it("drops a deleted record that a fetch started before the delete still returns", () => {
    const qc = new QueryClient();
    const key = catalogQueryKey("o", "w");
    qc.setQueryData(key, shapeCatalog({ objects: world(), relationships: [link("l1", "a1", "app")] }));
    applyCatalogWrite(qc, "o", "w", { removeId: "fin" });
    const oldFetch = shapeCatalog({ objects: world(), relationships: [link("l1", "a1", "app")] });
    const merged = mergeFreshCatalog(qc.getQueryData<WorkspaceCatalog>(key), oldFetch);
    assert.deepEqual(ids(merged.objects), ["app", "b1", "p1", "ppl"]);
    assert.deepEqual(merged.relationships, []);
    assert.deepEqual(noDomain(merged), []);
  });

  it("after delete then refetch: full flow leaves no orphans", () => {
    const qc = new QueryClient();
    const key = catalogQueryKey("o", "w");
    qc.setQueryData(key, shapeCatalog({ objects: world(), relationships: [] }));
    applyCatalogWrite(qc, "o", "w", { removeId: "f1" });
    const server = shapeCatalog({ objects: world().filter((o) => !["f1", "a1", "a2"].includes(o.id)), relationships: [] });
    const merged = mergeFreshCatalog(qc.getQueryData<WorkspaceCatalog>(key), server);
    assert.deepEqual(ids(merged.objects), ["a3", "app", "b1", "f2", "fin", "p1", "ppl"]);
  });
});
