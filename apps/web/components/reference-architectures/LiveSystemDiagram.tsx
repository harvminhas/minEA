"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { usePermissions } from "@/lib/use-permissions";
import { dataApi, objectsApi, orgsApi, relationshipsApi } from "@/lib/api-client";
import { applyCatalogWrite } from "@/lib/use-model-catalog";
import {
  liveSystemDiagramPath,
  parseSystemDiagramDepth,
  type SystemDiagramDepth,
} from "@/lib/reference-architectures/system-diagram";
import { rememberDrawnSystem } from "@/lib/reference-architectures/system-diagram-list";
import {
  buildSystemLayoutProperties,
  groupSystemArchitectureLayouts,
  mergeSystemDiagramWithLayout,
  parseSystemArchitectureLayout,
  type SystemArchitectureLayout,
} from "@/lib/reference-architectures/system-layout";
import { entityStoreLinksFrom, type EntityStoreLink } from "@/lib/reference-architectures/system-connections";
import { SystemDiagramPreview } from "./SystemDiagramPreview";

/**
 * Live editable system architecture of one application. Boxes and connections are always
 * redrawn from the map's real records and relationships; layer order, custom layers, box
 * positions, custom role labels, hidden systems, and pinned systems are persisted per
 * application and shared with the workspace.
 */
export function LiveSystemDiagram({
  systemId,
  embedded = false,
}: {
  systemId: string;
  /** Inside an application record's Architecture tab: view-oriented compact diagram. */
  embedded?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const { canEdit } = usePermissions();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled();
  const urlDepth = parseSystemDiagramDepth(searchParams?.get("depth"));
  const [localDepth, setLocalDepth] = useState<SystemDiagramDepth>(embedded ? 1 : urlDepth);
  const depth = embedded ? localDepth : urlDepth;
  const [optimisticLayout, setOptimisticLayout] = useState<SystemArchitectureLayout | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Reset optimistic state when switching to another system.
  useEffect(() => {
    setOptimisticLayout(null);
    setSaveError(null);
  }, [systemId]);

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
      return objectsApi.listAll(orgSlug, workspaceSlug, {}, token!);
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
      return objectsApi.listAll(orgSlug, workspaceSlug, { type: "reference_architecture" }, token!);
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
  const patterns = useMemo(() => patternsData?.items ?? [], [patternsData?.items]);

  // Canonical saved layout for this system (most recently updated wins; older copies stay untouched).
  const layoutFamily = useMemo(() => {
    const families = groupSystemArchitectureLayouts(patterns);
    return families.find((f) => f.systemId === systemId) ?? null;
  }, [patterns, systemId]);

  const serverLayout = useMemo(
    () => parseSystemArchitectureLayout(layoutFamily?.primary),
    [layoutFamily]
  );

  const activeLayout = optimisticLayout ?? serverLayout;

  // Read-only store links for data entities picked onto this diagram.
  const entityIds = useMemo(
    () => objects.filter((o) => o.type === "data_object").map((o) => o.id).sort(),
    [objects]
  );
  const storeIds = useMemo(
    () => objects.filter((o) => o.type === "data_store").map((o) => o.id).sort(),
    [objects]
  );
  const { data: entityStoreLinks = [] } = useQuery({
    queryKey: ["system-diagram-entity-stores", orgSlug, workspaceSlug, entityIds.join(","), storeIds.join(",")],
    queryFn: async (): Promise<EntityStoreLink[]> => {
      const token = await getToken();
      if (!token) return [];
      const raw: { subjectType: string; subjectId: string; entityKind: string; entityId: string; linkKind: string }[] = [];
      await Promise.all([
        ...entityIds.map(async (id) => {
          try {
            const detail = await dataApi.getEntity(orgSlug, workspaceSlug, id, token);
            for (const link of detail.links ?? []) {
              raw.push({
                subjectType: "data_entity",
                subjectId: id,
                entityKind: link.entity_kind,
                entityId: link.entity_id,
                linkKind: link.link_kind,
              });
            }
          } catch {
            // A missing entity simply has no store links.
          }
        }),
        ...storeIds.map(async (id) => {
          try {
            const detail = await dataApi.getStore(orgSlug, workspaceSlug, id, token);
            for (const link of detail.links ?? []) {
              raw.push({
                subjectType: "data_store",
                subjectId: id,
                entityKind: link.entity_kind,
                entityId: link.entity_id,
                linkKind: link.link_kind,
              });
            }
          } catch {
            // A missing store simply has no entity links.
          }
        }),
      ]);
      return entityStoreLinksFrom(raw, []);
    },
    enabled: enabled && (entityIds.length > 0 || storeIds.length > 0),
  });

  const placedEntityStoreLinks = useMemo(
    () => entityStoreLinksFrom(
      entityStoreLinks.map((l) => ({
        subjectType: "data_entity",
        subjectId: l.entityId,
        entityKind: "data_store",
        entityId: l.storeId,
        linkKind: "stored_in",
      })),
      relationships
    ),
    [entityStoreLinks, relationships]
  );

  const result = useMemo(() => {
    if (!objectsById.has(systemId)) return null;
    return mergeSystemDiagramWithLayout({
      selectedId: systemId,
      depth,
      objects,
      relationships,
      savedLayout: activeLayout,
      entityStoreLinks: placedEntityStoreLinks,
    });
  }, [systemId, depth, objects, relationships, objectsById, activeLayout, placedEntityStoreLinks]);

  // Remember this live diagram in the per-user recent list.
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

  const refreshMap = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["objects"] });
    queryClient.invalidateQueries({ queryKey: ["relationships"] });
    queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
    queryClient.invalidateQueries({ queryKey: ["object"] });
  }, [queryClient]);

  const removeRelationship = useCallback(
    async (relationshipId: string) => {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      await relationshipsApi.delete(orgSlug, workspaceSlug, relationshipId, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: relationshipId });
      refreshMap();
    },
    [getToken, orgSlug, workspaceSlug, queryClient, refreshMap]
  );

  const saveLayoutMutation = useMutation({
    mutationFn: async (nextLayout: SystemArchitectureLayout) => {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const sysName = objectsById.get(systemId)?.name ?? "System";
      const summary = result?.spec.summary ?? `Current-state architecture of ${sysName}`;
      const props = buildSystemLayoutProperties(nextLayout, summary);
      if (layoutFamily?.primary) {
        return objectsApi.update(
          orgSlug,
          workspaceSlug,
          layoutFamily.primary.id,
          { properties: props },
          token
        );
      }
      return objectsApi.create(
        orgSlug,
        workspaceSlug,
        {
          type: "reference_architecture",
          name: `${sysName} architecture`,
          description: summary,
          status: "active",
          properties: props,
        },
        token
      );
    },
    onMutate: (nextLayout) => {
      setSaveError(null);
      setOptimisticLayout(nextLayout);
    },
    onSuccess: (savedObj) => {
      setOptimisticLayout(parseSystemArchitectureLayout(savedObj));
      queryClient.invalidateQueries({ queryKey: patternsKey });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
    },
    onError: (err) => {
      setOptimisticLayout(null);
      setSaveError(err instanceof Error ? err.message : "Could not save layout");
    },
  });

  const handleSaveLayout = useCallback(
    (nextLayout: SystemArchitectureLayout) => {
      if (!canEdit) return;
      saveLayoutMutation.mutate(nextLayout);
    },
    [canEdit, saveLayoutMutation]
  );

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
          !result && (
            <div className="flex justify-end">
              <Link
                href={liveSystemDiagramPath(basePath, systemId, depth)}
                data-testid="open-full-view-link"
                className="text-xs font-semibold text-[#5b4ce6] hover:underline"
              >
                Open full view
              </Link>
            </div>
          )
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

        {saveError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700" role="alert">
            {saveError}
          </div>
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
            allObjects={objects}
            canEdit={canEdit}
            savingLayout={saveLayoutMutation.isPending}
            hasSavedLayout={Boolean(layoutFamily?.primary || optimisticLayout)}
            backupHref={
              layoutFamily && layoutFamily.backups.length > 0
                ? `${basePath}/architecture/reference/${layoutFamily.backups[0]!.id}?backup=1`
                : undefined
            }
            backupCount={layoutFamily?.backups.length ?? 0}
            onChangeSystem={() => router.push(hubHref)}
            onChangeDepth={setDepth}
            onSaveLayout={handleSaveLayout}
            onRelationshipCreated={refreshMap}
            onRemoveRelationship={canEdit ? removeRelationship : undefined}
            relationships={relationships}
            entityStoreLinks={placedEntityStoreLinks}
            compact={embedded}
            fullViewHref={embedded ? liveSystemDiagramPath(basePath, systemId, depth) : undefined}
          />
        )}
      </div>
    </div>
  );
}
