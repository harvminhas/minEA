"""Multiple Systems of Record per business object (data layer).

Runs against a migrated scratch Postgres when MULTISOR_TEST_DATABASE_URL is set, e.g.
postgresql+asyncpg://postgres@127.0.0.1:55434/multisor
"""
from __future__ import annotations

import os
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

DB_URL = os.getenv("MULTISOR_TEST_DATABASE_URL")
pg = pytest.mark.skipif(not DB_URL, reason="set MULTISOR_TEST_DATABASE_URL to a migrated scratch Postgres")


def test_system_of_record_is_not_a_single_link_kind():
    from app.services.data_layer import SINGLE_LINK_KINDS

    assert "system_of_record" not in SINGLE_LINK_KINDS
    assert {"governed_by", "managed_by", "hosts"} <= SINGLE_LINK_KINDS


def test_schemas_expose_owner_system_ids():
    from app.schemas.data_layer import DataObjectCreate, DataObjectDetail, DataObjectUpdate

    assert "owner_system_ids" in DataObjectCreate.model_fields
    assert "owner_system_ids" in DataObjectUpdate.model_fields
    assert "owner_system_ids" in DataObjectDetail.model_fields
    # Legacy field stays.
    assert "owner_system_id" in DataObjectUpdate.model_fields


async def _seed(db):
    from app.models.objects import MinEAObject, Workspace
    from app.models.tenancy import Org

    org = Org(id=uuid.uuid4(), name="MultiSoR", slug=f"multisor-{uuid.uuid4().hex[:8]}")
    db.add(org)
    await db.flush()
    ws = Workspace(id=uuid.uuid4(), org_id=org.id, slug="default", name="Default")
    db.add(ws)
    await db.flush()
    apps = {}
    for name in ("JD Edwards", "NetSuite", "Salesforce"):
        a = MinEAObject(id=uuid.uuid4(), workspace_id=ws.id, org_id=org.id, type="application", name=name, properties={})
        db.add(a)
        apps[name] = a
    await db.flush()
    ctx = SimpleNamespace(
        workspace=ws,
        org_id=org.id,
        user_id=None,
        require_write=AsyncMock(),
        require_read=AsyncMock(),
    )
    return ctx, apps


async def _links(db, entity_id, kind):
    from sqlalchemy import select

    from app.models.data_layer import DataLink

    res = await db.execute(
        select(DataLink.entity_id).where(DataLink.subject_id == entity_id, DataLink.link_kind == kind)
    )
    return set(res.scalars().all())


@pg
def test_multi_sor_create_update_read_and_legacy_compat():
    import asyncio

    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.models.objects import MinEAObject
    from app.models.relationships import Relationship
    from app.routers import data_layer as router
    from app.schemas.data_layer import DataLinkCreate, DataObjectCreate, DataObjectUpdate
    from app.services.data_layer import flow_endpoint_catalog

    async def go():
        engine = create_async_engine(DB_URL)
        Session = async_sessionmaker(engine, expire_on_commit=False)
        async with Session() as db:
            ctx, apps = await _seed(db)
            jde, ns, sf = apps["JD Edwards"].id, apps["NetSuite"].id, apps["Salesforce"].id

            # Create with several Systems of Record (duplicates collapse).
            created = await router.create_entity(
                DataObjectCreate(name="Invoicing", owner_system_ids=[jde, ns, jde]), ctx, db
            )
            assert created.owner_system_ids == [jde, ns]
            assert created.owner_system_id == jde
            assert created.owner_system_names == ["JD Edwards", "NetSuite"]
            eid = created.id

            detail = await router.get_entity(eid, ctx, db)
            assert detail.owner_system_ids == [jde, ns]
            assert detail.owner_system_id == jde and detail.owner_system_name == "JD Edwards"
            assert await _links(db, eid, "system_of_record") == {jde, ns}
            assert await _links(db, eid, "managed_by") == {jde}
            obj = (await db.execute(select(MinEAObject).where(MinEAObject.id == eid))).scalar_one()
            await db.refresh(obj)
            assert obj.properties["owner_system_ids"] == [str(jde), str(ns)]
            assert obj.properties["owner_system_id"] == str(jde)

            # Update: add a third, remove one.
            upd = await router.update_entity(eid, DataObjectUpdate(owner_system_ids=[ns, sf]), ctx, db)
            assert upd.owner_system_ids == [ns, sf]
            assert upd.owner_system_id == ns
            assert await _links(db, eid, "system_of_record") == {ns, sf}
            assert await _links(db, eid, "managed_by") == {ns}
            owns = (
                await db.execute(
                    select(Relationship.from_object_id).where(
                        Relationship.to_object_id == eid, Relationship.type == "owns"
                    )
                )
            ).scalars().all()
            assert owns == [ns]

            # Counts: each linked system counts the entity.
            cat = await flow_endpoint_catalog(db, ctx.workspace.id, ctx.org_id)
            counts = {s["name"]: s["entity_count"] for s in cat["systems"]}
            assert counts["NetSuite"] >= 1 and counts["Salesforce"] >= 1

            # Legacy single owner_system_id replaces the whole set with that one system.
            legacy = await router.update_entity(eid, DataObjectUpdate(owner_system_id=sf), ctx, db)
            assert legacy.owner_system_ids == [sf]
            assert legacy.owner_system_id == sf
            assert await _links(db, eid, "system_of_record") == {sf}

            # Legacy clear.
            cleared = await router.update_entity(eid, DataObjectUpdate(owner_system_id=None), ctx, db)
            assert cleared.owner_system_ids == [] and cleared.owner_system_id is None
            assert await _links(db, eid, "system_of_record") == set()
            assert await _links(db, eid, "managed_by") == set()

            # Multi clear via empty list.
            await router.update_entity(eid, DataObjectUpdate(owner_system_ids=[jde, ns]), ctx, db)
            cleared2 = await router.update_entity(eid, DataObjectUpdate(owner_system_ids=[]), ctx, db)
            assert cleared2.owner_system_ids == [] and cleared2.owner_system_id is None

            # Unrelated patch leaves Systems of Record untouched.
            await router.update_entity(eid, DataObjectUpdate(owner_system_ids=[jde, ns]), ctx, db)
            renamed = await router.update_entity(eid, DataObjectUpdate(description="Invoices"), ctx, db)
            assert renamed.owner_system_ids == [jde, ns]

            # Adding a system_of_record link adds to the set instead of replacing.
            await router.add_entity_link(
                eid, DataLinkCreate(entity_kind="application", entity_id=sf, link_kind="system_of_record"), ctx, db
            )
            after_link = await router.get_entity(eid, ctx, db)
            assert after_link.owner_system_ids == [jde, ns, sf]

            # Legacy entity (only owns relationship, no stored list) still reads as one SoR.
            legacy_ent = await router.create_entity(DataObjectCreate(name="Legacy"), ctx, db)
            db.add(
                Relationship(
                    workspace_id=ctx.workspace.id,
                    org_id=ctx.org_id,
                    type="owns",
                    from_object_id=jde,
                    from_type="application",
                    to_object_id=legacy_ent.id,
                    to_type="data_object",
                )
            )
            await db.flush()
            legacy_detail = await router.get_entity(legacy_ent.id, ctx, db)
            assert legacy_detail.owner_system_id == jde
            assert legacy_detail.owner_system_ids == [jde]

            # Unknown application rejected.
            from fastapi import HTTPException

            with pytest.raises(HTTPException):
                await router.update_entity(eid, DataObjectUpdate(owner_system_ids=[uuid.uuid4()]), ctx, db)
            await db.rollback()
        await engine.dispose()

    asyncio.run(go())
