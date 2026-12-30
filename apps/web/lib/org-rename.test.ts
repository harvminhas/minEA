import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { orgsApi } from "./api-client.ts";
import { clearOrgNameCache, loadOrgName } from "./marketing-org-label.ts";
import { canManageOrg } from "./permissions.ts";

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("org update sends only the name to the existing slug", async (t) => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const updated = { id: "org-1", name: "New Name", slug: "acme", plan: "free", role: "admin", created_at: "" };
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(updated), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  const body = { name: "New Name", slug: "ignored" };
  const result = await orgsApi.update("acme", body, "test-token");
  assert.deepEqual(result, updated);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /\/orgs\/acme$/);
  assert.equal(calls[0]!.init?.method, "PATCH");
  assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), { name: "New Name" });
});

test("clearing the org name cache reads the renamed org", async (t) => {
  let name = "Original";
  t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify([{ slug: "acme", name }]), { status: 200, headers: { "Content-Type": "application/json" } })
  );
  const token = async () => "test-token";
  clearOrgNameCache();
  assert.equal(await loadOrgName(token), "Original");
  name = "New Name";
  assert.equal(await loadOrgName(token), "Original");
  clearOrgNameCache();
  assert.equal(await loadOrgName(token), "New Name");
  clearOrgNameCache();
});

test("org settings rename is for owners and admins and refreshes org data", () => {
  for (const role of ["owner", "admin"] as const) assert.equal(canManageOrg({ orgRole: role }), true);
  for (const role of ["member", "viewer"] as const) assert.equal(canManageOrg({ orgRole: role }), false);
  const page = src("../app/orgs/[orgSlug]/settings/page.tsx");
  assert.match(page, /show\("general"\) && <OrgNameSection/);
  const section = src("../components/org/OrgNameSection.tsx");
  assert.match(section, /if \(!canManage \|\| !canManageOrg\(\{ orgRole: org\.role \}\)\) return null;/);
  assert.match(section, /orgsApi\.update\(orgSlug, \{ name \}/);
  assert.match(section, /invalidateQueries\(\{ queryKey: \["org", orgSlug\] \}\)/);
  assert.match(section, /invalidateQueries\(\{ queryKey: \["orgs"\] \}\)/);
});
