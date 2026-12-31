"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { usePermissions } from "@/lib/use-permissions";
import { objectsApi, orgsApi, relationshipsApi } from "@/lib/api-client";
import { applyCatalogWrite } from "@/lib/use-model-catalog";
import { countBlueprintFamilies } from "@/lib/reference-architectures/versioning";
import { isFreeRefArchCapReached } from "@/lib/reference-architectures/plan-cap";
import {
  buildSystemDiagramSpec,
  liveSystemDiagramPath,
  parseSystemDiagramDepth,
  type SystemDiagramDepth,
} from "@/lib/reference-architectures/system-diagram";
import { rememberDrawnSystem } from "@/lib/reference-architectures/system-diagram-list";
import { SystemDiagramPreview } from "./SystemDiagramPreview";

/**
 * Live current-state diagram of one system. Always redrawn from the map's records and
 * relationships; nothing here is stored as a blueprint unless the user saves a copy.
 */
export function LiveSystemDiagram({
  systemId,
  embedded = false,
}: {
  systemId: string;
  /** Inside an application record's Architecture tab: no page chrome, depth kept locally. */
  embedded?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const { canCreate, canEdit } = usePermissions();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled();
  const urlDepth = parseSystemDiagramDepth(searchParams?.get("depth"));
  const [localDepth, setLocalDepth] = useState<SystemDiagramDepth>(urlDepth);
  const depth = embedded ? localDepth : urlDepth;

  const objectsKey = useMemo(() => ["objects", orgSlug, workspaceSlug, "all-for-ref-arch"], [orgSlug, workspaceSlug]);
  const relationshipsKey = useMemo(
    () => ["relationships", orgSlug, workspaceSlug, "all-for-system-draw"],
    [orgSlug, workspaceSlug]
  );
  const patternsKey = useMemo(() => ["objects", orgSlug, workspaceSlug, "reference_architecture"], [orgSlug, workspaceSlug]);

  const { data: objectsData, isLoading: objectsLoading } = useQuery({
    queryKey: objectsKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.list(orgSlug, workspaceSlug, { page_size: 200 }, token!);
    },
    enabled,
  });
  const { data: relationships = [], isLoading: relsLoading } = useQuery({
    queryKey: relationshipsKey,
    queryFn: async () => {
      const token = await getToken();
      return relationshipsApi.list(orgSlug, workspaceSlug, {}, token!);
    },
    enabled,
  });
  const { data: patternsData } = useQuery({
    queryKey: patternsKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.list(orgSlug, workspaceSlug, { type: "reference_architecture", page_size: 200 }, token!);
    },
    enabled,
  });
  const { data: org } = useQuery({
    queryKey: ["org", orgSlug],
    queryFn: async () => {
      const token = await getToken();
      return orgsApi.get(orgSlug, token!);
    },
    enabled: enabled && !!orgSlug,
  });

  const objects = useMemo(() => objectsData?.items ?? [], [objectsData?.items]);
  const objectsById = useMemo(() => new Map(objects.map((o) => [o.id, o])), [objects]);
  const result = useMemo(() => {
    if (!objectsById.has(systemId)) return null;
    return buildSystemDiagramSpec({ selectedId: systemId, depth, objects, relationships });
  }, [systemId, depth, objects, relationships, objectsById]);

  const patterns = patternsData?.items ?? [];
  const freeCapReached =
    org !== undefined && patternsData !== undefined && isFreeRefArchCapReached(org.plan, countBlueprintFamilies(patterns));

  // Remember this live diagram so it is listed under Blueprints > System diagrams.
  const remembered = useRef<string>("");
  useEffect(() => {
    if (!result || !orgSlug || !workspaceSlug) return;
    const key = systemId + ":" + depth;
    if (remembered.current === key) return;
    remembered.current = key;
    void (async () => {
      const token = await getToken();
      if (!token) return;
      await rememberDrawnSystem(orgSlug, workspaceSlug, token, systemId, depth);
      queryClient.invalidateQueries({ queryKey: ["setup", orgSlug, workspaceSlug] });
    })();
  }, [result, systemId, depth, orgSlug, workspaceSlug, getToken, queryClient]);

  const refreshMap = () => {
    queryClient.invalidateQueries({ queryKey: ["objects"] });
    queryClient.invalidateQueries({ queryKey: ["relationships"] });
    queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
    queryClient.invalidateQueries({ queryKey: ["object"] });
  };

  const removeRelationship = async (relationshipId: string) => {
    const token = await getToken();
    if (!token) throw new Error("Not signed in");
    await relationshipsApi.delete(orgSlug, workspaceSlug, relationshipId, token);
    applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: relationshipId });
    refreshMap();
  };

  const saveCopy = useMutation({
    mutationFn: async () => {
      if (!result) throw new Error("Nothing to save");
      const token = await getToken();
      if (!token) throw new Error("Not authenticated");
      return objectsApi.create(
        orgSlug,
        workspaceSlug,
        {
          type: "reference_architecture",
          name: result.selectedObject.name + " architecture",
          description: result.spec.summary,
          status: "active",
          properties: {
            summary: result.spec.summary ?? "",
            status: "current",
            selected_system_id: result.spec.selected_system_id,
            source_depth: result.spec.source_depth,
            layers: result.spec.layers,
            flows: result.spec.flows,
            version: 1,
            lifecycle_status: "draft",
          },
        },
        token
      );
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: patternsKey });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
      router.push(basePath + "/architecture/reference/" + created.id);
    },
  });

  const setDepth = (next: SystemDiagramDepth) => {
    if (embedded) {
      setLocalDepth(next);
      return;
    }
    router.replace(liveSystemDiagramPath(basePath, systemId, next), { scroll: false });
  };

  const hubHref = basePath + "/architecture/systems";
  const missing = !objectsLoading && objectsData !== undefined && !objectsById.has(systemId);

  return (
    <div className={embedded ? "w-full" : "flex flex-col h-full overflow-y-auto bg-[#f8f9fb]"} data-testid="live-system-diagram">
      <div className={embedded ? "w-full space-y-3" : "max-w-[1380px] w-full mx-auto px-4 sm:px-8 py-4 space-y-3"}>
        {embedded ? (
          !result && <div className="flex justify-end">
            <Link
              href={liveSystemDiagramPath(basePath, systemId, depth)}
              data-testid="open-full-view-link"
              className="text-xs font-semibold text-[#5b4ce6] hover:underline"
            >
              Open full view
            </Link>
          </div>
        ) : (
        <nav className="flex items-center gap-1.5 text-xs text-slate-500">
          <span>Business</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <span>Architecture</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <Link href={basePath + "/architecture/systems"} className="hover:text-indigo-600 transition-colors">
            System architecture
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-slate-800 font-medium truncate">{result?.selectedObject.name ?? "System diagram"}</span>
        </nav>
        )}

        {(objectsLoading || relsLoading) && !result ? (
          <p className="text-sm text-slate-500">Drawing from your map…</p>
        ) : missing || !result ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600" data-testid="live-system-missing">
            This system is no longer in your map.{" "}
            <Link href={hubHref} className="font-semibold text-[#5b4ce6] hover:underline">
              Choose another system
            </Link>
          </div>
        ) : (
          <SystemDiagramPreview
            result={result}
            depth={depth}
            orgName={org?.name}
            objectsById={objectsById}
            canCreate={canCreate}
            canEdit={canEdit}
            freeCapReached={freeCapReached}
            saving={saveCopy.isPending}
            onChangeSystem={() => router.push(hubHref)}
            onChangeDepth={setDepth}
            onSaveSnapshot={() => {
              if (!canCreate || freeCapReached || saveCopy.isPending) return;
              saveCopy.mutate();
            }}
            onRelationshipCreated={refreshMap}
            onRemoveRelationship={canEdit ? removeRelationship : undefined}
            relationships={relationships}
            compact={embedded}
            fullViewHref={embedded ? liveSystemDiagramPath(basePath, systemId, depth) : undefined}
          />
        )}
      </div>
    </div>
  );
}

