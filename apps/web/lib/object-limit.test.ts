import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  appsAgents,
  countedTypes,
  LIMITED_OBJECT_TYPES,
  limitLink,
  limitOffer,
  limitState,
  ObjectLimitError,
  objectLimitDetail,
  objectLimitFromError,
  objectLimitToastCopy,
  overLimitCopy,
  pendingAppCount,
  roomFromDetail,
  roomHintText,
  type ObjectLimitDetail,
} from "./object-limit.ts";

const saved = process.env.NEXT_PUBLIC_BILLING_UI;
afterEach(() => {
  if (saved === undefined) delete process.env.NEXT_PUBLIC_BILLING_UI;
  else process.env.NEXT_PUBLIC_BILLING_UI = saved;
});

const refused: ObjectLimitDetail = { code: "limit_exceeded", limit: "max_objects_per_workspace", current: 0, max: 50, adding: 120, remaining: 50, plan: "free" };

test("the 403 detail is recognised from the body, the error, and a raw message", () => {
  assert.deepEqual(objectLimitDetail(refused), refused);
  assert.equal(objectLimitDetail({ code: "limit_exceeded", limit: "max_workspaces", current: 1, max: 1 }), null);
  assert.equal(objectLimitDetail("nope"), null);
  assert.deepEqual(objectLimitFromError(new ObjectLimitError(refused, "/x")), refused);
  assert.deepEqual(objectLimitFromError(new Error(`403 ${JSON.stringify(refused)} (/orgs/a/workspaces/b/objects/batch)`)), refused);
  assert.equal(objectLimitFromError(new Error("403 Not a member (/orgs/a)")), null);
  assert.equal(objectLimitFromError(new Error("500 boom")), null);
});

test("the error message is friendly, never raw JSON", () => {
  process.env.NEXT_PUBLIC_BILLING_UI = "1";
  const err = new ObjectLimitError({ ...refused, current: 50, adding: 1, remaining: 0 });
  assert.equal(err.status, 403);
  assert.doesNotMatch(err.message, /limit_exceeded|\{/);
  assert.match(err.message, /^Free includes up to 50 apps & AI agents in a workspace \(everything else is unlimited\)\. Upgrade in Settings → Plan & billing to add more\.$/);
});

test("offer: owner/admin with checkout open, checkout closed, flag off, member or unverified", () => {
  assert.equal(limitOffer({ can_manage_billing: true, paid_plans_available: true }, true), "upgrade");
  assert.equal(limitOffer({ can_manage_billing: true }, true), "upgrade");
  assert.equal(limitOffer({ can_manage_billing: true, paid_plans_available: false }, true), "checkout-closed");
  assert.equal(limitOffer({ can_manage_billing: true, paid_plans_available: true }, false), "business");
  assert.equal(limitOffer({ can_manage_billing: false, paid_plans_available: true }, true), "ask-admin");
  assert.equal(limitOffer(undefined, true), "ask-admin");
  assert.deepEqual(limitLink("upgrade", "acme"), { label: "Upgrade to Starter", href: "/orgs/acme/settings?tab=billing&start=starter" });
  assert.match(limitLink("checkout-closed", "acme")!.href, /^\/business\/get-started\?org=acme&from=add_limit$/);
  assert.match(limitLink("business", "acme")!.label, /Business/);
  assert.equal(limitLink("ask-admin", "acme"), null);
});

test("room: 120 pasted on an empty Free workspace fit 50; the server's override wins over the plan default", () => {
  const limit = limitState({ plan: "free", catalogCount: 0, adding: 120, offer: "upgrade", orgSlug: "acme" })!;
  assert.equal(limit.max, 50);
  assert.equal(limit.room, 50);
  assert.equal(limit.over, true);
  assert.equal(roomHintText(limit), "50 left on Free");
  const custom = limitState({ plan: "free", room: { limit: "max_objects_per_workspace", current: 12, max: 30, remaining: 18, plan: "free" }, catalogCount: 10, adding: 5, offer: "upgrade", orgSlug: "acme" })!;
  assert.equal(custom.max, 30);
  assert.equal(custom.room, 18);
  assert.equal(custom.over, false);
  assert.equal(limitState({ plan: "starter", catalogCount: 0, adding: 500, offer: "upgrade", orgSlug: "acme" }), null);
  assert.equal(limitState({ plan: "free", room: { limit: "max_objects_per_workspace", current: 3, max: null, remaining: null, plan: "starter" }, catalogCount: 0, adding: 500, offer: "upgrade", orgSlug: "acme" }), null);
});

test("room: the catalogue count covers a room query that lags a save", () => {
  const limit = limitState({ plan: "free", room: { limit: "max_objects_per_workspace", current: 0, max: 50, remaining: 50, plan: "free" }, catalogCount: 50, adding: 1, offer: "upgrade", orgSlug: "a" })!;
  assert.equal(limit.room, 0);
  assert.equal(limit.over, true);
  assert.equal(roomHintText(limit), "Free is full (50 of 50)");
});

test("50 stored: the 51st is over; a workspace already over has no room", () => {
  const full = limitState({ plan: "free", catalogCount: 50, adding: 1, offer: "upgrade", orgSlug: "a" })!;
  assert.equal(full.over, true);
  const over = limitState({ plan: "free", catalogCount: 60, adding: 3, offer: "ask-admin", orgSlug: "a" })!;
  assert.equal(over.room, 0);
  assert.match(overLimitCopy(over, "Next").title, /^Free includes up to 50 apps & AI agents in a workspace\. You have 60, so no more fit\./);
});

test("only apps & AI agents count: a card's new tenant or server is free", () => {
  assert.equal(countedTypes(["application", "cloud_service", "model", "agent", "ai_model", "data_object", "location"]), 2);
  assert.ok(LIMITED_OBJECT_TYPES.has("agent") && !LIMITED_OBJECT_TYPES.has("cloud_service"));
  assert.equal(appsAgents(1), "1 app or AI agent");
  assert.equal(appsAgents(12), "12 apps & AI agents");
});

test("over the limit: the message says what happened, that nothing was saved, and how many to remove", () => {
  const empty = overLimitCopy(limitState({ plan: "free", catalogCount: 0, adding: 120, offer: "upgrade", orgSlug: "acme" })!, "Next");
  assert.equal(empty.title, "Free includes up to 50 apps & AI agents in a workspace. Your list has 120.");
  assert.equal(empty.body, "Nothing has been saved. Shorten the list above to 50 or fewer (remove 70), then press Next.");
  assert.deepEqual(empty.link, { label: "Upgrade to Starter", href: "/orgs/acme/settings?tab=billing&start=starter" });
  assert.equal(empty.after, " for no limit.");
  assert.equal(empty.note, "");
  // Model > Applications > Add and Ask end with Add.
  assert.match(overLimitCopy(limitState({ plan: "free", catalogCount: 0, adding: 120, offer: "upgrade", orgSlug: "acme" })!, "Add").body, /then press Add\.$/);
  // A workspace that already has apps says how many more fit.
  const some = overLimitCopy(limitState({ plan: "free", catalogCount: 20, adding: 40, offer: "upgrade", orgSlug: "acme" })!, "Add");
  assert.equal(some.title, "Free includes up to 50 apps & AI agents in a workspace. You have 20, so 30 more fit. Your list adds 40.");
  assert.equal(some.body, "Nothing has been saved. Shorten the list above to 30 or fewer (remove 10), then press Add.");
  // Full: there is no "fewer" to aim for.
  const full = overLimitCopy(limitState({ plan: "free", catalogCount: 50, adding: 3, offer: "upgrade", orgSlug: "acme" })!, "Next");
  assert.equal(full.body, "Nothing has been saved. Remove the new apps from the list above, then press Next.");
  // People who can't buy get no link, and are told who can.
  const member = overLimitCopy(limitState({ plan: "free", catalogCount: 0, adding: 60, offer: "ask-admin", orgSlug: "acme" })!, "Next");
  assert.equal(member.link, null);
  assert.match(member.note, /^Only an owner or admin can change the plan/);
  assert.match(overLimitCopy(limitState({ plan: "free", catalogCount: 0, adding: 60, offer: "checkout-closed", orgSlug: "acme" })!, "Next").link!.label, /Business/);
  // No jargon, no \"first N\" offer.
  for (const offer of ["upgrade", "checkout-closed", "business", "ask-admin"] as const) {
    const copy = overLimitCopy(limitState({ plan: "free", catalogCount: 0, adding: 60, offer, orgSlug: "a" })!, "Next");
    assert.doesNotMatch(Object.values({ ...copy, link: copy.link?.label ?? "" }).join(" "), /first \d+|for now|limit_exceeded|\{|batch|payload/i);
  }
});

test("toast copy per offer; a 403 fills the same state as the pre-check", () => {
  const detail = { ...refused, current: 50, adding: 1, remaining: 0 };
  assert.deepEqual(objectLimitToastCopy(detail, "upgrade"), {
    title: "Free is full: 50 of 50 apps & AI agents",
    description: "Free includes up to 50 apps & AI agents in a workspace; everything else is unlimited. Starter has no limit.",
  });
  assert.match(objectLimitToastCopy(detail, "ask-admin").description, /Ask an owner or admin/);
  assert.match(objectLimitToastCopy({ ...detail, current: 60 }, "upgrade").title, /over the Free limit of 50/);
  for (const offer of ["upgrade", "checkout-closed", "business", "ask-admin"] as const) {
    assert.doesNotMatch(Object.values(objectLimitToastCopy(detail, offer)).join(" "), /contact (us|sales)|\{|limit_exceeded/i);
  }
  const room = roomFromDetail(refused);
  assert.deepEqual(room, { limit: "max_objects_per_workspace", current: 0, max: 50, remaining: 50, plan: "free" });
  assert.equal(limitState({ plan: "free", room, catalogCount: 0, adding: 120, offer: "upgrade", orgSlug: "a" })!.room, 50);
});

test("setup pill counts only the new apps the cards will save: none while the list is over the limit", () => {
  const types = ["application", "application", "cloud_service", "application"];
  assert.equal(pendingAppCount(types, null), 3);
  assert.equal(pendingAppCount(types, { over: false }), 3);
  // Over the limit nothing is saved (no "first N"), so the pill doesn't count the list.
  assert.equal(pendingAppCount(types, { over: true }), 0);
});
