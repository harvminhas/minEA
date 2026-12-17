"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Plus } from "lucide-react";
import type { PeopleContact, Team } from "@minea/types";
import { peopleApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { PEOPLE_REFRESH_KEYS, seedCreatedContact, seedCreatedTeam } from "@/lib/people-cache";
import {
  choosableRows,
  ownerDisplay,
  ownerRows,
  type OwnerKind,
  type OwnerPick,
  type OwnerPickerMode,
  type OwnerRow,
} from "@/lib/owner-picker";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

export type { OwnerKind, OwnerPick, OwnerPickerMode } from "@/lib/owner-picker";

type PersonLike = Pick<PeopleContact, "id" | "name"> & Partial<Pick<PeopleContact, "email" | "title" | "team_name">>;
type TeamLike = Pick<Team, "id" | "name">;

export type OwnerValue = { kind: OwnerKind; id: string; name?: string | null } | null;

type CommonProps = {
  mode: OwnerPickerMode;
  value?: OwnerValue;
  onPick: (pick: OwnerPick | null) => void;
  /** aria-label for the input. */
  label: string;
  placeholder?: string;
  /** Offer a "nobody" row (e.g. "No team"). */
  noneLabel?: string;
  /** Text saved before People & teams existed; shown (marked) until a real pick replaces it. */
  legacyName?: string | null;
  excludeIds?: string[];
  disabled?: boolean;
  allowCreate?: boolean;
  defaultOpen?: boolean;
  defaultQuery?: string;
  autoFocus?: boolean;
  align?: "left" | "right";
  /** Open the list above the field (e.g. in a bottom bar). */
  dropUp?: boolean;
  className?: string;
  /** Smaller text for inline rows (12px). */
  compact?: boolean;
  /** The list closed without a pick (click outside or Escape), e.g. to close an inline editor. */
  onDismiss?: () => void;
};

const DEFAULT_PLACEHOLDER: Record<OwnerPickerMode, string> = {
  person: "Type to find or add a person…",
  team: "Type to find or add a team…",
  both: "Type to find a person or team…",
};

/**
 * Type-to-filter picker over People & teams. Typing filters the list live; a name nobody has offers
 * + New person "…" / + New team "…" (onCreate makes the record). Nothing typed is ever saved as text.
 */
export function OwnerPickerView({
  mode,
  people,
  teams,
  value,
  onPick,
  onCreate,
  busyName,
  label,
  placeholder,
  noneLabel,
  legacyName,
  excludeIds,
  disabled,
  allowCreate = true,
  defaultOpen = false,
  defaultQuery = "",
  autoFocus,
  align = "left",
  dropUp = false,
  className,
  compact,
  onDismiss,
}: CommonProps & {
  people: PersonLike[];
  teams: TeamLike[];
  onCreate?: (kind: OwnerKind, name: string) => void;
  /** A record being created from here: shown in the field until it is picked. */
  busyName?: string | null;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [q, setQ] = useState(defaultOpen ? defaultQuery : "");
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) {
        setOpen(false);
        setQ("");
        onDismiss?.();
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, onDismiss]);

  const shown = ownerDisplay({ value, people, teams, legacyName });
  const rows = open ? ownerRows({ mode, people, teams, q, excludeIds, noneLabel, allowCreate: allowCreate && Boolean(onCreate) }) : [];
  const choosable = choosableRows(rows);
  const busy = Boolean(busyName);

  const close = () => {
    setOpen(false);
    setQ("");
    setActive(0);
  };

  const choose = (row: Exclude<OwnerRow, { type: "header" }> | undefined) => {
    if (!row) return;
    close();
    if (row.type === "none") onPick(null);
    else if (row.type === "option") onPick({ kind: row.kind, id: row.id, name: row.name });
    else onCreate?.(row.kind, row.name);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive((i) => Math.min(i + 1, Math.max(choosable.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (!open) return;
      e.preventDefault();
      choose(choosable[active]);
    } else if (e.key === "Escape") {
      if (open) e.stopPropagation();
      close();
      onDismiss?.();
    } else if (e.key === "Tab") {
      close();
    }
  };

  const text = compact ? "text-[12px]" : "text-[13px]";
  let index = -1;
  return (
    <div ref={box} className={cn("relative min-w-[180px]", text, className)} data-testid="owner-picker">
      <div className="relative">
        <input
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          autoComplete="off"
          autoFocus={autoFocus}
          disabled={disabled || busy}
          value={busy ? `Adding “${busyName}”…` : open ? q : shown?.text ?? ""}
          placeholder={open && shown ? shown.text : placeholder ?? DEFAULT_PLACEHOLDER[mode]}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={onKey}
          className={cn(
            "w-full rounded-md border border-[#e6e8ee] bg-white py-1.5 pl-2 pr-7 text-[#1c2230] outline-none placeholder:text-[#8b90a0] focus:border-[#c9c3f7] disabled:opacity-60",
            !open && shown?.legacy && "text-[#8b90a0]",
          )}
        />
        <ChevronDown size={14} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#8b90a0]" />
      </div>
      {open && (
        <ul
          role="listbox"
          className={cn(
            "absolute z-[60] max-h-[260px] w-full min-w-[240px] overflow-y-auto rounded-lg border border-[#e6e8ee] bg-white p-1 shadow-lg",
            align === "right" ? "right-0" : "left-0",
            dropUp ? "bottom-full mb-1" : "mt-1",
          )}
        >
          {rows.map((row, i) => {
            if (row.type === "header") {
              return (
                <li key={`h-${row.label}`} className="px-2 pb-0.5 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#8b90a0]">
                  {row.label}
                </li>
              );
            }
            index += 1;
            const mine = index;
            const hot = mine === active;
            const common = cn("flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left", hot ? "bg-[#f1efff]" : "hover:bg-[#f5f6f9]");
            return (
              <li key={`${row.type}-${row.type === "option" ? row.id : row.type === "create" ? row.kind : "none"}-${i}`} role="option" aria-selected={hot}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(mine)} onClick={() => choose(row)} className={common}>
                  {row.type === "none" && <span className="text-[#8b90a0]">{row.label}</span>}
                  {row.type === "option" && (
                    <>
                      <span className={cn("text-[#1c2230]", value?.id === row.id && "font-medium")}>{row.name}</span>
                      {row.hint && <span className="ml-auto truncate pl-2 text-[12px] text-[#8b90a0]">{row.hint}</span>}
                    </>
                  )}
                  {row.type === "create" && (
                    <span className="flex items-center gap-1.5 font-medium text-[#5b4ce6]">
                      <Plus size={13} /> New {row.kind} “{row.name}”
                    </span>
                  )}
                </button>
              </li>
            );
          })}
          {choosable.length === 0 && (
            <li className="px-2 py-1.5 text-[#8b90a0]">{q.trim() ? "No match in People & teams" : "Type a name"}</li>
          )}
        </ul>
      )}
    </div>
  );
}

/** People and teams in this workspace, from the shared caches every people screen uses. */
export function usePeopleTeams({
  orgSlug,
  workspaceSlug,
  people = true,
  teams = true,
}: { orgSlug?: string; workspaceSlug?: string; people?: boolean; teams?: boolean } = {}) {
  const tenancy = useTenancy();
  const org = orgSlug ?? tenancy.orgSlug;
  const ws = workspaceSlug ?? tenancy.workspaceSlug;
  const { getToken } = useAuth();
  const enabled = useAuthQueryEnabled(org, ws);
  const contacts = useQuery({
    queryKey: ["people-contacts", org, ws, ""],
    enabled: enabled && people,
    queryFn: async () => peopleApi.listContacts(org, ws, (await getToken())!),
  });
  const teamList = useQuery({
    queryKey: ["teams", org, ws],
    enabled: enabled && teams,
    queryFn: async () => peopleApi.listTeams(org, ws, (await getToken())!),
  });
  return { org, ws, people: contacts.data?.items ?? [], teams: teamList.data?.items ?? [] };
}

/** Create a person or team from a picker and show it everywhere straight away (no refetch storm). */
export function useCreateOwner(orgSlug?: string, workspaceSlug?: string) {
  const tenancy = useTenancy();
  const org = orgSlug ?? tenancy.orgSlug;
  const ws = workspaceSlug ?? tenancy.workspaceSlug;
  const { getToken } = useAuth();
  const qc = useQueryClient();
  return async (kind: OwnerKind, name: string): Promise<OwnerPick> => {
    const token = (await getToken())!;
    if (kind === "team") {
      const team = await peopleApi.createTeam(org, ws, { name }, token);
      seedCreatedTeam(qc, org, ws, team);
      for (const key of PEOPLE_REFRESH_KEYS) void qc.invalidateQueries({ queryKey: [key], refetchType: "none" });
      return { kind, id: team.id, name: team.name };
    }
    const person = await peopleApi.createContact(org, ws, { name }, token);
    seedCreatedContact(qc, org, ws, person);
    for (const key of PEOPLE_REFRESH_KEYS) void qc.invalidateQueries({ queryKey: [key], refetchType: "none" });
    return { kind, id: person.id, name: person.name };
  };
}

/** The picker with its data: People & teams lists, and inline create that picks the new record by id. */
export function OwnerPicker({
  orgSlug,
  workspaceSlug,
  ...props
}: CommonProps & { orgSlug?: string; workspaceSlug?: string }) {
  const data = usePeopleTeams({ orgSlug, workspaceSlug, people: props.mode !== "team", teams: props.mode !== "person" });
  const create = useCreateOwner(data.org, data.ws);
  const [busyName, setBusyName] = useState<string | null>(null);
  const onCreate = async (kind: OwnerKind, name: string) => {
    setBusyName(name);
    try {
      props.onPick(await create(kind, name));
    } catch (e) {
      toast({ title: `Could not add ${kind}`, description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusyName(null);
    }
  };
  return <OwnerPickerView {...props} people={data.people} teams={data.teams} onCreate={onCreate} busyName={busyName} />;
}
