"use client";

import { isSystemArchitectureObject } from "@/lib/reference-architectures/system-layout";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit2, ExternalLink, MoreHorizontal, Plus, Trash2, X } from "lucide-react";
import type { RoadmapItemProperties, RoadmapSegment, RoadmapTimelineView, RoadmapTrack } from "@minea/types";
import type { MinEAObject } from "@minea/types";
import { objectsApi, relationshipsApi } from "@/lib/api-client";
import { LinkAffectsDialog } from "@/components/strategy/LinkAffectsDialog";
import {
  affectsFromRelationships,
  ROADMAP_AFFECTS_FETCH_TYPES,
  roadmapAffectsTypeBadge,
  syncRoadmapAffectsRelationships,
  type RoadmapAffectsRef,
} from "@/lib/roadmap-affects";
import { recordOpenPath } from "@/lib/record-href";
import { catalogQueryKey } from "@/lib/use-model-catalog";
import { syncRoadmapAlignsToRelationships } from "@/lib/reference-architectures/aligns-to";
import { useTenancy } from "@/lib/tenancy";
import { useAuthQueryEnabled } from "@/lib/use-auth-query-enabled";
import {
  RoadmapTrackSegmentDrawer,
  type RoadmapTimelineDrawer,
} from "@/components/strategy/RoadmapTrackSegmentDrawer";
import { CreateRoadmapPanel } from "@/components/strategy/CreateRoadmapPanel";
import { DeleteRoadmapConfirmDialog } from "@/components/strategy/DeleteRoadmapConfirmDialog";
import { RoadmapTimeline } from "@/components/strategy/RoadmapTimeline";
import { RoadmapTimelineFullscreen } from "@/components/strategy/RoadmapTimelineFullscreen";
import {
  roadmapDetailPath,
  roadmapKindLabel,
  roadmapListPath,
  ROADMAP_STATUS_LABEL,
  ROADMAP_RISK_STYLE,
  INVESTMENT_CATEGORIES,
  defaultInvestmentCategory,
  STRATEGY_LAYER_COLOR,
  TECH_DEBT_EFFORT_LABEL,
  formatRoadmapTimelineLabel,
  roadmapRiskLabel,
  resolveTimelineBinding,
  tracksFromProperties,
} from "@/lib/roadmap-utils";
import { resolveRoadmapSpend } from "@/lib/investment-pipeline";
import { aiRoleLabel } from "@/lib/ai-role-utils";
import { initials } from "@/lib/people-utils";
import { formatCurrency } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/lib/use-permissions";

interface Props {
  roadmapId: string;
  layout?: "page" | "modal";
  onClose?: () => void;
}

export function RoadmapDetailContent({ roadmapId, layout = "page", onClose }: Props) {
  const router = useRouter();
  const { canEdit, canDelete } = usePermissions();
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const queryClient = useQueryClient();
  const enabled = useAuthQueryEnabled();

  const [showEditForm, setShowEditForm] = useState(false);
  const [showAffectsDialog, setShowAffectsDialog] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [timelineFullscreen, setTimelineFullscreen] = useState(false);
  const [timelineDrawer, setTimelineDrawer] = useState<RoadmapTimelineDrawer | null>(null);

  const queryKey = ["object", orgSlug, workspaceSlug, roadmapId] as const;
  const listPath = roadmapListPath(orgSlug, workspaceSlug);
  const fullPagePath = roadmapDetailPath(orgSlug, workspaceSlug, roadmapId);

  const { data: roadmap, isLoading, isError } = useQuery({
    queryKey,
    queryFn: async () => {
      const token = await getToken();
      return objectsApi.get(orgSlug, workspaceSlug, roadmapId, token!);
    },
    enabled,
  });

  const props = (roadmap?.properties ?? {}) as RoadmapItemProperties;
  const tracks = tracksFromProperties(props);
  const timelineBinding = useMemo(() => resolveTimelineBinding(props, tracks), [props, tracks]);
  const kindLabel = roadmapKindLabel(props);
  const ownerName = roadmap?.point_of_contact_name ?? roadmap?.owner_team_name ?? roadmap?.owner;
  const subtitleParts = [kindLabel, roadmap?.owner_team_name ?? roadmap?.owner]
    .filter(Boolean);
  const spend = roadmap ? resolveRoadmapSpend(props) : null;
  const categoryValue = props.investment_category ?? defaultInvestmentCategory(props.roadmap_kind ?? "epic");
  const categoryLabel = INVESTMENT_CATEGORIES.find((c) => c.value === categoryValue)?.label;
  const riskStyle = props.risk ? ROADMAP_RISK_STYLE[props.risk] : null;

  const affectsQueryKey = ["roadmap-affects", orgSlug, workspaceSlug, roadmapId] as const;

  const { data: affectsData } = useQuery({
    queryKey: affectsQueryKey,
    enabled,
    queryFn: async () => {
      const token = await getToken();
      if (!token) return { items: [] as RoadmapAffectsRef[], catalogObjects: [] as { id: string; type: string; properties?: Record<string, unknown> | null }[] };
      const [rels, ...lists] = await Promise.all([
        relationshipsApi.list(orgSlug, workspaceSlug, { from_object_id: roadmapId }, token),
        ...ROADMAP_AFFECTS_FETCH_TYPES.map((type) =>
          objectsApi.list(orgSlug, workspaceSlug, { type }, token)
        ),
      ]);
      const nameById = new Map<string, { name: string; type?: string }>();
      const catalogObjects: { id: string; type: string; properties?: Record<string, unknown> | null }[] = [];
      for (const res of lists) {
        for (const obj of res.items) {
          nameById.set(obj.id, { name: obj.name, type: obj.type });
          catalogObjects.push({ id: obj.id, type: obj.type, properties: obj.properties ?? null });
        }
      }
      return {
        items: affectsFromRelationships(rels, roadmapId, nameById),
        catalogObjects,
      };
    },
  });

  const affectsItems = affectsData?.items ?? [];
  const affectsCatalogObjects = affectsData?.catalogObjects ?? [];

  const alignsToQueryKey = ["roadmap-aligns-to", orgSlug, workspaceSlug, roadmapId] as const;
  const { data: alignsToData } = useQuery({
    queryKey: alignsToQueryKey,
    enabled,
    queryFn: async () => {
      const token = await getToken();
      if (!token) return { alignedIds: [] as string[], patterns: [] as MinEAObject[] };
      const [rels, patternsRes] = await Promise.all([
        relationshipsApi.list(orgSlug, workspaceSlug, { from_object_id: roadmapId, type: "aligns_to" }, token),
        objectsApi.listAll(orgSlug, workspaceSlug, { type: "reference_architecture" }, token),
      ]);
      return {
        alignedIds: rels.filter((r) => r.type === "aligns_to").map((r) => r.to_object_id),
        patterns: patternsRes.items.filter((o) => !isSystemArchitectureObject(o)),
      };
    },
  });
  const alignedPatternIds = alignsToData?.alignedIds ?? [];
  const refArchPatterns = alignsToData?.patterns ?? [];

  const saveAlignsTo = useMutation({
    mutationFn: async (nextIds: string[]) => {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      await syncRoadmapAlignsToRelationships(orgSlug, workspaceSlug, roadmapId, nextIds, token);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: alignsToQueryKey });
      queryClient.invalidateQueries({ queryKey: ["relationships", orgSlug, workspaceSlug, "aligns_to"] });
    },
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey });
    queryClient.invalidateQueries({ queryKey: affectsQueryKey });
    queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "roadmap_item"] });
    queryClient.invalidateQueries({ queryKey: catalogQueryKey(orgSlug, workspaceSlug) });
  };

  const saveAffects = useMutation({
    mutationFn: async (next: RoadmapAffectsRef[]) => {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      await syncRoadmapAffectsRelationships(orgSlug, workspaceSlug, roadmapId, next, token);
    },
    onSuccess: () => {
      setShowAffectsDialog(false);
      refresh();
    },
  });

  const saveTracks = useMutation({
    mutationFn: async (nextTracks: RoadmapTrack[]) => {
      if (!roadmap) throw new Error("Roadmap not loaded");
      const token = await getToken();
      // Tracks replace legacy milestones; clear them on first write.
      const nextProps: RoadmapItemProperties = { ...props, tracks: nextTracks, milestones: [] };
      return objectsApi.update(
        orgSlug,
        workspaceSlug,
        roadmap.id,
        { properties: nextProps as Record<string, unknown> },
        token!
      );
    },
    onSuccess: () => {
      setTimelineDrawer(null);
      refresh();
    },
  });

  const saveTimelineView = useMutation({
    mutationFn: async (view: RoadmapTimelineView) => {
      if (!roadmap) throw new Error("Roadmap not loaded");
      const token = await getToken();
      const nextProps: RoadmapItemProperties = { ...props, timeline_view: view };
      return objectsApi.update(
        orgSlug,
        workspaceSlug,
        roadmap.id,
        { properties: nextProps as Record<string, unknown> },
        token!
      );
    },
    onSuccess: refresh,
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      return objectsApi.delete(orgSlug, workspaceSlug, roadmapId, token!);
    },
    onSuccess: () => {
      setDeleteError(null);
      queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug, "roadmap_item"] });
      if (layout === "modal") {
        onClose?.();
      } else {
        router.push(listPath);
      }
    },
    onError: (err) => {
      setShowDeleteConfirm(false);
      setDeleteError(err instanceof Error ? err.message : "Could not delete roadmap");
    },
  });

  if (isLoading || !enabled) {
    return (
      <p className={cn("text-sm text-gray-400", layout === "page" ? "p-8" : "p-6")}>
        Loading roadmap…
      </p>
    );
  }

  if (isError || !roadmap) {
    return (
      <div className={layout === "page" ? "p-8" : "p-6"}>
        <p className="text-sm text-gray-500">Roadmap item not found.</p>
        {layout === "page" ? (
          <Link href={listPath} className="text-sm text-violet-600 hover:text-violet-700 mt-2 inline-block">
            Back to roadmaps
          </Link>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="text-sm text-violet-600 hover:text-violet-700 mt-2"
          >
            Close
          </button>
        )}
      </div>
    );
  }

  const header = (
    <div
      className={cn(
        "border-b border-gray-200 bg-white flex-shrink-0",
        layout === "page" ? "px-8 pt-6 pb-5" : "px-5 py-4"
      )}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          {layout === "page" ? (
            <nav className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-3 flex items-center gap-1.5">
              <Link href={listPath} className="hover:text-violet-600 transition-colors">
                Strategy
              </Link>
              <span>·</span>
              <span style={{ color: STRATEGY_LAYER_COLOR }}>Roadmap</span>
            </nav>
          ) : (
            <p
              className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-1"
              style={{ color: STRATEGY_LAYER_COLOR }}
            >
              Roadmap item
            </p>
          )}

          <h1
            className={cn(
              "font-semibold text-gray-900 leading-tight",
              layout === "page" ? "text-2xl" : "text-lg"
            )}
          >
            {roadmap.name}
          </h1>
          {subtitleParts.length > 0 && (
            <p className="text-sm text-gray-500 mt-1.5">{subtitleParts.join(" · ")}</p>
          )}
          {deleteError && (
            <p className="text-sm text-red-600 mt-2">{deleteError}</p>
          )}
        </div>

        <div className="flex items-center gap-1 flex-shrink-0">
          {layout === "modal" && (
            <Link
              href={fullPagePath}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-gray-600 rounded-md border border-gray-200 hover:bg-gray-50"
            >
              <ExternalLink size={12} />
              Open full page
            </Link>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => setShowEditForm(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-700 rounded-md border border-gray-200 hover:bg-gray-50 transition-colors"
            >
              <Edit2 size={14} />
              Edit
            </button>
          )}

          {canDelete && (
            <div className={cn("relative", showMenu && "z-[120]")}>
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setShowMenu((v) => !v);
                }}
                className="p-2 rounded-md hover:bg-gray-100 text-gray-500"
                aria-label="More actions"
              >
                <MoreHorizontal size={16} />
              </button>
              {showMenu && (
                <>
                  <div className="fixed inset-0 z-[110]" onClick={() => setShowMenu(false)} />
                  <div className="absolute right-0 top-full mt-1 z-[120] w-40 bg-white rounded-lg border border-gray-200 shadow-lg py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setDeleteError(null);
                        setShowDeleteConfirm(true);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50"
                    >
                      <Trash2 size={14} />
                      Delete
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {layout === "modal" && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-md hover:bg-gray-100 text-gray-500"
              aria-label="Close"
            >
              <X size={18} />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const body = (
    <div
      className={cn(
        "space-y-6",
        layout === "page"
          ? "p-8"
          : "flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-5 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
      )}
    >
      <div className="rounded-xl border border-gray-200 bg-white p-5 space-y-5">
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Status</p>
            <p className="text-sm font-medium text-gray-900 mt-1">
              {ROADMAP_STATUS_LABEL[props.roadmap_status ?? "discovery"] ?? props.roadmap_status}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Timeline</p>
            <p className="text-sm font-medium text-gray-900 mt-1">
              {formatRoadmapTimelineLabel(props)}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Effort</p>
            <p className="text-sm font-medium text-gray-900 mt-1">
              {props.effort_estimate
                ? TECH_DEBT_EFFORT_LABEL[props.effort_estimate] ?? props.effort_estimate.toUpperCase()
                : "—"}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Category</p>
            <p className="text-sm font-medium text-gray-900 mt-1">{categoryLabel ?? "—"}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">AI role</p>
            <p className="text-sm font-medium text-gray-900 mt-1">{aiRoleLabel(props.ai_role)}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Risk</p>
            {props.risk && riskStyle ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 mt-1 rounded-full border px-2.5 py-0.5 text-xs font-medium",
                  riskStyle.pill,
                  riskStyle.text
                )}
              >
                <span className={cn("h-1.5 w-1.5 rounded-full", riskStyle.dot)} />
                {roadmapRiskLabel(props.risk)}
              </span>
            ) : (
              <p className="text-sm font-medium text-gray-900 mt-1">—</p>
            )}
          </div>
        </div>

        {roadmap.description?.trim() && (
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Description</p>
            <p className="text-sm text-gray-700 mt-1.5 leading-relaxed whitespace-pre-wrap">
              {roadmap.description.trim()}
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Outcome</p>
            <p className="text-sm text-gray-700 mt-1.5 leading-relaxed whitespace-pre-wrap">
              {props.outcome?.trim() || "—"}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Owner</p>
            {ownerName ? (
              <div className="flex items-center gap-2 mt-1.5">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-violet-100 text-[11px] font-semibold text-violet-700">
                  {initials(ownerName)}
                </span>
                <span className="text-sm font-medium text-gray-900">{ownerName}</span>
              </div>
            ) : (
              <p className="text-sm font-medium text-gray-900 mt-1.5">—</p>
            )}
          </div>
        </div>

        {spend && spend.amount > 0 && (
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Spend</p>
            <p className="text-sm font-medium text-gray-900 mt-1">
              {formatCurrency(spend.amount)}
              {spend.estimated && <span className="text-xs text-gray-400 ml-1">est</span>}
            </p>
          </div>
        )}

        {props.roadmap_status === "blocked" && props.blocked_reason?.trim() && (
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-red-400">Blocked reason</p>
            <p className="text-sm text-red-700 mt-1">{props.blocked_reason.trim()}</p>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Affects</p>
            <p className="text-xs text-gray-500 mt-0.5">
              Applications, platforms, servers, and capabilities connected to this roadmap item
            </p>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={() => setShowAffectsDialog(true)}
              disabled={saveAffects.isPending}
              className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              <Plus size={13} />
              Add
            </button>
          )}
        </div>
        {affectsItems.length === 0 ? (
          <p className="text-sm text-gray-400 italic mt-3">No affected items linked yet.</p>
        ) : (
          <div className="flex flex-wrap gap-2 mt-3">
            {affectsItems.map((item) => {
              const href = recordOpenPath(
                basePath,
                { id: item.object_id, object: { id: item.object_id, type: item.object_type } },
                affectsCatalogObjects
              );
              return (
                <span
                  key={item.object_id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50/70 px-3 py-1 text-xs text-violet-950"
                >
                  {href ? (
                    <Link href={href} className="font-medium hover:underline">
                      {item.object_name}
                    </Link>
                  ) : (
                    <span className="font-medium">{item.object_name}</span>
                  )}
                  <span className="text-[10px] text-violet-500">
                    {roadmapAffectsTypeBadge(item.object_type)}
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        saveAffects.mutate(affectsItems.filter((a) => a.object_id !== item.object_id))
                      }
                      disabled={saveAffects.isPending}
                      aria-label={"Remove " + item.object_name}
                      className="text-violet-400 hover:text-violet-700 disabled:opacity-50"
                    >
                      <X size={12} />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Aligns to (reference architectures) */}
      <div className="bg-white rounded-xl border border-gray-200 p-4">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
            Aligns to (reference architectures)
          </h3>
          {canEdit && refArchPatterns.filter((p) => !alignedPatternIds.includes(p.id)).length > 0 && (
            <select
              value=""
              disabled={saveAlignsTo.isPending}
              onChange={(e) => {
                const val = e.target.value;
                if (val && !alignedPatternIds.includes(val)) {
                  saveAlignsTo.mutate([...alignedPatternIds, val]);
                }
              }}
              className="text-xs text-indigo-600 border border-dashed border-indigo-300 px-2.5 py-1 rounded-full bg-white hover:bg-indigo-50 cursor-pointer focus:outline-none"
            >
              <option value="">+ Align to reference architecture…</option>
              {refArchPatterns
                .filter((p) => !alignedPatternIds.includes(p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          )}
        </div>
        {alignedPatternIds.length === 0 ? (
          <p className="text-xs text-gray-400">
            Not aligned to a reference architecture yet (optional — routine upgrades and renewals can stay unaligned).
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {alignedPatternIds.map((pid) => {
              const pat = refArchPatterns.find((p) => p.id === pid);
              return (
                <span
                  key={pid}
                  className="inline-flex items-center gap-1.5 text-xs bg-indigo-50 text-indigo-900 border border-indigo-200 px-2.5 py-1 rounded-full"
                >
                  <Link
                    href={`${basePath}/architecture/reference/${pid}`}
                    className="font-medium hover:underline"
                  >
                    {pat?.name ?? "Reference architecture"}
                  </Link>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => saveAlignsTo.mutate(alignedPatternIds.filter((id) => id !== pid))}
                      className="text-indigo-400 hover:text-indigo-800"
                      aria-label={"Unlink " + (pat?.name ?? "reference architecture")}
                    >
                      <X size={12} />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </div>

      <RoadmapTimeline
        tracks={tracks}
        timelineBinding={timelineBinding}
        timelineView={props.timeline_view}
        onTimelineViewChange={canEdit ? (view) => saveTimelineView.mutate(view) : undefined}
        onAddTrack={canEdit ? () => setTimelineDrawer({ mode: "add-track" }) : undefined}
        onEditTrack={canEdit ? (track) => setTimelineDrawer({ mode: "edit-track", track }) : undefined}
        onAddSegment={
          canEdit
            ? (trackId, defaults) =>
                setTimelineDrawer({ mode: "add-segment", trackId, startDate: defaults.startDate })
            : undefined
        }
        onEditSegment={
          canEdit
            ? (trackId, segment) => setTimelineDrawer({ mode: "edit-segment", trackId, segment })
            : undefined
        }
        onExpand={() => setTimelineFullscreen(true)}
        saving={saveTracks.isPending || saveTimelineView.isPending}
      />
    </div>
  );

  const overlays = (
    <>
      {timelineFullscreen && (
        <RoadmapTimelineFullscreen
          title={roadmap.name}
          subtitle={subtitleParts.join(" · ")}
          tracks={tracks}
          timelineBinding={timelineBinding}
          timelineView={props.timeline_view}
          onClose={() => setTimelineFullscreen(false)}
          onTimelineViewChange={canEdit ? (view) => saveTimelineView.mutate(view) : undefined}
          onAddTrack={canEdit ? () => setTimelineDrawer({ mode: "add-track" }) : undefined}
          onEditTrack={canEdit ? (track) => setTimelineDrawer({ mode: "edit-track", track }) : undefined}
          onAddSegment={
            canEdit
              ? (trackId, defaults) =>
                  setTimelineDrawer({ mode: "add-segment", trackId, startDate: defaults.startDate })
              : undefined
          }
          onEditSegment={
            canEdit
              ? (trackId, segment) => setTimelineDrawer({ mode: "edit-segment", trackId, segment })
              : undefined
          }
          saving={saveTracks.isPending || saveTimelineView.isPending}
        />
      )}

      {canEdit && showAffectsDialog && (
        <LinkAffectsDialog
          selected={affectsItems}
          onClose={() => setShowAffectsDialog(false)}
          onApply={(next) => saveAffects.mutate(next)}
        />
      )}

      {canEdit && showEditForm && (
        <CreateRoadmapPanel
          initialValues={roadmap}
          onClose={() => setShowEditForm(false)}
          onSuccess={() => {
            setShowEditForm(false);
            refresh();
          }}
        />
      )}

      {canEdit && timelineDrawer && (
        <RoadmapTrackSegmentDrawer
          state={timelineDrawer}
          tracks={tracks}
          timelineBinding={timelineBinding}
          onClose={() => setTimelineDrawer(null)}
          onSave={(next) => saveTracks.mutate(next)}
          saving={saveTracks.isPending}
        />
      )}

      {canDelete && showDeleteConfirm && roadmap && (
        <DeleteRoadmapConfirmDialog
          roadmap={roadmap}
          tracks={tracks}
          onCancel={() => setShowDeleteConfirm(false)}
          onConfirm={() => deleteMutation.mutate()}
          isPending={deleteMutation.isPending}
        />
      )}
    </>
  );

  if (layout === "modal") {
    return (
      <>
        <div className="flex flex-col min-h-0 flex-1">
          {header}
          {body}
        </div>
        {overlays}
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col min-h-0 bg-gray-50">
        {header}
        {body}
      </div>
      {overlays}
    </>
  );
}
