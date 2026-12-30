"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Org } from "@minea/types";
import { useAuth } from "@/lib/auth-context";
import { orgsApi } from "@/lib/api-client";
import { billingErrorMessage } from "@/lib/billing/checkout";
import { canManageOrg } from "@/lib/permissions";
import { usePermissions } from "@/lib/use-permissions";
import { useAppStore } from "@/lib/store";
import { clearOrgNameCache } from "@/lib/marketing-org-label";

export function OrgNameSection({ orgSlug, org }: { orgSlug: string; org: Org }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const { canManageOrg: canManage } = usePermissions();
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [generalMsg, setGeneralMsg] = useState<string | null>(null);

  const renameMutation = useMutation({
    mutationFn: async (name: string) => {
      const token = await getToken();
      return orgsApi.update(orgSlug, { name }, token!);
    },
    onSuccess: async (updated) => {
      setNameDraft(null);
      setGeneralMsg("Saved");
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ["org", orgSlug] }),
        queryClient.cancelQueries({ queryKey: ["orgs"] }),
      ]);
      queryClient.setQueryData(["org", orgSlug], updated);
      queryClient.setQueryData(["orgs"], (old: Org[] | undefined) =>
        old?.map((o) => (o.id === updated.id ? { ...o, name: updated.name } : o))
      );
      const store = useAppStore.getState();
      if (store.activeOrg?.id === updated.id) store.setActiveOrg(updated);
      clearOrgNameCache();
      void queryClient.invalidateQueries({ queryKey: ["org", orgSlug] });
      void queryClient.invalidateQueries({ queryKey: ["orgs"] });
    },
    onError: (err: Error) => setGeneralMsg(billingErrorMessage(err)),
  });

  if (!canManage || !canManageOrg({ orgRole: org.role })) return null;

  return (
    <section className="bg-white rounded-lg border border-gray-200 p-6 mb-6" data-testid="org-general">
      <h2 className="font-semibold text-gray-900 mb-3">General</h2>
      <label className="block text-sm text-gray-700 mb-1" htmlFor="org-name">Organization name</label>
      <div className="flex gap-2">
        <input
          id="org-name"
          value={nameDraft ?? org.name}
          maxLength={255}
          onChange={(e) => {
            setNameDraft(e.target.value);
            setGeneralMsg(null);
          }}
          className="flex-1 border border-gray-200 rounded-md px-3 py-2 text-sm"
        />
        <button
          type="button"
          data-testid="org-rename-save"
          disabled={!nameDraft?.trim() || nameDraft.trim() === org.name || nameDraft.trim().length > 255 || renameMutation.isPending}
          onClick={() => nameDraft && renameMutation.mutate(nameDraft.trim())}
          className="bg-indigo-600 text-white px-4 py-2 rounded-md text-sm disabled:opacity-50"
        >
          {renameMutation.isPending ? "Saving…" : "Save"}
        </button>
      </div>
      {generalMsg && <p className={`text-xs mt-2 ${generalMsg === "Saved" ? "text-emerald-600" : "text-red-600"}`}>{generalMsg === "Saved" ? "✓ Saved" : generalMsg}</p>}
    </section>
  );
}
