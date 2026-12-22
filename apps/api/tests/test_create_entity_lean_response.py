"""create_entity returns the DataObjectDetail directly, without the redundant get_entity reload."""
from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.routers import data_layer
from app.schemas.data_layer import DataLinkRead, DataObjectCreate, DataObjectDetail


class _FakeSession:
    def __init__(self) -> None:
        self.added: list = []

    def add(self, obj) -> None:
        self.added.append(obj)

    async def flush(self) -> None:
        for obj in self.added:
            if getattr(obj, "id", None) is None:
                obj.id = uuid.uuid4()

    async def refresh(self, obj, attribute_names=None) -> None:
        now = datetime(2026, 12, 22, tzinfo=timezone.utc)
        obj.created_at = now
        obj.updated_at = now


def _ctx():
    return SimpleNamespace(
        workspace=SimpleNamespace(id=uuid.uuid4()),
        org_id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        require_write=AsyncMock(),
        require_read=AsyncMock(),
    )


def test_create_entity_without_domain_skips_get_entity_reload():
    async def go():
        db = _FakeSession()
        ctx = _ctx()
        with patch.object(data_layer, "get_entity", AsyncMock(side_effect=AssertionError("get_entity called"))), \
             patch.object(data_layer, "notify_workspace_data_changed", AsyncMock()), \
             patch.object(data_layer, "load_assigned_domain_id", AsyncMock(return_value=None)) as assigned, \
             patch.object(data_layer, "load_data_links", AsyncMock(return_value=[])) as links, \
             patch.object(data_layer, "get_domain_name", AsyncMock(return_value=None)) as dname:
            detail = await data_layer.create_entity(
                DataObjectCreate(name="  Marketing Consent ", sensitivity="PII"), ctx, db
            )
        assert isinstance(detail, DataObjectDetail)
        obj = db.added[0]
        assert detail.id == obj.id
        assert detail.name == "Marketing Consent"
        assert detail.classification == "core"
        assert detail.sensitivity == "PII"
        assert detail.data_domain_id is None
        assert detail.data_domain_name is None
        assert detail.owner_system_id is None and detail.owner_system_name is None
        assert detail.related_entities == [] and detail.links == []
        assert detail.inferred_capabilities == [] and detail.inferred_processes == []
        assert detail.created_at is not None and detail.updated_at is not None
        assigned.assert_not_awaited()
        links.assert_not_awaited()
        dname.assert_awaited_once()

    asyncio.run(go())


def test_create_entity_with_domain_keeps_governed_by_link():
    async def go():
        db = _FakeSession()
        ctx = _ctx()
        domain_id = uuid.uuid4()
        link = DataLinkRead(
            id=uuid.uuid4(),
            entity_kind="data_domain",
            entity_id=domain_id,
            entity_name="Customer & Sales",
            link_kind="governed_by",
        )

        async def fake_assign(db_, ctx_, obj, did):
            obj.properties = {**(obj.properties or {}), "data_domain_id": str(did)}

        with patch.object(data_layer, "get_entity", AsyncMock(side_effect=AssertionError("get_entity called"))), \
             patch.object(data_layer, "notify_workspace_data_changed", AsyncMock()), \
             patch.object(data_layer, "_assign_entity_data_domain", AsyncMock(side_effect=fake_assign)), \
             patch.object(data_layer, "load_assigned_domain_id", AsyncMock(return_value=domain_id)), \
             patch.object(data_layer, "load_data_links", AsyncMock(return_value=[link])), \
             patch.object(data_layer, "enrich_entity_domain_links", AsyncMock(side_effect=lambda *a, **k: k["links"])), \
             patch.object(data_layer, "get_domain_name", AsyncMock(return_value="Customer & Sales")):
            detail = await data_layer.create_entity(
                DataObjectCreate(name="Subscription Plan", data_domain_id=domain_id), ctx, db
            )
        assert detail.data_domain_id == domain_id
        assert detail.data_domain_name == "Customer & Sales"
        assert [l.link_kind for l in detail.links] == ["governed_by"]
        assert detail.owner_system_id is None
        assert detail.related_entities == []

    asyncio.run(go())
