"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { EntityAccountability, MinEAObject, PeopleContact, Team } from "@minea/types";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { peopleApi } from "@/lib/api-client";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { accountabilityEntityKindOf } from "@/lib/people-utils";
import { isOwnerAccountability, ownerLineLabel, resolveEntityOwners, type EntityOwnerRef } from "@/lib/entity-owner";
import { PersonPicker, type PersonChoice } from "@/components/people/PersonPicker";
import { useResolvePerson } from "@/components/people/usePeople";
import { cn } from "@/lib/utils";

async function addOwnerAccountability(
  orgSlug: string,
  workspaceSlug: string,
  token: string,
  entityKind: string,
  entityId: string,
  subject: { type: "contact" | "team"; id: string }
) {
  const body = { entity_kind: entityKind, entity_id: entityId, link_kind: "owns" as const };
  if (subject.type === "contact") {
    await peopleApi.addContactAccountability(orgSlug, workspaceSlug, subject.id, body, token);
  } else {
    await peopleApi.addTeamAccountability(orgSlug, workspaceSlug, subject.id, body, token);
  }
}

export function EntityOwnerLine({
  objectId,
  objectType,
  object,
  canEdit = false,
  openEditor = false,
  className,
}: {
  objectId: string;
  objectType: string;
  object?: Pick<
    MinEAObject,
    "owner" | "owner_team_id" | "owner_team_name" | "point_of_contact_id" | "point_of_contact_name"
  > | null;
  canEdit?: boolean;
  openEditor?: boolean;
  className?: string;
}) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled(orgSlug, workspaceSlug, objectId);
  const entityKind = accountabilityEntityKindOf(objectType) ?? objectType;
  const resolvePerson = useResolvePerson();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (openEditor) setOpen(true);
  }, [openEditor]);

  const accQuery = useQuery({
    queryKey: ["entity-accountabilities", orgSlug, workspaceSlug, entityKind, objectId],
    enabled,
    queryFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) return { items: [] as EntityAccountability[] };
      return peopleApi.listEntityAccountabilities(orgSlug, workspaceSlug, entityKind, objectId, token);
    },
  });
  const roleQuery = useQuery({
    queryKey: ["entity-accountabilities", orgSlug, workspaceSlug, "object", objectId],
    enabled,
    queryFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) return { items: [] as EntityAccountability[] };
      return peopleApi.listEntityAccountabilities(orgSlug, workspaceSlug, "object", objectId, token);
    },
  });
  const peopleQuery = useQuery({
    queryKey: ["people-contacts", orgSlug, workspaceSlug],
    enabled: enabled && open,
    queryFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) return { items: [] };
      return peopleApi.listContacts(orgSlug, workspaceSlug, token);
    },
  });
  const teamsQuery = useQuery({
    queryKey: ["people-teams", orgSlug, workspaceSlug],
    enabled: enabled && open,
    queryFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) return { items: [] };
      return peopleApi.listTeams(orgSlug, workspaceSlug, token);
    },
  });

  const resolved = resolveEntityOwners({
    accountabilities: accQuery.data?.items,
    roleAccountabilities: roleQuery.data?.items,
    object,
  });
  const label = ownerLineLabel(resolved.owners);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["entity-accountabilities"] });
    void queryClient.invalidateQueries({ queryKey: ["capability-mapping-lists"] });
  };

  type AccList = { items: EntityAccountability[] };
  const accKeys = [
    ["entity-accountabilities", orgSlug, workspaceSlug, entityKind, objectId],
    ["entity-accountabilities", orgSlug, workspaceSlug, "object", objectId],
  ];

  const run = async (work: (token: string) => Promise<void>, optimistic?: (items: EntityAccountability[]) => EntityAccountability[]) => {
    if (!orgSlug || !workspaceSlug) return;
    setError("");
    setBusy(true);
    // Show the new owner straight away; put the old one back if the save fails.
    const before = accKeys.map((key) => [key, queryClient.getQueryData<AccList>(key)] as const);
    if (optimistic) {
      await queryClient.cancelQueries({ queryKey: ["entity-accountabilities"] });
      for (const [key, data] of before) {
        if (data?.items) queryClient.setQueryData<AccList>(key, { ...data, items: optimistic(data.items) });
      }
      // With no owner rows yet the line falls back to the record's owner fields; show the pick there too.
      if (!before[0][1]?.items?.some((item) => isOwnerAccountability(item))) {
        queryClient.setQueryData<AccList>(accKeys[0], { items: optimistic(before[0][1]?.items ?? []) });
      }
    }
    try {
      const token = await getToken();
      if (!token) throw new Error("Sign in to make changes.");
      await work(token);
      refresh();
    } catch (caught) {
      if (optimistic) for (const [key, data] of before) queryClient.setQueryData(key, data);
      setError(caught instanceof Error ? caught.message : "Could not update the owner.");
    } finally {
      setBusy(false);
    }
  };

  const subjectName = (subject: { type: "contact" | "team"; id: string }) => {
    if (subject.type === "contact") {
      for (const [, data] of queryClient.getQueriesData<{ items: PeopleContact[] } | undefined>({ queryKey: ["people-contacts"] })) {
        const hit = data?.items?.find((c) => c.id === subject.id);
        if (hit) return hit.name;
      }
      return peopleQuery.data?.items.find((c) => c.id === subject.id)?.name ?? "Owner";
    }
    for (const prefix of ["people-teams", "teams"]) {
      for (const [, data] of queryClient.getQueriesData<{ items: Team[] } | undefined>({ queryKey: [prefix] })) {
        const hit = data?.items?.find((t) => t.id === subject.id);
        if (hit) return hit.name;
      }
    }
    return "Owner team";
  };

  const replaceWith = async (subject: { type: "contact" | "team"; id: string }) => {
    const isSubject = (item: EntityAccountability) => item.subject_id === subject.id && item.subject_type === subject.type;
    const optimistic = (items: EntityAccountability[]) => {
      const kept = items.filter((item) => !isOwnerAccountability(item) || isSubject(item));
      if (kept.some((item) => isOwnerAccountability(item) && isSubject(item))) return kept;
      return [
        ...kept,
        { id: `pending-${subject.type}-${subject.id}`, subject_type: subject.type, subject_id: subject.id, subject_name: subjectName(subject), link_kind: "owns" },
      ];
    };
    await run(async (token) => {
      const existing = (accQuery.data?.items ?? []).filter(
        (item) => item.link_kind === "owns" || item.link_kind === "manages" || item.link_kind === "stewards"
      );
      const already = existing.find(isSubject);
      if (!already) {
        await addOwnerAccountability(orgSlug!, workspaceSlug!, token, entityKind, objectId, subject);
      }
      await Promise.all(
        existing
          .filter((item) => !(already && item.id === already.id) && !isSubject(item))
          .map((item) => peopleApi.deleteAccountability(orgSlug!, workspaceSlug!, item.id, token)),
      );
    }, optimistic);
    setOpen(false);
  };

  const onPickPerson = async (choice: PersonChoice) => {
    if ("contactId" in choice && choice.contactId === null) return;
    const id = await resolvePerson(choice);
    if (!id) return;
    await replaceWith({ type: "contact", id });
  };

  const onPickTeam = async (teamId: string) => {
    if (!teamId) return;
    await replaceWith({ type: "team", id: teamId });
  };

  const onRemove = async (owner: EntityOwnerRef) => {
    if (!owner.accountabilityId || owner.source !== "accountability") return;
    await run(async (token) => {
      await peopleApi.deleteAccountability(orgSlug!, workspaceSlug!, owner.accountabilityId!, token);
    });
  };

  return (
    <div className={cn("mt-0.5 text-[13px] text-[#6b7289]", className)} data-testid="entity-owner-line">
      <span>Owner: </span>
      <span className={label ? "font-medium text-[#1c2230]" : ""} data-testid="entity-owner-name">
        {label ?? "No owner"}
      </span>
      {canEdit ? (
        <>
          <span className="text-[#c0c3cc]"> · </span>
          <button
            type="button"
            data-testid="entity-owner-change"
            onClick={() => setOpen((value) => !value)}
            className="font-semibold text-[#5b4ce6]"
          >
            Change
          </button>
        </>
      ) : null}
      {open && canEdit ? (
        <div
          className="relative z-20 mt-2 max-w-sm rounded-lg border border-[#e6e8ee] bg-white p-3 shadow-sm"
          data-testid="entity-owner-editor"
        >
          {resolved.owners.length > 0 ? (
            <ul className="mb-2 space-y-1">
              {resolved.owners.map((owner) => (
                <li key={`${owner.subjectType}:${owner.subjectId || owner.name}`} className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="text-[#1c2230]">{owner.name}</span>
                  {owner.accountabilityId && owner.source === "accountability" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onRemove(owner)}
                      className="text-[#9a3412]"
                    >
                      Remove
                    </button>
                  ) : (
                    <span className="text-[#8b90a0]">Shown until assigned</span>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          <PersonPicker
            people={peopleQuery.data?.items ?? []}
            onPick={(choice) => void onPickPerson(choice)}
            label="Owner"
            placeholder="Assign a person…"
            disabled={busy}
          />
          <label className="mt-2 block text-[11px] font-semibold tracking-[0.08em] text-[#8b90a0]">
            OR A TEAM
            <select
              className="mt-1 w-full rounded-md border border-[#e6e8ee] bg-white px-2 py-1.5 text-[13px] text-[#1c2230] outline-none focus:border-[#c9c3f7]"
              defaultValue=""
              disabled={busy}
              aria-label="Assign owner team"
              onChange={(event) => {
                const id = event.target.value;
                event.target.value = "";
                if (id) void onPickTeam(id);
              }}
            >
              <option value="">Assign a team…</option>
              {(teamsQuery.data?.items ?? []).map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
          {error ? <p className="mt-2 text-[12px] text-red-600">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
