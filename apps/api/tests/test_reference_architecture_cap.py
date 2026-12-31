"""Free includes 1 reference architecture; paid packs are unlimited. System layouts are exempt."""
import asyncio
import uuid
import pytest
from fastapi import HTTPException

from app.services.plan_features import (
    PLAN_MAX_REFERENCE_ARCHITECTURES,
    count_reference_architectures,
    is_system_architecture_properties,
    plan_max_reference_architectures,
    reference_architecture_limit_message,
    require_reference_architecture_room,
)


class _FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _FakeDb:
    def __init__(self, rows):
        self._rows = rows

    async def execute(self, _stmt):
        return _FakeResult(self._rows)


def test_plan_max_reference_architectures():
    assert PLAN_MAX_REFERENCE_ARCHITECTURES["free"] == 1
    assert plan_max_reference_architectures("free") == 1
    assert plan_max_reference_architectures("FREE") == 1
    assert plan_max_reference_architectures(None) == 1
    for plan in ("starter", "team", "business", "solo", "growth"):
        assert plan_max_reference_architectures(plan) is None, plan


def test_reference_architecture_limit_message():
    msg = reference_architecture_limit_message("free")
    assert msg == (
        "Your Free plan includes 1 reference architecture. "
        "Upgrade in Plan & billing to create more, or delete your existing one."
    )


def test_is_system_architecture_properties():
    assert is_system_architecture_properties({"architecture_kind": "system_architecture"}) is True
    assert is_system_architecture_properties({"status": "current", "selected_system_id": "abc"}) is True
    assert is_system_architecture_properties({"status": "current"}) is True
    assert is_system_architecture_properties({"status": "draft"}) is False
    assert is_system_architecture_properties({"status": "target"}) is False
    assert is_system_architecture_properties({"status": "approved"}) is False
    assert is_system_architecture_properties({}) is False
    assert is_system_architecture_properties(None) is False


def test_system_layouts_excluded_from_free_cap_count():
    org_id = uuid.uuid4()
    sys1_id = uuid.uuid4()
    sys2_id = uuid.uuid4()
    ref1_id = uuid.uuid4()

    db_only_systems = _FakeDb([
        (sys1_id, {"architecture_kind": "system_architecture", "status": "current", "selected_system_id": "app-1"}),
        (sys2_id, {"status": "current", "selected_system_id": "app-2"}),
    ])
    assert asyncio.run(count_reference_architectures(db_only_systems, org_id)) == 0
    # Free org with system layouts can still create its 1 reference architecture.
    asyncio.run(require_reference_architecture_room(db_only_systems, "free", org_id, adding=1))

    # Once it has 1 real reference architecture, adding another is blocked (even if passing a system layout id as family_id).
    db_at_cap = _FakeDb([
        (sys1_id, {"architecture_kind": "system_architecture", "status": "current", "selected_system_id": "app-1"}),
        (ref1_id, {"status": "draft", "version": 1, "lifecycle_status": "draft"}),
    ])
    assert asyncio.run(count_reference_architectures(db_at_cap, org_id)) == 1
    with pytest.raises(HTTPException) as exc:
        asyncio.run(require_reference_architecture_room(db_at_cap, "free", org_id, adding=1))
    assert exc.value.status_code == 403
    assert exc.value.detail["code"] == "plan_feature_unavailable"

    # Spoofing family_id with a system layout ID does not bypass the cap.
    with pytest.raises(HTTPException) as exc2:
        asyncio.run(require_reference_architecture_room(db_at_cap, "free", org_id, adding=1, family_id=str(sys1_id)))
    assert exc2.value.status_code == 403

    # Versioning the real reference architecture family is still allowed.
    asyncio.run(require_reference_architecture_room(db_at_cap, "free", org_id, adding=1, family_id=str(ref1_id)))


def test_objects_router_guards_system_layout_conversion_and_batch():
    from pathlib import Path

    src = (Path(__file__).resolve().parents[1] / "app" / "routers" / "objects.py").read_text()
    assert "not is_system_architecture_properties(body.properties)" in src
    assert "not is_system_architecture_properties(item.properties)" in src
    assert "is_system_architecture_properties(obj.properties)" in src
    assert "not is_system_architecture_properties(merged)" in src
