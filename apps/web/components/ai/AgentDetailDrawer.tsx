"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Eye,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { MinEAObject, ObjectStatus, Relationship } from "@minea/types";
import { objectsApi, relationshipsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { applyCatalogWrite } from "@/lib/use-model-catalog";
import { cn } from "@/lib/utils";
import { BlueprintAlignmentSection } from "@/components/shared/BlueprintAlignmentSection";
import { BusinessDomainPicker } from "@/components/ai/BusinessDomainPicker";
import { resolveDomain } from "@/lib/capabilities";
import { SystemDiagramPreview } from "@/components/application/SystemDiagramPreview";
import { SystemDiagramModal, type NodeLayout } from "@/components/application/SystemDiagram";
import {
  AGENT_STATUS_LABEL,
  type AgentAutonomyKey,
  type AgentReviewKey,
  type AgentStatusKey,
  type AgentViewModel,
  UNASSIGNED_DOMAIN,
} from "@/lib/ai/agents-page";

interface AgentDetailDrawerProps {
  agent: AgentViewModel;
  objects: readonly MinEAObject[];
  relationships: readonly Relationship[];
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
}

const STATUS_PILL_STYLE: Record<AgentStatusKey, string> = {
  live: "bg-emerald-50 text-emerald-700 border-emerald-200",
  pilot: "bg-indigo-50 text-indigo-700 border-indigo-200",
  shadow: "bg-amber-50 text-amber-800 border-amber-300",
  retired: "bg-slate-100 text-slate-600 border-slate-200",
};

const ACCESS_TARGET_TYPES = new Set(["application", "data_object", "data_store", "cloud_service"]);

export function AgentDetailDrawer({
  agent,
  objects,
  relationships,
  canEdit,
  canDelete,
  onClose,
}: AgentDetailDrawerProps) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();

  const [ownerDraft, setOwnerDraft] = useState(agent.owner);
  const [identityDraft, setIdentityDraft] = useState(agent.actsAs?.name ?? "");
  const [costDraft, setCostDraft] = useState(agent.monthlyCost ? String(agent.monthlyCost) : "");
  const [addingAccess, setAddingAccess] = useState<"reads" | "writes" | null>(null);
  const [accessTargetId, setAccessTargetId] = useState("");
  const [showExpandedMap, setShowExpandedMap] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  const nameById = useMemo(
    () => Object.fromEntries(objects.map((o) => [o.id, o.name])),
    [objects]
  );

  const platformChoices = useMemo(
    () =>
      objects
        .filter((o) => o.type === "cloud_service" || o.type === "tool")
        .sort((a, b) => a.name.localeCompare(b.name)),
    [objects]
  );

  const domainChoices = useMemo(
    () =>
      objects
        .filter((o) => o.type === "business_domain")
        .sort((a, b) => a.name.localeCompare(b.name)),
    [objects]
  );
  const agentDomainId = (() => {
    const id = (agent.object.properties ?? {}).domain_id;
    return typeof id === "string" && domainChoices.some((d) => d.id === id) ? id : null;
  })();
  const hasDomain = agent.businessArea !== UNASSIGNED_DOMAIN;

  const saveDomain = (domainId: string | null) =>
    // Linking a real domain clears any legacy free-text business_area so it can't shadow it.
    patchAgent({ properties: { domain_id: domainId, business_area: null } });

  const handleCreateDomain = async (name: string) => {
    const token = await getToken();
    if (!token || !orgSlug || !workspaceSlug) return;
    const resolved = resolveDomain(name, objects);
    if ("id" in resolved) {
      await saveDomain(resolved.id);
      return;
    }
    if (!("create" in resolved)) return;
    setSavingNote(true);
    try {
      const created = await objectsApi.create(
        orgSlug,
        workspaceSlug,
        { type: "business_domain", name: resolved.create, status: "active", properties: {} },
        token
      );
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: created });
      const updated = await objectsApi.update(
        orgSlug,
        workspaceSlug,
        agent.id,
        {
          properties: {
            ...(agent.object.properties ?? {}),
            domain_id: created.id,
            business_area: null,
          },
        },
        token
      );
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: updated });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
    } finally {
      setSavingNote(false);
    }
  };

  const modelChoices = useMemo(
    () =>
      objects
        .filter((o) => o.type === "ai_model")
        .sort((a, b) => a.name.localeCompare(b.name)),
    [objects]
  );

  const accessChoices = useMemo(
    () =>
      objects
        .filter((o) => o.id !== agent.id && ACCESS_TARGET_TYPES.has(o.type))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [objects, agent.id]
  );

  const agentRelationships = useMemo(
    () =>
      relationships.filter(
        (r) => r.from_object_id === agent.id || r.to_object_id === agent.id
      ),
    [relationships, agent.id]
  );

  const patchAgent = async (patch: {
    status?: ObjectStatus;
    owner?: string;
    properties?: Record<string, unknown>;
  }) => {
    const token = await getToken();
    if (!token || !orgSlug || !workspaceSlug) return;
    setSavingNote(true);
    try {
      const updated = await objectsApi.update(
        orgSlug,
        workspaceSlug,
        agent.id,
        {
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.owner !== undefined ? { owner: patch.owner } : {}),
          ...(patch.properties
            ? { properties: { ...(agent.object.properties ?? {}), ...patch.properties } }
            : {}),
        },
        token
      );
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: updated });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
    } finally {
      setSavingNote(false);
    }
  };

  const handleStatusPick = (next: AgentStatusKey) => {
    const apiStatus =
      next === "live"
        ? "active"
        : next === "pilot"
          ? "under_evaluation"
          : next === "retired"
            ? "retired"
            : "active";
    patchAgent({
      status: apiStatus,
      properties: {
        agent_status: next,
        ...(next === "live" ? { review_status: "approved" } : {}),
      },
    });
  };

  const handleReplaceSingleRel = async (relType: "built_on" | "uses_model", targetId: string) => {
    const token = await getToken();
    if (!token || !orgSlug || !workspaceSlug) return;
    setSavingNote(true);
    try {
      const existing = relationships.filter(
        (r) => r.type === relType && r.from_object_id === agent.id
      );
      for (const rel of existing) {
        await relationshipsApi.delete(orgSlug, workspaceSlug, rel.id, token);
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: rel.id });
      }
      if (targetId) {
        const target = objects.find((o) => o.id === targetId);
        if (target) {
          const created = await relationshipsApi.create(
            orgSlug,
            workspaceSlug,
            {
              type: relType,
              from_object_id: agent.id,
              from_type: "agent",
              to_object_id: target.id,
              to_type: target.type,
            },
            token
          );
          applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: created });
        }
      }
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
    } finally {
      setSavingNote(false);
    }
  };

  const handleAddAccess = async () => {
    if (!addingAccess || !accessTargetId) return;
    const token = await getToken();
    if (!token || !orgSlug || !workspaceSlug) return;
    const target = objects.find((o) => o.id === accessTargetId);
    if (!target) return;
    setSavingNote(true);
    try {
      const created = await relationshipsApi.create(
        orgSlug,
        workspaceSlug,
        {
          type: addingAccess,
          from_object_id: agent.id,
          from_type: "agent",
          to_object_id: target.id,
          to_type: target.type,
        },
        token
      );
      applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: created });
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
      setAddingAccess(null);
      setAccessTargetId("");
    } finally {
      setSavingNote(false);
    }
  };

  const handleRemoveAccess = async (relId: string) => {
    const token = await getToken();
    if (!token || !orgSlug || !workspaceSlug) return;
    await relationshipsApi.delete(orgSlug, workspaceSlug, relId, token);
    applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: relId });
    queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
  };

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");
      await objectsApi.delete(orgSlug, workspaceSlug, agent.id, token);
    },
    onSuccess: () => {
      if (orgSlug && workspaceSlug) {
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeId: agent.id });
      }
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
      onClose();
    },
  });

  const handleLayoutSave = async (layout: NodeLayout) => {
    await patchAgent({ properties: { node_layout: layout } });
  };

  const handleResetLayout = async () => {
    await patchAgent({ properties: { node_layout: null } });
  };

  const initials = agent.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <>
      <div className="fixed inset-0 z-[150] bg-black/20" onClick={onClose} />
      <aside
        data-testid="agent-detail-drawer"
        className="fixed inset-y-0 right-0 z-[160] w-full max-w-[560px] bg-white shadow-2xl border-l border-[#e6e8ee] flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#eceef4] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#5b4ce6] text-white font-bold text-[13px] flex items-center justify-center shrink-0">
              {initials || "AI"}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[16px] font-bold text-[#1c2230] truncate">{agent.name}</h2>
                <span
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                    STATUS_PILL_STYLE[agent.status]
                  )}
                >
                  {AGENT_STATUS_LABEL[agent.status]}
                </span>
              </div>
              <p className="text-[12px] text-[#6b7289] mt-0.5">
                AI agent · {agent.businessArea}
                {savingNote && (
                  <span className="ml-2 inline-flex items-center gap-1 text-[#5b4ce6]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Saving…
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {canDelete && !confirmDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="p-1.5 rounded-lg text-[#8b90a0] hover:bg-red-50 hover:text-red-600"
                title="Delete agent"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            {canDelete && confirmDelete && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate()}
                  className="font-semibold text-red-700 hover:underline"
                >
                  Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="text-slate-500 ml-1"
                >
                  Cancel
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#8b90a0] hover:bg-[#f2f4f8]"
              aria-label="Close drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Governance gap banner */}
          {agent.governanceGaps.length > 0 && (
            <div
              data-testid="agent-governance-gaps-banner"
              className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-3 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-semibold text-amber-950">
                  {agent.governanceGaps.length} governance{" "}
                  {agent.governanceGaps.length === 1 ? "gap" : "gaps"}
                </p>
                <p className="text-[12px] text-amber-900/90 mt-0.5">
                  {agent.governanceGaps.join(" · ")}
                </p>
              </div>
            </div>
          )}

          {/* Governance fields */}
          <section className="space-y-3">
            <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#8b90a0]">
              Governance
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Status */}
              <div>
                <label className="block text-[11.5px] text-[#6b7289] mb-1">Status</label>
                <div className="flex flex-wrap gap-1">
                  {(["shadow", "pilot", "live", "retired"] as AgentStatusKey[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => handleStatusPick(st)}
                      className={cn(
                        "rounded-md border px-2 py-1 text-[11.5px] font-medium transition-colors",
                        agent.status === st
                          ? STATUS_PILL_STYLE[st]
                          : "border-[#e6e8ee] bg-white text-[#6b7289] hover:bg-[#f6f7fa]"
                      )}
                    >
                      {st === "shadow" ? "Shadow" : AGENT_STATUS_LABEL[st]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Owner */}
              <div>
                <label className="block text-[11.5px] text-[#6b7289] mb-1">Owner</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={ownerDraft}
                  onChange={(e) => setOwnerDraft(e.target.value)}
                  onBlur={() => {
                    if (ownerDraft.trim() !== agent.owner) {
                      patchAgent({ owner: ownerDraft.trim() });
                    }
                  }}
                  placeholder="+ Assign owner…"
                  className={cn(
                    "w-full h-8 rounded-lg border px-2.5 text-[12.5px] focus:outline-none focus:border-[#5b4ce6]",
                    !ownerDraft.trim()
                      ? "border-dashed border-amber-300 bg-amber-50/40 text-amber-900 placeholder:text-amber-700"
                      : "border-[#e2e5ee] bg-white text-[#1c2230]"
                  )}
                />
              </div>

              {/* Business domain */}
              <div>
                <label className="block text-[11.5px] text-[#6b7289] mb-1">Business domain</label>
                <BusinessDomainPicker
                  domains={domainChoices}
                  selectedDomainId={agentDomainId}
                  displayLabel={hasDomain ? agent.businessArea : "+ Set business domain…"}
                  hasValue={hasDomain}
                  canEdit={canEdit}
                  onSelect={(id) => saveDomain(id)}
                  onCreate={handleCreateDomain}
                  onClear={() => saveDomain(null)}
                />
              </div>

              {/* Monthly cost */}
              <div>
                <label className="block text-[11.5px] text-[#6b7289] mb-1">Est. monthly cost</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    disabled={!canEdit}
                    value={costDraft}
                    onChange={(e) => setCostDraft(e.target.value)}
                    onBlur={() => {
                      const num = Number(costDraft);
                      const cleanNum = Number.isFinite(num) && num >= 0 ? Math.round(num) : 0;
                      if (cleanNum !== agent.monthlyCost) {
                        patchAgent({ properties: { monthly_cost: cleanNum } });
                      }
                    }}
                    placeholder="0"
                    className="w-28 h-8 rounded-lg border border-[#e2e5ee] bg-white px-2.5 text-[12.5px] font-medium text-[#1c2230] focus:outline-none focus:border-[#5b4ce6]"
                  />
                  <span className="text-[11.5px] text-[#8b90a0]">
                    / mo {agent.annualCost > 0 ? `($${agent.annualCost.toLocaleString("en-US")}/yr)` : ""}
                  </span>
                </div>
              </div>

              {/* Autonomy */}
              <div>
                <label className="block text-[11.5px] text-[#6b7289] mb-1">Autonomy</label>
                <select
                  disabled={!canEdit}
                  value={agent.autonomy}
                  onChange={(e) =>
                    patchAgent({ properties: { autonomy: e.target.value as AgentAutonomyKey } })
                  }
                  className="w-full h-8 rounded-lg border border-[#e2e5ee] bg-white px-2 text-[12.5px] text-[#1c2230] focus:outline-none focus:border-[#5b4ce6]"
                >
                  <option value="assists">Assists only</option>
                  <option value="human_in_loop">Human-in-the-loop</option>
                  <option value="autonomous">Runs autonomously</option>
                </select>
              </div>

              {/* Identity (Acts as) */}
              <div>
                <label className="block text-[11.5px] text-[#6b7289] mb-1">Identity (Acts as)</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={identityDraft}
                  onChange={(e) => setIdentityDraft(e.target.value)}
                  onBlur={() => {
                    const trimmed = identityDraft.trim();
                    if (trimmed !== (agent.actsAs?.name ?? "")) {
                      patchAgent({
                        properties: {
                          acts_as: trimmed
                            ? { type: "service_account", name: trimmed }
                            : null,
                        },
                      });
                    }
                  }}
                  placeholder="Missing — add service account…"
                  className={cn(
                    "w-full h-8 rounded-lg border px-2.5 text-[12.5px] focus:outline-none focus:border-[#5b4ce6]",
                    !identityDraft.trim()
                      ? "border-amber-200 bg-amber-50/50 text-amber-900 placeholder:text-amber-700"
                      : "border-[#e2e5ee] bg-white text-[#1c2230]"
                  )}
                />
              </div>

              {/* Security / ARB review */}
              <div className="sm:col-span-2">
                <label className="block text-[11.5px] text-[#6b7289] mb-1">Security / ARB review</label>
                <select
                  disabled={!canEdit}
                  value={agent.reviewStatus}
                  onChange={(e) =>
                    patchAgent({ properties: { review_status: e.target.value as AgentReviewKey } })
                  }
                  className="w-full h-8 rounded-lg border border-[#e2e5ee] bg-white px-2 text-[12.5px] text-[#1c2230] focus:outline-none focus:border-[#5b4ce6]"
                >
                  <option value="not_reviewed">Not reviewed</option>
                  <option value="in_review">In review</option>
                  <option value="approved">Approved</option>
                </select>
              </div>
            </div>
          </section>

          {/* Shared Blueprint Alignment & Slot Mapping */}
          {/* Architecture & Blueprint: technical stack + shared Blueprint slot mapping */}
          <BlueprintAlignmentSection
            object={agent.object}
            objects={objects}
            relationships={relationships}
            canEdit={canEdit}
            stackHeader={
              <div
                data-testid="agent-stack-fields"
                className="grid grid-cols-1 sm:grid-cols-2 gap-3"
              >
                {/* Platform */}
                <div>
                  <label className="block text-[11.5px] text-[#6b7289] mb-1">Platform (Built with)</label>
                  <select
                    disabled={!canEdit}
                    value={agent.platforms[0]?.id ?? ""}
                    onChange={(e) => handleReplaceSingleRel("built_on", e.target.value)}
                    className="w-full h-8 rounded-lg border border-[#e2e5ee] bg-white px-2 text-[12.5px] text-[#1c2230] focus:outline-none focus:border-[#5b4ce6]"
                  >
                    <option value="">Select platform…</option>
                    {platformChoices.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* AI Model */}
                <div>
                  <label className="block text-[11.5px] text-[#6b7289] mb-1">AI Model</label>
                  <select
                    disabled={!canEdit}
                    value={agent.models[0]?.id ?? ""}
                    onChange={(e) => handleReplaceSingleRel("uses_model", e.target.value)}
                    className="w-full h-8 rounded-lg border border-[#e2e5ee] bg-white px-2 text-[12.5px] text-[#1c2230] focus:outline-none focus:border-[#5b4ce6]"
                  >
                    <option value="">Select AI model…</option>
                    {modelChoices.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            }
          />

          {/* Blast Radius — Systems & Data Access */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#8b90a0]">
                Blast radius — Systems &amp; data access
              </h3>
              {canEdit && (
                <div className="flex items-center gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => setAddingAccess(addingAccess === "reads" ? null : "reads")}
                    className="inline-flex items-center gap-0.5 font-medium text-[#5b4ce6] hover:underline"
                  >
                    <Plus className="w-3 h-3" /> Read
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddingAccess(addingAccess === "writes" ? null : "writes")}
                    className="inline-flex items-center gap-0.5 font-medium text-red-600 hover:underline"
                  >
                    <Plus className="w-3 h-3" /> Write
                  </button>
                </div>
              )}
            </div>

            {addingAccess && (
              <div className="flex items-center gap-2 rounded-lg border border-[#d9dcf0] bg-[#f7f6ff] p-2">
                <select
                  value={accessTargetId}
                  onChange={(e) => setAccessTargetId(e.target.value)}
                  className="flex-1 h-7 rounded-md border border-[#d5d8e2] bg-white px-2 text-[12px]"
                >
                  <option value="">
                    Pick system or business object to {addingAccess === "reads" ? "read" : "write"}…
                  </option>
                  {accessChoices.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!accessTargetId}
                  onClick={handleAddAccess}
                  className="h-7 rounded-md bg-[#5b4ce6] px-2.5 text-[12px] font-semibold text-white disabled:opacity-50"
                >
                  Link
                </button>
                <button
                  type="button"
                  onClick={() => setAddingAccess(null)}
                  className="text-[12px] text-[#6b7289] px-1"
                >
                  Cancel
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-[#e6e8ee] bg-[#fafbfd] p-3">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#6b7289] mb-2">
                  <Eye className="w-3.5 h-3.5" /> Reads
                </div>
                {agent.reads.length === 0 ? (
                  <p className="text-[12px] text-[#8b90a0]">None linked</p>
                ) : (
                  <ul className="space-y-1.5">
                    {agent.reads.map((item) => (
                      <li
                        key={item.relationshipId}
                        className="flex items-center justify-between gap-1.5 text-[12.5px] text-[#1c2230]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />
                          <span className="truncate font-medium">{item.name}</span>
                          {item.sensitivityLabel && (
                            <span className="rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 text-[10px] font-semibold text-indigo-700">
                              {item.sensitivityLabel}
                            </span>
                          )}
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleRemoveAccess(item.relationshipId)}
                            className="text-[#a0a5b5] hover:text-red-600"
                            aria-label="Remove read link"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-red-200/80 bg-red-50/40 p-3">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-red-700 mb-2">
                  <Pencil className="w-3.5 h-3.5" /> Writes / Changes
                </div>
                {agent.writes.length === 0 ? (
                  <p className="text-[12px] text-[#8b90a0]">Read-only</p>
                ) : (
                  <ul className="space-y-1.5">
                    {agent.writes.map((item) => (
                      <li
                        key={item.relationshipId}
                        className="flex items-center justify-between gap-1.5 text-[12.5px] text-[#1c2230]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                          <span className="truncate font-medium">{item.name}</span>
                          {item.sensitivityLabel && (
                            <span className="rounded bg-red-100 border border-red-200 px-1.5 py-0.2 text-[10px] font-semibold text-red-800">
                              {item.sensitivityLabel}
                            </span>
                          )}
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleRemoveAccess(item.relationshipId)}
                            className="text-[#a0a5b5] hover:text-red-600"
                            aria-label="Remove write link"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>

          {/* Relationship Map */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#8b90a0]">
                Relationship map
              </h3>
            </div>
            <SystemDiagramPreview
              system={agent.object}
              relationships={agentRelationships}
              nameById={nameById}
              onExpand={() => setShowExpandedMap(true)}
              emptyHint="Link platforms, models, reference architecture slots, or data access to see the relationship map."
            />
          </section>
        </div>

        <div className="px-5 py-3 border-t border-[#eceef4] bg-[#fafbfd] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#1c2230] px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[#2c3347]"
          >
            Done
          </button>
        </div>
      </aside>

      {showExpandedMap && (
        <SystemDiagramModal
          system={agent.object}
          relationships={agentRelationships}
          objects={[...objects]}
          heading="AI agent relationships"
          onClose={() => setShowExpandedMap(false)}
          onLayoutSave={handleLayoutSave}
          onResetLayout={handleResetLayout}
        />
      )}
    </>
  );
}
