"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { primaryViewPath } from "@/lib/views";
import { useModelCatalog } from "@/lib/use-model-catalog";
import { isEmptyEstate } from "@/lib/empty-estate";

export default function WorkspaceHomePage() {
  const router = useRouter();
  const { orgSlug, workspaceSlug } = useParams<{ orgSlug: string; workspaceSlug: string }>();
  const catalog = useModelCatalog();
  // Wait for the catalogue (or its failure) so a brand-new workspace can land on Model > Overview.
  const settled = Boolean(catalog.data) || catalog.isError;

  useEffect(() => {
    if (!orgSlug || !workspaceSlug || !settled) return;
    if (catalog.data && isEmptyEstate(catalog.data.objects)) {
      router.replace(`/orgs/${orgSlug}/workspaces/${workspaceSlug}/model/overview`);
      return;
    }
    router.replace(primaryViewPath(orgSlug, workspaceSlug));
  }, [orgSlug, workspaceSlug, router, settled, catalog.data]);

  return null;
}
