import { relationshipsApi } from "@/lib/api-client";

/**
 * Sync `roadmap_item -> aligns_to -> reference_architecture` relationships for a roadmap item.
 * Optional and many-to-many: creates missing links and deletes removed ones.
 */
export async function syncRoadmapAlignsToRelationships(
  orgSlug: string,
  workspaceSlug: string,
  roadmapId: string,
  desiredPatternIds: string[],
  token: string
): Promise<void> {
  const existing = await relationshipsApi.list(orgSlug, workspaceSlug, { from_object_id: roadmapId, type: "aligns_to" }, token);
  const current = existing.filter(
    (r) => r.type === "aligns_to" && r.from_object_id === roadmapId
  );
  const desiredSet = new Set(desiredPatternIds);
  const currentByTarget = new Map(current.map((r) => [r.to_object_id, r]));

  const toCreate = Array.from(desiredSet).filter((id) => !currentByTarget.has(id));
  const toDelete = current.filter((r) => !desiredSet.has(r.to_object_id));

  await Promise.all([
    ...toCreate.map((patternId) =>
      relationshipsApi.create(
        orgSlug,
        workspaceSlug,
        {
          type: "aligns_to",
          from_object_id: roadmapId,
          from_type: "roadmap_item",
          to_object_id: patternId,
          to_type: "reference_architecture",
        },
        token
      )
    ),
    ...toDelete.map((rel) =>
      relationshipsApi.delete(orgSlug, workspaceSlug, rel.id, token)
    ),
  ]);
}
