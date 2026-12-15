"""Domain detail and domain products list and count capabilities only; activities roll up.

The DB test needs ERASE_TEST_DATABASE_URL (a migrated scratch Postgres)."""
from __future__ import annotations

import os
import uuid
from types import SimpleNamespace

import pytest

from app.services.capability_map import rollup_targets

DB_URL = os.getenv("ERASE_TEST_DATABASE_URL")
pg = pytest.mark.skipif(not DB_URL, reason="set ERASE_TEST_DATABASE_URL to a migrated scratch Postgres")


def _obj(name, **props):
    return SimpleNamespace(id=uuid.uuid4(), name=name, properties=props)


def test_rollup_targets_maps_activities_to_their_parent_and_prefers_capability_names():
    domain = str(uuid.uuid4())
    cap = _obj("Pricing", domain_id=domain)
    act = _obj("Pricing", domain_id=domain, parent_id=str(cap.id))
    other = _obj("Quotes", domain_id=domain)
    act2 = _obj("Build a quote", domain_id=domain, parent_id=str(other.id))
    by_id, by_name = rollup_targets([cap, other], [act, act2])
    assert by_id[str(cap.id)] == str(cap.id)
    assert by_id[str(act.id)] == str(cap.id)
    assert by_id[str(act2.id)] == str(other.id)
    assert by_name["pricing"] == str(cap.id)
    assert by_name["build a quote"] == str(other.id)


async def _seed(engine, tag):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import AsyncSession

    org, ws, user = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    async with AsyncSession(engine, expire_on_commit=False) as db:
        await db.execute(
            text("INSERT INTO users (id, firebase_uid, email) VALUES (:u, :f, :e)"),
            {"u": user, "f": "fb-" + tag, "e": f"d-{tag}@example.com"},
        )
        await db.execute(text("INSERT INTO orgs (id, name, slug) VALUES (:o, 'dd', :s)"), {"o": org, "s": "dd-" + tag})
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
def test_domain_detail_and_products_count_capabilities_only_and_roll_up_activities():
    import asyncio

    from httpx import ASGITransport, AsyncClient
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

    from app.auth import AuthContext, get_auth_context
    from app.database import get_db
    from app.main import app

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
                "fb-" + tag, email=f"d-{tag}@example.com", email_verified=True
            )
            base = f"/api/v1/orgs/dd-{tag}/workspaces/default"
            try:
                async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
                    async def make(type_, name, **props):
                        r = await c.post(f"{base}/objects", json={"type": type_, "name": name, "properties": props})
                        assert r.status_code in {200, 201}, r.text
                        return r.json()

                    async def link(frm, to):
                        r = await c.post(f"{base}/relationships", json={
                            "type": "supported_by", "from_object_id": frm["id"], "from_type": "capability",
                            "to_object_id": to["id"], "to_type": "application",
                        })
                        assert r.status_code in {200, 201}, r.text

                    sales = await make("business_domain", "Sales")
                    lead = await make("capability", "Lead capture", domain_id=sales["id"])
                    care = await make("capability", "Customer care", domain_id=sales["id"])
                    fore = await make("capability", "Forecasting", domain_id=sales["id"])
                    qualify = await make("capability", "Qualify leads", domain_id=sales["id"], parent_id=lead["id"])
                    tickets = await make("capability", "Handle tickets", domain_id=sales["id"], parent_id=care["id"])
                    # Activity with no domain_id of its own: it still follows its parent.
                    review = await make("capability", "Forecast review", parent_id=fore["id"])
                    crm = await make("application", "CRM")
                    helpdesk = await make("application", "Helpdesk")
                    await link(lead, crm)       # direct link on the capability
                    await link(qualify, crm)    # same app on its activity: still one mapping
                    await link(tickets, helpdesk)  # app only on the activity

                    detail = (await c.get(f"{base}/capability-map/domains/{sales['id']}")).json()
                    names = sorted(cap["name"] for cap in detail["capabilities"])
                    assert names == ["Customer care", "Forecasting", "Lead capture"]
                    assert detail["stats"]["capability_count"] == 3
                    # Forecasting has no app on it or on its activity: the only gap.
                    assert detail["stats"]["gap_count"] == 1

                    by_name = {cap["name"]: cap for cap in detail["capabilities"]}
                    # An app linked only on an activity counts for its parent: not a gap.
                    assert by_name["Customer care"]["system_count"] == 1
                    assert by_name["Customer care"]["coverage_status"] != "no_system"
                    assert by_name["Forecasting"]["system_count"] == 0

                    mapped = sorted((m["capability_id"], m["system_id"]) for m in detail["mappings"])
                    assert mapped == sorted([
                        (lead["id"], crm["id"]),
                        (care["id"], helpdesk["id"]),
                    ])
                    assert sorted(s["name"] for s in detail["systems"]) == ["CRM", "Helpdesk"]
                    assert all(m["capability_id"] in {lead["id"], care["id"], fore["id"]} for m in detail["mappings"])

                    # Products: one linked to an activity counts for the parent; activities never listed.
                    p1 = await c.post(f"{base}/products", json={"name": "Support plan", "capability_ids": [tickets["id"]]})
                    p2 = await c.post(f"{base}/products", json={"name": "Starter", "capability_ids": [lead["id"], qualify["id"]]})
                    assert p1.status_code in {200, 201}, p1.text
                    assert p2.status_code in {200, 201}, p2.text
                    products = (await c.get(f"{base}/capability-map/domains/{sales['id']}/products")).json()
                    items = {item["name"]: item for item in products["items"]}
                    assert set(items) == {"Support plan", "Starter"}
                    assert [cap["name"] for cap in items["Support plan"]["linked_capabilities"]] == ["Customer care"]
                    assert [cap["name"] for cap in items["Starter"]["linked_capabilities"]] == ["Lead capture"]
            finally:
                app.dependency_overrides.clear()
        finally:
            await _cleanup(engine, org, user)

    asyncio.run(go())
