"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useTenancy } from "@/lib/tenancy";
import { objectsApi } from "@/lib/api-client";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import { usePermissions } from "@/lib/use-permissions";
import { CreateRoadmapPanel } from "@/components/strategy/CreateRoadmapPanel";
import { RoadmapCard } from "@/components/views/RoadmapCard";
import { InvestmentPipelineView } from "@/components/views/InvestmentPipelineView";
import { cn } from "@/lib/utils";
import {
  roadmapCardFromObject,
  roadmapDetailPath,
} from "@/lib/roadmap-utils";

type RoadmapTab = "initiatives" | "investments";

const TABS: { id: RoadmapTab; label: string }[] = [
  { id: "initiatives", label: "Initiatives" },
  { id: "investments", label: "Investments" },
];

export function RoadmapList() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { getToken } = useAuth();
  const { canCreate } = usePermissions();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled();

  const tab: RoadmapTab = searchParams.get("tab") === "investments" ? "investments" : "initiatives";
  const selectTab = (next: RoadmapTab) => {
    router.replace(next === "investments" ? `${pathname}?tab=investments` : pathname, { scroll: false });
  };

  const [showCreate, setShowCreate] = useState(false);

  const roadmapQueryKey = ["objects", orgSlug, workspaceSlug, "roadmap_item"] as const;

  const { data, isLoading } = useQuery({
    queryKey: roadmapQueryKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.list(orgSlug, workspaceSlug, { type: "roadmap_item" }, token!);
    },
    enabled,
  });

  const items = data?.items ?? [];

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: roadmapQueryKey });
  };

  const openCreate = () => {
    if (tab !== "initiatives") selectTab("initiatives");
    setShowCreate(true);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="px-8 pt-4 border-b border-gray-200 bg-white sticky top-0 z-10">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-semibold text-gray-900">Roadmaps</h1>
            {data && tab === "initiatives" && (
              <span className="text-sm text-gray-400">
                {data.total} {data.total === 1 ? "record" : "records"}
              </span>
            )}
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={openCreate}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-md text-sm font-medium transition-colors"
            >
              <Plus size={14} />
              Add
            </button>
          )}
        </div>
        <div className="mt-3 flex gap-1" role="tablist" aria-label="Roadmaps" data-testid="roadmap-tabs">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              data-testid={`roadmap-tab-${item.id}`}
              onClick={() => selectTab(item.id)}
              className={cn(
                "rounded-t-md border-b-2 px-3 pb-2 pt-1 text-[13.5px] transition-colors",
                tab === item.id
                  ? "border-[#5b4ce6] font-semibold text-[#3f35b5]"
                  : "border-transparent text-[#6b7289] hover:text-[#3c4254]"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-8">
        {tab === "investments" ? (
          <InvestmentPipelineView onSwitchToInitiatives={() => selectTab("initiatives")} />
        ) : isLoading ? (
          <p className="text-sm text-gray-400">Loading roadmaps…</p>
        ) : items.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-gray-400 text-sm mb-3">No roadmap items yet.</p>
            {canCreate && (
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="text-indigo-600 hover:underline text-sm"
              >
                Add your first roadmap item →
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-5xl">
            {items.map((item) => (
              <RoadmapCard
                key={item.id}
                model={roadmapCardFromObject(item)}
                onClick={() =>
                  router.push(roadmapDetailPath(orgSlug, workspaceSlug, item.id))
                }
              />
            ))}
          </div>
        )}
      </div>

      {canCreate && showCreate && (
        <CreateRoadmapPanel
          onClose={() => setShowCreate(false)}
          onSuccess={() => {
            setShowCreate(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}
