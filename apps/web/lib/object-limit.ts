/**
 * The plan's limit on apps & AI agents per workspace (stored as max_objects_per_workspace: 50 on
 * Free, none on Starter and up). Only applications and AI agents count; servers, platforms/tenants,
 * AI models, capabilities, data, locations, vendors and the rest are unlimited on every plan.
 *
 * The API refuses a create that would pass the cap with
 *   403 {"code":"limit_exceeded","limit":"max_objects_per_workspace","current","max","adding","remaining","plan"}
 * apiFetch turns that into an ObjectLimitError whose message is the friendly line below, so every
 * single-add form that shows err.message reads "Free includes up to 50 apps & AI agents…" instead of raw JSON,
 * and a toast with the right upgrade link pops up (see ObjectLimitNotice). The Add cards pre-check
 * with GET …/objects/limit and, when a list is over the limit, save nothing and show the shorten-the-list message instead.
 */
import type { BillingStatus } from "@minea/types";
import { PLAN_LABELS, PLAN_OBJECT_LIMITS, normalizePlan, objectCreateBlockedMessage } from "@/lib/plan-features";
import { starterBillingHref } from "@/lib/billing/plan-intent";
import { adminTabHref } from "@/lib/billing/admin-centre";
import { businessGetStartedHref } from "@/lib/billing/business-request";

export const OBJECT_LIMIT_KEY = "max_objects_per_workspace";
export const OBJECT_LIMIT_EVENT = "bubomap:object-limit";

/** The object types the limit counts (must match LIMITED_OBJECT_TYPES in the API). */
export const LIMITED_OBJECT_TYPES: ReadonlySet<string> = new Set(["application", "agent"]);

export function countedTypes(types: Iterable<string>): number {
  let n = 0;
  for (const type of types) if (LIMITED_OBJECT_TYPES.has(type)) n += 1;
  return n;
}

/** "1 app or AI agent" / "12 apps & AI agents". */
export function appsAgents(n: number): string {
  return n === 1 ? "1 app or AI agent" : `${n} apps & AI agents`;
}

export interface ObjectLimitDetail {
  code: "limit_exceeded";
  limit: typeof OBJECT_LIMIT_KEY;
  current: number;
  max: number;
  adding?: number;
  remaining?: number;
  plan?: string;
}

/** GET …/objects/limit: max and remaining are null when the plan has no limit on apps & AI agents. */
export interface ObjectRoom {
  limit: typeof OBJECT_LIMIT_KEY;
  current: number;
  max: number | null;
  remaining: number | null;
  plan: string;
}

/** The 403 body's detail, when it is the apps & AI agents limit. */
export function objectLimitDetail(detail: unknown): ObjectLimitDetail | null {
  if (!detail || typeof detail !== "object") return null;
  const d = detail as Record<string, unknown>;
  if (d.code !== "limit_exceeded" || d.limit !== OBJECT_LIMIT_KEY) return null;
  if (typeof d.current !== "number" || typeof d.max !== "number") return null;
  return d as unknown as ObjectLimitDetail;
}

export function objectLimitMessage(detail: Pick<ObjectLimitDetail, "max" | "plan">): string {
  return objectCreateBlockedMessage(detail.plan ?? "free", detail.max);
}

export class ObjectLimitError extends Error {
  readonly status = 403;
  constructor(readonly detail: ObjectLimitDetail, readonly path = "") {
    super(objectLimitMessage(detail));
    this.name = "ObjectLimitError";
  }
}

/** The item-limit detail behind an error: an ObjectLimitError, or a raw "403 {…} (path)" message. */
export function objectLimitFromError(err: unknown): ObjectLimitDetail | null {
  if (err instanceof ObjectLimitError) return err.detail;
  if (err && typeof err === "object" && "detail" in err) {
    const found = objectLimitDetail((err as { detail: unknown }).detail);
    if (found) return found;
  }
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const match = /^403\s+(\{[\s\S]*\})(?:\s+\([^)]*\))?$/.exec(message.trim());
  if (!match) return null;
  try {
    return objectLimitDetail(JSON.parse(match[1]));
  } catch {
    return null;
  }
}

/** Which upgrade offer this person gets. */
export type LimitOffer =
  | "upgrade" // owner/admin, checkout open: Upgrade to Starter
  | "checkout-closed" // owner/admin, checkout not open for this org yet: Business quote
  | "business" // NEXT_PUBLIC_BILLING_UI off: Business Get started
  | "ask-admin"; // member, viewer or unverified email: ask an owner or admin

export function limitOffer(status: Pick<BillingStatus, "can_manage_billing" | "paid_plans_available"> | null | undefined, billingUi: boolean): LimitOffer {
  if (!status?.can_manage_billing) return "ask-admin";
  if (!billingUi) return "business";
  return status.paid_plans_available === false ? "checkout-closed" : "upgrade";
}

export interface LimitLink {
  label: string;
  href: string;
}

/** The one primary link for an offer (none for ask-admin: they can't buy). */
export function limitLink(offer: LimitOffer, orgSlug: string): LimitLink | null {
  switch (offer) {
    case "upgrade":
      return { label: "Upgrade to Starter", href: starterBillingHref(orgSlug) };
    case "checkout-closed":
      return { label: "Business: get a quote", href: businessGetStartedHref({ org: orgSlug, from: "add_limit" }) };
    case "business":
      return { label: "Get started with Business", href: businessGetStartedHref({ org: orgSlug, from: "add_limit" }) };
    case "ask-admin":
      return null;
  }
}

/** What the Add cards show: room on the plan for this Add. */
export interface LimitState {
  plan: string;
  label: string;
  max: number;
  used: number;
  adding: number;
  room: number;
  /** More is being added than fits: save nothing and ask the person to shorten the list. */
  over: boolean;
  offer: LimitOffer;
  orgSlug: string;
}

/**
 * Room for this Add. Uses the server's count and cap (org overrides included) when known, else the
 * plan default and the catalogue count, so the pre-check works before GET …/objects/limit answers.
 * null when the plan has no limit on apps & AI agents.
 */
export function limitState(input: {
  plan: string | null | undefined;
  room?: ObjectRoom | null;
  catalogCount: number;
  adding: number;
  offer: LimitOffer;
  orgSlug: string;
}): LimitState | null {
  const plan = normalizePlan(input.room?.plan ?? input.plan);
  const max = input.room ? input.room.max : PLAN_OBJECT_LIMITS[plan];
  if (max == null) return null;
  // The room query can lag a save made here; the catalogue already has the new items.
  const used = input.room ? Math.max(input.room.current, input.catalogCount) : input.catalogCount;
  const room = Math.max(0, max - used);
  const over = input.adding > room;
  return {
    plan,
    label: PLAN_LABELS[plan] ?? "Free",
    max,
    used,
    adding: input.adding,
    room,
    over,
    offer: input.offer,
    orgSlug: input.orgSlug,
  };
}

/** A 403 from the server wins over the pre-check (another tab may have added items meanwhile). */
export function roomFromDetail(detail: ObjectLimitDetail): ObjectRoom {
  return {
    limit: OBJECT_LIMIT_KEY,
    current: detail.current,
    max: detail.max,
    remaining: detail.remaining ?? Math.max(0, detail.max - detail.current),
    plan: detail.plan ?? "free",
  };
}


export function roomHintText(limit: LimitState): string {
  return limit.room === 0 ? `${limit.label} is full (${limit.used} of ${limit.max})` : `${limit.room} left on ${limit.label}`;
}

/**
 * The message when a list is over the limit. Nothing has been saved; the person shortens the list
 * (the cards stay as they are) and presses `action` again. `link` is the one small upgrade link.
 */
export function overLimitCopy(limit: LimitState, action: "Next" | "Add"): { title: string; body: string; link: LimitLink | null; after: string; note: string } {
  const free = limit.plan === "free";
  const rule = free ? `${limit.label} includes up to ${limit.max} apps & AI agents in a workspace.` : `This workspace's limit is ${limit.max} apps & AI agents.`;
  const have = limit.used > 0 ? ` You have ${limit.used}, so ${limit.room === 0 ? "no more fit" : `${limit.room} more fit`}.` : "";
  const list = limit.used > 0 ? ` Your list adds ${limit.adding}.` : ` Your list has ${limit.adding}.`;
  const remove = limit.adding - limit.room;
  const body = limit.room === 0
    ? `Nothing has been saved. Remove the new apps from the list above, then press ${action}.`
    : `Nothing has been saved. Shorten the list above to ${limit.room} or fewer (remove ${remove}), then press ${action}.`;
  const link = limitLink(limit.offer, limit.orgSlug);
  const after = limit.offer === "upgrade" ? " for no limit." : "";
  const note = limit.offer === "ask-admin" ? "Only an owner or admin can change the plan, in Settings → Plan & billing." : "";
  return { title: `${rule}${have}${list}`, body, link, after, note };
}

/**
 * New applications the cards would still save: all of them, or none while the list is over the limit
 * (nothing is saved then). The setup pill adds this to the saved apps.
 */
export function pendingAppCount(freshTypes: string[], limit: Pick<LimitState, "over"> | null): number {
  if (limit?.over) return 0;
  return freshTypes.filter((type) => type === "application").length;
}

/** Tell the app an item-limit 403 happened (ObjectLimitNotice shows the toast). */
export function announceObjectLimit(detail: ObjectLimitDetail): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(new CustomEvent(OBJECT_LIMIT_EVENT, { detail }));
}

/** The single-add toast: what happened, and the next step this person can take. */
export function objectLimitToastCopy(detail: ObjectLimitDetail, offer: LimitOffer): { title: string; description: string } {
  const plan = normalizePlan(detail.plan ?? "free");
  const label = plan === "free" ? "Free" : "This workspace";
  const title = detail.current > detail.max
    ? `This workspace is over the ${plan === "free" ? "Free " : ""}limit of ${detail.max} apps & AI agents`
    : `${label} is full: ${detail.current} of ${detail.max} apps & AI agents`;
  const what = plan === "free"
    ? `Free includes up to ${detail.max} apps & AI agents in a workspace; everything else is unlimited.`
    : `This workspace's limit is ${detail.max} apps & AI agents.`;
  const next = {
    upgrade: plan === "free" ? "Starter has no limit." : "Change the plan in Settings → Plan & billing.",
    "checkout-closed": "Card checkout for Starter isn't open yet; Business has no limit.",
    business: "Business has no limit.",
    "ask-admin": "Ask an owner or admin to upgrade the plan.",
  }[offer];
  return { title, description: `${what} ${next}` };
}
