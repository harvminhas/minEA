"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, Loader2, Plus, Trash2, X } from "lucide-react";
import type { MinEAObject } from "@minea/types";
import { objectsApi, relationshipsApi } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { useTenancy } from "@/lib/tenancy";
import { applyCatalogWrite } from "@/lib/use-model-catalog";
import type { AgentStatusKey } from "@/lib/ai/agents-page";
import { resolveDomain } from "@/lib/capabilities";

interface DraftAgentCard {
  key: string;
  name: string;
  status: AgentStatusKey;
  platformId: string;
  businessDomain: string;
  owner: string;
}

interface AddAgentsModalProps {
  open: boolean;
  onClose: () => void;
  objects: readonly MinEAObject[];
}

function splitPastedLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((line) => line.length > 0);
}

export function AddAgentsModal({ open, onClose, objects }: AddAgentsModalProps) {
  const { getToken } = useAuth();
  const { orgSlug, workspaceSlug } = useTenancy();
  const queryClient = useQueryClient();

  const [input, setInput] = useState("");
  const [cards, setCards] = useState<DraftAgentCard[]>([]);
  const [error, setError] = useState<string | null>(null);

  const domainOptions = objects
    .filter((o) => o.type === "business_domain")
    .sort((a, b) => a.name.localeCompare(b.name));
  // Domains created during this submit, so several cards naming the same new domain share one record.
  const createdDomains = new Map<string, string>();

  const ensureDomainId = async (text: string, token: string): Promise<string | null> => {
    const resolved = resolveDomain(text, domainOptions);
    if ("clear" in resolved) return null;
    if ("id" in resolved) return resolved.id;
    const key = resolved.create.toLowerCase();
    const cached = createdDomains.get(key);
    if (cached) return cached;
    const created = await objectsApi.create(
      orgSlug,
      workspaceSlug,
      { type: "business_domain", name: resolved.create, status: "active", properties: {} },
      token
    );
    createdDomains.set(key, created.id);
    applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: created });
    return created.id;
  };

  const platformOptions = objects
    .filter((o) => o.type === "cloud_service" || o.type === "tool")
    .sort((a, b) => a.name.localeCompare(b.name));

  const addNames = (names: string[]) => {
    const clean = names.map((n) => n.trim()).filter(Boolean);
    if (clean.length === 0) return;
    setCards((prev) => [
      ...prev,
      ...clean.map((name) => ({
        key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        status: "shadow" as AgentStatusKey,
        platformId: "",
        businessDomain: "",
        owner: "",
      })),
    ]);
    setInput("");
    setError(null);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    const lines = splitPastedLines(pasted);
    if (lines.length > 1) {
      e.preventDefault();
      addNames(lines);
    }
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const pending = input.trim()
        ? [
            ...cards,
            {
              key: "inline",
              name: input.trim(),
              status: "shadow" as AgentStatusKey,
              platformId: "",
              businessDomain: "",
              owner: "",
            },
          ]
        : cards;
      if (pending.length === 0) throw new Error("Enter at least one agent name.");
      const token = await getToken();
      if (!token || !orgSlug || !workspaceSlug) throw new Error("Not signed in");

      createdDomains.clear();
      for (const item of pending) {
        const apiStatus =
          item.status === "live"
            ? "active"
            : item.status === "pilot"
              ? "under_evaluation"
              : item.status === "retired"
                ? "retired"
                : "active";
        const domainId = await ensureDomainId(item.businessDomain, token);
        const created = await objectsApi.create(
          orgSlug,
          workspaceSlug,
          {
            type: "agent",
            name: item.name,
            status: apiStatus,
            owner: item.owner.trim() || undefined,
            properties: {
              agent_status: item.status,
              review_status: item.status === "live" ? "approved" : "not_reviewed",
              ...(domainId ? { domain_id: domainId } : {}),
            },
          },
          token
        );
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object: created });

        if (item.platformId) {
          const plat = platformOptions.find((p) => p.id === item.platformId);
          if (plat) {
            try {
              const rel = await relationshipsApi.create(
                orgSlug,
                workspaceSlug,
                {
                  type: "built_on",
                  from_object_id: created.id,
                  from_type: "agent",
                  to_object_id: plat.id,
                  to_type: plat.type,
                },
                token
              );
              applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: rel });
            } catch {
              // ignore link failure
            }
          }
        }
      }
    },
    onSuccess: () => {
      setCards([]);
      setInput("");
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["model-catalog"] });
      onClose();
    },
    onError: (err: Error) => setError(err.message),
  });

  if (!open) return null;

  const totalToCreate = cards.length + (input.trim() ? 1 : 0);

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/40" onClick={onClose} />
      <div
        data-testid="add-agents-modal"
        className="relative z-10 w-full max-w-[620px] rounded-2xl bg-white shadow-2xl border border-[#e6e8ee] overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#eceef4]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#ece9ff] text-[#5b4ce6] flex items-center justify-center">
              <Bot className="w-4 h-4" />
            </div>
            <h2 className="text-[15px] font-semibold text-[#1c2230]">Add AI agents</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#8b90a0] hover:bg-[#f2f4f8]"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (input.trim()) addNames([input]);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              autoFocus
              data-testid="add-agents-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              placeholder="Agent name"
              className="flex-1 h-9 rounded-lg border border-[#d5d8e2] px-3 text-[13px] text-[#1c2230] focus:outline-none focus:border-[#5b4ce6]"
            />
            <button
              type="submit"
              disabled={!input.trim()}
              className="inline-flex items-center gap-1 h-9 rounded-lg border border-[#d9dcf0] bg-[#f4f2ff] px-3 text-[12.5px] font-semibold text-[#5b4ce6] hover:bg-[#ece9ff] disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </form>

          {cards.length > 0 && (
            <div className="space-y-2.5">
              {cards.map((card, idx) => (
                <div
                  key={card.key}
                  className="rounded-xl border border-[#e6e8ee] bg-[#fafbfd] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={card.name}
                      onChange={(e) =>
                        setCards((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, name: e.target.value } : c))
                        )
                      }
                      className="flex-1 bg-transparent text-[13.5px] font-semibold text-[#1c2230] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setCards((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 text-[#8b90a0] hover:text-[#b42318]"
                      aria-label="Remove"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <select
                      value={card.status}
                      onChange={(e) =>
                        setCards((prev) =>
                          prev.map((c, i) =>
                            i === idx ? { ...c, status: e.target.value as AgentStatusKey } : c
                          )
                        )
                      }
                      className="h-7 rounded-md border border-[#dde0ea] bg-white px-2 text-[12px] text-[#3c4254]"
                    >
                      <option value="shadow">Shadow</option>
                      <option value="pilot">Pilot</option>
                      <option value="live">Live</option>
                      <option value="retired">Retired</option>
                    </select>
                    <select
                      value={card.platformId}
                      onChange={(e) =>
                        setCards((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, platformId: e.target.value } : c))
                        )
                      }
                      className="h-7 rounded-md border border-[#dde0ea] bg-white px-2 text-[12px] text-[#3c4254]"
                    >
                      <option value="">Platform…</option>
                      {platformOptions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={card.businessDomain}
                      list="add-agents-domain-options"
                      onChange={(e) =>
                        setCards((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, businessDomain: e.target.value } : c))
                        )
                      }
                      placeholder="Business domain"
                      aria-label="Business domain"
                      className="h-7 rounded-md border border-[#dde0ea] bg-white px-2 text-[12px] text-[#3c4254]"
                    />
                    <input
                      type="text"
                      value={card.owner}
                      onChange={(e) =>
                        setCards((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, owner: e.target.value } : c))
                        )
                      }
                      placeholder="Owner"
                      className="h-7 rounded-md border border-[#dde0ea] bg-white px-2 text-[12px] text-[#3c4254]"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          <datalist id="add-agents-domain-options">
            {domainOptions.map((d) => (
              <option key={d.id} value={d.name} />
            ))}
          </datalist>

          {error && <p className="text-[12px] text-[#b42318]">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[#eceef4] bg-[#fafbfd]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#dde0ea] bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-[#4b5163] hover:bg-[#f4f5f9]"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="add-agents-submit"
            disabled={totalToCreate === 0 || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#5b4ce6] px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[#4c3ed4] disabled:opacity-50"
          >
            {saveMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Add {totalToCreate || ""} {totalToCreate === 1 ? "agent" : "agents"}
          </button>
        </div>
      </div>
    </div>
  );
}
