"""AI-suggested Reference Architecture patterns (layers, cross-cutting pillars, roles, flows). Nothing is saved here."""
from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

from google.genai import types

from app.ai.gemini_client import (
    format_api_error,
    get_client,
    is_configured,
    model_name,
    not_configured_message,
    thinking_config,
)
from app.ai.json_parse import parse_json_object, parse_partial_json_object

log = logging.getLogger(__name__)

MAX_OUTPUT_TOKENS = 8192
GENERATE_TIMEOUT_SECONDS = 60
EMPTY_SUGGESTION = "No pattern came back. Try describing the layers or systems you want, or start from a template."
UNUSABLE_REPLY = "The AI's reply wasn't usable. Try again, or start from a template."
CUT_SHORT = "The suggestion was cut short. You can edit what came back, or try again."

SUGGEST_SYSTEM = """You design clean, executive-ready Enterprise Reference Architectures as structured layers, cross-cutting pillars, roles, and directional flows.
Return JSON only, no markdown or commentary:
{
  "name": "Short pattern title (3-6 words)",
  "summary": "One concise sentence describing the target pattern (8-16 words)",
  "layers": [
    {
      "id": "layer-id",
      "name": "Layer name (2-4 words)",
      "kind": "pillar" | "layer",
      "roles": [
        { "id": "role-id", "name": "Role name (2-4 words)", "description": "Optional short role purpose" }
      ]
    }
  ],
  "flows": [
    { "id": "flow-id", "from_role_id": "role-id", "to_role_id": "role-id", "label": "Short protocol/data label (1-3 words)" }
  ]
}

Rules:
- Use at most 1 cross-cutting vertical pillar (kind: "pillar") for cross-cutting concerns like Identity & Security, Governance & Security, or Observability & Audit.
- Use 3 to 5 horizontal layers (kind: "layer") ordered top-to-bottom from user/experience down to data/infrastructure.
- Each layer has 2 to 4 concrete architecture roles (never software vendor names as role names; e.g. "API Gateway" not "Kong", "Cloud Data Warehouse" not "Snowflake").
- Include 4 to 8 meaningful directional flows between valid role IDs with crisp 1-3 word labels (e.g. "HTTPS", "Events", "SSO / OAuth", "CDC / ETL", "Sync API").
- Every flow's from_role_id and to_role_id MUST exactly match a role id defined in layers, and from_role_id != to_role_id.
- When editing an existing pattern, preserve existing layer and role IDs wherever roles remain the same so slotted systems stay attached.
"""


def _slug_id(prefix: str, text: str, seen: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", (text or "").strip().lower()).strip("-")[:32]
    candidate = base or prefix
    if candidate not in seen:
        seen.add(candidate)
        return candidate
    idx = 2
    while f"{candidate}-{idx}" in seen:
        idx += 1
    unique = f"{candidate}-{idx}"
    seen.add(unique)
    return unique


def _norm(text: str) -> str:
    return re.sub(r"s+", " ", (text or "").strip().lower())


def sanitize_pattern(
    raw: dict[str, Any] | None,
    *,
    current: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Validate and normalize an AI-returned reference architecture spec, preserving slotted object_ids."""
    if not isinstance(raw, dict):
        return None

    # Build lookup of existing object_ids by role id and normalized role name
    existing_by_id: dict[str, list[str]] = {}
    existing_by_name: dict[str, list[str]] = {}
    if isinstance(current, dict):
        for layer in current.get("layers") or []:
            if not isinstance(layer, dict):
                continue
            for role in layer.get("roles") or []:
                if not isinstance(role, dict):
                    continue
                oids = [str(x) for x in (role.get("object_ids") or []) if isinstance(x, str) and x.strip()]
                if not oids:
                    continue
                rid = str(role.get("id") or "").strip()
                rname = _norm(str(role.get("name") or ""))
                if rid:
                    existing_by_id[rid] = oids
                if rname:
                    existing_by_name[rname] = oids

    raw_layers = raw.get("layers")
    if not isinstance(raw_layers, list) or not raw_layers:
        return None

    seen_layer_ids: set[str] = set()
    seen_role_ids: set[str] = set()
    role_id_remap: dict[str, str] = {}
    clean_layers: list[dict[str, Any]] = []

    for item in raw_layers[:8]:
        if not isinstance(item, dict):
            continue
        lname = str(item.get("name") or "").strip()[:80]
        if not lname:
            continue
        kind = "pillar" if str(item.get("kind") or "").strip().lower() == "pillar" else "layer"
        raw_lid = str(item.get("id") or "").strip()
        lid = _slug_id("layer", raw_lid or lname, seen_layer_ids)

        clean_roles: list[dict[str, Any]] = []
        for ritem in (item.get("roles") or [])[:8]:
            if not isinstance(ritem, dict):
                continue
            rname = str(ritem.get("name") or "").strip()[:80]
            if not rname:
                continue
            raw_rid = str(ritem.get("id") or "").strip()
            rid = _slug_id("role", raw_rid or rname, seen_role_ids)
            if raw_rid:
                role_id_remap[raw_rid] = rid
            desc = str(ritem.get("description") or "").strip()[:160] or None
            preserved_oids = existing_by_id.get(raw_rid) or existing_by_id.get(rid) or existing_by_name.get(_norm(rname)) or []
            role_obj: dict[str, Any] = {
                "id": rid,
                "name": rname,
                "object_ids": list(preserved_oids),
            }
            if desc:
                role_obj["description"] = desc
            clean_roles.append(role_obj)

        if not clean_roles:
            continue
        clean_layers.append({
            "id": lid,
            "name": lname,
            "kind": kind,
            "roles": clean_roles,
        })

    if not clean_layers:
        return None

    valid_role_ids = seen_role_ids
    seen_flow_ids: set[str] = set()
    seen_pairs: set[tuple[str, str]] = set()
    clean_flows: list[dict[str, Any]] = []

    for fitem in (raw.get("flows") or [])[:24]:
        if not isinstance(fitem, dict):
            continue
        raw_from = str(fitem.get("from_role_id") or "").strip()
        raw_to = str(fitem.get("to_role_id") or "").strip()
        from_id = role_id_remap.get(raw_from, raw_from)
        to_id = role_id_remap.get(raw_to, raw_to)
        if from_id not in valid_role_ids or to_id not in valid_role_ids or from_id == to_id:
            continue
        if (from_id, to_id) in seen_pairs:
            continue
        seen_pairs.add((from_id, to_id))
        raw_fid = str(fitem.get("id") or "").strip()
        fid = _slug_id("flow", raw_fid or f"{from_id}-{to_id}", seen_flow_ids)
        label = str(fitem.get("label") or "").strip()[:40] or None
        flow_obj: dict[str, Any] = {
            "id": fid,
            "from_role_id": from_id,
            "to_role_id": to_id,
        }
        if label:
            flow_obj["label"] = label
        if isinstance(fitem.get("dashed"), bool):
            flow_obj["dashed"] = fitem["dashed"]
        clean_flows.append(flow_obj)

    name = str(raw.get("name") or "").strip()[:120] or (
        str((current or {}).get("name") or "").strip()[:120] or "Reference Architecture"
    )
    summary = str(raw.get("summary") or "").strip()[:240] or None

    return {
        "name": name,
        "summary": summary,
        "layers": clean_layers,
        "flows": clean_flows,
    }


def _response_text(response: Any) -> tuple[str, str]:
    finish = ""
    try:
        candidates = getattr(response, "candidates", None) or []
        if candidates:
            finish = str(getattr(candidates[0], "finish_reason", "") or "")
    except Exception:
        finish = ""
    try:
        text = getattr(response, "text", None) or ""
        if text:
            return str(text), finish
    except Exception:
        text = ""
    parts: list[str] = []
    try:
        for candidate in getattr(response, "candidates", None) or []:
            content = getattr(candidate, "content", None)
            for part in getattr(content, "parts", None) or []:
                if getattr(part, "thought", False):
                    continue
                chunk = getattr(part, "text", None)
                if chunk:
                    parts.append(str(chunk))
    except Exception:
        pass
    return "".join(parts), finish


async def suggest_reference_architecture(
    *,
    prompt: str,
    current: dict[str, Any] | None = None,
) -> dict[str, Any]:
    cleaned_prompt = (prompt or "").strip()
    if not cleaned_prompt:
        return {"pattern": None, "warning": "Describe the architecture you want to draw."}

    if not is_configured():
        return {"pattern": None, "warning": not_configured_message()}

    user_parts = [f"Request: {cleaned_prompt}"]
    if current:
        compact_current = {
            "name": current.get("name"),
            "summary": current.get("summary"),
            "layers": [
                {
                    "id": l.get("id"),
                    "name": l.get("name"),
                    "kind": l.get("kind", "layer"),
                    "roles": [{"id": r.get("id"), "name": r.get("name"), "description": r.get("description")} for r in (l.get("roles") or [])],
                }
                for l in (current.get("layers") or [])
                if isinstance(l, dict)
            ],
            "flows": current.get("flows") or [],
        }
        user_parts.append("Current pattern (update this while keeping matching role IDs):\n" + json.dumps(compact_current))

    user_text = "\n\n".join(user_parts)
    try:
        response = await asyncio.wait_for(
            get_client().aio.models.generate_content(
                model=model_name(),
                contents=[types.Content(role="user", parts=[types.Part.from_text(text=user_text)])],
                config=types.GenerateContentConfig(
                    system_instruction=SUGGEST_SYSTEM,
                    temperature=0,
                    max_output_tokens=MAX_OUTPUT_TOKENS,
                    response_mime_type="application/json",
                    **thinking_config(model_name()),
                ),
            ),
            timeout=GENERATE_TIMEOUT_SECONDS,
        )
        text, finish = _response_text(response)
    except TimeoutError:
        log.exception("reference architecture suggest model call timed out")
        return {"pattern": None, "warning": "The AI took too long to reply. Try again, or start from a template."}
    except Exception as exc:
        log.exception("reference architecture suggest model call failed")
        return {"pattern": None, "warning": format_api_error(exc)}

    strict = parse_json_object(text)
    parsed = strict if strict is not None else parse_partial_json_object(text)
    cut = (strict is None and parsed is not None) or ("MAX_TOKENS" in finish.upper())
    if not parsed:
        return {"pattern": None, "warning": UNUSABLE_REPLY}

    sanitized = sanitize_pattern(parsed, current=current)
    if not sanitized:
        return {"pattern": None, "warning": EMPTY_SUGGESTION}

    return {"pattern": sanitized, "warning": CUT_SHORT if cut else None}
