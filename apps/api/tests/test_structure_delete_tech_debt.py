"""Deleting a domain, capability or activity clears dangling tech debt links and cascades by parent_id."""
from __future__ import annotations

import uuid

import pytest

from tests.test_capability_structure import DB_URL, _cleanup, _seed, pg


async def _client_setup(engine, tag):
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.auth import AuthContext, get_auth_context
    from app.database import get_db

    org, ws, user = await _seed(engine, tag)

    async def scratch_db():
        async with AsyncSession(engine, expire_on_commit=False) as session:
            try:
                yield session
                await session.commit()
            except Exception:
                await session.rollback()
                raise

    from app.main import app

    app.dependency_overrides[get_db] = scratch_db
    app.dependency_overrides[get_auth_context] = lambda: AuthContext("fb-" + tag, email=f"s-{tag}@example.com", email_verified=True)
    return org, ws, user


async def _rows(engine, ws):
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.models.objects import MinEAObject

    async with AsyncSession(engine, expire_on_commit=False) as db:
        return (await db.execute(select(MinEAObject).where(MinEAObject.workspace_id == ws))).scalars().all()


def _debt(name, target_id, kind="capability"):
    return {"type": "tech_debt", "name": name, "properties": {"severity": "high", "affects": {"object_id": target_id, "object_kind": kind, "object_name": name}}}


@pg
def test_domain_delete_cascades_by_parent_and_clears_tech_debt_links():
    import asyncio

    from httpx import ASGITransport, AsyncClient
    from sqlalchemy.ext.asyncio import create_async_engine

    from app.main import app

    async def go():
        engine = create_async_engine(DB_URL)
        tag = uuid.uuid4().hex[:8]
        org, ws, user = await _client_setup(engine, tag)
        try:
            base = f"/api/v1/orgs/st-{tag}/workspaces/default"
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
                fin = (await c.post(f"{base}/objects", json={"type": "business_domain", "name": "Finance", "properties": {}})).json()
                hr = (await c.post(f"{base}/objects", json={"type": "business_domain", "name": "People", "properties": {}})).json()
                ledger = (await c.post(f"{base}/objects", json={"type": "capability", "name": "Ledger", "properties": {"domain_id": fin["id"]}})).json()
                payroll = (await c.post(f"{base}/objects", json={"type": "capability", "name": "Payroll", "properties": {"domain_id": hr["id"]}})).json()
                close = (await c.post(f"{base}/objects", json={"type": "capability", "name": "Month-end close", "properties": {"domain_id": fin["id"], "parent_id": ledger["id"]}})).json()
                # Activity under Payroll (People) whose own domain_id says Finance: it follows its parent.
                payslip = (await c.post(f"{base}/objects", json={"type": "capability", "name": "Payslips", "properties": {"domain_id": hr["id"], "parent_id": payroll["id"]}})).json()
                # Legacy data: an activity whose own domain_id points at another domain. It follows its parent.
                from sqlalchemy import text
                from sqlalchemy.ext.asyncio import AsyncSession

                async with AsyncSession(engine) as db:
                    await db.execute(
                        text("UPDATE objects SET properties = properties || jsonb_build_object('domain_id', CAST(:d AS text)) WHERE id = CAST(:i AS uuid)"),
                        {"d": fin["id"], "i": payslip["id"]},
                    )
                    await db.commit()
                app_a = (await c.post(f"{base}/objects", json={"type": "application", "name": "Xero", "properties": {}})).json()
                await c.post(f"{base}/relationships", json={"type": "supported_by", "from_object_id": close["id"], "from_type": "capability", "to_object_id": app_a["id"], "to_type": "application"})
                d_cap = (await c.post(f"{base}/objects", json=_debt("Ledger in spreadsheets", ledger["id"]))).json()
                d_act = (await c.post(f"{base}/objects", json=_debt("Close is manual", close["id"]))).json()
                d_app = (await c.post(f"{base}/objects", json=_debt("Xero on old plan", app_a["id"], "application"))).json()
                d_keep = (await c.post(f"{base}/objects", json=_debt("Payslips re-keyed", payslip["id"]))).json()

                r = await c.delete(f"{base}/objects/{fin['id']}")
                assert r.status_code == 204, r.text

                rows = {row.name: row for row in await _rows(engine, ws)}
                assert "Finance" not in rows and "Ledger" not in rows and "Month-end close" not in rows
                assert "People" in rows and "Payroll" in rows
                assert "Payslips" in rows, "activity belongs to its parent capability, not its own domain_id"
                assert "Xero" in rows, "apps are never deleted"
                for name in ("Ledger in spreadsheets", "Close is manual"):
                    assert name in rows, "tech debt items are kept"
                    assert "affects" not in (rows[name].properties or {}), name
                    assert rows[name].properties.get("severity") == "high"
                assert (rows["Xero on old plan"].properties or {}).get("affects", {}).get("object_id") == app_a["id"]
                assert (rows["Payslips re-keyed"].properties or {}).get("affects", {}).get("object_id") == payslip["id"]
                assert d_cap and d_act and d_app and d_keep
        finally:
            app.dependency_overrides.clear()
            await _cleanup(engine, org, user)

    asyncio.run(go())


@pg
def test_capability_and_activity_delete_clear_tech_debt_links():
    import asyncio

    from httpx import ASGITransport, AsyncClient
    from sqlalchemy.ext.asyncio import create_async_engine

    from app.main import app

    async def go():
        engine = create_async_engine(DB_URL)
        tag = uuid.uuid4().hex[:8]
        org, ws, user = await _client_setup(engine, tag)
        try:
            base = f"/api/v1/orgs/st-{tag}/workspaces/default"
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
                fin = (await c.post(f"{base}/objects", json={"type": "business_domain", "name": "Finance", "properties": {}})).json()
                ledger = (await c.post(f"{base}/objects", json={"type": "capability", "name": "Ledger", "properties": {"domain_id": fin["id"]}})).json()
                close = (await c.post(f"{base}/objects", json={"type": "capability", "name": "Month-end close", "properties": {"domain_id": fin["id"], "parent_id": ledger["id"]}})).json()
                recon = (await c.post(f"{base}/objects", json={"type": "capability", "name": "Bank reconciliation", "properties": {"domain_id": fin["id"], "parent_id": ledger["id"]}})).json()
                budget = (await c.post(f"{base}/objects", json={"type": "capability", "name": "Budgeting", "properties": {"domain_id": fin["id"]}})).json()
                await c.post(f"{base}/objects", json=_debt("Close is manual", close["id"]))
                await c.post(f"{base}/objects", json=_debt("Ledger in spreadsheets", ledger["id"]))
                await c.post(f"{base}/objects", json=_debt("Recon in Excel", recon["id"]))
                await c.post(f"{base}/objects", json=_debt("Budget offline", budget["id"]))

                # Activity delete: only its own debt link is cleared.
                assert (await c.delete(f"{base}/objects/{recon['id']}")).status_code == 204
                rows = {row.name: row for row in await _rows(engine, ws)}
                assert "Bank reconciliation" not in rows
                assert "Recon in Excel" in rows and "affects" not in rows["Recon in Excel"].properties
                assert rows["Close is manual"].properties["affects"]["object_id"] == close["id"]

                # Capability delete: its activities go, and debt on it and on them is unlinked.
                assert (await c.delete(f"{base}/objects/{ledger['id']}")).status_code == 204
                rows = {row.name: row for row in await _rows(engine, ws)}
                assert "Ledger" not in rows and "Month-end close" not in rows
                assert "Budgeting" in rows and "Finance" in rows
                for name in ("Ledger in spreadsheets", "Close is manual"):
                    assert name in rows and "affects" not in rows[name].properties, name
                assert rows["Budget offline"].properties["affects"]["object_id"] == budget["id"]
        finally:
            app.dependency_overrides.clear()
            await _cleanup(engine, org, user)

    asyncio.run(go())
