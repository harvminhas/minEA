"""Unit tests for Reference Architecture object type, aligns_to relationship, and AI suggest sanitizer."""
from __future__ import annotations

import asyncio
from unittest.mock import patch
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.schemas.objects import VALID_TYPES, ObjectCreate
from app.schemas.relationships import ALLOWED_TRIPLES, RelationshipCreate
from app.services.reference_architecture_suggest import (
    sanitize_pattern,
    suggest_reference_architecture,
)


def test_reference_architecture_object_type_is_valid():
    assert "reference_architecture" in VALID_TYPES
    obj = ObjectCreate(
        type="reference_architecture",
        name="Event-driven integration",
        properties={"layers": [], "flows": []},
    )
    assert obj.type == "reference_architecture"


def test_aligns_to_relationship_rule():
    assert ("aligns_to", "roadmap_item", "reference_architecture") in ALLOWED_TRIPLES
    rel = RelationshipCreate(
        type="aligns_to",
        from_object_id=uuid4(),
        from_type="roadmap_item",
        to_object_id=uuid4(),
        to_type="reference_architecture",
    )
    assert rel.type == "aligns_to"

    with pytest.raises(ValidationError):
        RelationshipCreate(
            type="aligns_to",
            from_object_id=uuid4(),
            from_type="application",
            to_object_id=uuid4(),
            to_type="reference_architecture",
        )


def test_sanitize_pattern_drops_invalid_flows_and_preserves_object_ids():
    current = {
        "name": "Existing",
        "layers": [
            {
                "id": "identity",
                "name": "Identity & Security",
                "kind": "pillar",
                "roles": [
                    {"id": "idp", "name": "Identity Provider", "object_ids": ["obj-okta"]},
                ],
            },
            {
                "id": "gateway",
                "name": "API & Integration",
                "kind": "layer",
                "roles": [
                    {"id": "api-gw", "name": "API Gateway", "object_ids": ["obj-apim"]},
                ],
            },
        ],
        "flows": [],
    }

    raw = {
        "name": "Event-driven integration",
        "summary": "Target pattern for APIs and events",
        "layers": [
            {
                "id": "identity",
                "name": "Identity & Security",
                "kind": "pillar",
                "roles": [
                    {"id": "idp", "name": "Identity Provider"},
                    {"id": "vault", "name": "Secrets Vault"},
                ],
            },
            {
                "id": "integration",
                "name": "API & Integration",
                "kind": "layer",
                "roles": [
                    {"id": "gateway-new-id", "name": "API Gateway"},
                    {"id": "broker", "name": "Event Hub"},
                ],
            },
        ],
        "flows": [
            {"id": "f1", "from_role_id": "idp", "to_role_id": "gateway-new-id", "label": "SSO"},
            {"id": "f2", "from_role_id": "gateway-new-id", "to_role_id": "broker", "label": "Events"},
            {"id": "bad-missing", "from_role_id": "ghost", "to_role_id": "broker", "label": "Invalid"},
            {"id": "bad-self", "from_role_id": "broker", "to_role_id": "broker", "label": "Self"},
            {"id": "dup", "from_role_id": "idp", "to_role_id": "gateway-new-id", "label": "Dup"},
        ],
    }

    clean = sanitize_pattern(raw, current=current)
    assert clean is not None
    assert clean["name"] == "Event-driven integration"
    assert len(clean["layers"]) == 2
    assert clean["layers"][0]["kind"] == "pillar"
    # Preserved by id
    assert clean["layers"][0]["roles"][0]["object_ids"] == ["obj-okta"]
    # Preserved by normalized name even though id changed
    assert clean["layers"][1]["roles"][0]["object_ids"] == ["obj-apim"]
    # Only valid, non-duplicate, non-self flows kept
    assert len(clean["flows"]) == 2
    assert {(f["from_role_id"], f["to_role_id"]) for f in clean["flows"]} == {
        ("idp", "gateway-new-id"),
        ("gateway-new-id", "broker"),
    }


def test_suggest_when_gemini_not_configured():
    with patch("app.services.reference_architecture_suggest.is_configured", return_value=False):
        res = asyncio.run(suggest_reference_architecture(prompt="Event-driven integration"))
    assert res["pattern"] is None
    assert res["warning"]
