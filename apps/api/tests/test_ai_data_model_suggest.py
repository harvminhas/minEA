"""Tests for AI Data Model Builder suggestions, ID validation, and Free-plan gating."""
from __future__ import annotations

import asyncio
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException

from app.ai.data_model_suggest import (
    WorkspaceDataSnapshot,
    normalize_sensitivity_tags,
    sanitize_suggestions,
    suggest_data_model,
)
from app.routers.ai import DataModelSuggestRequest, data_model_suggest
from app.services.plan_features import assert_plan_allows_ai_data_model


def _sample_snapshot() -> WorkspaceDataSnapshot:
    return WorkspaceDataSnapshot(
        domains=[
            {"id": "d-cust", "name": "Customer & Sales", "description": "Customer lifecycle"},
            {"id": "d-fin", "name": "Finance & Billing", "description": "Invoices and GL"},
        ],
        entities=[
            {
                "id": "e-mkt",
                "name": "Marketing Consent",
                "description": "",
                "domain_id": None,
                "domain_name": None,
                "sensitivity": [],
                "system_of_record_app_id": None,
                "system_of_record_name": None,
            },
            {
                "id": "e-cat",
                "name": "Product Catalog",
                "description": "",
                "domain_id": "d-cust",
                "domain_name": "Customer & Sales",
                "sensitivity": ["Internal"],
                "system_of_record_app_id": None,
                "system_of_record_name": None,
            },
        ],
        applications=[
            {"id": "a-sf", "name": "Salesforce", "description": "CRM"},
            {"id": "a-ns", "name": "NetSuite", "description": "ERP"},
        ],
        capabilities=[
            {"id": "c-1", "name": "Lead Management", "type": "capability"},
        ],
    )


def test_free_plan_blocked_with_403_upgrade_required():
    with pytest.raises(HTTPException) as exc_info:
        assert_plan_allows_ai_data_model("free")
    assert exc_info.value.status_code == 403
    assert exc_info.value.detail["code"] == "upgrade_required"
    assert exc_info.value.detail["feature"] == "ai_data_model"

    with pytest.raises(HTTPException) as exc_info_none:
        assert_plan_allows_ai_data_model(None)
    assert exc_info_none.value.status_code == 403


def test_paid_plans_allowed():
    for plan in ("starter", "team", "business", "solo", "growth"):
        assert_plan_allows_ai_data_model(plan)


def test_normalize_sensitivity_tags():
    assert normalize_sensitivity_tags(["pii", "Financial", "none", "PCI"]) == ["PII", "Financial"]
    assert normalize_sensitivity_tags("PII, confidential; public") == ["PII", "Confidential"]


def test_sanitize_suggestions_validates_ids_and_diffs():
    snapshot = _sample_snapshot()
    raw = [
        # Duplicate of an existing domain -> dropped
        {"kind": "new_domain", "domain_name": "Customer & Sales", "reason": "dup"},
        # Truly new domain -> kept
        {"kind": "new_domain", "domain_name": "Compliance & Privacy", "reason": "Missing compliance domain"},
        # New entity with invented app ID -> app ID stripped, entity kept
        {
            "kind": "new_entity",
            "domain_name": "Compliance & Privacy",
            "entity_name": "Audit & Access Log",
            "sensitivity": ["Confidential"],
            "system_of_record_app_id": "invented-app-999",
            "system_of_record_name": "ImaginaryApp",
            "reason": "Track access logs",
        },
        # Update existing entity by name/id with valid app + domain + PII
        {
            "kind": "update_entity",
            "domain_name": "Customer & Sales",
            "existing_domain_id": "d-cust",
            "entity_name": "Marketing Consent",
            "existing_entity_id": "e-mkt",
            "sensitivity": ["PII"],
            "system_of_record_app_id": "a-sf",
            "system_of_record_name": "Salesforce",
            "reason": "Assign to Customer & Sales and mark PII",
        },
        # Update non-existent entity -> dropped
        {
            "kind": "update_entity",
            "domain_name": "Finance & Billing",
            "entity_name": "Ghost Entity",
            "existing_entity_id": "does-not-exist",
            "sensitivity": ["Financial"],
        },
        # Update existing entity by matching app name even when LLM omitted app ID
        {
            "kind": "update_entity",
            "domain_name": "Customer & Sales",
            "entity_name": "Product Catalog",
            "existing_entity_id": "e-cat",
            "sensitivity": [],
            "system_of_record_app_id": None,
            "system_of_record_name": "NetSuite",
            "reason": "Link NetSuite as System of Record",
        },
    ]

    result = sanitize_suggestions(raw, snapshot)
    assert len(result) == 4

    assert result[0]["kind"] == "new_domain"
    assert result[0]["domain_name"] == "Compliance & Privacy"
    assert result[0]["existing_domain_id"] is None

    assert result[1]["kind"] == "new_entity"
    assert result[1]["entity_name"] == "Audit & Access Log"
    assert result[1]["system_of_record_app_id"] is None
    assert result[1]["system_of_record_name"] is None
    assert result[1]["sensitivity"] == ["Confidential"]

    assert result[2]["kind"] == "update_entity"
    assert result[2]["existing_entity_id"] == "e-mkt"
    assert result[2]["existing_domain_id"] == "d-cust"
    assert result[2]["previous_domain_name"] == "Unassigned"
    assert result[2]["previous_sensitivity"] == []
    assert result[2]["sensitivity"] == ["PII"]
    assert result[2]["system_of_record_app_id"] == "a-sf"
    assert result[2]["system_of_record_name"] == "Salesforce"

    assert result[3]["kind"] == "update_entity"
    assert result[3]["existing_entity_id"] == "e-cat"
    assert result[3]["system_of_record_app_id"] == "a-ns"
    assert result[3]["system_of_record_name"] == "NetSuite"
    assert result[3]["previous_system_of_record_name"] is None


def test_router_blocks_free_plan_and_calls_suggest_for_paid():
    ws_id = uuid.uuid4()
    org_id = uuid.uuid4()

    free_ctx = SimpleNamespace(
        require_write=AsyncMock(),
        org=SimpleNamespace(plan="free"),
        workspace=SimpleNamespace(id=ws_id),
        org_id=org_id,
    )
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(data_model_suggest(DataModelSuggestRequest(prompt="Draft from my current map"), ctx=free_ctx, db=None))
    assert exc_info.value.status_code == 403
    assert exc_info.value.detail["code"] == "upgrade_required"

    paid_ctx = SimpleNamespace(
        require_write=AsyncMock(),
        org=SimpleNamespace(plan="business"),
        workspace=SimpleNamespace(id=ws_id),
        org_id=org_id,
    )
    mocked_llm = {
        "suggestions": [
            {
                "kind": "new_entity",
                "domain_name": "Finance & Billing",
                "existing_domain_id": "d-fin",
                "entity_name": "Invoice",
                "sensitivity": ["Financial"],
                "system_of_record_app_id": "a-ns",
                "system_of_record_name": "NetSuite",
                "reason": "Core billing record",
            }
        ]
    }
    with (
        patch("app.ai.data_model_suggest.load_workspace_data_snapshot", AsyncMock(return_value=_sample_snapshot())),
        patch("app.ai.data_model_suggest._call_gemini_json", AsyncMock(return_value=mocked_llm)),
    ):
        res = asyncio.run(
            data_model_suggest(DataModelSuggestRequest(prompt="Draft from my current map"), ctx=paid_ctx, db=None)
        )
    assert len(res["suggestions"]) == 1
    assert res["suggestions"][0]["entity_name"] == "Invoice"
    assert res["suggestions"][0]["system_of_record_app_id"] == "a-ns"


def test_load_workspace_data_snapshot_reads_real_datalink_columns():
    """Regression test: DataLink uses subject_type/subject_id/entity_kind/entity_id/link_kind."""
    import asyncio
    from unittest.mock import AsyncMock, MagicMock
    from app.ai.data_model_suggest import load_workspace_data_snapshot
    from app.models.data_layer import DataLink
    from app.models.objects import MinEAObject

    ws_id = uuid.uuid4()
    org_id = uuid.uuid4()
    app_id = uuid.uuid4()
    ent_id = uuid.uuid4()

    app_obj = MinEAObject(id=app_id, workspace_id=ws_id, org_id=org_id, type="application", name="Salesforce", properties={})
    ent_obj = MinEAObject(id=ent_id, workspace_id=ws_id, org_id=org_id, type="data_object", name="Customer Profile", properties={})
    link = DataLink(
        id=uuid.uuid4(),
        workspace_id=ws_id,
        org_id=org_id,
        subject_type="data_object",
        subject_id=ent_id,
        entity_kind="application",
        entity_id=app_id,
        link_kind="managed_by",
    )

    def _result(items):
        r = MagicMock()
        r.scalars.return_value.all.return_value = items
        return r

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[_result([app_obj, ent_obj]), _result([]), _result([link])])

    snapshot = asyncio.run(load_workspace_data_snapshot(db, ws_id, org_id))
    assert len(snapshot.entities) == 1
    assert snapshot.entities[0]["system_of_record_app_id"] == str(app_id)
    assert snapshot.entities[0]["system_of_record_name"] == "Salesforce"
