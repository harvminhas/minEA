"""Per-workspace UI settings stored in workspaces.settings (migration 048).

The column is read and written with plain SQL rather than mapped on the Workspace model, so a
deploy that lands before the migration runs keeps working: reads report stored=False and the
web app falls back to its defaults.
"""
from __future__ import annotations

import json
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

ALLOWED_KEYS = {"architectureAdvanced"}

# Company context (Model > Overview): free text + optional website, saved in the same JSON column.
COMPANY_CONTEXT_MAX = 20000
COMPANY_WEBSITE_MAX = 500
CONTEXT_KEYS = ("companyContext", "companyWebsite")


def clean_settings(raw: object) -> dict:
    """Only known keys with the right types survive."""
    data = raw if isinstance(raw, dict) else {}
    out: dict = {}
    value = data.get("architectureAdvanced")
    if isinstance(value, bool):
        out["architectureAdvanced"] = value
    for key, limit in (("companyContext", COMPANY_CONTEXT_MAX), ("companyWebsite", COMPANY_WEBSITE_MAX)):
        text_value = data.get(key)
        if isinstance(text_value, str) and text_value.strip():
            out[key] = text_value.strip()[:limit]
    return out


def merge_settings(current: object, patch: dict) -> dict:
    merged = clean_settings(current)
    for key, value in patch.items():
        if key not in ALLOWED_KEYS and key not in CONTEXT_KEYS:
            continue
        if value is None:
            merged.pop(key, None)
        else:
            merged[key] = value
    return clean_settings(merged)


async def read_workspace_settings(db: AsyncSession, workspace_id: UUID) -> tuple[dict, bool]:
    """(settings, stored). stored is False when the column doesn't exist yet."""
    try:
        async with db.begin_nested():
            row = (await db.execute(text("SELECT settings FROM workspaces WHERE id = :id"), {"id": workspace_id})).first()
    except DBAPIError:
        return {}, False
    raw = row[0] if row else {}
    if isinstance(raw, str):
        raw = json.loads(raw or "{}")
    return clean_settings(raw), True


async def write_workspace_settings(db: AsyncSession, workspace_id: UUID, patch: dict) -> tuple[dict, bool]:
    current, stored = await read_workspace_settings(db, workspace_id)
    if not stored:
        return current, False
    merged = merge_settings(current, patch)
    async with db.begin_nested():
        await db.execute(
            text("UPDATE workspaces SET settings = CAST(:settings AS JSONB) WHERE id = :id"),
            {"settings": json.dumps(merged), "id": workspace_id},
        )
    return merged, True


def company_context_payload(settings: dict, stored: bool) -> dict:
    return {
        "companyContext": settings.get("companyContext") or "",
        "companyWebsite": settings.get("companyWebsite") or "",
        "stored": stored,
    }


async def read_company_context(db: AsyncSession, workspace_id: UUID) -> tuple[dict, bool]:
    data, stored = await read_workspace_settings(db, workspace_id)
    return company_context_payload(data, stored), stored


async def write_company_context(db: AsyncSession, workspace_id: UUID, patch: dict) -> tuple[dict, bool]:
    """Merge companyContext / companyWebsite; an empty string clears that value. Other keys are kept."""
    clean_patch = {k: v for k, v in patch.items() if k in CONTEXT_KEYS}
    data, stored = await write_workspace_settings(db, workspace_id, clean_patch)
    return company_context_payload(data, stored), stored


async def attach_company_context(db: AsyncSession, graph: object, workspace_id: UUID) -> None:
    """Read the saved company context while the DB session is open and hang it on this request's graph.

    Ask streams after the request session closes, so the text is read up front."""
    if graph is None:
        return
    try:
        data, _stored = await read_company_context(db, workspace_id)
    except Exception:  # context is optional; never break Ask
        return
    try:
        graph._company_context = data  # type: ignore[attr-defined]
    except Exception:
        pass
