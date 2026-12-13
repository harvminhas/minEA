"""Capability / activity / domain Tech debt is a read-only rollup of their systems' debt.

Supporting systems (supported_by) and what they run on / are built on (runs_on / built_on)
roll up; items still logged straight on a capability come back as legacy_direct_items and
can be moved onto a system. Capability Gaps & pain points and Notes live in properties.
"""
from __future__ import annotations

import os
import uuid

import pytest

from app.routers.objects import _apply_capability_notes
from app.services.object_tech_debt import (
    MOVE_TARGET_TYPES,
    SYSTEM_ROLLUP_ANCHOR_TYPES,
    _is_activity,
    _support_context,
)

DB_URL = os.getenv("ERASE_TEST_DATABASE_URL")
pg = pytest.mark.skipif(not DB_URL, reason="set ERASE_TEST_DATABASE_URL to a migrated scratch Postgres")


def test_capabilities_and_domains_roll_up_and_never_take_moved_debt():
    assert set(SYSTEM_ROLLUP_ANCHOR_TYPES) == {"capability", "business_domain"}
    assert "capability" not in MOVE_TARGET_TYPES and "business_domain" not in MOVE_TARGET_TYPES
    for system in ("application", "cloud_service", "model", "solution", "technical_capability"):
        assert system in MOVE_TARGET_TYPES


def test_activity_detection_and_context_copy():
    domain = str(uuid.uuid4())
    cap = str(uuid.uuid4())
    assert not _is_activity({"domain_id": domain})
    assert not _is_activity({"domain_id": domain, "parent_id": domain})
    assert _is_activity({"domain_id": domain, "parent_id": cap})

    class N:
        def __init__(self, id_, props=None):
            self.id = id_
            self.properties = props or {}

    host = N(cap, {"domain_id": domain})
    act = N(str(uuid.uuid4()), {"domain_id": domain, "parent_id": cap})
    act2 = N(str(uuid.uuid4()), {"domain_id": domain, "parent_id": cap})
    assert _support_context("capability", cap, [host, act, act2]) == "Supports this capability directly and 2 activities"
    assert _support_context("capability", cap, [act]) == "Supports 1 activity"
    assert _support_context("capability", cap, [host]) == "Supports this capability directly"
    assert _support_context("activity", act.id, [act]) == "Supports this activity"
    assert _support_context("domain", domain, [host, act]) == "Supports 1 capability and 1 activity in this domain"


def test_gaps_and_notes_are_normalised_on_capabilities_only():
    props = {"assessment_gaps": [" Re-keying briefings ", {"text": "Slow uploads", "added_by": "Dana"}, {"text": "  "}], "notes": "  Q2 rollout  "}
    _apply_capability_notes("capability", props, dict(props))
    assert [gap["text"] for gap in props["assessment_gaps"]] == ["Re-keying briefings", "Slow uploads"]
    assert all(gap["id"] for gap in props["assessment_gaps"])
    assert props["assessment_gaps"][1]["added_by"] == "Dana"
    assert props["notes"] == "Q2 rollout"

    cleared = {"assessment_gaps": [], "notes": "   "}
    _apply_capability_notes("capability", cleared, dict(cleared))
    assert "assessment_gaps" not in cleared and "notes" not in cleared

    untouched = {"other": 1}
    _apply_capability_notes("application", untouched, {"other": 1})
    assert untouched == {"other": 1}
    with pytest.raises(ValueError):
        _apply_capability_notes("application", {"notes": "x"}, {"notes": "x"})
    with pytest.raises(ValueError):
        _apply_capability_notes("capability", {"assessment_gaps": "x"}, {"assessment_gaps": "x"})
    with pytest.raises(ValueError):
        _apply_capability_notes("capability", {"notes": "x" * 4001}, {"notes": "x" * 4001})


async def _seed(engine, tag):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import AsyncSession

    org, ws, user = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    async with AsyncSession(engine, expire_on_commit=False) as db:
        await db.execute(
            text("INSERT INTO users (id, firebase_uid, email) VALUES (:u, :f, :e)"),
            {"u": user, "f": "fb-" + tag, "e": f"td-{tag}@example.com"},
        )
        await db.execute(text("INSERT INTO orgs (id, name, slug) VALUES (:o, 'td', :s)"), {"o": org, "s": "td-" + tag})
        await db.execute(text("INSERT INTO org_memberships (user_id, org_id, role) VALUES (:u, :o, 'owner')"), {"u": user, "o": org})
        await db.execute(
            text("INSERT INTO workspaces (id, org_id, name, slug) VALUES (:w, :o, 'Default', 'default')"),
            {"w": ws, "o": org},
        )
        await db.commit()
    return org, ws, user


async def _cleanup(engine, org, user):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import AsyncSession

    async with AsyncSession(engine) as db:
        await db.execute(text("DELETE FROM change_log WHERE org_id = :o"), {"o": org})
        await db.execute(text("DELETE FROM audit_log WHERE org_id = :o"), {"o": org})
        await db.execute(text("DELETE FROM orgs WHERE id = :o"), {"o": org})
        await db.execute(text("DELETE FROM users WHERE id = :u"), {"u": user})
        await db.commit()
    await engine.dispose()


@pg
def test_rollup_for_capability_activity_domain_legacy_items_and_move():
    import asyncio

    from httpx import ASGITransport, AsyncClient
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

    from app.auth import AuthContext, get_auth_context
    from app.database import get_db
    from app.main import app
    from app.models.relationships import Relationship

    async def go():
        engine = create_async_engine(DB_URL)
        tag = uuid.uuid4().hex[:8]
        org, ws, user = await _seed(engine, tag)
        try:
            async def scratch_db():
                async with AsyncSession(engine, expire_on_commit=False) as session:
                    try:
                        yield session
                        await session.commit()
                    except Exception:
                        await session.rollback()
                        raise

            app.dependency_overrides[get_db] = scratch_db
            app.dependency_overrides[get_auth_context] = lambda: AuthContext(
                "fb-" + tag, email=f"td-{tag}@example.com", email_verified=True
            )
            base = f"/api/v1/orgs/td-{tag}/workspaces/default"
            try:
                async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
                    async def obj(type_, name, props=None):
                        r = await c.post(f"{base}/objects", json={"type": type_, "name": name, "properties": props or {}})
                        assert r.status_code in (200, 201), r.text
                        return r.json()

                    async def rel(type_, a, b):
                        r = await c.post(f"{base}/relationships", json={
                            "type": type_, "from_object_id": a["id"], "from_type": a["type"],
                            "to_object_id": b["id"], "to_type": b["type"],
                        })
                        assert r.status_code in (200, 201), r.text

                    async def debt(name, host, severity, link=True, status="open"):
                        d = await obj("tech_debt", name, {
                            "severity": severity, "debt_type": "outdated_dependency", "debt_status": status,
                            "affects": {"object_id": host["id"], "object_name": host["name"], "object_kind": host["type"]},
                        })
                        if link:
                            await rel("affects", d, host)
                        return d

                    domain = await obj("business_domain", "Construction")
                    other_domain = await obj("business_domain", "Finance")
                    site = await obj("capability", "Site operations", {"domain_id": domain["id"]})
                    briefing = await obj("capability", "Daily briefing", {"domain_id": domain["id"], "parent_id": site["id"]})
                    # Activity with no domain_id still rolls up to its parent's domain.
                    closeout = await obj("capability", "Close-out", {"parent_id": site["id"]})
                    ledger = await obj("capability", "Ledger", {"domain_id": other_domain["id"]})

                    procore = await obj("application", "Procore")
                    sheets = await obj("application", "Sheets")
                    erp = await obj("application", "ERP")
                    azure = await obj("cloud_service", "Azure East US")
                    server = await obj("model", "Site server")

                    await rel("supported_by", site, procore)       # capability directly
                    await rel("supported_by", briefing, sheets)    # child activity
                    await rel("supported_by", closeout, server)    # server supports an activity directly
                    await rel("supported_by", ledger, erp)         # other domain: must not roll up
                    await rel("runs_on", procore, azure)           # underlying platform
                    await rel("built_on", sheets, azure)

                    d_procore = await debt("Retired API version", procore, "high")
                    await debt("Slow uploads", procore, "medium", link=False)  # properties-only attachment
                    await debt("Old storage tier", azure, "low")
                    await debt("Fixed long ago", procore, "critical", status="resolved")
                    await debt("Sheets macros", sheets, "medium")
                    await debt("ERP patching", erp, "critical")
                    legacy = await debt("Briefings in spreadsheets", site, "low")

                    async def summary(node):
                        r = await c.get(f"{base}/objects/{node['id']}/tech-debt")
                        assert r.status_code == 200, r.text
                        return r.json()

                    cap = await summary(site)
                    assert cap["rollup"] is True and cap["level"] == "capability"
                    names = [(g["name"], g["role"]) for g in cap["systems"]]
                    # Supporting systems first (by name), then underlying platforms.
                    assert names == [("Procore", "supporting"), ("Sheets", "supporting"), ("Site server", "supporting"), ("Azure East US", "underlying")]
                    by = {g["name"]: g for g in cap["systems"]}
                    assert [i["name"] for i in by["Procore"]["items"]] == ["Retired API version", "Slow uploads"]
                    assert by["Procore"]["context"] == "Supports this capability directly"
                    assert by["Sheets"]["context"] == "Supports 1 activity"
                    assert by["Azure East US"]["context"] == "Runs Procore · Sheets built on it"
                    assert by["Azure East US"]["kind_label"] == "Platforms & cloud"
                    assert by["Site server"]["kind_label"] == "Servers & devices"
                    assert by["Procore"]["items"][0]["debt_status"] == "open"
                    assert cap["open_count"] == 4  # resolved and other-domain debt excluded
                    assert cap["items"][0]["severity"] == "high"
                    assert [i["name"] for i in cap["legacy_direct_items"]] == ["Briefings in spreadsheets"]

                    act = await summary(briefing)
                    assert act["level"] == "activity"
                    assert [(g["name"], g["role"]) for g in act["systems"]] == [("Sheets", "supporting"), ("Azure East US", "underlying")]
                    assert act["systems"][0]["context"] == "Supports this activity"
                    assert act["open_count"] == 2 and act["legacy_direct_items"] == []

                    dom = await summary(domain)
                    assert dom["level"] == "domain"
                    assert {g["name"] for g in dom["systems"]} == {"Procore", "Sheets", "Site server", "Azure East US"}
                    assert {g["name"]: g["context"] for g in dom["systems"]}["Procore"] == "Supports 1 capability in this domain"
                    assert dom["open_count"] == 4

                    # Systems keep their own editable view (no rollup).
                    own = await summary(procore)
                    assert own["rollup"] is False and own["open_count"] == 2

                    # Move the legacy item onto Procore: new link first, old link gone, properties follow.
                    bad = await c.post(f"{base}/objects/{legacy['id']}/tech-debt/move", json={"target_id": domain["id"]})
                    assert bad.status_code == 400
                    missing = await c.post(f"{base}/objects/{d_procore['id']}/tech-debt/move", json={"target_id": str(uuid.uuid4())})
                    assert missing.status_code == 404
                    moved = await c.post(f"{base}/objects/{legacy['id']}/tech-debt/move", json={"target_id": procore["id"]})
                    assert moved.status_code == 200, moved.text
                    assert moved.json()["properties"]["affects"] == {"object_id": procore["id"], "object_name": "Procore", "object_kind": "application"}
                    async with AsyncSession(engine) as db:
                        targets = (await db.execute(select(Relationship.to_object_id).where(
                            Relationship.type == "affects", Relationship.from_object_id == uuid.UUID(legacy["id"])
                        ))).scalars().all()
                    assert [str(t) for t in targets] == [procore["id"]]
                    after = await summary(site)
                    assert after["legacy_direct_items"] == []
                    assert after["open_count"] == 5
                    assert "Briefings in spreadsheets" in [i["name"] for i in {g["name"]: g for g in after["systems"]}["Procore"]["items"]]

                    # Gaps & pain points and Notes save on the capability and round-trip.
                    patched = await c.put(f"{base}/objects/{site['id']}", json={"properties": {
                        "assessment_gaps": [{"text": " Re-keying briefings ", "added_by": "Dana"}, ""],
                        "notes": " Q2 rollout ",
                    }})
                    assert patched.status_code == 200, patched.text
                    props = patched.json()["properties"]
                    assert [g["text"] for g in props["assessment_gaps"]] == ["Re-keying briefings"]
                    assert props["notes"] == "Q2 rollout"
                    assert props["domain_id"] == domain["id"]
                    rejected = await c.put(f"{base}/objects/{procore['id']}", json={"properties": {"notes": "x"}})
                    assert rejected.status_code == 400
            finally:
                app.dependency_overrides.clear()
        finally:
            await _cleanup(engine, org, user)

    asyncio.run(go())
