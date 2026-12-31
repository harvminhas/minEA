import type { ReferenceArchitectureSpec } from "./types";

export interface RefArchTemplate {
  id: string;
  name: string;
  subtitle: string;
  badge: string;
  icon: "workflow" | "sparkles" | "shield" | "database" | "layout";
  spec: ReferenceArchitectureSpec;
}

export const REF_ARCH_TEMPLATES: readonly RefArchTemplate[] = [
  {
    id: "event-driven-integration",
    name: "Event-driven integration",
    subtitle: "Target reference architecture for APIs, events and file exchange",
    badge: "5 layers · 9 roles",
    icon: "workflow",
    spec: {
      summary: "Target reference architecture for APIs, events and file exchange",
      status: "approved",
      layers: [
        {
          id: "identity-security",
          name: "Identity & Security",
          kind: "pillar",
          roles: [
            {
              id: "idp",
              name: "Identity Provider (IdP)",
              description: "Enterprise SSO, OAuth2 / OIDC and MFA",
              object_ids: [],
            },
            {
              id: "secrets-vault",
              name: "Secrets & Key Vault",
              description: "Centralized API keys, certificates and rotation",
              object_ids: [],
            },
          ],
        },
        {
          id: "front-end",
          name: "Front-end & Experience",
          kind: "layer",
          roles: [
            {
              id: "web-portal",
              name: "Web & Customer Portal",
              description: "External customer and partner portals",
              object_ids: [],
            },
            {
              id: "internal-ops",
              name: "Internal Ops Apps",
              description: "Employee operational tools and order entry",
              object_ids: [],
            },
          ],
        },
        {
          id: "api-gateway",
          name: "API & Integration Gateway",
          kind: "layer",
          roles: [
            {
              id: "api-gw",
              name: "API Gateway",
              description: "Rate-limited, authenticated ingress for APIs",
              object_ids: [],
            },
            {
              id: "event-hub",
              name: "Event Hub / Broker",
              description: "Decoupled pub/sub streaming for domain events",
              object_ids: [],
            },
            {
              id: "mft",
              name: "Managed File Transfer",
              description: "Audited batch and partner SFTP exchange",
              object_ids: [],
            },
          ],
        },
        {
          id: "core-apps",
          name: "Core Applications",
          kind: "layer",
          roles: [
            {
              id: "erp-core",
              name: "ERP Core",
              description: "Finance, supply chain and system of record",
              object_ids: [],
            },
            {
              id: "crm",
              name: "CRM",
              description: "Customer accounts, pipeline and service",
              object_ids: [],
            },
          ],
        },
        {
          id: "data-layer",
          name: "Data Layer",
          kind: "layer",
          roles: [
            {
              id: "data-warehouse",
              name: "Cloud Data Warehouse",
              description: "Analytical reporting and enterprise metrics",
              object_ids: [],
            },
            {
              id: "operational-db",
              name: "Operational DB",
              description: "Transactional relational store",
              object_ids: [],
            },
          ],
        },
      ],
      flows: [
        { id: "f-sso", from_role_id: "idp", to_role_id: "api-gw", label: "SSO / OAuth" },
        { id: "f-https", from_role_id: "web-portal", to_role_id: "api-gw", label: "HTTPS" },
        { id: "f-rest", from_role_id: "internal-ops", to_role_id: "api-gw", label: "REST" },
        { id: "f-events", from_role_id: "api-gw", to_role_id: "event-hub", label: "Events" },
        { id: "f-sync", from_role_id: "api-gw", to_role_id: "erp-core", label: "Sync API" },
        { id: "f-crm-events", from_role_id: "event-hub", to_role_id: "crm", label: "Pub/Sub" },
        { id: "f-cdc", from_role_id: "erp-core", to_role_id: "data-warehouse", label: "CDC / ETL" },
        { id: "f-crm-dw", from_role_id: "crm", to_role_id: "data-warehouse", label: "Sync" },
      ],
    },
  },
  {
    id: "enterprise-ai-platform",
    name: "Enterprise AI platform",
    subtitle: "Governed AI access, models, retrieval and guardrails",
    badge: "5 layers · 8 roles",
    icon: "sparkles",
    spec: {
      summary: "Governed AI access, models, retrieval and guardrails",
      status: "target",
      layers: [
        {
          id: "ai-governance",
          name: "Governance & Security",
          kind: "pillar",
          roles: [
            {
              id: "ai-guardrails",
              name: "Policy & PII Guardrails",
              description: "Prompt filtering, DLP and usage policy",
              object_ids: [],
            },
            {
              id: "ai-observability",
              name: "AI Eval & Audit Log",
              description: "Cost tracking, evals and compliance audit trail",
              object_ids: [],
            },
          ],
        },
        {
          id: "ai-experience",
          name: "Experience",
          kind: "layer",
          roles: [
            {
              id: "employee-copilot",
              name: "Employee Assistant",
              description: "Governed chat and workplace copilot",
              object_ids: [],
            },
            {
              id: "embedded-ai",
              name: "Embedded App Workflows",
              description: "In-app copilots and automated triage",
              object_ids: [],
            },
          ],
        },
        {
          id: "ai-gateway-layer",
          name: "AI Gateway",
          kind: "layer",
          roles: [
            {
              id: "llm-gateway",
              name: "Model Gateway",
              description: "Unified auth, rate limits and model routing",
              object_ids: [],
            },
            {
              id: "agent-orchestrator",
              name: "Agent Orchestrator",
              description: "Tool calling, approvals and workflow state",
              object_ids: [],
            },
          ],
        },
        {
          id: "models-layer",
          name: "Models & Knowledge",
          kind: "layer",
          roles: [
            {
              id: "foundation-models",
              name: "Foundation Models",
              description: "Approved commercial or hosted LLMs",
              object_ids: [],
            },
            {
              id: "vector-search",
              name: "Retrieval & Vector Store",
              description: "Permission-aware enterprise RAG index",
              object_ids: [],
            },
          ],
        },
      ],
      flows: [
        { id: "ai-f1", from_role_id: "ai-guardrails", to_role_id: "llm-gateway", label: "DLP / Policy" },
        { id: "ai-f2", from_role_id: "employee-copilot", to_role_id: "llm-gateway", label: "Prompts" },
        { id: "ai-f3", from_role_id: "embedded-ai", to_role_id: "agent-orchestrator", label: "Tasks" },
        { id: "ai-f4", from_role_id: "llm-gateway", to_role_id: "foundation-models", label: "Inference" },
        { id: "ai-f5", from_role_id: "agent-orchestrator", to_role_id: "vector-search", label: "RAG Query" },
      ],
    },
  },
  {
    id: "zero-trust-identity",
    name: "Zero-trust identity",
    subtitle: "Verify explicitly across endpoints, identity, apps and secrets",
    badge: "5 layers · 8 roles",
    icon: "shield",
    spec: {
      summary: "Verify explicitly across endpoints, identity, apps and secrets",
      status: "target",
      layers: [
        {
          id: "zt-observability",
          name: "Observability & Audit",
          kind: "pillar",
          roles: [
            {
              id: "siem",
              name: "SIEM & Threat Detection",
              description: "Centralized security alerts and correlation",
              object_ids: [],
            },
            {
              id: "access-reviews",
              name: "Access Governance",
              description: "Quarterly entitlement reviews and JML automation",
              object_ids: [],
            },
          ],
        },
        {
          id: "zt-endpoints",
          name: "Endpoints & Access",
          kind: "layer",
          roles: [
            {
              id: "mdm-edr",
              name: "Device Posture (MDM/EDR)",
              description: "Managed device health and compliance signals",
              object_ids: [],
            },
            {
              id: "ztna",
              name: "Zero-Trust Network Access",
              description: "Per-app access replacing legacy VPNs",
              object_ids: [],
            },
          ],
        },
        {
          id: "zt-policy",
          name: "Identity & Policy",
          kind: "layer",
          roles: [
            {
              id: "zt-idp",
              name: "Enterprise IdP & MFA",
              description: "Conditional access and phishing-resistant MFA",
              object_ids: [],
            },
            {
              id: "pam",
              name: "Privileged Access (PAM)",
              description: "Just-in-time elevation for admin sessions",
              object_ids: [],
            },
          ],
        },
        {
          id: "zt-protected",
          name: "Protected Apps & Secrets",
          kind: "layer",
          roles: [
            {
              id: "saas-apps",
              name: "SSO-Enforced Apps",
              description: "SAML/OIDC-integrated business applications",
              object_ids: [],
            },
            {
              id: "zt-secrets",
              name: "Secrets & Workload Identity",
              description: "Short-lived tokens for services and pipelines",
              object_ids: [],
            },
          ],
        },
      ],
      flows: [
        { id: "zt-f1", from_role_id: "mdm-edr", to_role_id: "zt-idp", label: "Posture" },
        { id: "zt-f2", from_role_id: "ztna", to_role_id: "zt-idp", label: "AuthZ" },
        { id: "zt-f3", from_role_id: "zt-idp", to_role_id: "saas-apps", label: "SAML / OIDC" },
        { id: "zt-f4", from_role_id: "pam", to_role_id: "zt-secrets", label: "JIT Vault" },
        { id: "zt-f5", from_role_id: "siem", to_role_id: "zt-idp", label: "Telemetry" },
      ],
    },
  },
  {
    id: "modern-data-platform",
    name: "Modern data platform",
    subtitle: "Ingestion, lakehouse, semantic layer and BI",
    badge: "5 layers · 8 roles",
    icon: "database",
    spec: {
      summary: "Ingestion, lakehouse, semantic layer and BI",
      status: "target",
      layers: [
        {
          id: "data-gov",
          name: "Governance & Catalog",
          kind: "pillar",
          roles: [
            {
              id: "data-catalog",
              name: "Data Catalog & Lineage",
              description: "Ownership, glossary and column lineage",
              object_ids: [],
            },
            {
              id: "data-quality",
              name: "Data Quality & Access",
              description: "Automated freshness checks and RBAC",
              object_ids: [],
            },
          ],
        },
        {
          id: "data-sources",
          name: "Sources",
          kind: "layer",
          roles: [
            {
              id: "transactional-src",
              name: "Operational Systems",
              description: "ERP, CRM and line-of-business databases",
              object_ids: [],
            },
            {
              id: "saas-src",
              name: "SaaS & Partner Feeds",
              description: "External APIs and third-party datasets",
              object_ids: [],
            },
          ],
        },
        {
          id: "data-ingestion",
          name: "Ingestion & Streaming",
          kind: "layer",
          roles: [
            {
              id: "elt-pipelines",
              name: "Managed ELT / CDC",
              description: "Automated batch and change-data capture",
              object_ids: [],
            },
            {
              id: "stream-ingest",
              name: "Event Streaming",
              description: "Near-real-time event ingestion",
              object_ids: [],
            },
          ],
        },
        {
          id: "data-lakehouse",
          name: "Lakehouse & Consumption",
          kind: "layer",
          roles: [
            {
              id: "lakehouse",
              name: "Cloud Lakehouse / DW",
              description: "Curated bronze/silver/gold analytics tables",
              object_ids: [],
            },
            {
              id: "bi-layer",
              name: "Semantic Layer & BI",
              description: "Executive dashboards and self-service analytics",
              object_ids: [],
            },
          ],
        },
      ],
      flows: [
        { id: "md-f1", from_role_id: "transactional-src", to_role_id: "elt-pipelines", label: "CDC" },
        { id: "md-f2", from_role_id: "saas-src", to_role_id: "stream-ingest", label: "API / Events" },
        { id: "md-f3", from_role_id: "elt-pipelines", to_role_id: "lakehouse", label: "Raw Load" },
        { id: "md-f4", from_role_id: "stream-ingest", to_role_id: "lakehouse", label: "Stream" },
        { id: "md-f5", from_role_id: "lakehouse", to_role_id: "bi-layer", label: "SQL / Metrics" },
      ],
    },
  },
  {
    id: "reference-ai-harness",
    name: "Reference AI Harness",
    subtitle: "Standard control plane for governed enterprise AI agents",
    badge: "4 layers · 7 slots",
    icon: "sparkles",
    spec: {
      summary: "Reference AI harness defining standard slots for orchestration, model gateway, guardrails, RAG, tool access, and audit logging.",
      status: "draft",
      layers: [
        {
          id: "harness-governance",
          name: "Guardrails & Audit",
          kind: "pillar",
          roles: [
            {
              id: "policy-pii-guardrails",
              name: "Policy & PII Guardrails",
              description: "Prompt injection filtering, PII redaction, and DLP enforcement",
              object_ids: [],
            },
            {
              id: "ai-eval-audit-log",
              name: "AI Eval & Audit Log",
              description: "Immutable prompt/response audit trail, quality evals, and cost telemetry",
              object_ids: [],
            },
          ],
        },
        {
          id: "harness-orchestration",
          name: "Agent Orchestration",
          kind: "layer",
          roles: [
            {
              id: "agent-orchestrator",
              name: "Agent Orchestrator",
              description: "Approved agent runtime / builder (e.g. Copilot Studio, Agentforce, LangGraph)",
              object_ids: [],
            },
          ],
        },
        {
          id: "harness-models",
          name: "Model Control Plane",
          kind: "layer",
          roles: [
            {
              id: "model-gateway",
              name: "Model Gateway",
              description: "Centralized LLM routing, rate limiting, and API key management",
              object_ids: [],
            },
            {
              id: "foundation-model",
              name: "Foundation Model",
              description: "Approved LLM / reasoning model endpoint with enterprise data terms",
              object_ids: [],
            },
          ],
        },
        {
          id: "harness-data-tools",
          name: "Knowledge & System Access",
          kind: "layer",
          roles: [
            {
              id: "knowledge-rag-store",
              name: "Knowledge / RAG Store",
              description: "Governed vector index or enterprise search grounding store",
              object_ids: [],
            },
            {
              id: "tool-system-access",
              name: "Tool & System Access",
              description: "Least-privilege API / MCP connectors to business applications",
              object_ids: [],
            },
          ],
        },
      ],
      flows: [
        { id: "hf-1", from_role_id: "agent-orchestrator", to_role_id: "model-gateway", label: "Prompts" },
        { id: "hf-2", from_role_id: "model-gateway", to_role_id: "foundation-model", label: "Governed LLM" },
        { id: "hf-3", from_role_id: "policy-pii-guardrails", to_role_id: "model-gateway", label: "DLP / Policy" },
        { id: "hf-4", from_role_id: "agent-orchestrator", to_role_id: "knowledge-rag-store", label: "Grounding" },
        { id: "hf-5", from_role_id: "agent-orchestrator", to_role_id: "tool-system-access", label: "Actions" },
        { id: "hf-6", from_role_id: "model-gateway", to_role_id: "ai-eval-audit-log", label: "Audit", dashed: true },
      ],
    },
  },
  {
    id: "blank-pattern",
    name: "Blank reference architecture",
    subtitle: "Default starter layers — add or rename layers after you start",
    badge: "5 layers · 6 roles",
    icon: "layout",
    spec: {
      summary: "Custom target reference architecture",
      status: "draft",
      layers: [
        {
          id: "identity",
          name: "Identity & Security",
          kind: "pillar",
          roles: [
            { id: "idp", name: "Identity Provider", object_ids: [] },
          ],
        },
        {
          id: "frontend",
          name: "Front-end Layer",
          kind: "layer",
          roles: [
            { id: "web-app", name: "Web / User Experience", object_ids: [] },
          ],
        },
        {
          id: "gateway",
          name: "Gateway & Integration",
          kind: "layer",
          roles: [
            { id: "api-gateway", name: "API Gateway", object_ids: [] },
          ],
        },
        {
          id: "core",
          name: "Core Applications",
          kind: "layer",
          roles: [
            { id: "core-service", name: "Core System", object_ids: [] },
          ],
        },
        {
          id: "data",
          name: "Data Layer",
          kind: "layer",
          roles: [
            { id: "data-store", name: "Primary Data Store", object_ids: [] },
          ],
        },
      ],
      flows: [
        { id: "bl-f1", from_role_id: "web-app", to_role_id: "api-gateway", label: "HTTPS" },
        { id: "bl-f2", from_role_id: "api-gateway", to_role_id: "core-service", label: "API" },
        { id: "bl-f3", from_role_id: "core-service", to_role_id: "data-store", label: "Read / Write" },
      ],
    },
  },
];
