"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { PeopleContact } from "@minea/types";
import { peopleApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import type { PersonChoice } from "@/components/people/PersonPicker";
import { PEOPLE_REFRESH_KEYS, seedCreatedContact, syncNavCountsFromLists } from "@/lib/people-cache";

/** Lists and panels that show people, teams or owners; refresh them all after a change.
 * The sidebar counts (model-nav-extras) are not refetched here: creates update them locally, and they
 * refresh on their own after 5 minutes. */
export function useRefreshPeople() {
  const qc = useQueryClient();
  return () => {
    void Promise.all(PEOPLE_REFRESH_KEYS.map((key) => qc.invalidateQueries({ queryKey: [key] }))).then(() =>
      syncNavCountsFromLists(qc),
    );
  };
}

/** Resolve a picker choice to a person id, creating the new person first when asked. */
export function useResolvePerson() {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const qc = useQueryClient();
  return async (choice: PersonChoice, extra: { team_id?: string } = {}): Promise<string | null> => {
    if (!("create" in choice)) return choice.contactId;
    const made: PeopleContact = await peopleApi.createContact(
      orgSlug!,
      workspaceSlug!,
      { name: choice.create.name, email: choice.create.email, title: choice.create.title, ...extra },
      (await getToken())!,
    );
    // Show the new person straight away; mark the people lists stale without refetching them now,
    // so the follow-up assign call is not queued behind a batch of refetches.
    seedCreatedContact(qc, orgSlug!, workspaceSlug!, made);
    for (const key of PEOPLE_REFRESH_KEYS) {
      void qc.invalidateQueries({ queryKey: [key], refetchType: "none" });
    }
    return made.id;
  };
}
