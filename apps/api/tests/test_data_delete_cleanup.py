"""Deleting a data domain / data store / data entity removes its data_links and unassigns domain members."""
from __future__ import annotations

import uuid

from tests.test_capability_structure import DB_URL, _cleanup, pg
from tests.test_structure_delete_tech_debt import _client_setup, _rows


async def _links(engine, ws):
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.models.data_layer import DataLink

    async with AsyncSession(engine, expire_on_commit=False) as db:
        return (await db.execute(select(DataLink).where(DataLink.workspace_id == ws))).scalars().all()


@pg
def test_data_domain_delete_removes_links_and_unassigns_members():
    import asyncio

    from httpx import ASGITransport, AsyncClient
    from sqlalchemy.ext.asyncio import create_async_engine

    from app.main import app
    from app.models.data_layer import DataLink
    from sqlalchemy.ext.asyncio import AsyncSession

    async def go():
        engine = create_async_engine(DB_URL)
        tag = uuid.uuid4().hex[:8]
        org, ws, user = await _client_setup(engine, tag)
        try:
            base = f"/api/v1/orgs/st-{tag}/workspaces/default"
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
                async def make(kind, name):
                    r = await c.post(f"{base}/objects", json={"type": kind, "name": name, "properties": {}})
                    assert r.status_code in (200, 201), r.text
                    return r.json()

                dom = await make("data_domain", "Finance data")
                other = await make("data_domain", "HR data")
                ent = await make("data_object", "Invoice")
                store = await make("data_store", "Finance DB")
                hr_ent = await make("data_object", "Employee")
                for oid, path, did in ((ent["id"], "entities", dom["id"]), (store["id"], "stores", dom["id"]), (hr_ent["id"], "entities", other["id"])):
                    r = await c.put(f"{base}/data/{path}/{oid}", json={"data_domain_id": did})
                    assert r.status_code == 200, (path, r.text)

                rows = {row.name: row for row in await _rows(engine, ws)}
                assert rows["Invoice"].properties.get("data_domain_id") == dom["id"]
                assert rows["Finance DB"].properties.get("data_domain_id") == dom["id"]
                # A link where the domain is the subject side, to prove both sides are cleaned.
                async with AsyncSession(engine) as db:
                    db.add(DataLink(workspace_id=ws, org_id=org, subject_type="data_domain", subject_id=uuid.UUID(dom["id"]), entity_kind="application", entity_id=uuid.UUID(hr_ent["id"]), link_kind="governs"))
                    await db.commit()
                before = await _links(engine, ws)
                assert any(str(l.entity_id) == dom["id"] for l in before), "assignment writes a governed_by link to the domain"

                r = await c.delete(f"{base}/objects/{dom['id']}")
                assert r.status_code == 204, r.text

                rows = {row.name: row for row in await _rows(engine, ws)}
                assert "Finance data" not in rows
                assert "Invoice" in rows and "Finance DB" in rows, "members are kept"
                assert "data_domain_id" not in (rows["Invoice"].properties or {})
                assert "data_domain_id" not in (rows["Finance DB"].properties or {})
                assert rows["Employee"].properties.get("data_domain_id") == other["id"], "other domains untouched"
                after = await _links(engine, ws)
                assert not any(dom["id"] in (str(l.subject_id), str(l.entity_id)) for l in after)
                assert any(str(l.entity_id) == other["id"] for l in after), "other domain's links kept"
        finally:
            app.dependency_overrides.clear()
            await _cleanup(engine, org, user)

    asyncio.run(go())


@pg
def test_data_store_and_entity_delete_remove_data_links():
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
                async def make(kind, name):
                    r = await c.post(f"{base}/objects", json={"type": kind, "name": name, "properties": {}})
                    assert r.status_code in (200, 201), r.text
                    return r.json()

                dom = await make("data_domain", "Sales data")
                ent = await make("data_object", "Order")
                store = await make("data_store", "Orders DB")
                keep_store = await make("data_store", "Keep DB")
                for oid in (ent["id"],):
                    assert (await c.put(f"{base}/data/entities/{oid}", json={"data_domain_id": dom["id"]})).status_code == 200
                for sid in (store["id"], keep_store["id"]):
                    assert (await c.put(f"{base}/data/stores/{sid}", json={"data_domain_id": dom["id"]})).status_code == 200
                r = await c.post(f"{base}/data/stores/{store['id']}/links", json={"entity_kind": "data_object", "entity_id": ent["id"], "link_kind": "stores"})
                assert r.status_code in (200, 201, 204), r.text

                assert (await c.delete(f"{base}/objects/{store['id']}")).status_code == 204
                after = await _links(engine, ws)
                assert not any(store["id"] in (str(l.subject_id), str(l.entity_id)) for l in after)
                assert any(keep_store["id"] in (str(l.subject_id), str(l.entity_id)) for l in after)

                assert (await c.delete(f"{base}/objects/{ent['id']}")).status_code == 204
                after = await _links(engine, ws)
                assert not any(ent["id"] in (str(l.subject_id), str(l.entity_id)) for l in after)
                rows = {row.name: row for row in await _rows(engine, ws)}
                assert "Sales data" in rows and "Keep DB" in rows
        finally:
            app.dependency_overrides.clear()
            await _cleanup(engine, org, user)

    asyncio.run(go())
