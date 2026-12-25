"use client";

import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { companyContextApi, type CompanyContext } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { useTenancy } from "@/lib/tenancy";

export const EMPTY_COMPANY_CONTEXT: CompanyContext = { companyContext: "", companyWebsite: "", stored: true };

export function companyContextQueryKey(orgSlug: string, workspaceSlug: string) {
  return ["company-context", orgSlug, workspaceSlug] as const;
}

function localKey(orgSlug: string, workspaceSlug: string) {
  return `bubomap.companyContext.${orgSlug}.${workspaceSlug}`;
}

function readLocal(orgSlug: string, workspaceSlug: string): CompanyContext | null {
  try {
    const raw = window.localStorage.getItem(localKey(orgSlug, workspaceSlug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CompanyContext>;
    return {
      companyContext: typeof parsed.companyContext === "string" ? parsed.companyContext : "",
      companyWebsite: typeof parsed.companyWebsite === "string" ? parsed.companyWebsite : "",
      stored: false,
    };
  } catch {
    return null;
  }
}

function writeLocal(orgSlug: string, workspaceSlug: string, value: CompanyContext) {
  try {
    window.localStorage.setItem(
      localKey(orgSlug, workspaceSlug),
      JSON.stringify({ companyContext: value.companyContext, companyWebsite: value.companyWebsite }),
    );
  } catch {
    // ignore
  }
}

/** Saved company context + website for the current workspace. */
export function useCompanyContext() {
  const { orgSlug, workspaceSlug } = useTenancy();
  const { getToken } = useAuth();
  const enabled = useAuthQueryEnabled(orgSlug, workspaceSlug);
  const queryClient = useQueryClient();
  const key = companyContextQueryKey(orgSlug, workspaceSlug);

  const query = useQuery({
    queryKey: key,
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const data = await companyContextApi.get(orgSlug, workspaceSlug, token);
      if (!data.stored) return readLocal(orgSlug, workspaceSlug) ?? data;
      return data;
    },
  });

  const save = useCallback(
    async (patch: { companyContext?: string; companyWebsite?: string }): Promise<CompanyContext> => {
      const previous = queryClient.getQueryData<CompanyContext>(key) ?? EMPTY_COMPANY_CONTEXT;
      const optimistic: CompanyContext = { ...previous, ...patch };
      queryClient.setQueryData<CompanyContext>(key, optimistic);
      if (previous.stored === false) {
        writeLocal(orgSlug, workspaceSlug, optimistic);
        return optimistic;
      }
      try {
        const token = await getToken();
        if (!token) throw new Error("Not signed in");
        const saved = await companyContextApi.save(orgSlug, workspaceSlug, patch, token);
        queryClient.setQueryData<CompanyContext>(key, saved);
        return saved;
      } catch (err) {
        // Server can't store it (e.g. settings column unavailable): keep a browser copy rather than lose the text.
        if (err instanceof Error && /503|can't be saved|not available/i.test(err.message)) {
          const local = { ...optimistic, stored: false };
          writeLocal(orgSlug, workspaceSlug, local);
          queryClient.setQueryData<CompanyContext>(key, local);
          return local;
        }
        queryClient.setQueryData<CompanyContext>(key, previous);
        throw err;
      }
    },
    [getToken, key, orgSlug, queryClient, workspaceSlug],
  );

  const refetch = useCallback(() => queryClient.invalidateQueries({ queryKey: key }), [key, queryClient]);

  return { data: query.data ?? EMPTY_COMPANY_CONTEXT, loaded: Boolean(query.data) || query.isError, save, refetch };
}
