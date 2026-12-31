"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  GitBranch,
  Layers,
  Loader2,
  Sparkles,
  Unlink,
} from "lucide-react";
import type { MinEAObject, Relationship } from "@minea/types";
import { objectsApi, relationshipsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { applyCatalogWrite } from "@/lib/use-model-catalog";
import { cn } from "@/lib/utils";
import {
  approvedBlueprintChoices,
  readBlueprintVersionMeta,
} from "@/lib/reference-architectures/versioning";
import {
  computeSlotMappingSummary,
  planVersionUpgrade,
  SLOT_CANDIDATE_TYPES,
  suggestPrefillSlots,
  withUpdatedBlueprintSlot,
  type BlueprintSlotRow,
} from "@/lib/reference-architectures/slot-mapping";
import { BLUEPRINTS_HUB_PATH } from "@/lib/architecture-nav";
import { BlueprintSlotPicker } from "@/components/shared/BlueprintSlotPicker";

interface BlueprintAlignmentSectionProps {
  object: MinEAObject;
  objects: readonly MinEAObject[];
  relationships: readonly Relationship[];
  canEdit?: boolean;
  /** Compact opt-in presentation for Applications when no blueprint is linked yet. */
  optIn?: boolean;
  /**
   * Optional content rendered above the Reference architecture alignment card inside one shared
   * "Architecture & Blueprint" section (e.g. an AI agent's Platform & AI Model).
   */
  stackHeader?: ReactNode;
  onChanged?: () => void;
}

const DRIFT_BADGE = {
  aligned: {
    label: "Aligned",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  partial: {
    label: "Partial / Drift",
    className: "bg-amber-50 text-amber-800 border-amber-200",
  },
  off_pattern: {
    label: "Off-pattern",
    className: "bg-red-50 text-red-700 border-red-200",
  },
} as const;

export function BlueprintAlignmentSection({
  object,
  objects,
  relationships,
  canEdit = true,
  optIn = false,
  stackHeader,
  onChanged,
}: BlueprintAlignmentSectionProps) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const queryClient = useQueryClient();

  const [highlightedNewBlocks, setHighlightedNewBlocks] = useState<Set<string>>(new Set());
  const [pickingOpen, setPickingOpen] = useState(false);
  const [busySlotId, setBusySlotId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const approvedChoices = useMemo(() => approvedBlueprintChoices(objects), [objects]);
  const summary = useMemo(
    () => computeSlotMappingSummary(object, objects, relationships, highlightedNewBlocks),
    [object, objects, relationships, highlightedNewBlocks]
  );

  const candidateObjects = useMemo(
    () =>
      objects
        .filter((o) => o.id !== object.id && SLOT_CANDIDATE_TYPES.has(o.type))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [objects, object.id]
  );

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
    queryClient.invalidateQueries({ queryKey: ["relationships", orgSlug, workspaceSlug] });
    queryClient.invalidateQueries({ queryKey: ["object", orgSlug, workspaceSlug, object.id] });
    onChanged?.();
  };

  // Assign an approved blueprint (with smart pre-fill)
  const assignMutation = useMutation({
    mutationFn: async (blueprintId: string) => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      const targetBp = objects.find((o) => o.id === blueprintId);
      if (!targetBp) throw new Error("Reference architecture not found");

      // Remove any existing aligns_to links from this object to a blueprint
      const existingAligns = relationships.filter(
        (r) => r.type === "aligns_to" && r.from_object_id === object.id && r.to_type === "reference_architecture"
      );
      for (const rel of existingAligns) {
        await relationshipsApi.delete(orgSlug, workspaceSlug, rel.id, token);
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: rel.id });
      }

      const createdAlign = await relationshipsApi.create(
        orgSlug,
        workspaceSlug,
        {
          type: "aligns_to",
          from_object_id: object.id,
          from_type: object.type,
          to_object_id: blueprintId,
          to_type: "reference_architecture",
        },
        token
      );
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: createdAlign });

      // Smart pre-fill obvious slots from existing built_on / uses_model / reads / writes links
      const prefill = suggestPrefillSlots(object, targetBp, objects, relationships);
      for (const item of prefill) {
        try {
          const createdSlotRel = await relationshipsApi.create(
            orgSlug,
            workspaceSlug,
            {
              type: "uses",
              from_object_id: object.id,
              from_type: object.type,
              to_object_id: item.target.id,
              to_type: item.target.type,
              attributes: {
                blueprint_id: blueprintId,
                blueprint_block_id: item.blockId,
                blueprint_block_name: item.blockName,
              },
            },
            token
          );
          applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: createdSlotRel });
        } catch {
          // Ignore individual prefill failures (e.g. duplicate relationship)
        }
      }
    },
    onSuccess: () => {
      setErrorMsg(null);
      setPickingOpen(false);
      setHighlightedNewBlocks(new Set());
      refreshAll();
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  // Unlink blueprint
  const unlinkMutation = useMutation({
    mutationFn: async () => {
      if (!summary) return;
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      await relationshipsApi.delete(orgSlug, workspaceSlug, summary.alignsToRel.id, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: summary.alignsToRel.id });
    },
    onSuccess: () => {
      setErrorMsg(null);
      setHighlightedNewBlocks(new Set());
      refreshAll();
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  // Upgrade to newer approved version (carrying over matching block IDs)
  const upgradeMutation = useMutation({
    mutationFn: async () => {
      if (!summary || !summary.newerApprovedVersion) return;
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      const fromBp = summary.blueprint;
      const toBp = summary.newerApprovedVersion;
      const plan = planVersionUpgrade(object, fromBp, toBp, relationships);

      // 1. Replace aligns_to link
      await relationshipsApi.delete(orgSlug, workspaceSlug, summary.alignsToRel.id, token);
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: summary.alignsToRel.id });

      const newAlign = await relationshipsApi.create(
        orgSlug,
        workspaceSlug,
        {
          type: "aligns_to",
          from_object_id: object.id,
          from_type: object.type,
          to_object_id: toBp.id,
          to_type: "reference_architecture",
        },
        token
      );
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: newAlign });

      // 2. Carry over slot overrides for matching block IDs
      if (Object.keys(plan.carriedOverrides).length > 0) {
        let nextProps = { ...(object.properties ?? {}) };
        for (const [blockId, ov] of Object.entries(plan.carriedOverrides)) {
          nextProps = withUpdatedBlueprintSlot(nextProps, toBp.id, blockId, ov);
        }
        const updatedObj = await objectsApi.update(
          orgSlug,
          workspaceSlug,
          object.id,
          { properties: nextProps },
          token
        );
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: updatedObj });
      }

      return plan.newBlockIds;
    },
    onSuccess: (newBlockIds) => {
      setErrorMsg(null);
      setHighlightedNewBlocks(new Set(newBlockIds ?? []));
      refreshAll();
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  // Update a single slot: pick an object, mark bypassed, mark N/A, or clear
  const handleSlotChange = async (slot: BlueprintSlotRow, value: string) => {
    if (!summary || !orgSlug || !workspaceSlug) return;
    setBusySlotId(slot.blockId);
    setErrorMsg(null);
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");

      // Re-picking the current value is a no-op (avoids needless delete/recreate).
      if (value !== "__unmapped__" && value !== "" && value === slot.targetObject?.id && slot.status === "mapped") return;
      if (value === "__bypassed__" && slot.status === "bypassed") return;
      if (value === "__na__" && slot.status === "na") return;

      // Delete existing slot-tagged uses relationship if present
      if (slot.relationship) {
        await relationshipsApi.delete(orgSlug, workspaceSlug, slot.relationship.id, token);
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: slot.relationship.id });
      }

      if (value === "" || value === "__unmapped__") {
        const nextProps = withUpdatedBlueprintSlot(object.properties, summary.blueprint.id, slot.blockId, null);
        const updated = await objectsApi.update(orgSlug, workspaceSlug, object.id, { properties: nextProps }, token);
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: updated });
      } else if (value === "__bypassed__" || value === "__na__") {
        const nextStatus = value === "__bypassed__" ? "bypassed" : "na";
        const nextProps = withUpdatedBlueprintSlot(object.properties, summary.blueprint.id, slot.blockId, {
          status: nextStatus,
        });
        const updated = await objectsApi.update(orgSlug, workspaceSlug, object.id, { properties: nextProps }, token);
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: updated });
      } else {
        const target = candidateObjects.find((o) => o.id === value);
        if (!target) throw new Error("Target system not found");
        // Clear any bypassed/na override first
        const nextProps = withUpdatedBlueprintSlot(object.properties, summary.blueprint.id, slot.blockId, null);
        const updated = await objectsApi.update(orgSlug, workspaceSlug, object.id, { properties: nextProps }, token);
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: updated });

        const createdRel = await relationshipsApi.create(
          orgSlug,
          workspaceSlug,
          {
            type: "uses",
            from_object_id: object.id,
            from_type: object.type,
            to_object_id: target.id,
            to_type: target.type,
            attributes: {
              blueprint_id: summary.blueprint.id,
              blueprint_block_id: slot.blockId,
              blueprint_block_name: slot.blockName,
            },
          },
          token
        );
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: createdRel });
      }
      refreshAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update slot");
    } finally {
      setBusySlotId(null);
    }
  };

  const frame = (content: React.ReactElement) =>
    stackHeader ? (
      <section
        data-testid="architecture-blueprint-section"
        className="rounded-xl border border-[#e6e8ee] bg-white overflow-hidden"
      >
        <div className="px-3.5 pt-3 pb-3 bg-[#fafbfd] border-b border-[#eceef4]">
          <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#8b90a0]">
            Architecture &amp; Reference architecture
          </h3>
          <div className="mt-2.5">{stackHeader}</div>
        </div>
        <div className="[&>[data-testid=blueprint-alignment-section]]:rounded-none [&>[data-testid=blueprint-alignment-section]]:border-0">
          {content}
        </div>
      </section>
    ) : (
      content
    );

  // Unlinked state
  if (!summary) {
    return frame(
      <div
        data-testid="blueprint-alignment-section"
        className="rounded-xl border border-[#e6e8ee] bg-[#fafbfd] p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 text-[#5b4ce6] shrink-0" />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6b7289]">
                Reference architecture alignment
              </p>
              <p className="text-[12px] text-[#6b7289] mt-0.5">
                {optIn
                  ? "Optional — link to an approved reference architecture to track slot compliance."
                  : "Not linked to an approved reference architecture yet."}
              </p>
            </div>
          </div>
          {canEdit && !pickingOpen && (
            <button
              type="button"
              data-testid="assign-blueprint-btn"
              onClick={() => setPickingOpen(true)}
              className="shrink-0 rounded-lg border border-[#d9dcf0] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#5b4ce6] hover:bg-[#f4f2ff]"
            >
              + Assign reference architecture
            </button>
          )}
        </div>

        {canEdit && pickingOpen && (
          <div className="mt-3 pt-3 border-t border-[#e6e8ee] space-y-2">
            {approvedChoices.length === 0 ? (
              <p className="text-[12px] text-[#6b7289]">
                No approved reference architectures yet. Open{" "}
                <Link
                  href={`${basePath}${BLUEPRINTS_HUB_PATH}`}
                  className="font-medium text-[#5b4ce6] hover:underline"
                >
                  Reference architectures
                </Link>{" "}
                and approve a version (v1) to make it selectable here.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  data-testid="blueprint-picker-select"
                  defaultValue=""
                  disabled={assignMutation.isPending}
                  onChange={(e) => {
                    if (e.target.value) assignMutation.mutate(e.target.value);
                  }}
                  className="flex-1 min-w-[200px] h-8 rounded-lg border border-[#d5d8e2] bg-white px-2.5 text-[12.5px] text-[#1c2230]"
                >
                  <option value="" disabled>
                    Select an approved reference architecture…
                  </option>
                  {approvedChoices.map((c) => (
                    <option key={c.blueprint.id} value={c.blueprint.id}>
                      {c.blueprint.name} (v{c.version} · Approved)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setPickingOpen(false)}
                  className="text-[12px] text-[#6b7289] hover:text-[#1c2230] px-2 py-1"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
        {errorMsg && <p className="mt-2 text-[12px] text-[#b42318]">{errorMsg}</p>}
      </div>
    );
  }

  const driftMeta = DRIFT_BADGE[summary.driftStatus];
  const bpMeta = readBlueprintVersionMeta(summary.blueprint);

  return frame(
    <div
      data-testid="blueprint-alignment-section"
      className="rounded-xl border border-[#e6e8ee] bg-white overflow-hidden"
    >
      {/* Header */}
      <div className="px-3.5 py-3 bg-[#fafbfd] border-b border-[#eceef4] flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#5b4ce6]" />
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#6b7289]">
              Reference architecture alignment
            </span>
            <span
              data-testid="blueprint-drift-badge"
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                driftMeta.className
              )}
            >
              {summary.driftStatus === "aligned" ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <AlertTriangle className="w-3 h-3" />
              )}
              {summary.mappedCount}/{summary.requiredCount} slots · {driftMeta.label}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Link
              href={`${basePath}${BLUEPRINTS_HUB_PATH}/${summary.blueprint.id}`}
              className="text-[13.5px] font-semibold text-[#1c2230] hover:text-[#5b4ce6] inline-flex items-center gap-1"
            >
              {summary.blueprint.name}
              <ArrowUpRight className="w-3.5 h-3.5 text-[#8b90a0]" />
            </Link>
            <span className="inline-flex items-center gap-1 rounded-md border border-[#dfe2ec] bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#4b5163]">
              <GitBranch className="w-3 h-3 text-[#6b7289]" />
              v{bpMeta.version}
              {bpMeta.lifecycleStatus === "superseded" ? " · Superseded" : ""}
            </span>
          </div>
        </div>

        {canEdit && (
          <button
            type="button"
            title="Unlink reference architecture"
            disabled={unlinkMutation.isPending}
            onClick={() => unlinkMutation.mutate()}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-[#6b7289] hover:bg-[#f0f2f7] hover:text-[#b42318]"
          >
            <Unlink className="w-3 h-3" />
            Unlink
          </button>
        )}
      </div>

      {/* Version drift banner (v2 available) */}
      {summary.newerApprovedVersion && (
        <div
          data-testid="blueprint-version-drift-banner"
          className="px-3.5 py-2.5 bg-amber-50/90 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 text-[12px] text-amber-900">
            <span className="inline-flex items-center rounded-full bg-amber-200/80 px-2 py-0.5 text-[11px] font-semibold text-amber-950">
              v{summary.newerApprovedVersionNumber} available
            </span>
            <span>
              A newer approved version of <strong>{summary.blueprint.name}</strong> is published.
            </span>
          </div>
          {canEdit && (
            <button
              type="button"
              data-testid="upgrade-blueprint-version-btn"
              disabled={upgradeMutation.isPending}
              onClick={() => upgradeMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
            >
              {upgradeMutation.isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              Upgrade to v{summary.newerApprovedVersionNumber}
            </button>
          )}
        </div>
      )}

      {/* Harness / Blueprint Slots list */}
      <div className="divide-y divide-[#f0f1f6]">
        {summary.slots.map((slot) => {
          const isBusy = busySlotId === slot.blockId;

          return (
            <div
              key={slot.blockId}
              data-testid={`blueprint-slot-${slot.blockId}`}
              className={cn(
                "px-3.5 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-[12.5px]",
                slot.isNewInVersion && "bg-indigo-50/50"
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "w-2 h-2 rounded-full shrink-0",
                      slot.status === "mapped"
                        ? "bg-emerald-500"
                        : slot.status === "bypassed"
                          ? "bg-red-500"
                          : slot.status === "na"
                            ? "bg-slate-300"
                            : "bg-amber-400"
                    )}
                  />
                  <span className="font-medium text-[#1c2230] truncate">{slot.blockName}</span>
                  {slot.isNewInVersion && (
                    <span className="rounded-full bg-indigo-100 px-1.5 py-0.2 text-[10px] font-semibold text-indigo-700">
                      New in v{bpMeta.version}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#8b90a0] pl-3.5 truncate">{slot.layerName}</p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {canEdit ? (
                  <BlueprintSlotPicker
                    slot={slot}
                    candidates={candidateObjects}
                    canEdit={canEdit}
                    busy={isBusy}
                    onChoose={(value) => void handleSlotChange(slot, value)}
                  />
                ) : (
                  <span className="text-[12px] text-[#4b5163]">
                    {slot.status === "mapped" && slot.targetObject
                      ? slot.targetObject.name
                      : slot.status === "bypassed"
                        ? "Bypassed"
                        : slot.status === "na"
                          ? "N/A"
                          : "Unmapped"}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {errorMsg && (
        <div className="px-3.5 py-2 bg-red-50 border-t border-red-100 text-[12px] text-red-700">
          {errorMsg}
        </div>
      )}
    </div>
  );
}
