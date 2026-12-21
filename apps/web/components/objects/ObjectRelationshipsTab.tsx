"use client";

import { useMemo, useRef, useState } from "react";
import { ConfirmDeleteDialog } from "@/components/ui/ConfirmDeleteDialog";

import { useAuth } from "@/lib/auth-context";
import { useQueries } from "@tanstack/react-query";
import { Link2, Plus, X } from "lucide-react";
import type { MinEAObject, ObjectType, Relationship } from "@minea/types";
import { objectsApi } from "@/lib/api-client";
import { useTenancy } from "@/lib/tenancy";
import {
  formatRelationshipTriple,
  otherRelationshipObjectId,
  relationshipFitnessLabel,
} from "@/lib/relationship-display";
import { alsoInDetailsLabel } from "@/lib/fields/shared-links";
import { cn } from "@/lib/utils";

interface Props {
  /** Mark links of this relationship type (deep link from a risk flag). */
  highlightType?: string;
  objectId: string;
  objectName: string;
  objectType?: ObjectType;
  relationships: Relationship[];
  relatedNameOverrides?: Record<string, string>;
  onAdd?: () => void;
  onRemove?: (relationshipId: string) => void;
  isRemoving?: boolean;
  hideAdd?: boolean;
  hideRemove?: boolean;
}

export function ObjectRelationshipsTab({
  objectId,
  objectName,
  objectType,
  relationships,
  relatedNameOverrides,
  onAdd,
  onRemove,
  isRemoving,
  hideAdd = false,
  hideRemove = false,
  highlightType,
}: Props) {
  const { getToken } = useAuth();
  const scrolled = useRef(false);
  const scrollOnce = (node: HTMLDivElement | null) => {
    if (!node || scrolled.current) return;
    scrolled.current = true;
    node.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const { orgSlug, workspaceSlug } = useTenancy();

  const relatedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const rel of relationships) {
      ids.add(otherRelationshipObjectId(rel, objectId));
    }
    return [...ids];
  }, [relationships, objectId]);

  const nameQueries = useQueries({
    queries: relatedIds.map((id) => ({
      queryKey: ["object", orgSlug, workspaceSlug, id],
      queryFn: async () => {
        const token = await getToken();
        return objectsApi.get(orgSlug, workspaceSlug, id, token!);
      },
    })),
  });

  const nameById = useMemo(() => {
    const map = new Map<string, MinEAObject>();
    for (const query of nameQueries) {
      if (query.data) map.set(query.data.id, query.data);
    }
    return map;
  }, [nameQueries]);

  const namesLoading = nameQueries.some((q) => q.isLoading);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  return (
    <>
    <div>
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm text-gray-500">
          {relationships.length === 0
            ? "No connections yet."
            : `${relationships.length} connection${relationships.length === 1 ? "" : "s"}`}
        </p>
        {!hideAdd && onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            <Plus size={12} />
            Add
          </button>
        )}
      </div>

      {relationships.length === 0 ? (
        <p className="text-sm text-gray-400">
          Link this object to platforms, capabilities, tech debt, and other architecture elements.
        </p>
      ) : (
        <div className="space-y-2">
          {relationships.map((rel) => {
            const otherId = otherRelationshipObjectId(rel, objectId);
            const other = nameById.get(otherId);
            const otherName =
              relatedNameOverrides?.[otherId] ??
              other?.name ??
              (namesLoading ? "Loading…" : "Unknown object");
            const { nameLine, typeLine } = formatRelationshipTriple(
              rel,
              objectId,
              objectName,
              otherName
            );
            const fitness = relationshipFitnessLabel(rel);

            return (
              <div
                key={rel.id}
                ref={highlightType && rel.type === highlightType && rel.from_object_id === objectId ? scrollOnce : undefined}
                data-highlighted={highlightType && rel.type === highlightType ? "true" : undefined}
                className={
                  highlightType && rel.type === highlightType
                    ? "flex items-center justify-between gap-3 py-2.5 px-3 rounded-lg bg-[#f6f5ff] ring-2 ring-[#5b4ce6]/40"
                    : "flex items-center justify-between gap-3 py-2.5 px-3 bg-stone-50 rounded-lg"
                }
              >
                <div className="flex items-start gap-2 min-w-0">
                  <Link2 size={14} className="text-gray-400 flex-shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-sm text-gray-900 leading-snug">{nameLine}</p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {typeLine}
                      {fitness && (
                        <span className="text-gray-500 font-normal"> · {fitness}</span>
                      )}
                      {alsoInDetailsLabel(rel, objectId, objectType) && (
                        <>
                          {" "}
                          <span className="ml-1.5 rounded bg-[#f3f4f8] px-1.5 py-0.5 text-[10px] font-medium text-[#4b5163]">
                            Also in Details
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>
                {!hideRemove && onRemove && (
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveId(rel.id)}
                    disabled={isRemoving}
                    className={cn(
                      "text-gray-300 hover:text-red-400 transition-colors flex-shrink-0",
                      isRemoving && "opacity-50 cursor-not-allowed"
                    )}
                    aria-label="Remove relationship"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
      {confirmRemoveId && onRemove && (
        <ConfirmDeleteDialog
          title="Remove relationship"
          message="Remove this relationship?"
          confirmLabel="Remove"
          onConfirm={() => {
            onRemove(confirmRemoveId);
            setConfirmRemoveId(null);
          }}
          onCancel={() => setConfirmRemoveId(null)}
          isPending={isRemoving}
        />
      )}
    </>
  );
}
