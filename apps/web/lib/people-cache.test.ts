import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { OwnershipListResponse, PeopleContact, Team } from "@minea/types";
import {
  PEOPLE_REFRESH_KEYS,
  applyBulkToOwnership,
  applySetRolesToOwnership,
  restoreOwnershipCache,
  seedCreatedContact,
  seedCreatedTeam,
  syncNavCountsFromLists,
  updateOwnershipCache,
} from "./people-cache.ts";

const person = (id: string, name: string): PeopleContact => ({
  id, name, workspace_id: "w", org_id: "o", created_at: "", updated_at: "", teams: [],
});

const ownership = (): OwnershipListResponse => ({
  items: [
    { object_id: "a1", name: "Adobe", type: "application", roles: { business_owner: { team_id: "t1", team_name: "Sales", contact_id: "c9", contact_name: "Christine" } }, owned: true },
    { object_id: "a2", name: "Book a visit", type: "capability", roles: {}, owned: false },
    { object_id: "a3", name: "CRM", type: "application", roles: { technical_owner: { contact_id: "p1", contact_name: "Pat" } }, owned: true },
  ],
  unowned_count: 1,
});
const names = { contacts: [{ id: "p1", name: "Pat" }, { id: "c9", name: "Christine" }], teams: [{ id: "t1", name: "Sales", lead_contact_id: null, lead_name: null }] };

test("created person is seeded into the list and detail cache, and the sidebar count goes up without a refetch", () => {
  const qc = new QueryClient();
  qc.setQueryData(["people-contacts", "acme", "main", ""], { items: [person("c9", "Christine"), person("h", "Zed")], total: 2 });
  qc.setQueryData(["model-nav-extras", "acme", "main"], { "people/contacts": 2, "people/teams": 1 });
  seedCreatedContact(qc, "acme", "main", person("n1", "Mia"));
  const list = qc.getQueryData<{ items: PeopleContact[]; total: number }>(["people-contacts", "acme", "main", ""]);
  assert.deepEqual(list?.items.map((c) => c.name), ["Christine", "Mia", "Zed"]);
  assert.equal(list?.total, 3);
  const detail = qc.getQueryData<{ name: string; assignments: unknown[] }>(["people-contact", "acme", "main", "n1"]);
  assert.equal(detail?.name, "Mia");
  assert.deepEqual(detail?.assignments, []);
  assert.equal(qc.getQueryState(["people-contact", "acme", "main", "n1"])?.fetchStatus, "idle");
  assert.equal((qc.getQueryData(["model-nav-extras", "acme", "main"]) as Record<string, number>)["people/contacts"], 3);
  // Seeding twice does not duplicate or double count.
  seedCreatedContact(qc, "acme", "main", person("n1", "Mia"));
  assert.equal(qc.getQueryData<{ items: PeopleContact[] }>(["people-contacts", "acme", "main", ""])?.items.length, 3);
});

test("people refresh no longer refetches the sidebar nav extras (7 GETs)", async () => {
  assert.ok(!(PEOPLE_REFRESH_KEYS as readonly string[]).includes("model-nav-extras"));
  const qc = new QueryClient();
  let navFetches = 0;
  qc.setQueryData(["model-nav-extras", "acme", "main"], { "people/contacts": 2 });
  const obs = new QueryObserver(qc, {
    queryKey: ["model-nav-extras", "acme", "main"],
    staleTime: Infinity,
    queryFn: async () => { navFetches += 1; return { "people/contacts": 2 }; },
  });
  const un = obs.subscribe(() => undefined);
  qc.setQueryData(["people-contacts", "acme", "main", ""], { items: [person("a", "A")], total: 1 });
  for (const key of PEOPLE_REFRESH_KEYS) await qc.invalidateQueries({ queryKey: [key] });
  syncNavCountsFromLists(qc);
  assert.equal(navFetches, 0);
  assert.equal((qc.getQueryData(["model-nav-extras", "acme", "main"]) as Record<string, number>)["people/contacts"], 1, "count follows the refreshed list");
  un();
});

test("bulk assign shows the person on the chosen records immediately; rollback restores the old list", () => {
  const qc = new QueryClient();
  const key = ["ownership", "acme", "main"];
  qc.setQueryData(key, ownership());
  const before = updateOwnershipCache(qc, (d) =>
    applyBulkToOwnership(d, { action: "assign", object_ids: ["a1", "a2"], role: "business_owner", owner: { type: "contact", id: "p1" } }, names),
  );
  const now = qc.getQueryData<OwnershipListResponse>(key)!;
  const a1 = now.items.find((i) => i.object_id === "a1")!;
  assert.equal(a1.roles.business_owner?.contact_name, "Pat");
  assert.equal(a1.roles.business_owner?.team_name, "Sales", "assigning a person keeps the record's team");
  const a2 = now.items.find((i) => i.object_id === "a2")!;
  assert.equal(a2.roles.business_owner?.contact_id, "p1");
  assert.equal(a2.owned, true);
  assert.equal(now.unowned_count, 0);
  // POST failed: roll back.
  restoreOwnershipCache(qc, before);
  assert.deepEqual(qc.getQueryData(key), ownership());
});

test("bulk remove clears the owner and recounts unowned records", () => {
  const out = applyBulkToOwnership(ownership(), { action: "remove", object_ids: ["a3"], owner: { type: "contact", id: "p1" } }, names);
  assert.deepEqual(out.items.find((i) => i.object_id === "a3")?.roles, {});
  assert.equal(out.unowned_count, 2);
});

test("setting roles on one record (Ownership card) updates the cached list", () => {
  const out = applySetRolesToOwnership(ownership(), "a2", { business_owner: { team_id: "t1", contact_id: null }, technical_owner: { contact_id: "p1" } }, names);
  const a2 = out.items.find((i) => i.object_id === "a2")!;
  assert.equal(a2.roles.business_owner?.team_name, "Sales");
  assert.equal(a2.roles.technical_owner?.contact_name, "Pat");
  assert.equal(out.unowned_count, 0);
});

const team = (id: string, name: string): Team => ({ id, name, workspace_id: "w", org_id: "o", role_count: 0, created_at: "", updated_at: "" });

test("team created from a picker is seeded into every cached team list for that workspace, sidebar count up, no refetch", () => {
  const qc = new QueryClient();
  qc.setQueryData(["teams", "acme", "main"], { items: [team("t1", "Finance"), team("t3", "Sales")], total: 2 });
  qc.setQueryData(["people-teams", "acme", "main"], { items: [team("t1", "Finance")], total: 1 });
  qc.setQueryData(["teams", "acme", "other"], { items: [team("x", "Elsewhere")], total: 1 });
  qc.setQueryData(["model-nav-extras", "acme", "main"], { "people/contacts": 4, "people/teams": 2 });
  seedCreatedTeam(qc, "acme", "main", team("n1", "Data Office"));
  assert.deepEqual(qc.getQueryData<{ items: Team[] }>(["teams", "acme", "main"])?.items.map((t) => t.name), ["Data Office", "Finance", "Sales"]);
  assert.equal(qc.getQueryData<{ total: number }>(["teams", "acme", "main"])?.total, 3);
  assert.deepEqual(qc.getQueryData<{ items: Team[] }>(["people-teams", "acme", "main"])?.items.map((t) => t.id), ["n1", "t1"]);
  assert.deepEqual(qc.getQueryData<{ items: Team[] }>(["teams", "acme", "other"])?.items.map((t) => t.id), ["x"], "other workspaces untouched");
  assert.equal((qc.getQueryData(["model-nav-extras", "acme", "main"]) as Record<string, number>)["people/teams"], 3);
  assert.equal(qc.getQueryState(["teams", "acme", "main"])?.fetchStatus, "idle");
  // Seeding twice does not duplicate or double count.
  seedCreatedTeam(qc, "acme", "main", team("n1", "Data Office"));
  assert.equal(qc.getQueryData<{ items: Team[] }>(["teams", "acme", "main"])?.items.length, 3);
  assert.equal((qc.getQueryData(["model-nav-extras", "acme", "main"]) as Record<string, number>)["people/teams"], 3);
});
