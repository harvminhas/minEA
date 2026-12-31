from datetime import datetime
from typing import Any

from app.schemas.assessment import apply_functional_assessment
from uuid import UUID

from pydantic import BaseModel, ConfigDict, model_validator

# All valid (relationship_type, from_type, to_type) triples.
# The API rejects any combination not in this set.
ALLOWED_TRIPLES: set[tuple[str, str, str]] = {
    # Business
    ("depends_on", "capability", "capability"),
    # Application
    ("part_of", "application", "application"),
    ("part_of", "application", "solution"),
    ("uses", "application", "technical_capability"),
    # Data
    ("contains", "data_store", "data_object"),
    # Integration
    ("connects", "integration_flow", "api"),
    ("connects", "integration_flow", "event"),
    ("routes", "message_broker", "event"),
    ("routes", "tool", "event"),
    ("hosts", "tool", "api"),
    ("carries", "tool", "integration_flow"),
    # Cross-layer: Business ← Application
    ("supported_by", "capability", "cloud_service"),
    ("supported_by", "capability", "application"),
    ("supported_by", "capability", "solution"),
    ("supported_by", "capability", "technical_capability"),
    ("supported_by", "capability", "model"),
    ("reads", "capability", "data_object"),
    ("creates", "capability", "data_object"),
    ("reads", "capability", "data_store"),
    ("writes", "capability", "data_store"),
    ("belongs_to", "capability", "data_domain"),
    ("supplied_by", "capability", "external_party"),
    ("located_at", "capability", "location"),
    ("affects", "roadmap_item", "capability"),
    # Cross-layer: Integration ← Application
    ("exposes", "application", "api"),
    ("exposes", "component", "api"),
    ("publishes", "application", "event"),
    ("publishes", "component", "event"),
    ("publishes", "data_object", "event"),
    ("consumes", "application", "api"),
    ("subscribes", "application", "event"),
    ("subscribes", "component", "event"),
    ("reads", "application", "data_store"),
    ("writes", "application", "data_store"),
    ("owns", "application", "data_store"),
    ("creates", "application", "data_object"),
    ("updates", "application", "data_object"),
    ("reads", "application", "data_object"),
    ("owns", "application", "data_object"),
    ("belongs_to", "data_object", "data_domain"),
    ("belongs_to", "data_store", "data_domain"),
    ("belongs_to", "application", "data_domain"),
    ("part_of", "component", "application"),
    ("runs_on", "component", "tool"),
    ("runs_on", "component", "model"),
    ("runs_on", "component", "cloud_service"),
    ("built_on", "component", "cloud_service"),
    ("built_on", "application", "cloud_service"),
    ("built_on", "solution", "cloud_service"),
    ("built_on", "technical_capability", "cloud_service"),
    # Cross-layer: Infrastructure ← Application/Data (compute / hosting)
    ("runs_on", "application", "cloud_service"),
    ("runs_on", "solution", "cloud_service"),
    ("runs_on", "technical_capability", "cloud_service"),
    ("runs_on", "application", "model"),
    ("runs_on", "solution", "model"),
    ("runs_on", "technical_capability", "model"),
    ("runs_on", "data_store", "cloud_service"),
    ("runs_on", "message_broker", "cloud_service"),
    # Roadmaps. "initiative" is not an object type.
    ("affects", "roadmap_item", "application"),
    ("affects", "roadmap_item", "cloud_service"),
    ("affects", "roadmap_item", "model"),
    ("aligns_to", "roadmap_item", "reference_architecture"),
    ("aligns_to", "agent", "reference_architecture"),
    ("aligns_to", "application", "reference_architecture"),
    # Blueprint slot mapping (uses)
    ("uses", "agent", "application"),
    ("uses", "agent", "cloud_service"),
    ("uses", "agent", "tool"),
    ("uses", "agent", "ai_model"),
    ("uses", "agent", "data_store"),
    ("uses", "agent", "model"),
    ("uses", "agent", "technical_capability"),
    ("uses", "agent", "solution"),
    ("uses", "agent", "agent"),
    ("uses", "agent", "api"),
    ("uses", "agent", "integration_flow"),
    ("uses", "agent", "message_broker"),
    ("uses", "application", "application"),
    ("uses", "application", "cloud_service"),
    ("uses", "application", "tool"),
    ("uses", "application", "ai_model"),
    ("uses", "application", "data_store"),
    ("uses", "application", "model"),
    ("uses", "application", "solution"),
    ("uses", "application", "agent"),
    ("uses", "application", "api"),
    ("uses", "application", "message_broker"),
    ("affects", "tech_debt", "application"),
    ("affects", "tech_debt", "solution"),
    ("affects", "tech_debt", "technical_capability"),
    ("affects", "tech_debt", "component"),
    ("affects", "tech_debt", "api"),
    ("affects", "tech_debt", "event"),
    ("affects", "tech_debt", "integration_flow"),
    ("affects", "tech_debt", "tool"),
    ("affects", "tech_debt", "data_object"),
    ("affects", "tech_debt", "data_store"),
    ("affects", "tech_debt", "data_domain"),
    ("affects", "tech_debt", "cloud_service"),
    ("affects", "tech_debt", "model"),
    ("affects", "tech_debt", "capability"),
    ("affects", "tech_debt", "business_domain"),
    ("resolves", "roadmap_item", "tech_debt"),
    ("replaces", "application", "application"),
    # AI module
    ("uses_model", "agent", "ai_model"),
    ("can_call", "agent", "agent"),
    ("can_call", "agent", "tool"),
    ("built_on", "agent", "cloud_service"),
    ("built_on", "agent", "tool"),
    ("reads", "agent", "application"),
    ("reads", "agent", "cloud_service"),
    ("reads", "agent", "data_store"),
    ("reads", "agent", "data_object"),
    ("writes", "agent", "application"),
    ("writes", "agent", "cloud_service"),
    ("writes", "agent", "data_object"),
    ("writes", "agent", "data_store"),
    ("runs_on", "ai_model", "cloud_service"),
    # An AI model reached through an app (e.g. ChatGPT Enterprise) reads "Accessed through".
    ("runs_on", "ai_model", "application"),
    ("supports", "agent", "capability"),
    ("escalates_to", "agent", "application"),
    ("accesses", "tool", "data_object"),
    ("connects_to", "tool", "application"),
    ("sends_data_to", "application", "tool"),
    ("sends_data_to", "tool", "application"),
    ("runs_on", "model", "model"),
    ("runs_on", "model", "cloud_service"),
    ("runs_on", "cloud_service", "model"),
    ("runs_on", "cloud_service", "cloud_service"),
    ("located_at", "model", "location"),
    ("located_at", "cloud_service", "location"),
    ("located_at", "application", "location"),
    ("supplied_by", "application", "external_party"),
    ("supplied_by", "cloud_service", "external_party"),
    ("supplied_by", "model", "external_party"),
    ("supplied_by", "ai_model", "external_party"),
    ("sends_data_to", "cloud_service", "data_store"),
    ("uses", "application", "integration_flow"),
    # Sign-in (single sign-on). The target is whatever people sign in through, usually
    # Microsoft 365 recorded as an application or a platform. Both directions for both
    # types so an app <-> platform switch keeps the link.
    ("authenticates_via", "application", "application"),
    ("authenticates_via", "application", "cloud_service"),
    ("authenticates_via", "cloud_service", "application"),
    ("authenticates_via", "cloud_service", "cloud_service"),
}

_FLOW_ENDS = ("application", "solution", "technical_capability", "cloud_service", "external_party")
ALLOWED_TRIPLES |= {("sends_data_to", source, target) for source in _FLOW_ENDS for target in _FLOW_ENDS}

# App-ish ends: applications, solutions, and technical capabilities.
_APPISH = ("application", "solution", "technical_capability")
ALLOWED_TRIPLES |= {("depends_on", source, target) for source in _APPISH for target in _APPISH}

_NOT_A_HOST = {"application", "solution", "technical_capability", "component"}
HOSTING_ON_APPLICATION = (
    "Applications can't run on applications. Use Depends on, or pick a Platform or Server."
)
SIGN_IN_WITH_ITSELF = "A system can't sign in with itself. Pick the app or platform people sign in through."


def _copy_application_links(alias: str) -> None:
    """Give solutions and technical capabilities the same links an application has."""
    copied: set[tuple[str, str, str]] = set()
    for rel_type, source, target in list(ALLOWED_TRIPLES):
        if "process" in (source, target):
            continue
        if source == "application":
            other = alias if target == "application" else target
            copied.add((rel_type, alias, other))
            if target == "application":
                copied.add((rel_type, alias, "application"))
                copied.add((rel_type, "application", alias))
        elif target == "application" and source != alias:
            copied.add((rel_type, source, alias))
    ALLOWED_TRIPLES.update(copied)


_copy_application_links("solution")
_copy_application_links("technical_capability")

# A vendor is a supplier, not a data destination.
for _vendor_source in ("application", "solution", "technical_capability"):
    ALLOWED_TRIPLES.discard(("sends_data_to", _vendor_source, "external_party"))

_FLOW_HOW = {"api", "file", "manual", "integration_tool"}
_FLOW_FREQUENCY = {"realtime", "daily", "ad_hoc"}


def identical_relationship(rows, rel_type: str, from_id, to_id):
    """The first row with this type and these ends. A later create returns it."""
    for row in rows:
        if row.type == rel_type and row.from_object_id == from_id and row.to_object_id == to_id:
            return row
    return None


def relationship_rejection(rel_type: str, from_type: str, to_type: str) -> str | None:
    """None when the triple may be stored. Otherwise the 422 detail."""
    if (rel_type, from_type, to_type) in ALLOWED_TRIPLES:
        return None
    if rel_type in {"runs_on", "built_on"} and to_type in _NOT_A_HOST:
        return HOSTING_ON_APPLICATION
    return (
        f"Relationship ({rel_type}, {from_type} → {to_type}) is not allowed. "
        "Check the allowed triples list."
    )


def triple_allowed(rel_type: str, from_type: str, to_type: str) -> bool:
    return relationship_rejection(rel_type, from_type, to_type) is None


REGION_MAX = 120


def validate_hosting_attributes(rel_type: str, attributes: dict[str, Any] | None) -> None:
    """runs_on / built_on to a tenant may carry region_key ("azure:canadacentral", "custom:<id>").
    Links from before migration 051 may still carry the old free-text region; it stays readable."""
    if rel_type not in {"runs_on", "built_on"}:
        return
    attrs = attributes or {}
    key = attrs.get("region_key")
    if key is not None:
        from app.services.cloud_regions import valid_region_key

        if not valid_region_key(key):
            raise ValueError("region_key must be a built-in region or a custom region.")
    region = attrs.get("region")
    if region is None:
        return
    if not isinstance(region, str):
        raise ValueError("region must be text.")
    if len(region.strip()) > REGION_MAX:
        raise ValueError(f"region must be at most {REGION_MAX} characters.")


def validate_flow_attributes(rel_type: str, attributes: dict[str, Any] | None) -> None:
    if rel_type != "sends_data_to":
        return
    attrs = attributes or {}
    how = attrs.get("how")
    frequency = attrs.get("frequency")
    if how is not None and how not in _FLOW_HOW:
        raise ValueError("how must be api, file, manual, or integration_tool.")
    if frequency is not None and frequency not in _FLOW_FREQUENCY:
        raise ValueError("frequency must be realtime, daily, or ad_hoc.")


class RelationshipCreate(BaseModel):
    type: str
    from_object_id: UUID
    from_type: str
    to_object_id: UUID
    to_type: str
    attributes: dict[str, Any] = {}

    @model_validator(mode="after")
    def validate_triple(self) -> "RelationshipCreate":
        message = relationship_rejection(self.type, self.from_type, self.to_type)
        if message:
            raise ValueError(message)
        if self.type == "authenticates_via" and self.from_object_id == self.to_object_id:
            raise ValueError(SIGN_IN_WITH_ITSELF)
        validate_flow_attributes(self.type, self.attributes)
        validate_hosting_attributes(self.type, self.attributes)
        if self.type == "supported_by":
            apply_functional_assessment(self.attributes)
        elif "functional_assessment" in (self.attributes or {}):
            raise ValueError("functional_assessment is only valid on supported_by links.")
        return self


class RelationshipAttributesUpdate(BaseModel):
    """Merge into attributes; a None value removes that key (e.g. clear the region)."""

    attributes: dict[str, Any]


class RelationshipRead(BaseModel):
    id: UUID
    workspace_id: UUID
    org_id: UUID
    type: str
    from_object_id: UUID
    from_type: str
    to_object_id: UUID
    to_type: str
    attributes: dict[str, Any]
    created_by: UUID | None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


def merge_attributes(rel_type: str, current: dict[str, Any] | None, patch: dict[str, Any]) -> dict[str, Any]:
    """current + patch (None removes a key; a blank region is removed too), validated.
    Setting a region_key drops the old free-text region it replaces."""
    merged = dict(current or {})
    if patch.get("region_key") is not None:
        merged.pop("region", None)
    for key, value in patch.items():
        if value is None or (key == "region" and isinstance(value, str) and not value.strip()):
            merged.pop(key, None)
        else:
            merged[key] = value.strip() if key == "region" and isinstance(value, str) else value
    validate_flow_attributes(rel_type, merged)
    validate_hosting_attributes(rel_type, merged)
    if rel_type == "supported_by":
        apply_functional_assessment(merged)
    elif "functional_assessment" in merged:
        raise ValueError("functional_assessment is only valid on supported_by links.")
    return merged
