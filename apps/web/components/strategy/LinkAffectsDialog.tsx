"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "@/lib/auth-context";
import { useQuery } from "@tanstack/react-query";
import { Check, Search, X } from "lucide-react";
import { useTenancy } from "@/lib/tenancy";
import { objectsApi } from "@/lib/api-client";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import {
  filterAndGroupAffectsCandidates,
  ROADMAP_AFFECTS_FETCH_TYPES,
  roadmapAffectsTypeBadge,
  type RoadmapAffectsRef,
} from "@/lib/roadmap-affects";
import { cn } from "@/lib/utils";

interface Props {
  selected: RoadmapAffectsRef[];
  onClose: () => void;
  onApply: (items: RoadmapAffectsRef[]) => void;
}

export function LinkAffectsDialog({ selected, onClose, onApply }: Props) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const enabled = useAuthQueryEnabled();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<RoadmapAffectsRef[]>(selected);

  const { data: candidates = [], isLoading } = useQuery({
    queryKey: ["roadmap-affects-candidates", orgSlug, workspaceSlug],
    queryFn: async (): Promise<RoadmapAffectsRef[]> => {
      const token = await getToken();
      if (!token) return [];
      const lists = await Promise.all(
        ROADMAP_AFFECTS_FETCH_TYPES.map((type) =>
          objectsApi.list(orgSlug, workspaceSlug, { type }, token)
        )
      );
      const seen = new Set<string>();
      const out: RoadmapAffectsRef[] = [];
      lists.forEach((res, idx) => {
        const objectType = ROADMAP_AFFECTS_FETCH_TYPES[idx]!;
        for (const obj of res.items) {
          if (seen.has(obj.id)) continue;
          seen.add(obj.id);
          out.push({
            object_id: obj.id,
            object_name: obj.name,
            object_type: objectType,
          });
        }
      });
      return out;
    },
    enabled,
  });

  const groups = useMemo(
    () => filterAndGroupAffectsCandidates(candidates, search),
    [candidates, search]
  );

  const pickedIds = useMemo(() => new Set(picked.map((item) => item.object_id)), [picked]);

  const toggle = (item: RoadmapAffectsRef) => {
    setPicked((prev) =>
      prev.some((p) => p.object_id === item.object_id)
        ? prev.filter((p) => p.object_id !== item.object_id)
        : [...prev, item]
    );
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[200] bg-black/30" onClick={onClose} />
      <div
        role="dialog"
        aria-label="Affects"
        className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[210] w-full max-w-md bg-white rounded-xl shadow-2xl flex flex-col max-h-[80vh]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Affects</h3>
            <p className="text-xs text-gray-400 mt-0.5">
              Select applications, platforms, servers, or capabilities
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-md hover:bg-gray-100 text-gray-400"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-gray-100">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search applications, platforms, servers, capabilities…"
              className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-md focus:outline-none focus:ring-2 focus:ring-violet-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-3">
          {isLoading ? (
            <p className="text-sm text-gray-400 text-center py-8">Loading…</p>
          ) : groups.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">No matching items found</p>
          ) : (
            groups.map((group) => (
              <div key={group.key}>
                <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  {group.label}
                </p>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const isSelected = pickedIds.has(item.object_id);
                    return (
                      <button
                        key={item.object_id}
                        type="button"
                        onClick={() => toggle(item)}
                        className={cn(
                          "w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center justify-between gap-2",
                          isSelected
                            ? "bg-violet-50 text-violet-900"
                            : "hover:bg-gray-50 text-gray-800"
                        )}
                      >
                        <span className="min-w-0 flex items-center gap-2">
                          <span
                            className={cn(
                              "h-4 w-4 rounded border flex items-center justify-center flex-shrink-0",
                              isSelected
                                ? "bg-violet-600 border-violet-600 text-white"
                                : "border-gray-300 bg-white"
                            )}
                          >
                            {isSelected && <Check size={11} />}
                          </span>
                          <span className="font-medium truncate">{item.object_name}</span>
                        </span>
                        <span className="text-[11px] text-gray-400 shrink-0">
                          {roadmapAffectsTypeBadge(item.object_type)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="px-5 py-4 border-t border-gray-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-gray-600 rounded-md border border-gray-200 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onApply(picked)}
            className="px-4 py-2 text-sm bg-violet-600 hover:bg-violet-700 text-white rounded-md"
          >
            Apply{picked.length > 0 ? ` (${picked.length})` : ""}
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
