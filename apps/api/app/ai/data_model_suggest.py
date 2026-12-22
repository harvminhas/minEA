"""Prompt-first, tweak-aware AI Data Model Builder suggestions."""
from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid
from dataclasses import dataclass
from typing import Any

from google.genai import types
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.gemini_client import (
    format_api_error,
    get_client,
    is_configured,
    model_name,
    not_configured_message,
    thinking_config,
)
from app.ai.json_parse import parse_json_object
from app.models.data_layer import DataLink
from app.models.objects import MinEAObject
from app.models.relationships import Relationship

logger = logging.getLogger(__name__)

DEFAULT_UNASSIGNED_DOMAIN = "unassigned"

CANONICAL_SENSITIVITY_MAP: dict[str, str] = {
    "pii": "PII",
    "personal": "PII",
    "personal_data": "PII",
    "customer_pii": "PII",
    "financial": "Financial",
    "finance": "Financial",
    "pci": "Financial",
    "payment": "Financial",
    "confidential": "Confidential",
    "restricted": "Restricted",
    "regulated": "Regulated",
    "health": "Health",
    "phi": "Health",
    "hipaa": "Health",
    "internal": "Internal",
}


def normalize_sensitivity_tags(raw: Any) -> list[str]:
    """Normalize a string (comma/pipe separated) or list of sensitivity labels into canonical deduplicated tags."""
    if raw is None:
        return []
    tokens: list[str] = []
    if isinstance(raw, str):
        parts = [p.strip() for p in re.split(r"[,;/|]+", raw) if p.strip()]
        tokens.extend(parts)
    elif isinstance(raw, (list, tuple, set)):
        for item in raw:
            if isinstance(item, str):
                for part in re.split(r"[,;/|]+", item):
                    cleaned = part.strip()
                    if cleaned:
                        tokens.append(cleaned)
    out: list[str] = []
    seen: set[str] = set()
    for tok in tokens:
        low = tok.lower().replace(" ", "_")
        if low in ("none", "n/a", "public", "non-sensitive", "non_sensitive", "general"):
            continue
        canonical = CANONICAL_SENSITIVITY_MAP.get(low)
        if canonical is None:
            canonical = tok.strip()[:32]
        key = canonical.lower()
        if key not in seen:
            seen.add(key)
            out.append(canonical)
    return out


@dataclass
class WorkspaceDataSnapshot:
    domains: list[dict[str, Any]]
    entities: list[dict[str, Any]]
    applications: list[dict[str, Any]]
    capabilities: list[dict[str, Any]]


def _is_default_domain(obj: MinEAObject) -> bool:
    props = obj.properties or {}
    if props.get("is_default") is True:
        return True
    return (obj.name or "").strip().lower() == DEFAULT_UNASSIGNED_DOMAIN


async def load_workspace_data_snapshot(
    db: AsyncSession,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
) -> WorkspaceDataSnapshot:
    obj_result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type.in_(
                ("data_domain", "data_object", "application", "capability", "capability_domain")
            ),
        )
    )
    objects = obj_result.scalars().all()

    rel_result = await db.execute(
        select(Relationship).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
        )
    )
    rels = rel_result.scalars().all()

    link_result = await db.execute(
        select(DataLink).where(
            DataLink.workspace_id == workspace_id,
            DataLink.org_id == org_id,
        )
    )
    links = link_result.scalars().all()

    domains_by_id: dict[str, dict[str, Any]] = {}
    default_domain_ids: set[str] = set()
    apps_by_id: dict[str, dict[str, Any]] = {}
    capabilities: list[dict[str, Any]] = []
    raw_entities: list[MinEAObject] = []

    for obj in objects:
        oid = str(obj.id)
        if obj.type == "data_domain":
            if _is_default_domain(obj):
                default_domain_ids.add(oid)
            else:
                domains_by_id[oid] = {
                    "id": oid,
                    "name": obj.name,
                    "description": obj.description or "",
                }
        elif obj.type == "data_object":
            raw_entities.append(obj)
        elif obj.type == "application":
            apps_by_id[oid] = {
                "id": oid,
                "name": obj.name,
                "description": (obj.description or "")[:160],
            }
        elif obj.type in ("capability", "capability_domain"):
            capabilities.append({"id": oid, "name": obj.name, "type": obj.type})

    # Map entity -> domain from belongs_to relationships
    rel_domain_by_entity: dict[str, str] = {}
    # Map entity -> system of record app from owns / system_of_record / managed_by
    sor_by_entity: dict[str, str] = {}

    for rel in rels:
        fid = str(rel.from_object_id)
        tid = str(rel.to_object_id)
        if rel.type == "belongs_to" and rel.from_type == "data_object" and rel.to_type == "data_domain":
            if tid in domains_by_id:
                rel_domain_by_entity[fid] = tid
        elif rel.from_type == "application" and rel.to_type == "data_object" and rel.type in (
            "owns",
            "system_of_record",
            "managed_by",
            "creates",
        ):
            if fid in apps_by_id and (tid not in sor_by_entity or rel.type in ("owns", "system_of_record")):
                sor_by_entity[tid] = fid

    for link in links:
        if (
            link.subject_type == "data_object"
            and link.entity_kind == "application"
            and link.link_kind in ("managed_by", "system_of_record")
        ):
            sid = str(link.subject_id)
            tid = str(link.entity_id)
            if tid in apps_by_id:
                sor_by_entity[sid] = tid

    entities: list[dict[str, Any]] = []
    for obj in raw_entities:
        oid = str(obj.id)
        props = obj.properties or {}
        prop_domain_id = str(props.get("data_domain_id") or "").strip()
        if prop_domain_id in default_domain_ids or prop_domain_id not in domains_by_id:
            prop_domain_id = ""
        domain_id = prop_domain_id or rel_domain_by_entity.get(oid) or None
        domain_name = domains_by_id[domain_id]["name"] if domain_id and domain_id in domains_by_id else None

        prop_sor_id = str(props.get("owner_system_id") or "").strip()
        if prop_sor_id not in apps_by_id:
            prop_sor_id = ""
        sor_id = prop_sor_id or sor_by_entity.get(oid) or None
        sor_name = apps_by_id[sor_id]["name"] if sor_id and sor_id in apps_by_id else None

        sensitivity = normalize_sensitivity_tags(props.get("sensitivity"))
        entities.append(
            {
                "id": oid,
                "name": obj.name,
                "description": (obj.description or "")[:160],
                "domain_id": domain_id,
                "domain_name": domain_name,
                "sensitivity": sensitivity,
                "system_of_record_app_id": sor_id,
                "system_of_record_name": sor_name,
            }
        )

    return WorkspaceDataSnapshot(
        domains=sorted(domains_by_id.values(), key=lambda d: d["name"].lower()),
        entities=sorted(entities, key=lambda e: e["name"].lower()),
        applications=sorted(apps_by_id.values(), key=lambda a: a["name"].lower()),
        capabilities=sorted(capabilities, key=lambda c: c["name"].lower()),
    )


def _build_prompt(user_prompt: str, snapshot: WorkspaceDataSnapshot) -> str:
    context = {
        "existing_data_domains": snapshot.domains[:60],
        "existing_data_entities": snapshot.entities[:120],
        "existing_applications": snapshot.applications[:100],
        "existing_capabilities": snapshot.capabilities[:80],
    }
    return (
        "You are an enterprise data architect helping a user build or refine their logical Data Model in BuboMap.\n"
        "Respond with ONLY a valid JSON object matching this exact schema:\n"
        "{\n"
        '  "suggestions": [\n'
        "    {\n"
        '      "kind": "new_domain" | "new_entity" | "update_entity",\n'
        '      "domain_name": "Customer & Sales",\n'
        '      "existing_domain_id": "<uuid from existing_data_domains or null>",\n'
        '      "entity_name": "Customer Profile" (null only when kind is "new_domain"),\n'
        '      "existing_entity_id": "<uuid from existing_data_entities or null>",\n'
        '      "sensitivity": ["PII", "Financial", "Confidential", "Restricted", "Health"] (subset or []),\n'
        '      "system_of_record_app_id": "<uuid from existing_applications or null>",\n'
        '      "system_of_record_name": "<exact name from existing_applications or null>",\n'
        '      "reason": "Short 1-line rationale (max 120 chars)"\n'
        "    }\n"
        "  ]\n"
        "}\n\n"
        "Rules:\n"
        "- Follow the user's request faithfully. Support both greenfield drafting (creating domains & entities) and tweaking existing entities (assigning unassigned entities to domains, adding sensitivity tags, linking Systems of Record).\n"
        "- NEVER invent UUIDs. Only use IDs that appear verbatim in existing_data_domains, existing_data_entities, or existing_applications.\n"
        "- Only set system_of_record_app_id / system_of_record_name to an application that actually exists in existing_applications. If no listed application fits, set both to null.\n"
        "- If you suggest a new domain AND new entities inside it, emit one kind='new_domain' item for the domain and separate kind='new_entity' items with the same domain_name.\n"
        "- For kind='update_entity', ONLY suggest meaningful updates that actually change domain assignment, add sensitivity tags, or link a System of Record compared to existing_data_entities.\n"
        "- Keep suggestions practical, executive-friendly, and concise (typically 3 to 15 suggestions).\n\n"
        f"WORKSPACE CONTEXT:\n{json.dumps(context, ensure_ascii=False)}\n\n"
        f"USER REQUEST:\n{user_prompt.strip()}"
    )


def sanitize_suggestions(
    raw_suggestions: Any,
    snapshot: WorkspaceDataSnapshot,
) -> list[dict[str, Any]]:
    """Validate and sanitize LLM suggestions strictly against real workspace objects."""
    if not isinstance(raw_suggestions, list):
        return []

    domains_by_id = {d["id"]: d for d in snapshot.domains}
    domains_by_name = {d["name"].strip().lower(): d for d in snapshot.domains}
    entities_by_id = {e["id"]: e for e in snapshot.entities}
    entities_by_name = {e["name"].strip().lower(): e for e in snapshot.entities}
    apps_by_id = {a["id"]: a for a in snapshot.applications}
    apps_by_name = {a["name"].strip().lower(): a for a in snapshot.applications}

    out: list[dict[str, Any]] = []
    seen_new_domains: set[str] = set()
    seen_new_entities: set[str] = set()
    seen_update_entities: set[str] = set()

    for raw in raw_suggestions:
        if not isinstance(raw, dict):
            continue
        kind = str(raw.get("kind") or "").strip().lower()
        if kind not in ("new_domain", "new_entity", "update_entity"):
            continue

        raw_domain_id = str(raw.get("existing_domain_id") or "").strip()
        raw_domain_name = str(raw.get("domain_name") or "").strip()
        matched_domain: dict[str, Any] | None = None
        if raw_domain_id and raw_domain_id in domains_by_id:
            matched_domain = domains_by_id[raw_domain_id]
        elif raw_domain_name and raw_domain_name.lower() in domains_by_name:
            matched_domain = domains_by_name[raw_domain_name.lower()]

        domain_id = matched_domain["id"] if matched_domain else None
        domain_name = matched_domain["name"] if matched_domain else raw_domain_name

        reason = str(raw.get("reason") or "").strip()[:180] or None

        # Resolve System of Record strictly against real workspace applications
        raw_app_id = str(raw.get("system_of_record_app_id") or "").strip()
        raw_app_name = str(raw.get("system_of_record_name") or "").strip()
        matched_app: dict[str, Any] | None = None
        if raw_app_id and raw_app_id in apps_by_id:
            matched_app = apps_by_id[raw_app_id]
        elif raw_app_name and raw_app_name.lower() in apps_by_name:
            matched_app = apps_by_name[raw_app_name.lower()]

        sor_app_id = matched_app["id"] if matched_app else None
        sor_app_name = matched_app["name"] if matched_app else None

        sensitivity = normalize_sensitivity_tags(raw.get("sensitivity"))

        if kind == "new_domain":
            if not domain_name or domain_name.lower() == DEFAULT_UNASSIGNED_DOMAIN:
                continue
            if matched_domain is not None:
                # Already exists in workspace; do not emit duplicate new_domain
                continue
            dkey = domain_name.lower()
            if dkey in seen_new_domains:
                continue
            seen_new_domains.add(dkey)
            out.append(
                {
                    "id": f"s{len(out) + 1}",
                    "kind": "new_domain",
                    "domain_name": domain_name,
                    "existing_domain_id": None,
                    "entity_name": None,
                    "existing_entity_id": None,
                    "sensitivity": [],
                    "system_of_record_app_id": None,
                    "system_of_record_name": None,
                    "previous_domain_name": None,
                    "previous_sensitivity": [],
                    "previous_system_of_record_name": None,
                    "reason": reason,
                }
            )
            continue

        raw_entity_id = str(raw.get("existing_entity_id") or "").strip()
        raw_entity_name = str(raw.get("entity_name") or "").strip()
        matched_entity: dict[str, Any] | None = None
        if raw_entity_id and raw_entity_id in entities_by_id:
            matched_entity = entities_by_id[raw_entity_id]
        elif raw_entity_name and raw_entity_name.lower() in entities_by_name:
            matched_entity = entities_by_name[raw_entity_name.lower()]

        if kind == "new_entity":
            if not raw_entity_name:
                continue
            if matched_entity is not None:
                # Entity already exists; treat as update_entity only if something actually changes
                kind = "update_entity"
            else:
                ekey = raw_entity_name.lower()
                if ekey in seen_new_entities:
                    continue
                seen_new_entities.add(ekey)
                target_domain = domain_name if domain_name and domain_name.lower() != DEFAULT_UNASSIGNED_DOMAIN else "Unassigned"
                out.append(
                    {
                        "id": f"s{len(out) + 1}",
                        "kind": "new_entity",
                        "domain_name": target_domain,
                        "existing_domain_id": domain_id,
                        "entity_name": raw_entity_name,
                        "existing_entity_id": None,
                        "sensitivity": sensitivity,
                        "system_of_record_app_id": sor_app_id,
                        "system_of_record_name": sor_app_name,
                        "previous_domain_name": None,
                        "previous_sensitivity": [],
                        "previous_system_of_record_name": None,
                        "reason": reason,
                    }
                )
                continue

        if kind == "update_entity":
            if matched_entity is None:
                # Never allow update_entity for an entity that does not exist
                continue
            eid = matched_entity["id"]
            if eid in seen_update_entities:
                continue

            prev_domain = matched_entity.get("domain_name") or "Unassigned"
            prev_sensitivity: list[str] = list(matched_entity.get("sensitivity") or [])
            prev_sor = matched_entity.get("system_of_record_name")

            next_domain = domain_name if domain_name and domain_name.lower() != DEFAULT_UNASSIGNED_DOMAIN else prev_domain
            next_domain_id = domain_id if domain_name and domain_name.lower() != DEFAULT_UNASSIGNED_DOMAIN else matched_entity.get("domain_id")

            # Merge sensitivity with existing so tweaks don't accidentally wipe existing tags unless adding new ones
            merged_sensitivity = normalize_sensitivity_tags([*prev_sensitivity, *sensitivity])
            next_sor_id = sor_app_id or matched_entity.get("system_of_record_app_id")
            next_sor_name = sor_app_name or prev_sor

            domain_changed = next_domain.lower() != prev_domain.lower()
            sens_changed = {s.lower() for s in merged_sensitivity} != {s.lower() for s in prev_sensitivity}
            sor_changed = (next_sor_name or "").lower() != (prev_sor or "").lower()

            if not (domain_changed or sens_changed or sor_changed):
                continue

            seen_update_entities.add(eid)
            out.append(
                {
                    "id": f"s{len(out) + 1}",
                    "kind": "update_entity",
                    "domain_name": next_domain,
                    "existing_domain_id": next_domain_id,
                    "entity_name": matched_entity["name"],
                    "existing_entity_id": eid,
                    "sensitivity": merged_sensitivity,
                    "system_of_record_app_id": next_sor_id,
                    "system_of_record_name": next_sor_name,
                    "previous_domain_name": prev_domain,
                    "previous_sensitivity": prev_sensitivity,
                    "previous_system_of_record_name": prev_sor,
                    "reason": reason,
                }
            )

    return out


async def _call_gemini_json(prompt: str) -> dict[str, Any]:
    if not is_configured():
        raise RuntimeError(not_configured_message())

    client = get_client()
    name = model_name()

    def _run() -> str:
        response = client.models.generate_content(
            model=name,
            contents=prompt,
            config=types.GenerateContentConfig(
                temperature=0.2,
                response_mime_type="application/json",
                **thinking_config(name, budget=0),
            ),
        )
        return response.text or ""

    try:
        raw_text = await asyncio.to_thread(_run)
    except Exception as exc:
        raise RuntimeError(format_api_error(exc)) from exc

    parsed = parse_json_object(raw_text)
    if parsed is None:
        raise RuntimeError("AI returned an unreadable response. Please try again.")
    return parsed


async def suggest_data_model(
    db: AsyncSession,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    user_prompt: str,
) -> dict[str, Any]:
    snapshot = await load_workspace_data_snapshot(db, workspace_id, org_id)
    prompt = _build_prompt(user_prompt, snapshot)
    parsed = await _call_gemini_json(prompt)
    suggestions = sanitize_suggestions(parsed.get("suggestions"), snapshot)
    return {"suggestions": suggestions}
