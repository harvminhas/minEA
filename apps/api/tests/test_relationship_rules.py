import unittest
from datetime import datetime
from uuid import uuid4

from pydantic import ValidationError

from app.schemas.relationships import (
    ALLOWED_TRIPLES,
    HOSTING_ON_APPLICATION,
    SIGN_IN_WITH_ITSELF,
    RelationshipCreate,
    identical_relationship,
)


def _create(rel_type: str, from_type: str, to_type: str) -> RelationshipCreate:
    return RelationshipCreate(
        type=rel_type,
        from_object_id=uuid4(),
        from_type=from_type,
        to_object_id=uuid4(),
        to_type=to_type,
    )


class RelationshipRulesTests(unittest.TestCase):
    def test_json_matches_allowed_triples(self):
        import json
        from pathlib import Path

        path = (
            Path(__file__).resolve().parents[3]
            / "packages"
            / "types"
            / "src"
            / "relationship-rules.json"
        )
        loaded = {tuple(item) for item in json.loads(path.read_text(encoding="utf-8"))}
        self.assertEqual(loaded, ALLOWED_TRIPLES)
        self.assertFalse(any(part == "initiative" for triple in loaded for part in triple))

    def test_app_to_app_hosting_is_rejected_with_the_alternative(self):
        for rel_type in ("runs_on", "built_on"):
            with self.assertRaises(ValidationError) as ctx:
                _create(rel_type, "application", "application")
            self.assertIn(HOSTING_ON_APPLICATION, str(ctx.exception))

    def test_app_runs_on_a_platform_and_depends_on_an_app(self):
        self.assertEqual(_create("runs_on", "application", "cloud_service").type, "runs_on")
        self.assertEqual(_create("depends_on", "application", "application").type, "depends_on")

    def test_hosting_targets_are_platforms_or_servers(self):
        forbidden = {"application", "solution", "technical_capability", "component"}
        for rel_type, source, target in ALLOWED_TRIPLES:
            # An AI model can be accessed through an app (e.g. ChatGPT Enterprise); nothing else runs on one.
            if rel_type == "runs_on" and source == "ai_model" and target != "component":
                continue
            if rel_type in {"runs_on", "built_on"}:
                self.assertNotIn(target, forbidden)

    def test_ai_model_is_accessed_through_a_platform_or_an_app(self):
        for target in ("cloud_service", "application", "solution", "technical_capability"):
            self.assertEqual(_create("runs_on", "ai_model", target).type, "runs_on")

    def test_app_to_app_verbs(self):
        verbs = {
            rel_type
            for rel_type, source, target in ALLOWED_TRIPLES
            if source == "application" and target == "application"
        }
        self.assertEqual(verbs, {"depends_on", "sends_data_to", "part_of", "replaces", "authenticates_via"})
        self.assertNotIn(("calls", "application", "application"), ALLOWED_TRIPLES)
        self.assertNotIn(("exposes", "application", "tool"), ALLOWED_TRIPLES)
        self.assertIn(("affects", "roadmap_item", "application"), ALLOWED_TRIPLES)
        self.assertIn(("uses_model", "agent", "ai_model"), ALLOWED_TRIPLES)
        self.assertNotIn(("uses_model", "agent", "model"), ALLOWED_TRIPLES)

    def test_sign_in_links_apps_and_platforms_both_ways(self):
        for source in ("application", "solution", "technical_capability", "cloud_service"):
            for target in ("application", "solution", "technical_capability", "cloud_service"):
                self.assertEqual(_create("authenticates_via", source, target).type, "authenticates_via")
        for source, target in (
            ("application", "model"),
            ("agent", "application"),
            ("model", "application"),
            ("application", "external_party"),
        ):
            with self.assertRaises(ValidationError):
                _create("authenticates_via", source, target)

    def test_roadmap_item_affects_systems_platforms_servers_and_capabilities(self):
        for target in (
            "application",
            "solution",
            "technical_capability",
            "cloud_service",
            "model",
            "capability",
        ):
            self.assertEqual(_create("affects", "roadmap_item", target).type, "affects")

    def test_a_system_cannot_sign_in_with_itself(self):
        same = uuid4()
        with self.assertRaises(ValidationError) as ctx:
            RelationshipCreate(
                type="authenticates_via",
                from_object_id=same,
                from_type="application",
                to_object_id=same,
                to_type="application",
            )
        self.assertIn(SIGN_IN_WITH_ITSELF, str(ctx.exception))

    def test_app_to_vendor_data_link_is_rejected(self):
        with self.assertRaises(ValidationError):
            _create("sends_data_to", "application", "external_party")
        _create("supplied_by", "application", "external_party")
        _create("supplied_by", "cloud_service", "external_party")
        _create("supplied_by", "model", "external_party")
        _create("sends_data_to", "cloud_service", "external_party")

    def test_identical_relationship_returns_the_existing_row(self):
        class Row:
            def __init__(self, rel_type, from_id, to_id, row_id):
                self.type = rel_type
                self.from_object_id = from_id
                self.to_object_id = to_id
                self.id = row_id

        first = Row("located_at", "as400", "east", "e1")
        second = Row("located_at", "as400", "east", "e2")
        other = Row("depends_on", "as400", "east", "d")
        found = identical_relationship([other, first, second], "located_at", "as400", "east")
        self.assertIs(found, first)
        self.assertIsNone(identical_relationship([other], "located_at", "as400", "east"))

    def test_ai_agent_and_model_links(self):
        accepted = [
            ("uses_model", "agent", "ai_model"),
            ("can_call", "agent", "agent"),
            ("built_on", "agent", "cloud_service"),
            ("built_on", "agent", "tool"),
            ("runs_on", "ai_model", "cloud_service"),
            ("supplied_by", "ai_model", "external_party"),
            ("reads", "agent", "application"),
            ("reads", "agent", "cloud_service"),
            ("reads", "agent", "data_store"),
            ("writes", "agent", "application"),
            ("writes", "agent", "cloud_service"),
            ("writes", "agent", "data_store"),
            ("reads", "agent", "solution"),
            ("writes", "agent", "technical_capability"),
        ]
        for rel_type, source, target in accepted:
            self.assertEqual(_create(rel_type, source, target).type, rel_type)
        with self.assertRaises(ValidationError):
            _create("uses_model", "agent", "model")
        with self.assertRaises(ValidationError) as hosted:
            _create("built_on", "agent", "application")
        self.assertIn(HOSTING_ON_APPLICATION, str(hosted.exception))
        with self.assertRaises(ValidationError):
            _create("sends_data_to", "data_store", "application")

    def test_type_switch_lines_use_the_shared_registry(self):
        from app.services.type_switch import _name_line

        self.assertEqual(_name_line("runs_on", False, "Salesforce"), "Hosts Salesforce")
        self.assertEqual(_name_line("supplied_by", True, "Microsoft"), "Supplied by Microsoft")
        self.assertEqual(_name_line("authenticates_via", False, "CRM"), "Sign-in for CRM")

    def test_platform_sends_data_to_a_data_store(self):
        self.assertEqual(_create("sends_data_to", "cloud_service", "data_store").type, "sends_data_to")
        for source in ("application", "data_store", "external_party"):
            with self.assertRaises(ValidationError):
                _create("sends_data_to", source, "data_store")


    def test_capability_can_map_to_estate_and_architecture_types(self):
        accepted = [
            ("supported_by", "capability", "application"),
            ("supported_by", "capability", "solution"),
            ("supported_by", "capability", "technical_capability"),
            ("supported_by", "capability", "cloud_service"),
            ("supported_by", "capability", "model"),
            ("depends_on", "capability", "capability"),
            ("supports", "agent", "capability"),
            ("reads", "capability", "data_object"),
            ("creates", "capability", "data_object"),
            ("reads", "capability", "data_store"),
            ("writes", "capability", "data_store"),
            ("belongs_to", "capability", "data_domain"),
            ("supplied_by", "capability", "external_party"),
            ("located_at", "capability", "location"),
            ("affects", "roadmap_item", "capability"),
        ]
        for rel_type, source, target in accepted:
            self.assertEqual(_create(rel_type, source, target).type, rel_type)
        # Domain itself still cannot hold a relationship.
        with self.assertRaises(ValidationError):
            _create("supported_by", "business_domain", "application")
        # Existing app links keep working.
        self.assertEqual(_create("supported_by", "capability", "application").type, "supported_by")
        self.assertEqual(_create("supplied_by", "application", "external_party").type, "supplied_by")

    def test_workspace_copy_keeps_ai_models(self):
        from app.services.workspace_copy_layers import object_types_for_layers

        self.assertIn("ai_model", object_types_for_layers(["application"]))


if __name__ == "__main__":
    unittest.main()
