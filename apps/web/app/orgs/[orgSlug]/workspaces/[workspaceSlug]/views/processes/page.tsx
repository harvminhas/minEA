"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTenancy } from "@/lib/tenancy";

/** Retired route: send stale bookmarks to Capabilities. */
export default function RetiredRedirectPage() {
  const router = useRouter();
  const { orgSlug, workspaceSlug } = useTenancy();

  useEffect(() => {
    if (!orgSlug || !workspaceSlug) return;
    router.replace(`/orgs/${orgSlug}/workspaces/${workspaceSlug}/model/capabilities`);
  }, [router, orgSlug, workspaceSlug]);

  return <div className="p-8 text-sm text-gray-400">Opening Capabilities…</div>;
}
