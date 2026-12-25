import assert from "node:assert/strict";
import { test } from "node:test";
import type { MinEAObject, Relationship } from "@minea/types";
import {
  buildAgentViewModels,
  computeAgentKpis,
  groupAgents,
  matchesAgentQuickFilter,
} from "./agents-page.ts";

function obj(id: string, type: MinEAObject["type"], name: string, extra: Partial<MinEAObject> = {}): MinEAObject {
  return {
    id,
    workspace_id: "ws-1",
    org_id: "org-1",
    type,
    name,
    status: "active",
    properties: {},
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...extra,
  } as MinEAObject;
}

function rel(id: string, type: string, fromId: string, fromType: string, toId: string, toType: string): Relationship {
  return {
    id,
    workspace_id: "ws-1",
    org_id: "org-1",
    type,
    from_object_id: fromId,
    from_type: fromType,
    to_object_id: toId,
    to_type: toType,
    attributes: {},
    created_at: "2026-12-01T00:00:00Z",
  } as unknown as Relationship;
}

test("computes AI Agent KPIs, sprawl groups, risk flags, and quick filters accurately", () => {
  const copilot = obj("p-copilot", "cloud_service", "Copilot Studio");
  const n8n = obj("p-n8n", "tool", "n8n");
  const gpt4o = obj("m-gpt4o", "ai_model", "GPT-4o");
  const jde = obj("app-jde", "application", "JD Edwards", { properties: { category: "erp" } });
  const invoiceObj = obj("do-inv", "data_object", "Invoice", {
    properties: { sensitive_kind: "financial", contains_pii: true },
  });

  const a1 = obj("a-1", "agent", "Invoice Auto-Coder", {
    owner: "Finance Ops",
    properties: {
      agent_status: "live",
      review_status: "approved",
      business_area: "Finance & Procurement",
      autonomy: "autonomous",
      acts_as: { type: "service_account", name: "svc-invoice-bot" },
      monthly_cost: 850,
    },
  });
  const a2 = obj("a-2", "agent", "AP Exception Triage", {
    properties: {
      agent_status: "shadow",
      review_status: "not_reviewed",
      business_area: "Finance & Procurement",
      autonomy: "autonomous",
      monthly_cost: 420,
    },
  });
  const a3 = obj("a-3", "agent", "HR Policy Q&A", {
    owner: "HR Ops",
    properties: {
      agent_status: "pilot",
      review_status: "approved",
      business_area: "HR & IT",
      autonomy: "assists",
      acts_as: { type: "service_account", name: "svc-hr-bot" },
      monthly_cost: 220,
    },
  });

  const objects = [copilot, n8n, gpt4o, jde, invoiceObj, a1, a2, a3];
  const rels = [
    rel("r1", "built_on", "a-1", "agent", "p-copilot", "cloud_service"),
    rel("r2", "uses_model", "a-1", "agent", "m-gpt4o", "ai_model"),
    rel("r3", "writes", "a-1", "agent", "app-jde", "application"),
    rel("r4", "reads", "a-1", "agent", "do-inv", "data_object"),
    rel("r5", "built_on", "a-2", "agent", "p-n8n", "tool"),
    rel("r6", "writes", "a-2", "agent", "app-jde", "application"),
    rel("r7", "built_on", "a-3", "agent", "p-copilot", "cloud_service"),
  ];

  const vms = buildAgentViewModels(objects, rels);
  assert.equal(vms.length, 3);

  const kpis = computeAgentKpis(vms);
  assert.equal(kpis.activeAndPilot, 2);
  assert.equal(kpis.liveCount, 1);
  assert.equal(kpis.pilotCount, 1);
  assert.equal(kpis.shadowCount, 1);
  assert.equal(kpis.platformCount, 2);
  assert.equal(kpis.highRiskCount, 2);
  assert.equal(kpis.totalMonthlySpend, 1490);
  assert.equal(kpis.totalAnnualSpend, 1490 * 12);
  assert.equal(kpis.unownedCount, 1);

  const byArea = groupAgents(vms, "business_area");
  const fin = byArea.find((g) => g.label === "Finance & Procurement");
  assert.ok(fin);
  assert.equal(fin.platformCount, 2);
  assert.ok(fin.sprawlNote?.includes("2 platforms"));
  assert.equal(fin.monthlySpend, 1270);

  assert.deepEqual(vms.filter((a) => matchesAgentQuickFilter(a, "shadow")).map((a) => a.id), ["a-2"]);
  assert.deepEqual(vms.filter((a) => matchesAgentQuickFilter(a, "unowned")).map((a) => a.id), ["a-2"]);
  assert.deepEqual(vms.filter((a) => matchesAgentQuickFilter(a, "writes")).map((a) => a.id), ["a-2", "a-1"]);
  assert.ok(vms.filter((a) => matchesAgentQuickFilter(a, "pii")).map((a) => a.id).includes("a-1"));
});

test("resolves AI Agent business domain from domain_id, capability, legacy business_area, then Unassigned", () => {
  const finance = obj("dom-fin", "business_domain", "Finance");
  const people = obj("dom-people", "business_domain", "People");
  const capAp = obj("cap-ap", "capability", "Accounts payable", { properties: { domain_id: "dom-fin" } });
  const capNoDomain = obj("cap-sales", "capability", "Sales enablement");

  const linked = obj("a-linked", "agent", "Linked", {
    properties: { domain_id: "dom-people", business_area: "Legacy text" },
  });
  const viaCap = obj("a-cap", "agent", "Via capability", { properties: { business_area: "Legacy text" } });
  const viaCapName = obj("a-capname", "agent", "Via capability name");
  const legacy = obj("a-legacy", "agent", "Legacy");
  const legacyOnly = obj("a-legacy2", "agent", "Legacy only", { properties: { business_area: "Customer Support" } });
  const none = obj("a-none", "agent", "None", { properties: { domain_id: "dom-deleted" } });

  const objects = [finance, people, capAp, capNoDomain, linked, viaCap, viaCapName, legacy, legacyOnly, none];
  const rels = [
    rel("rc1", "supports", "a-cap", "agent", "cap-ap", "capability"),
    rel("rc2", "supports", "a-capname", "agent", "cap-sales", "capability"),
  ];
  // legacy agent has no domain or capability
  legacy.properties = { business_area: "Operations" };

  const vms = buildAgentViewModels(objects, rels);
  const area = (id: string) => vms.find((v) => v.id === id)?.businessArea;
  assert.equal(area("a-linked"), "People");
  assert.equal(area("a-cap"), "Finance");
  assert.equal(area("a-capname"), "Sales enablement");
  assert.equal(area("a-legacy"), "Operations");
  assert.equal(area("a-legacy2"), "Customer Support");
  assert.equal(area("a-none"), "Unassigned");

  // Renaming the domain updates the agent automatically.
  const renamed = objects.map((o) => (o.id === "dom-people" ? { ...o, name: "People & Culture" } : o));
  assert.equal(
    buildAgentViewModels(renamed, rels).find((v) => v.id === "a-linked")?.businessArea,
    "People & Culture"
  );

  const groups = groupAgents(vms, "business_area");
  assert.ok(groups.every((g) => g.eyebrow === "BUSINESS DOMAIN"));
  assert.equal(groups[groups.length - 1].label, "Unassigned");
  const fin = groups.find((g) => g.label === "Finance");
  assert.deepEqual(fin?.agents.map((a) => a.id), ["a-cap"]);
});

test("agents without a recorded review are Not reviewed, and default-active agents are not Live", async () => {
  const { resolveAgentReviewStatus, resolveAgentStatus } = await import("./agents-page.ts");
  const fresh = obj("a-new", "agent", "New agent", { status: "active", properties: {} });
  assert.equal(resolveAgentStatus(fresh), "shadow");
  assert.equal(resolveAgentReviewStatus(fresh, resolveAgentStatus(fresh)), "not_reviewed");

  const explicitLive = obj("a-live", "agent", "Live agent", { properties: { agent_status: "live" } });
  assert.equal(resolveAgentStatus(explicitLive), "live");
  assert.equal(resolveAgentReviewStatus(explicitLive, "live"), "not_reviewed");

  const approved = obj("a-ok", "agent", "Approved agent", { properties: { review_status: "approved" } });
  assert.equal(resolveAgentStatus(approved), "live");
  assert.equal(resolveAgentReviewStatus(approved, "live"), "approved");

  const vms = buildAgentViewModels([fresh, explicitLive], []);
  assert.equal(computeAgentKpis(vms).shadowCount, 2);
});

test("no approved blueprint means no off-pattern / drift count", async () => {
  const { workspaceHasApprovedBlueprint } = await import("./agents-page.ts");
  const agent = obj("a-1", "agent", "Agent", { properties: { agent_status: "live", review_status: "approved" } });
  const draft = obj("bp-draft", "reference_architecture", "Draft blueprint", {
    properties: { lifecycle_status: "draft", version: 1 },
  });
  assert.equal(workspaceHasApprovedBlueprint([agent, draft]), false);
  assert.equal(computeAgentKpis(buildAgentViewModels([agent, draft], [])).offPatternCount, 0);

  const approvedBp = obj("bp-ok", "reference_architecture", "Approved blueprint", {
    properties: { lifecycle_status: "approved", version: 1 },
  });
  assert.equal(workspaceHasApprovedBlueprint([agent, approvedBp]), true);
  // With an approved blueprint to compare against, an unlinked agent is still flagged.
  assert.equal(computeAgentKpis(buildAgentViewModels([agent, approvedBp], [])).offPatternCount, 1);
});
