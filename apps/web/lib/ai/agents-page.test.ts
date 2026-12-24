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
