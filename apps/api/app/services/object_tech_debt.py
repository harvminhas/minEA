"""Tech debt items attached to a repository object (drawer tab).

Capabilities, activities and business domains do not carry their own tech debt: their
Tech debt tab is a read-only rollup of the debt logged on the systems that support them
(supported_by) and on the platforms / servers those systems run on (runs_on / built_on).
Items still pointing straight at a capability, activity or domain come back as
legacy_direct_items so nothing is lost; move_tech_debt moves one onto a system."""
from __future__ import annotations

import uuid
from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.objects import MinEAObject
from app.models.relationships import Relationship
from app.models.views_graph import Product
from app.services.portfolio_signals import _is_open_debt, _normalize_object_id
from app.services.product_detail import (
    SEVERITY_RANK,
    _debt_item_from_row,
    _debt_remediation_map,
    _object_owner_map,
)
from app.services.product_scope import resolve_product_scope

TECH_DEBT_HOST_TYPES = (
    "application",
    "solution",
    "technical_capability",
    "component",
    "api",
    "event",
    "integration_flow",
    "tool",
    "data_object",
    "data_store",
    "data_domain",
    "cloud_service",
    "model",
    "capability",
    "business_domain",
)

ROLLUP_HOST_TYPES = ("application", "solution", "technical_capability", "component")

# Capability, activity and domain pages roll up system debt instead of holding their own.
SYSTEM_ROLLUP_ANCHOR_TYPES = ("capability", "business_domain")
# supported_by targets a capability or activity can have.
SUPPORTING_SYSTEM_TYPES = ("application", "cloud_service", "solution", "technical_capability", "model")
# What a supporting system can run on / be built on (Platforms & cloud, Servers & devices).
UNDERLYING_SYSTEM_TYPES = ("cloud_service", "model")
# Where a legacy direct item may be moved to: any host except the rollup anchors.
MOVE_TARGET_TYPES = tuple(t for t in TECH_DEBT_HOST_TYPES if t not in SYSTEM_ROLLUP_ANCHOR_TYPES)

KIND_LABEL = {
    "application": "Application",
    "solution": "Application",
    "technical_capability": "Application",
    "cloud_service": "Platforms & cloud",
    "model": "Servers & devices",
}


def _debt_attached_to_host(props: dict | None, host_id: str, host_type: str) -> bool:
    if not props:
        return False
    affects = props.get("affects") or {}
    if affects.get("object_kind") != host_type:
        return False
    return _normalize_object_id(affects.get("object_id")) == host_id


async def _build_host_product_rollup_index(
    db: AsyncSession,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
) -> dict[str, list[dict[str, str]]]:
    """Map system/component id → products that include it in scope (one pass per workspace)."""
    index: dict[str, list[dict[str, str]]] = defaultdict(list)
    result = await db.execute(
        select(Product.id, Product.name).where(
            Product.workspace_id == workspace_id,
            Product.org_id == org_id,
        )
    )
    for product_id, product_name in result.all():
        scope = await resolve_product_scope(db, product_id, workspace_id, org_id)
        scope_strs = {str(sid) for sid in scope.system_ids} | {str(sid) for sid in scope.component_ids}
        entry = {"id": str(product_id), "name": product_name}
        for host_key in scope_strs:
            if not any(p["id"] == entry["id"] for p in index[host_key]):
                index[host_key].append(entry)
    for host_key in index:
        index[host_key].sort(key=lambda p: p["name"].lower())
    return dict(index)


async def _rollup_products_for_host(
    db: AsyncSession,
    host_id: uuid.UUID,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
) -> list[dict[str, str]]:
    index = await _build_host_product_rollup_index(db, workspace_id, org_id)
    return index.get(str(host_id), [])


async def tech_debt_summary_for_object(
    db: AsyncSession,
    host_id: uuid.UUID,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
) -> dict:
    host_result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == host_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
        )
    )
    host = host_result.scalar_one_or_none()
    if host is None or host.type not in TECH_DEBT_HOST_TYPES:
        return {"open_count": 0, "items": [], "rollup_products": []}
    if host.type in SYSTEM_ROLLUP_ANCHOR_TYPES:
        return await system_tech_debt_rollup(db, host, workspace_id, org_id)

    host_key = str(host_id)
    host_type = host.type
    seen: set[uuid.UUID] = set()
    ranked: list[tuple[int, dict, str | None]] = []

    debt_cols = select(
        MinEAObject.id,
        MinEAObject.name,
        MinEAObject.properties,
        MinEAObject.created_at,
    ).where(
        MinEAObject.type == "tech_debt",
        MinEAObject.workspace_id == workspace_id,
        MinEAObject.org_id == org_id,
    )

    rel_result = await db.execute(
        debt_cols.join(Relationship, Relationship.from_object_id == MinEAObject.id).where(
            Relationship.type == "affects",
            Relationship.from_type == "tech_debt",
            Relationship.to_object_id == host_id,
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
        )
    )
    for row in rel_result.all():
        debt_id = row[0]
        if debt_id in seen:
            continue
        item = _debt_item_from_row(row)
        if not item:
            continue
        seen.add(debt_id)
        ranked.append((item.pop("_rank"), item, item.pop("_affect_oid", None)))

    all_debt = await db.execute(debt_cols)
    for row in all_debt.all():
        debt_id, _, props, _ = row
        if debt_id in seen:
            continue
        if not _debt_attached_to_host(props, host_key, host_type):
            continue
        item = _debt_item_from_row(row)
        if not item:
            continue
        seen.add(debt_id)
        ranked.append((item.pop("_rank"), item, item.pop("_affect_oid", None)))

    ranked.sort(key=lambda x: x[0])
    debt_ids = {uuid.UUID(item["id"]) for _, item, _ in ranked}
    remediation = await _debt_remediation_map(db, debt_ids, workspace_id, org_id)

    affect_uuid_set: set[uuid.UUID] = set()
    for _, _, affect_oid in ranked:
        if affect_oid:
            try:
                affect_uuid_set.add(uuid.UUID(affect_oid))
            except ValueError:
                pass

    owners = await _object_owner_map(db, affect_uuid_set, workspace_id)

    result_items: list[dict] = []
    for _, item, affect_oid in ranked:
        debt_id = item["id"]
        owner = owners.get(affect_oid) if affect_oid else None
        rem = remediation.get(debt_id)
        result_items.append(
            {
                **item,
                "owner": owner,
                "remediation": rem,
            }
        )

    rollup_products: list[dict[str, str]] = []
    if host_type in ROLLUP_HOST_TYPES:
        rollup_products = await _rollup_products_for_host(db, host_id, workspace_id, org_id)

    return {
        "open_count": len(result_items),
        "items": result_items,
        "rollup_products": rollup_products,
    }


async def _debt_items_by_host(
    db: AsyncSession,
    hosts: dict[str, str],
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
) -> dict[str, list[dict]]:
    """Open debt items per host id ({host_id: host_type}), in one pass over the workspace's debt."""
    if not hosts:
        return {}
    host_uuids = []
    for host_id in hosts:
        try:
            host_uuids.append(uuid.UUID(host_id))
        except ValueError:
            continue
    debt_cols = select(
        MinEAObject.id,
        MinEAObject.name,
        MinEAObject.properties,
        MinEAObject.created_at,
    ).where(
        MinEAObject.type == "tech_debt",
        MinEAObject.workspace_id == workspace_id,
        MinEAObject.org_id == org_id,
    )
    ranked: dict[str, list[tuple[int, dict, str | None]]] = defaultdict(list)
    seen: set[tuple[str, uuid.UUID]] = set()

    rel_rows = await db.execute(
        debt_cols.add_columns(Relationship.to_object_id)
        .join(Relationship, Relationship.from_object_id == MinEAObject.id)
        .where(
            Relationship.type == "affects",
            Relationship.from_type == "tech_debt",
            Relationship.to_object_id.in_(host_uuids),
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
        )
    )
    for debt_id, name, props, created_at, to_id in rel_rows.all():
        key = str(to_id)
        if (key, debt_id) in seen:
            continue
        item = _debt_item_from_row((debt_id, name, props, created_at))
        if not item:
            continue
        seen.add((key, debt_id))
        ranked[key].append((item.pop("_rank"), item, item.pop("_affect_oid", None)))

    all_debt = await db.execute(debt_cols)
    for row in all_debt.all():
        debt_id, _, props, _ = row
        affects = (props or {}).get("affects") or {}
        key = _normalize_object_id(affects.get("object_id"))
        if not key or key not in hosts or (key, debt_id) in seen:
            continue
        if not _debt_attached_to_host(props, key, hosts[key]):
            continue
        item = _debt_item_from_row(row)
        if not item:
            continue
        seen.add((key, debt_id))
        ranked[key].append((item.pop("_rank"), item, item.pop("_affect_oid", None)))

    debt_ids = {uuid.UUID(item["id"]) for rows in ranked.values() for _, item, _ in rows}
    remediation = await _debt_remediation_map(db, debt_ids, workspace_id, org_id)
    affect_uuids: set[uuid.UUID] = set()
    for rows in ranked.values():
        for _, _, oid in rows:
            try:
                if oid:
                    affect_uuids.add(uuid.UUID(oid))
            except ValueError:
                pass
    owners = await _object_owner_map(db, affect_uuids, workspace_id)

    out: dict[str, list[dict]] = {}
    for key, rows in ranked.items():
        rows.sort(key=lambda x: x[0])
        out[key] = [
            {**item, "owner": owners.get(oid) if oid else None, "remediation": remediation.get(item["id"])}
            for _, item, oid in rows
        ]
    return out


def _is_activity(props: dict | None) -> bool:
    props = props or {}
    parent = _normalize_object_id(props.get("parent_id"))
    domain = _normalize_object_id(props.get("domain_id"))
    return bool(parent) and parent != domain


def _plural(n: int, one: str, many: str | None = None) -> str:
    return f"{n} {one if n == 1 else (many or one + 's')}"


def _name_list(names: list[str], limit: int = 2) -> str:
    names = sorted(set(names), key=str.lower)
    if len(names) <= limit:
        return " and ".join(names) if len(names) == 2 else (names[0] if names else "")
    return f"{', '.join(names[:limit])} and {len(names) - limit} more"


async def _rollup_scope(
    db: AsyncSession, host: MinEAObject, workspace_id: uuid.UUID, org_id: uuid.UUID
) -> tuple[str, dict[str, MinEAObject]]:
    """The capability nodes whose supporting systems roll up to this host, and the host's level."""
    if host.type == "capability" and _is_activity(host.properties):
        return "activity", {str(host.id): host}
    caps = (
        await db.execute(
            select(MinEAObject).where(
                MinEAObject.type == "capability",
                MinEAObject.workspace_id == workspace_id,
                MinEAObject.org_id == org_id,
            )
        )
    ).scalars().all()
    host_key = str(host.id)
    if host.type == "capability":
        scope = {host_key: host}
        for cap in caps:
            if _normalize_object_id((cap.properties or {}).get("parent_id")) == host_key and str(cap.id) != host_key:
                scope[str(cap.id)] = cap
        return "capability", scope
    # business_domain: its capabilities and their activities (activities may lack domain_id).
    scope = {
        str(cap.id): cap
        for cap in caps
        if _normalize_object_id((cap.properties or {}).get("domain_id")) == host_key
    }
    parents = {key for key, cap in scope.items() if not _is_activity(cap.properties)}
    for cap in caps:
        if _normalize_object_id((cap.properties or {}).get("parent_id")) in parents:
            scope[str(cap.id)] = cap
    return "domain", scope


def _support_context(level: str, host_key: str, nodes: list[MinEAObject]) -> str:
    if level == "activity":
        return "Supports this activity"
    if level == "capability":
        direct = any(str(node.id) == host_key for node in nodes)
        acts = sum(1 for node in nodes if str(node.id) != host_key)
        if direct and acts:
            return f"Supports this capability directly and {_plural(acts, 'activity', 'activities')}"
        if direct:
            return "Supports this capability directly"
        return f"Supports {_plural(acts, 'activity', 'activities')}"
    caps = sum(1 for node in nodes if not _is_activity(node.properties))
    acts = len(nodes) - caps
    parts = []
    if caps:
        parts.append(_plural(caps, "capability", "capabilities"))
    if acts:
        parts.append(_plural(acts, "activity", "activities"))
    return f"Supports {' and '.join(parts)} in this domain"


async def system_tech_debt_rollup(
    db: AsyncSession,
    host: MinEAObject,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
) -> dict:
    """Read-only rollup of system debt for a capability, activity or business domain."""
    level, scope = await _rollup_scope(db, host, workspace_id, org_id)
    host_key = str(host.id)
    scope_uuids = [node.id for node in scope.values()]

    supported: dict[str, list[MinEAObject]] = defaultdict(list)
    if scope_uuids:
        rels = await db.execute(
            select(Relationship.from_object_id, Relationship.to_object_id).where(
                Relationship.type == "supported_by",
                Relationship.from_object_id.in_(scope_uuids),
                Relationship.to_type.in_(SUPPORTING_SYSTEM_TYPES),
                Relationship.workspace_id == workspace_id,
                Relationship.org_id == org_id,
            )
        )
        for from_id, to_id in rels.all():
            node = scope.get(str(from_id))
            if node is not None and node not in supported[str(to_id)]:
                supported[str(to_id)].append(node)

    underlying: dict[str, list[tuple[str, str]]] = defaultdict(list)
    if supported:
        rels = await db.execute(
            select(Relationship.type, Relationship.from_object_id, Relationship.to_object_id).where(
                Relationship.type.in_(("runs_on", "built_on")),
                Relationship.from_object_id.in_([uuid.UUID(k) for k in supported]),
                Relationship.to_type.in_(UNDERLYING_SYSTEM_TYPES),
                Relationship.workspace_id == workspace_id,
                Relationship.org_id == org_id,
            )
        )
        for rel_type, from_id, to_id in rels.all():
            if str(to_id) in supported:
                continue  # already listed as a supporting system
            entry = (rel_type, str(from_id))
            if entry not in underlying[str(to_id)]:
                underlying[str(to_id)].append(entry)

    system_ids = [uuid.UUID(k) for k in [*supported, *underlying]]
    systems: dict[str, MinEAObject] = {}
    if system_ids:
        rows = await db.execute(
            select(MinEAObject).where(
                MinEAObject.id.in_(system_ids),
                MinEAObject.workspace_id == workspace_id,
                MinEAObject.org_id == org_id,
            )
        )
        systems = {str(obj.id): obj for obj in rows.scalars().all()}

    hosts = {key: obj.type for key, obj in systems.items()}
    hosts[host_key] = host.type
    debt = await _debt_items_by_host(db, hosts, workspace_id, org_id)

    groups: list[dict] = []
    for key in sorted(supported, key=lambda k: (systems[k].name.lower() if k in systems else "")):
        obj = systems.get(key)
        if obj is None:
            continue
        groups.append({
            "id": key,
            "name": obj.name,
            "kind": obj.type,
            "kind_label": KIND_LABEL.get(obj.type, obj.type.replace("_", " ").title()),
            "role": "supporting",
            "context": _support_context(level, host_key, supported[key]),
            "items": debt.get(key, []),
        })
    for key in sorted(underlying, key=lambda k: (systems[k].name.lower() if k in systems else "")):
        obj = systems.get(key)
        if obj is None:
            continue
        runs = [systems[f].name for t, f in underlying[key] if t == "runs_on" and f in systems]
        built = [systems[f].name for t, f in underlying[key] if t == "built_on" and f in systems]
        bits = []
        if runs:
            bits.append(f"Runs {_name_list(runs)}")
        if built:
            bits.append(f"{_name_list(built)} built on it")
        groups.append({
            "id": key,
            "name": obj.name,
            "kind": obj.type,
            "kind_label": KIND_LABEL.get(obj.type, obj.type.replace("_", " ").title()),
            "role": "underlying",
            "context": " · ".join(bits) or "Underlying platform",
            "items": debt.get(key, []),
        })

    flat: list[dict] = []
    seen: set[str] = set()
    for group in groups:
        for item in group["items"]:
            if item["id"] not in seen:
                seen.add(item["id"])
                flat.append(item)
    flat.sort(key=lambda item: SEVERITY_RANK.get(item.get("severity") or "medium", 9))

    return {
        "open_count": len(flat),
        "items": flat,
        "rollup_products": [],
        "rollup": True,
        "level": level,
        "systems": groups,
        "legacy_direct_items": debt.get(host_key, []),
    }


class MoveTechDebtError(ValueError):
    pass


async def move_tech_debt(
    db: AsyncSession,
    debt_id: uuid.UUID,
    target_id: uuid.UUID,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
    user_id: uuid.UUID | None,
) -> MinEAObject:
    """Point a tech debt item at a system: new affects link first, then drop the old ones."""
    from app.services.relationship_write import save_relationship

    rows = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id.in_([debt_id, target_id]),
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
        )
    )
    by_id = {obj.id: obj for obj in rows.scalars().all()}
    debt = by_id.get(debt_id)
    target = by_id.get(target_id)
    if debt is None or debt.type != "tech_debt":
        raise MoveTechDebtError("Tech debt item not found")
    if target is None:
        raise MoveTechDebtError("System not found")
    if target.type not in MOVE_TARGET_TYPES:
        raise MoveTechDebtError("Tech debt can only move to a system, not a capability or domain")

    await save_relationship(
        db,
        Relationship(
            workspace_id=workspace_id,
            org_id=org_id,
            type="affects",
            from_object_id=debt.id,
            from_type="tech_debt",
            to_object_id=target.id,
            to_type=target.type,
            created_by=user_id,
        ),
    )
    old = await db.execute(
        select(Relationship).where(
            Relationship.type == "affects",
            Relationship.from_object_id == debt.id,
            Relationship.to_object_id != target.id,
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
        )
    )
    for rel in old.scalars().all():
        await db.delete(rel)
    props = dict(debt.properties or {})
    props["affects"] = {"object_id": str(target.id), "object_name": target.name, "object_kind": target.type}
    debt.properties = props
    debt.updated_by = user_id
    await db.flush()
    return debt
