"""Data domain assignment (belongs_to) and read-only rollups."""
from __future__ import annotations

import uuid

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.data_layer import DataLink
from app.models.objects import MinEAObject
from app.models.relationships import Relationship
from app.schemas.data_layer import DataLinkRead
from app.services.relationship_rules import DATA_ENTITY_LIFECYCLE_TYPES, DATA_STORE_ACCESS_TYPES

RollupItem = dict[str, str]

DEFAULT_DATA_DOMAIN_NAME = "Unassigned"


async def get_or_create_default_data_domain(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    user_id: uuid.UUID | None,
) -> MinEAObject:
    """Ensure every workspace has a fallback domain for mandatory entity assignment."""
    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "data_domain",
            MinEAObject.name == DEFAULT_DATA_DOMAIN_NAME,
        )
    )
    existing = result.scalar_one_or_none()
    if existing:
        return existing

    domain = MinEAObject(
        workspace_id=workspace_id,
        org_id=org_id,
        type="data_domain",
        name=DEFAULT_DATA_DOMAIN_NAME,
        description="Default domain for entities without an explicit data domain assignment.",
        properties={"is_default": True},
        created_by=user_id,
    )
    db.add(domain)
    await db.flush()
    return domain


async def load_domain_rollup(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    domain_id: uuid.UUID,
) -> dict[str, list[RollupItem]]:
    entity_rows = await db.execute(
        select(MinEAObject.id, MinEAObject.name)
        .join(Relationship, Relationship.from_object_id == MinEAObject.id)
        .where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_type == "data_object",
            Relationship.to_type == "data_domain",
            Relationship.to_object_id == domain_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
        )
        .order_by(MinEAObject.name)
    )
    entities = [{"id": str(row[0]), "name": row[1]} for row in entity_rows.all()]

    store_rows = await db.execute(
        select(MinEAObject.id, MinEAObject.name)
        .join(Relationship, Relationship.from_object_id == MinEAObject.id)
        .where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_type == "data_store",
            Relationship.to_type == "data_domain",
            Relationship.to_object_id == domain_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
        )
        .order_by(MinEAObject.name)
    )
    stores = [{"id": str(row[0]), "name": row[1]} for row in store_rows.all()]

    entity_ids = [uuid.UUID(item["id"]) for item in entities]
    store_ids = [uuid.UUID(item["id"]) for item in stores]
    systems: dict[uuid.UUID, str] = {}

    if entity_ids:
        entity_system_rows = await db.execute(
            select(MinEAObject.id, MinEAObject.name)
            .join(Relationship, Relationship.from_object_id == MinEAObject.id)
            .where(
                Relationship.workspace_id == workspace_id,
                Relationship.org_id == org_id,
                Relationship.from_type == "application",
                Relationship.to_object_id.in_(entity_ids),
                Relationship.to_type == "data_object",
                Relationship.type.in_(tuple(DATA_ENTITY_LIFECYCLE_TYPES)),
                MinEAObject.workspace_id == workspace_id,
                MinEAObject.org_id == org_id,
            )
            .order_by(MinEAObject.name)
        )
        for system_id, name in entity_system_rows.all():
            systems[system_id] = name

    if store_ids:
        store_system_rows = await db.execute(
            select(MinEAObject.id, MinEAObject.name)
            .join(Relationship, Relationship.from_object_id == MinEAObject.id)
            .where(
                Relationship.workspace_id == workspace_id,
                Relationship.org_id == org_id,
                Relationship.from_type == "application",
                Relationship.to_object_id.in_(store_ids),
                Relationship.to_type == "data_store",
                Relationship.type.in_(tuple(DATA_STORE_ACCESS_TYPES)),
                MinEAObject.workspace_id == workspace_id,
                MinEAObject.org_id == org_id,
            )
            .order_by(MinEAObject.name)
        )
        for system_id, name in store_system_rows.all():
            systems[system_id] = name

    direct_system_rows = await db.execute(
        select(MinEAObject.id, MinEAObject.name)
        .join(Relationship, Relationship.from_object_id == MinEAObject.id)
        .where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_type == "application",
            Relationship.to_type == "data_domain",
            Relationship.to_object_id == domain_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
        )
        .order_by(MinEAObject.name)
    )
    for system_id, name in direct_system_rows.all():
        systems[system_id] = name

    return {
        "entities": entities,
        "stores": stores,
        "systems": [{"id": str(sid), "name": name} for sid, name in sorted(systems.items(), key=lambda x: x[1].lower())],
    }


async def load_assigned_domain_id(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    subject_id: uuid.UUID,
    subject_type: str,
) -> uuid.UUID | None:
    result = await db.execute(
        select(Relationship.to_object_id).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_object_id == subject_id,
            Relationship.from_type == subject_type,
            Relationship.to_type == "data_domain",
        )
    )
    return result.scalar_one_or_none()


async def load_assigned_domain_ids(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    store_id: uuid.UUID,
) -> list[uuid.UUID]:
    result = await db.execute(
        select(Relationship.to_object_id)
        .where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_object_id == store_id,
            Relationship.from_type == "data_store",
            Relationship.to_type == "data_domain",
        )
        .order_by(Relationship.created_at)
    )
    return list(result.scalars().all())


async def enrich_entity_domain_links(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_id: uuid.UUID,
    links: list[DataLinkRead],
) -> list[DataLinkRead]:
    """Expose belongs_to domain assignment in data-layer link lists."""
    if any(l.link_kind == "governed_by" and l.entity_kind == "data_domain" for l in links):
        return links
    domain_id = await load_assigned_domain_id(
        db,
        workspace_id=workspace_id,
        org_id=org_id,
        subject_id=entity_id,
        subject_type="data_object",
    )
    if domain_id is None:
        return links
    rel_result = await db.execute(
        select(Relationship.id).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_object_id == entity_id,
            Relationship.from_type == "data_object",
            Relationship.to_object_id == domain_id,
            Relationship.to_type == "data_domain",
        )
    )
    rel_id = rel_result.scalar_one_or_none()
    if rel_id is None:
        return links
    name_result = await db.execute(
        select(MinEAObject.name).where(
            MinEAObject.id == domain_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "data_domain",
        )
    )
    name = name_result.scalar_one_or_none()
    return [
        DataLinkRead(
            id=rel_id,
            entity_kind="data_domain",
            entity_id=domain_id,
            entity_name=name or "Unknown",
            link_kind="governed_by",
        ),
        *links,
    ]


async def sync_entity_domain_property(
    obj: MinEAObject,
    *,
    domain_id: uuid.UUID | None,
) -> None:
    props = dict(obj.properties or {})
    if domain_id is None:
        props.pop("data_domain_id", None)
    else:
        props["data_domain_id"] = str(domain_id)
    obj.properties = props


async def replace_entity_domain_assignment(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_id: uuid.UUID,
    domain_id: uuid.UUID,
    user_id: uuid.UUID | None,
) -> None:
    await db.execute(
        delete(Relationship).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_object_id == entity_id,
            Relationship.from_type == "data_object",
            Relationship.to_type == "data_domain",
        )
    )
    db.add(
        Relationship(
            workspace_id=workspace_id,
            org_id=org_id,
            type="belongs_to",
            from_object_id=entity_id,
            from_type="data_object",
            to_object_id=domain_id,
            to_type="data_domain",
            created_by=user_id,
        )
    )


async def clear_entity_domain_assignment(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_id: uuid.UUID,
) -> None:
    await db.execute(
        delete(Relationship).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_object_id == entity_id,
            Relationship.from_type == "data_object",
            Relationship.to_type == "data_domain",
        )
    )
    await db.execute(
        delete(DataLink).where(
            DataLink.workspace_id == workspace_id,
            DataLink.org_id == org_id,
            DataLink.subject_type == "data_entity",
            DataLink.subject_id == entity_id,
            DataLink.link_kind == "governed_by",
            DataLink.entity_kind == "data_domain",
        )
    )


async def sync_store_domain_property(
    obj: MinEAObject,
    *,
    domain_id: uuid.UUID | None,
) -> None:
    props = dict(obj.properties or {})
    if domain_id is None:
        props.pop("data_domain_id", None)
    else:
        props["data_domain_id"] = str(domain_id)
    obj.properties = props


async def replace_store_domain_assignment(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    store_id: uuid.UUID,
    domain_id: uuid.UUID,
    user_id: uuid.UUID | None,
) -> None:
    await db.execute(
        delete(Relationship).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_object_id == store_id,
            Relationship.from_type == "data_store",
            Relationship.to_type == "data_domain",
        )
    )
    db.add(
        Relationship(
            workspace_id=workspace_id,
            org_id=org_id,
            type="belongs_to",
            from_object_id=store_id,
            from_type="data_store",
            to_object_id=domain_id,
            to_type="data_domain",
            created_by=user_id,
        )
    )


async def clear_store_domain_assignment(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    store_id: uuid.UUID,
) -> None:
    await db.execute(
        delete(Relationship).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_object_id == store_id,
            Relationship.from_type == "data_store",
            Relationship.to_type == "data_domain",
        )
    )
    await db.execute(
        delete(DataLink).where(
            DataLink.workspace_id == workspace_id,
            DataLink.org_id == org_id,
            DataLink.subject_type == "data_store",
            DataLink.subject_id == store_id,
            DataLink.link_kind == "governed_by",
            DataLink.entity_kind == "data_domain",
        )
    )


async def replace_system_domain_assignment(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    system_id: uuid.UUID,
    domain_id: uuid.UUID,
    user_id: uuid.UUID | None,
) -> None:
    await db.execute(
        delete(Relationship).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_object_id == system_id,
            Relationship.from_type == "application",
            Relationship.to_type == "data_domain",
        )
    )
    db.add(
        Relationship(
            workspace_id=workspace_id,
            org_id=org_id,
            type="belongs_to",
            from_object_id=system_id,
            from_type="application",
            to_object_id=domain_id,
            to_type="data_domain",
            created_by=user_id,
        )
    )


async def add_store_domain_assignment(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    store_id: uuid.UUID,
    domain_id: uuid.UUID,
    user_id: uuid.UUID | None,
) -> None:
    existing = await db.execute(
        select(Relationship.id).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "belongs_to",
            Relationship.from_object_id == store_id,
            Relationship.from_type == "data_store",
            Relationship.to_object_id == domain_id,
            Relationship.to_type == "data_domain",
        )
    )
    if existing.scalar_one_or_none() is not None:
        return
    db.add(
        Relationship(
            workspace_id=workspace_id,
            org_id=org_id,
            type="belongs_to",
            from_object_id=store_id,
            from_type="data_store",
            to_object_id=domain_id,
            to_type="data_domain",
            created_by=user_id,
        )
    )


async def load_entity_owner_system_id(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_id: uuid.UUID,
) -> uuid.UUID | None:
    """Owning system for a data entity (owns relationship, with managed_by fallback)."""
    rel_result = await db.execute(
        select(Relationship.from_object_id).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "owns",
            Relationship.from_type == "application",
            Relationship.to_object_id == entity_id,
            Relationship.to_type == "data_object",
        )
    )
    owner_id = rel_result.scalar_one_or_none()
    if owner_id is not None:
        return owner_id

    link_result = await db.execute(
        select(DataLink.entity_id).where(
            DataLink.workspace_id == workspace_id,
            DataLink.org_id == org_id,
            DataLink.subject_type == "data_entity",
            DataLink.subject_id == entity_id,
            DataLink.link_kind == "managed_by",
            DataLink.entity_kind == "application",
        )
    )
    return link_result.scalar_one_or_none()


async def clear_entity_owner_assignment(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_id: uuid.UUID,
) -> None:
    await db.execute(
        delete(Relationship).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "owns",
            Relationship.from_type == "application",
            Relationship.to_object_id == entity_id,
            Relationship.to_type == "data_object",
        )
    )
    await db.execute(
        delete(DataLink).where(
            DataLink.workspace_id == workspace_id,
            DataLink.org_id == org_id,
            DataLink.subject_type == "data_entity",
            DataLink.subject_id == entity_id,
            DataLink.link_kind == "managed_by",
            DataLink.entity_kind == "application",
        )
    )


async def replace_entity_owner_assignment(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_id: uuid.UUID,
    system_id: uuid.UUID,
    user_id: uuid.UUID | None,
) -> None:
    await clear_entity_owner_assignment(
        db,
        workspace_id=workspace_id,
        org_id=org_id,
        entity_id=entity_id,
    )
    db.add(
        Relationship(
            workspace_id=workspace_id,
            org_id=org_id,
            type="owns",
            from_object_id=system_id,
            from_type="application",
            to_object_id=entity_id,
            to_type="data_object",
            created_by=user_id,
        )
    )


async def enrich_entity_owner_links(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_id: uuid.UUID,
    links: list[DataLinkRead],
) -> list[DataLinkRead]:
    """Expose owns assignment in data-layer link lists."""
    if any(l.link_kind == "managed_by" and l.entity_kind == "application" for l in links):
        return links
    system_id = await load_entity_owner_system_id(
        db,
        workspace_id=workspace_id,
        org_id=org_id,
        entity_id=entity_id,
    )
    if system_id is None:
        return links
    rel_result = await db.execute(
        select(Relationship.id).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "owns",
            Relationship.from_type == "application",
            Relationship.from_object_id == system_id,
            Relationship.to_object_id == entity_id,
            Relationship.to_type == "data_object",
        )
    )
    rel_id = rel_result.scalar_one_or_none()
    if rel_id is None:
        return links
    name_result = await db.execute(
        select(MinEAObject.name).where(
            MinEAObject.id == system_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "application",
        )
    )
    name = name_result.scalar_one_or_none()
    return [
        DataLinkRead(
            id=rel_id,
            entity_kind="application",
            entity_id=system_id,
            entity_name=name or "Unknown",
            link_kind="managed_by",
        ),
        *links,
    ]


# ─── Multiple Systems of Record ──────────────────────────────────────────────
#
# A business object can have several Systems of Record (e.g. Invoicing mastered in
# JD Edwards and NetSuite). The full, ordered set is stored in
# data_object.properties["owner_system_ids"], with properties["owner_system_id"] kept
# as the first id for older readers. Links: the first system keeps the legacy single
# "owns" relationship + "managed_by" data link; every system is also a
# "system_of_record" data link (data_entity -> application).

SOR_LINK_KIND = "system_of_record"


def _dedupe_ids(values) -> list[uuid.UUID]:
    out: list[uuid.UUID] = []
    seen: set[uuid.UUID] = set()
    for v in values or []:
        if v is None or v == "":
            continue
        try:
            u = v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))
        except (ValueError, TypeError, AttributeError):
            continue
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


async def _load_sor_link_ids(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_ids: list[uuid.UUID] | None = None,
    entity_id: uuid.UUID | None = None,
) -> list[tuple[uuid.UUID, uuid.UUID]]:
    query = (
        select(DataLink.subject_id, DataLink.entity_id)
        .where(
            DataLink.workspace_id == workspace_id,
            DataLink.org_id == org_id,
            DataLink.subject_type.in_(("data_entity", "data_object")),
            DataLink.link_kind == SOR_LINK_KIND,
            DataLink.entity_kind == "application",
        )
        .order_by(DataLink.created_at, DataLink.id)
    )
    if entity_id is not None:
        query = query.where(DataLink.subject_id == entity_id)
    elif entity_ids is not None:
        if not entity_ids:
            return []
        query = query.where(DataLink.subject_id.in_(entity_ids))
    result = await db.execute(query)
    return [(row[0], row[1]) for row in result.all()]


async def _legacy_owner_ids(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_ids: list[uuid.UUID],
) -> dict[uuid.UUID, uuid.UUID]:
    """owns relationship (preferred) or managed_by link per entity."""
    if not entity_ids:
        return {}
    owners: dict[uuid.UUID, uuid.UUID] = {}
    link_result = await db.execute(
        select(DataLink.subject_id, DataLink.entity_id).where(
            DataLink.workspace_id == workspace_id,
            DataLink.org_id == org_id,
            DataLink.subject_type == "data_entity",
            DataLink.subject_id.in_(entity_ids),
            DataLink.link_kind == "managed_by",
            DataLink.entity_kind == "application",
        )
    )
    for subject_id, app_id in link_result.all():
        owners.setdefault(subject_id, app_id)
    rel_result = await db.execute(
        select(Relationship.to_object_id, Relationship.from_object_id).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "owns",
            Relationship.from_type == "application",
            Relationship.to_object_id.in_(entity_ids),
            Relationship.to_type == "data_object",
        )
    )
    for ent_id, app_id in rel_result.all():
        owners[ent_id] = app_id
    return owners


async def load_entities_owner_system_ids(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entities: list[MinEAObject],
) -> dict[uuid.UUID, list[uuid.UUID]]:
    """All Systems of Record per business object (bulk)."""
    ids = [e.id for e in entities]
    if not ids:
        return {}
    legacy = await _legacy_owner_ids(db, workspace_id=workspace_id, org_id=org_id, entity_ids=ids)
    extra: dict[uuid.UUID, list[uuid.UUID]] = {}
    for subject_id, app_id in await _load_sor_link_ids(
        db, workspace_id=workspace_id, org_id=org_id, entity_ids=ids
    ):
        extra.setdefault(subject_id, []).append(app_id)

    out: dict[uuid.UUID, list[uuid.UUID]] = {}
    for ent in entities:
        props = ent.properties or {}
        stored = props.get("owner_system_ids")
        if isinstance(stored, list):
            # Written by set_entity_owner_systems: authoritative ordered set.
            out[ent.id] = _dedupe_ids(stored)
            continue
        candidates: list = []
        if ent.id in legacy:
            candidates.append(legacy[ent.id])
        candidates.append(props.get("owner_system_id"))
        candidates.extend(extra.get(ent.id, []))
        out[ent.id] = _dedupe_ids(candidates)
    return out


async def load_entity_owner_system_ids(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity_id: uuid.UUID,
    entity: MinEAObject | None = None,
) -> list[uuid.UUID]:
    """Every System of Record application id for a business object (primary first)."""
    if entity is None:
        result = await db.execute(
            select(MinEAObject).where(
                MinEAObject.id == entity_id,
                MinEAObject.workspace_id == workspace_id,
                MinEAObject.org_id == org_id,
            )
        )
        entity = result.scalar_one_or_none()
    if entity is None:
        return []
    mapping = await load_entities_owner_system_ids(
        db, workspace_id=workspace_id, org_id=org_id, entities=[entity]
    )
    return mapping.get(entity.id, [])


async def set_entity_owner_systems(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    entity: MinEAObject,
    system_ids: list[uuid.UUID],
    user_id: uuid.UUID | None,
) -> list[uuid.UUID]:
    """Make the entity's Systems of Record exactly system_ids (deduplicated, order kept)."""
    wanted = _dedupe_ids(system_ids)
    if wanted:
        valid = await db.execute(
            select(MinEAObject.id).where(
                MinEAObject.id.in_(wanted),
                MinEAObject.workspace_id == workspace_id,
                MinEAObject.org_id == org_id,
                MinEAObject.type == "application",
            )
        )
        valid_ids = set(valid.scalars().all())
        missing = [s for s in wanted if s not in valid_ids]
        if missing:
            raise ValueError("Application not found")
    entity_id = entity.id

    # Legacy primary owner (owns relationship + managed_by link).
    await clear_entity_owner_assignment(
        db, workspace_id=workspace_id, org_id=org_id, entity_id=entity_id
    )
    if wanted:
        db.add(
            Relationship(
                workspace_id=workspace_id,
                org_id=org_id,
                type="owns",
                from_object_id=wanted[0],
                from_type="application",
                to_object_id=entity_id,
                to_type="data_object",
                created_by=user_id,
            )
        )

    # system_of_record links: sync to the exact set.
    await db.execute(
        delete(DataLink).where(
            DataLink.workspace_id == workspace_id,
            DataLink.org_id == org_id,
            DataLink.subject_type.in_(("data_entity", "data_object")),
            DataLink.subject_id == entity_id,
            DataLink.link_kind == SOR_LINK_KIND,
        )
    )
    await db.flush()
    if wanted:
        db.add(
            DataLink(
                workspace_id=workspace_id,
                org_id=org_id,
                subject_type="data_entity",
                subject_id=entity_id,
                entity_kind="application",
                entity_id=wanted[0],
                link_kind="managed_by",
            )
        )
    for sid in wanted:
        db.add(
            DataLink(
                workspace_id=workspace_id,
                org_id=org_id,
                subject_type="data_entity",
                subject_id=entity_id,
                entity_kind="application",
                entity_id=sid,
                link_kind=SOR_LINK_KIND,
            )
        )

    props = dict(entity.properties or {})
    props["owner_system_ids"] = [str(s) for s in wanted]
    if wanted:
        props["owner_system_id"] = str(wanted[0])
    else:
        props.pop("owner_system_id", None)
    entity.properties = props
    await db.flush()
    return wanted
