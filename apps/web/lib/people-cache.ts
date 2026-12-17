import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type {
  ObjectOwnership,
  OwnershipBulkRequest,
  OwnershipListResponse,
  OwnershipRole,
  PeopleContact,
  PeopleContactDetail,
  PeopleContactListResponse,
  RoleOwner,
  Team,
} from "@minea/types";

type Named = { contacts: Pick<PeopleContact, "id" | "name">[]; teams: Pick<Team, "id" | "name" | "lead_contact_id" | "lead_name">[] };

const ROLE_ORDER: OwnershipRole[] = ["business_owner", "technical_owner", "support_team"];

/**
 * Set the sidebar People / Teams counts from the cached lists (after they refetch), so the sidebar stays
 * right without refetching model-nav-extras (7 GETs).
 */
export function syncNavCountsFromLists(qc: QueryClient) {
  const total = (prefix: string, unfilteredOnly: boolean) => {
    let best: number | undefined;
    for (const [key, data] of qc.getQueriesData<{ items?: unknown[]; total?: number } | undefined>({ queryKey: [prefix] })) {
      if (!data) continue;
      if (unfilteredOnly && key[3] !== undefined && key[3] !== "") continue;
      const n = data.total ?? data.items?.length;
      if (typeof n === "number") best = best === undefined ? n : Math.max(best, n);
    }
    return best;
  };
  const contacts = total("people-contacts", true);
  const teams = total("teams", false) ?? total("people-teams", false);
  qc.setQueriesData<Record<string, number> | undefined>({ queryKey: ["model-nav-extras"] }, (old) => {
    if (!old) return old;
    const next = { ...old };
    if (contacts !== undefined && typeof next["people/contacts"] === "number") next["people/contacts"] = contacts;
    if (teams !== undefined && typeof next["people/teams"] === "number") next["people/teams"] = teams;
    return next;
  });
}

/** Lists and panels that show people, teams or owners. The sidebar counts (model-nav-extras) are updated locally instead. */
export const PEOPLE_REFRESH_KEYS = ["people-contacts", "people-contact", "people-teams", "people-team", "teams", "ownership"] as const;

type ContactList = PeopleContactListResponse | undefined;

function byName(a: { name: string }, b: { name: string }) {
  return a.name.localeCompare(b.name);
}

/** Put a newly created person into every cached contacts list (sorted by name, like the API). */
export function addContactToLists(qc: QueryClient, contact: PeopleContact) {
  let added = false;
  for (const [key, data] of qc.getQueriesData<ContactList>({ queryKey: ["people-contacts"] })) {
    if (!data?.items) continue;
    // A list filtered to one team only shows that team's people.
    const teamFilter = key[3];
    if (typeof teamFilter === "string" && teamFilter && teamFilter !== "vendors" && contact.team_id !== teamFilter) continue;
    if (data.items.some((c) => c.id === contact.id)) continue;
    added = true;
    qc.setQueryData<ContactList>(key, {
      ...data,
      items: [...data.items, contact].sort(byName),
      total: (data.total ?? data.items.length) + 1,
    });
  }
  return added;
}

/** Put a newly created person into the cached lists and its detail cache, so the panel opens without a "Loading…" fetch. */
export function seedCreatedContact(qc: QueryClient, org: string, ws: string, contact: PeopleContact) {
  const key: QueryKey = ["people-contact", org, ws, contact.id];
  if (qc.getQueryData(key) === undefined) qc.setQueryData<PeopleContactDetail>(key, { ...contact, assignments: [] });
  if (addContactToLists(qc, contact)) bumpNavCount(qc, "people/contacts", 1);
}

type TeamList = { items: Team[]; total?: number } | undefined;

/** Put a newly created team into every cached team list for this workspace (sorted by name, like the API). */
export function addTeamToLists(qc: QueryClient, org: string, ws: string, team: Team) {
  let added = false;
  for (const prefix of ["teams", "people-teams"]) {
    for (const [key, data] of qc.getQueriesData<TeamList>({ queryKey: [prefix, org, ws] })) {
      if (!data?.items) continue;
      if (data.items.some((t) => t.id === team.id)) continue;
      added = true;
      qc.setQueryData<TeamList>(key, {
        ...data,
        items: [...data.items, team].sort(byName),
        total: (data.total ?? data.items.length) + 1,
      });
    }
  }
  return added;
}

/** A team made from a picker: show it everywhere straight away and bump the sidebar count, without refetching. */
export function seedCreatedTeam(qc: QueryClient, org: string, ws: string, team: Team) {
  if (addTeamToLists(qc, org, ws, team)) bumpNavCount(qc, "people/teams", 1);
}

/** Change a sidebar count in the cached nav extras without refetching them (7 GETs). */
export function bumpNavCount(qc: QueryClient, field: "people/contacts" | "people/teams", delta: number) {
  qc.setQueriesData<Record<string, number> | undefined>({ queryKey: ["model-nav-extras"] }, (old) =>
    old && typeof old[field] === "number" ? { ...old, [field]: Math.max(0, old[field] + delta) } : old,
  );
}

function holderFor(owner: OwnershipBulkRequest["owner"], names: Named, previous?: RoleOwner): RoleOwner {
  if (owner.type === "team") {
    const team = names.teams.find((t) => t.id === owner.id);
    const lead = team?.lead_contact_id ? names.contacts.find((c) => c.id === team.lead_contact_id) : undefined;
    const leadName = lead?.name ?? team?.lead_name?.trim() ?? null;
    return {
      team_id: owner.id,
      team_name: team?.name ?? previous?.team_name ?? null,
      contact_id: lead ? lead.id : null,
      contact_name: leadName,
      ...(leadName ? { contact_is_lead: true } : {}),
    };
  }
  const contact = names.contacts.find((c) => c.id === owner.id);
  return { ...(previous ?? {}), contact_id: owner.id, contact_name: contact?.name ?? previous?.contact_name ?? null, contact_is_lead: false };
}

function isOwned(item: ObjectOwnership) {
  if (ROLE_ORDER.some((r) => {
    const h = item.roles[r];
    return Boolean(h && (h.team_id || h.contact_id || h.team_name || h.contact_name));
  })) return true;
  return Boolean(item.legacy_owner);
}

/** Mirror of the API's bulk assign / move / remove, applied to the cached ownership list. */
export function applyBulkToOwnership(
  data: OwnershipListResponse,
  body: OwnershipBulkRequest,
  names: Named,
): OwnershipListResponse {
  const ids = new Set(body.object_ids);
  const key = body.owner.type === "team" ? "team_id" : "contact_id";
  const items = data.items.map((item) => {
    if (!ids.has(item.object_id)) return item;
    const roles: ObjectOwnership["roles"] = {};
    for (const r of ROLE_ORDER) if (item.roles[r]) roles[r] = { ...item.roles[r] };
    if (body.action === "assign") {
      if (!body.role) return item;
      const prev = roles[body.role];
      if (body.owner.type === "team") {
        roles[body.role] = holderFor(body.owner, names, prev);
      } else {
        const next = holderFor(body.owner, names, prev);
        roles[body.role] = { ...next, team_id: prev?.team_id ?? null, team_name: prev?.team_name ?? null };
      }
    } else {
      for (const r of ROLE_ORDER) {
        if (body.role && r !== body.role) continue;
        const h = roles[r];
        if (!h || h[key] !== body.owner.id) continue;
        if (body.action === "move" && body.target) {
          if (body.target.type === "team") roles[r] = holderFor(body.target, names, h);
          else roles[r] = { ...holderFor(body.target, names, h), team_id: h.team_id ?? null, team_name: h.team_name ?? null };
        } else if (body.owner.type === "team") {
          delete roles[r];
        } else {
          const rest = { ...h, contact_id: null, contact_name: null, contact_is_lead: false };
          if (rest.team_id) roles[r] = rest;
          else delete roles[r];
        }
      }
    }
    const next: ObjectOwnership = { ...item, roles };
    next.owned = isOwned(next) || (item.owned && Boolean(item.legacy_owner));
    return next;
  });
  return { ...data, items, unowned_count: items.filter((i) => !i.owned).length };
}

/** Mirror of the API's "set all roles on one record" for the cached ownership list. */
export function applySetRolesToOwnership(
  data: OwnershipListResponse,
  objectId: string,
  roles: Partial<Record<OwnershipRole, { team_id?: string | null; contact_id?: string | null } | null>>,
  names: Named,
): OwnershipListResponse {
  const items = data.items.map((item) => {
    if (item.object_id !== objectId) return item;
    const next: ObjectOwnership["roles"] = {};
    for (const r of ROLE_ORDER) {
      const v = roles[r];
      if (!v || (!v.team_id && !v.contact_id)) continue;
      const team = v.team_id ? names.teams.find((t) => t.id === v.team_id) : undefined;
      const contact = v.contact_id ? names.contacts.find((c) => c.id === v.contact_id) : undefined;
      const h: RoleOwner = { team_id: v.team_id ?? null, team_name: team?.name ?? null, contact_id: v.contact_id ?? null, contact_name: contact?.name ?? null };
      if (!v.contact_id && team) {
        const lead = team.lead_contact_id ? names.contacts.find((c) => c.id === team.lead_contact_id) : undefined;
        const leadName = lead?.name ?? team.lead_name?.trim() ?? null;
        if (leadName) {
          h.contact_id = lead?.id ?? null;
          h.contact_name = leadName;
          h.contact_is_lead = true;
        }
      }
      next[r] = h;
    }
    const out: ObjectOwnership = { ...item, roles: next, legacy_owner: null };
    out.owned = isOwned(out);
    return out;
  });
  return { ...data, items, unowned_count: items.filter((i) => !i.owned).length };
}

export type OwnershipSnapshot = [QueryKey, OwnershipListResponse | undefined][];

/** Apply a change to every cached ownership list and return what was there, for rollback. */
export function updateOwnershipCache(
  qc: QueryClient,
  change: (data: OwnershipListResponse) => OwnershipListResponse,
): OwnershipSnapshot {
  const before = qc.getQueriesData<OwnershipListResponse>({ queryKey: ["ownership"] });
  for (const [key, data] of before) {
    if (data?.items) qc.setQueryData<OwnershipListResponse>(key, change(data));
  }
  return before;
}

export function restoreOwnershipCache(qc: QueryClient, snapshot: OwnershipSnapshot) {
  for (const [key, data] of snapshot) qc.setQueryData(key, data);
}

/** Names for optimistic owner labels, from the cached people and team lists. */
export function cachedNames(qc: QueryClient): Named {
  const contacts = new Map<string, PeopleContact>();
  for (const [, data] of qc.getQueriesData<ContactList>({ queryKey: ["people-contacts"] })) {
    for (const c of data?.items ?? []) contacts.set(c.id, c);
  }
  const teams = new Map<string, Team>();
  for (const prefix of ["teams", "people-teams"]) {
    for (const [, data] of qc.getQueriesData<{ items: Team[] } | undefined>({ queryKey: [prefix] })) {
      for (const t of data?.items ?? []) teams.set(t.id, t);
    }
  }
  return { contacts: [...contacts.values()], teams: [...teams.values()] };
}

/** Owner fields shown from the catalog can lag; mark it stale without refetching it now. */
export function markCatalogStale(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ["model-catalog"], refetchType: "none" });
}
