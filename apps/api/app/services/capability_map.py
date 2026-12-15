from collections import defaultdict
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.data.capability_templates import get_template, list_templates
from app.models.objects import MinEAObject
from app.models.relationships import Relationship
from app.models.views_graph import Product, ProductCapability

VALID_FITNESS = frozenset({"none", "weak", "adequate", "strong"})


def _parse_uuid(value: object) -> UUID | None:
    if value is None:
        return None
    try:
        return UUID(str(value).strip())
    except (ValueError, TypeError, AttributeError):
        return None


async def map_is_initialized(db: AsyncSession, workspace_id: UUID, org_id: UUID) -> bool:
    result = await db.execute(
        select(func.count())
        .select_from(MinEAObject)
        .where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "business_domain",
        )
    )
    return (result.scalar_one() or 0) > 0


async def get_domain(
    db: AsyncSession, workspace_id: UUID, org_id: UUID, domain_id: UUID
) -> MinEAObject | None:
    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == domain_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "business_domain",
        )
    )
    return result.scalar_one_or_none()


def is_l3(properties: dict | None) -> bool:
    """L3 activities have a parent_id pointing at an L2 capability, not at the domain itself."""
    props = properties or {}
    parent = props.get("parent_id")
    domain = props.get("domain_id")
    return bool(parent) and str(parent) != str(domain or "")


async def capability_name_exists_in_domain(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    domain_id: UUID,
    name: str,
    exclude_id: UUID | None = None,
) -> bool:
    """True if an L2 capability in this domain already has this name (L3 siblings are out of scope)."""
    q = select(MinEAObject.id, MinEAObject.properties).where(
        MinEAObject.workspace_id == workspace_id,
        MinEAObject.org_id == org_id,
        MinEAObject.type == "capability",
        MinEAObject.properties["domain_id"].astext == str(domain_id),
        func.lower(MinEAObject.name) == name.strip().lower(),
    )
    if exclude_id:
        q = q.where(MinEAObject.id != exclude_id)
    for row in (await db.execute(q)).all():
        if not is_l3(row.properties if hasattr(row, "properties") else row[1]):
            return True
    return False


async def capability_name_exists_under_parent(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    parent_id: UUID,
    name: str,
    exclude_id: UUID | None = None,
) -> bool:
    q = select(MinEAObject.id).where(
        MinEAObject.workspace_id == workspace_id,
        MinEAObject.org_id == org_id,
        MinEAObject.type == "capability",
        MinEAObject.properties["parent_id"].astext == str(parent_id),
        func.lower(MinEAObject.name) == name.strip().lower(),
    )
    if exclude_id:
        q = q.where(MinEAObject.id != exclude_id)
    return (await db.execute(q)).scalar_one_or_none() is not None


async def domain_name_exists(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    name: str,
    exclude_id: UUID | None = None,
) -> bool:
    q = select(MinEAObject.id).where(
        MinEAObject.workspace_id == workspace_id,
        MinEAObject.org_id == org_id,
        MinEAObject.type == "business_domain",
        func.lower(MinEAObject.name) == name.strip().lower(),
    )
    if exclude_id:
        q = q.where(MinEAObject.id != exclude_id)
    result = await db.execute(q)
    return result.scalar_one_or_none() is not None


async def enrich_map_capability_rollups(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    domains: list[MinEAObject],
    capabilities: list[MinEAObject],
) -> dict[str, dict]:
    """Per L2 capability id: owner, object_status, system_count, product_count, coverage_status."""
    from collections import defaultdict

    known = {str(domain.id) for domain in domains}
    caps_by_domain: dict[str, list[MinEAObject]] = defaultdict(list)
    for cap in capabilities:
        domain_id = str((cap.properties or {}).get("domain_id") or "")
        caps_by_domain[domain_id if domain_id in known else NO_DOMAIN_ID].append(cap)

    system_ids_map: dict[str, set[str]] = defaultdict(set)
    product_counts: dict[str, int] = defaultdict(int)

    for domain_id, domain_caps in caps_by_domain.items():
        if not domain_caps:
            continue

        cap_ids = [c.id for c in domain_caps]
        name_to_domain_cap_id = {c.name.strip().lower(): str(c.id) for c in domain_caps}
        from_ids: list[UUID] = list(cap_ids)

        if name_to_domain_cap_id:
            alias_result = await db.execute(
                select(MinEAObject.id).where(
                    MinEAObject.workspace_id == workspace_id,
                    MinEAObject.org_id == org_id,
                    MinEAObject.type == "capability",
                    func.lower(MinEAObject.name).in_(list(name_to_domain_cap_id.keys())),
                    MinEAObject.id.notin_(cap_ids),
                )
            )
            from_ids.extend(list(alias_result.scalars().all()))

        if not from_ids:
            continue

        rel_result = await db.execute(
            select(Relationship.from_object_id, Relationship.to_object_id).where(
                Relationship.workspace_id == workspace_id,
                Relationship.org_id == org_id,
                Relationship.type == "supported_by",
                Relationship.from_object_id.in_(from_ids),
                Relationship.to_type.in_(("application", "cloud_service")),
            )
        )

        alias_name_by_id: dict[UUID, str] = {}
        alias_ids = [uid for uid in from_ids if uid not in cap_ids]
        if alias_ids:
            alias_names_result = await db.execute(
                select(MinEAObject.id, MinEAObject.name).where(MinEAObject.id.in_(alias_ids))
            )
            alias_name_by_id = {row[0]: row[1] for row in alias_names_result.all()}

        cap_id_set = {str(c.id) for c in domain_caps}
        seen_pairs: dict[str, set[str]] = defaultdict(set)

        for from_id, to_id in rel_result.all():
            from_str = str(from_id)
            if from_str in cap_id_set:
                canonical = from_str
            else:
                alias_name = alias_name_by_id.get(from_id, "")
                canonical = name_to_domain_cap_id.get(alias_name.strip().lower())
                if not canonical:
                    continue
            seen_pairs[canonical].add(str(to_id))

        for canonical, system_ids in seen_pairs.items():
            system_ids_map[canonical].update(system_ids)

        pc_result = await db.execute(
            select(ProductCapability.product_id, ProductCapability.capability_id).where(
                ProductCapability.capability_id.in_(from_ids),
            )
        )
        products_by_canonical: dict[str, set[str]] = defaultdict(set)
        for product_id, cap_id in pc_result.all():
            from_str = str(cap_id)
            if from_str in cap_id_set:
                canonical = from_str
            else:
                alias_name = alias_name_by_id.get(cap_id, "")
                canonical = name_to_domain_cap_id.get(alias_name.strip().lower())
                if not canonical:
                    continue
            products_by_canonical[canonical].add(str(product_id))
        for canonical, product_ids in products_by_canonical.items():
            product_counts[canonical] = len(product_ids)

    for cap in capabilities:
        if not is_l3(cap.properties):
            continue
        parent = str((cap.properties or {}).get("parent_id") or "")
        if parent:
            system_ids_map[parent].update(system_ids_map.get(str(cap.id), set()))

    rollups: dict[str, dict] = {}
    for cap in capabilities:
        cid = str(cap.id)
        count = len(system_ids_map.get(cid, set()))
        obj_status = cap.status or "active"
        if count == 0:
            coverage = "no_system"
        elif obj_status in ("planned", "under_evaluation"):
            coverage = "planned"
        else:
            coverage = "active"
        rollups[cid] = {
            "owner": cap.owner,
            "object_status": obj_status,
            "system_count": count,
            "product_count": product_counts.get(cid, 0),
            "coverage_status": coverage,
        }
    return rollups


async def load_capability_map(
    db: AsyncSession, workspace_id: UUID, org_id: UUID
) -> tuple[list[MinEAObject], list[MinEAObject]]:
    domains_result = await db.execute(
        select(MinEAObject)
        .where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "business_domain",
        )
        .order_by(
            MinEAObject.properties["order_index"].astext.asc().nulls_last(),
            MinEAObject.name,
        )
    )
    domains = list(domains_result.scalars().all())

    caps_result = await db.execute(
        select(MinEAObject)
        .where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "capability",
        )
        .order_by(
            MinEAObject.properties["order_index"].astext.asc().nulls_last(),
            MinEAObject.name,
        )
    )
    capabilities = list(caps_result.scalars().all())
    return domains, capabilities


NO_DOMAIN_ID = "no-domain"
NO_DOMAIN_NAME = "No domain"


def plan_template_merge(
    template: dict, existing_domains: list[tuple[str, str]], existing_caps: dict[str, set[str]]
) -> list[tuple[str | None, dict, list[str]]]:
    """Pure: per template domain → (existing domain id or None to create, domain def, capability names to add).

    Domains match by name (case-insensitive); capabilities already in that domain are skipped.
    """
    by_name = {name.strip().lower(): did for did, name in existing_domains}
    plan: list[tuple[str | None, dict, list[str]]] = []
    for domain_def in template["domains"]:
        did = by_name.get(domain_def["name"].strip().lower())
        have = existing_caps.get(did, set()) if did else set()
        caps = [c for c in domain_def["capabilities"] if c.strip().lower() not in have]
        plan.append((did, domain_def, caps))
    return plan


async def adopt_template(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    user_id: UUID | None,
    template_id: str,
) -> tuple[list[MinEAObject], list[MinEAObject]]:
    """Adds a template's domains and capabilities, merging into domains that already exist (by name)."""
    template = get_template(template_id)
    if not template:
        raise ValueError(f"Unknown template: {template_id}")

    domains, capabilities = await load_capability_map(db, workspace_id, org_id)
    existing_caps: dict[str, set[str]] = {}
    for cap in capabilities:
        did = str((cap.properties or {}).get("domain_id") or "")
        if did:
            existing_caps.setdefault(did, set()).add(cap.name.strip().lower())
    plan = plan_template_merge(template, [(str(d.id), d.name) for d in domains], existing_caps)

    created_domains: list[MinEAObject] = []
    created_capabilities: list[MinEAObject] = []
    next_index = len(domains)
    for domain_id, domain_def, cap_names in plan:
        if domain_id is None:
            domain = MinEAObject(
                workspace_id=workspace_id,
                org_id=org_id,
                type="business_domain",
                name=domain_def["name"],
                status="active",
                tags=[],
                properties={
                    "order_index": next_index,
                    "icon": domain_def["icon"],
                    "source_template_id": template_id,
                },
                created_by=user_id,
            )
            next_index += 1
            db.add(domain)
            await db.flush()
            created_domains.append(domain)
            domain_id = str(domain.id)
        start = len(existing_caps.get(domain_id, set()))
        for cap_index, cap_name in enumerate(cap_names):
            capability = MinEAObject(
                workspace_id=workspace_id,
                org_id=org_id,
                type="capability",
                name=cap_name,
                status="active",
                tags=[],
                properties={"domain_id": domain_id, "order_index": start + cap_index},
                created_by=user_id,
            )
            db.add(capability)
            created_capabilities.append(capability)

    await db.flush()
    return created_domains, created_capabilities


def templates_for_api() -> list[dict]:
    return [
        {
            "id": t["id"],
            "name": t["name"],
            "description": t["description"],
            "icon": t["icon"],
            "domain_count": t["domain_count"],
            "capability_count": t["capability_count"],
        }
        for t in list_templates()
    ]


def template_detail_for_api(template_id: str) -> dict | None:
    template = get_template(template_id)
    if not template:
        return None
    return {
        "id": template["id"],
        "name": template["name"],
        "description": template["description"],
        "icon": template["icon"],
        "domain_count": template["domain_count"],
        "capability_count": template["capability_count"],
        "domains": [
            {
                "name": d["name"],
                "icon": d["icon"],
                "capabilities": list(d["capabilities"]),
            }
            for d in template["domains"]
        ],
    }


def library_domain_groups(existing_domain_names: list[str]) -> list[dict]:
    existing = {name.strip().lower() for name in existing_domain_names if name.strip()}
    groups: list[dict] = []
    for template in list_templates():
        groups.append(
            {
                "template_id": template["id"],
                "template_name": template["name"],
                "template_icon": template["icon"],
                "domains": [
                    {
                        "name": domain["name"],
                        "icon": domain["icon"],
                        "template_id": template["id"],
                        "already_on_map": domain["name"].strip().lower() in existing,
                    }
                    for domain in template["domains"]
                ],
            }
        )
    return groups


def capability_picker_suggestions(
    domain_name: str,
    existing_capability_names: list[str],
    capabilities_in_other_domains: list[tuple[str, str]],
) -> dict:
    existing = {name.strip().lower() for name in existing_capability_names if name.strip()}

    reusable_seen: set[str] = set()
    reusable: list[dict] = []
    for cap_name, from_domain in capabilities_in_other_domains:
        key = cap_name.strip()
        if not key or key.lower() in existing or key.lower() in reusable_seen:
            continue
        if from_domain.strip().lower() == domain_name.strip().lower():
            continue
        reusable_seen.add(key.lower())
        reusable.append({"name": key, "from_domain": from_domain})

    reusable.sort(key=lambda item: item["name"].lower())

    template_groups: list[dict] = []
    for template in list_templates():
        capabilities: list[dict] = []
        for domain in template["domains"]:
            if domain["name"].strip().lower() != domain_name.strip().lower():
                continue
            for cap_name in domain["capabilities"]:
                key = cap_name.strip()
                if not key:
                    continue
                capabilities.append(
                    {
                        "name": key,
                        "already_in_domain": key.lower() in existing,
                    }
                )
        template_groups.append(
            {
                "template_id": template["id"],
                "template_name": template["name"],
                "template_icon": template["icon"],
                "capabilities": capabilities,
            }
        )

    return {"reusable": reusable, "template_groups": template_groups}


async def load_domain_capabilities(
    db: AsyncSession, workspace_id: UUID, org_id: UUID, domain_id: UUID
) -> list[MinEAObject]:
    result = await db.execute(
        select(MinEAObject)
        .where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "capability",
            MinEAObject.properties["domain_id"].astext == str(domain_id),
        )
        .order_by(
            MinEAObject.properties["order_index"].astext.asc().nulls_last(),
            MinEAObject.name,
        )
    )
    return list(result.scalars().all())


async def l3_children_of(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    parent_id: UUID,
) -> list[MinEAObject]:
    """L3 activities whose parent_id points at this L2, regardless of domain_id."""
    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "capability",
            MinEAObject.properties["parent_id"].astext == str(parent_id),
        )
    )
    return [row for row in result.scalars().all() if is_l3(row.properties)]


async def load_domain_scope(
    db: AsyncSession, workspace_id: UUID, org_id: UUID, domain_id: UUID
) -> tuple[list[MinEAObject], list[MinEAObject]]:
    """The domain's L2 capabilities and the L3 activities under them.

    Domain detail and domain products list and count capabilities only. Activities are not
    rows there; their apps and products roll up to the parent capability. An activity follows
    its parent (parent_id), so it is found by parent even when its own domain_id is missing or
    stale. load_domain_capabilities is unchanged because the domain delete closure uses it.
    """
    scoped = await load_domain_capabilities(db, workspace_id, org_id, domain_id)
    capabilities = [row for row in scoped if not is_l3(row.properties)]
    if not capabilities:
        return [], []
    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "capability",
            MinEAObject.properties["parent_id"].astext.in_([str(c.id) for c in capabilities]),
        )
    )
    activities = [row for row in result.scalars().all() if is_l3(row.properties)]
    return capabilities, activities


def rollup_targets(
    capabilities: list[MinEAObject], activities: list[MinEAObject]
) -> tuple[dict[str, str], dict[str, str]]:
    """(canonical id by record id, canonical id by lowercase name) for a domain's capabilities.

    An activity maps to its parent capability. A name shared by a capability and an activity
    resolves to the capability.
    """
    canonical_by_id: dict[str, str] = {str(c.id): str(c.id) for c in capabilities}
    for act in activities:
        canonical_by_id[str(act.id)] = str((act.properties or {}).get("parent_id"))
    canonical_by_name: dict[str, str] = {}
    for cap in capabilities:
        canonical_by_name.setdefault(cap.name.strip().lower(), str(cap.id))
    for act in activities:
        canonical_by_name.setdefault(act.name.strip().lower(), canonical_by_id[str(act.id)])
    return canonical_by_id, canonical_by_name


async def domain_capability_closure(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    domain_id: UUID,
) -> list[MinEAObject]:
    """Capabilities removed when a domain is deleted.

    Includes every L2 capability scoped to the domain, plus L3 activities whose
    parent L2 is in the domain even if the activity itself has no (or another) domain_id.
    An activity follows its parent: one whose parent L2 is in another domain stays.
    """
    scoped = await load_domain_capabilities(db, workspace_id, org_id, domain_id)
    # L2 capabilities belong to the domain by domain_id. Activities belong to their parent
    # capability (parent_id), so they are collected below by parent, not by their own domain_id.
    by_id = {row.id: row for row in scoped if not is_l3(row.properties)}
    l2_ids = list(by_id)
    if l2_ids:
        result = await db.execute(
            select(MinEAObject).where(
                MinEAObject.workspace_id == workspace_id,
                MinEAObject.org_id == org_id,
                MinEAObject.type == "capability",
                MinEAObject.properties["parent_id"].astext.in_([str(i) for i in l2_ids]),
            )
        )
        for row in result.scalars().all():
            if is_l3(row.properties) and row.id not in by_id:
                by_id[row.id] = row
    return list(by_id.values())


async def delete_capabilities_for_domain(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    domain_id: UUID,
) -> int:
    """Delete all capabilities that belong to a domain. Returns count deleted."""
    capabilities = await domain_capability_closure(db, workspace_id, org_id, domain_id)
    for cap in capabilities:
        await db.delete(cap)
    return len(capabilities)


def structure_kind(obj: MinEAObject) -> str | None:
    if obj.type == "business_domain":
        return "domain"
    if obj.type == "capability":
        return "activity" if is_l3(obj.properties) else "capability"
    return None


async def count_application_links(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    object_ids: list[UUID],
) -> int:
    if not object_ids:
        return 0
    result = await db.execute(
        select(func.count())
        .select_from(Relationship)
        .where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "supported_by",
            Relationship.from_object_id.in_(object_ids),
        )
    )
    return int(result.scalar_one() or 0)


async def structure_delete_impact(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    obj: MinEAObject,
) -> dict:
    """Impact counts for a domain, L2 capability, or L3 activity delete."""
    kind = structure_kind(obj)
    if kind is None:
        raise ValueError("Only a domain, capability, or activity can be deleted from the map")

    if kind == "domain":
        members = await domain_capability_closure(db, workspace_id, org_id, obj.id)
        l2 = [row for row in members if not is_l3(row.properties)]
        l3 = [row for row in members if is_l3(row.properties)]
        link_ids = [row.id for row in members]
        return {
            "id": str(obj.id),
            "kind": kind,
            "name": obj.name,
            "capabilities": len(l2),
            "activities": len(l3),
            "application_links": await count_application_links(db, workspace_id, org_id, link_ids),
        }

    if kind == "capability":
        children = await l3_children_of(db, workspace_id, org_id, obj.id)
        link_ids = [obj.id, *[row.id for row in children]]
        return {
            "id": str(obj.id),
            "kind": kind,
            "name": obj.name,
            "capabilities": 0,
            "activities": len(children),
            "application_links": await count_application_links(db, workspace_id, org_id, link_ids),
        }

    return {
        "id": str(obj.id),
        "kind": kind,
        "name": obj.name,
        "capabilities": 0,
        "activities": 0,
        "application_links": await count_application_links(db, workspace_id, org_id, [obj.id]),
    }


def _set_props(obj: MinEAObject, patch: dict) -> None:
    props = dict(obj.properties or {})
    props.update(patch)
    for key, value in list(patch.items()):
        if value is None:
            props.pop(key, None)
    obj.properties = props
    flag_modified(obj, "properties")


async def _get_capability(
    db: AsyncSession, workspace_id: UUID, org_id: UUID, object_id: UUID
) -> MinEAObject | None:
    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == object_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "capability",
        )
    )
    return result.scalar_one_or_none()


async def move_capability_to_domain(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    cap: MinEAObject,
    domain_id: UUID,
) -> list[MinEAObject]:
    """Move an L2 and keep its activities' domain_id in sync. Returns touched rows."""
    if is_l3(cap.properties):
        raise ValueError("Move an activity to another capability, not to a domain")
    domain = await get_domain(db, workspace_id, org_id, domain_id)
    if not domain:
        raise ValueError("Domain not found")
    if await capability_name_exists_in_domain(
        db, workspace_id, org_id, domain_id, cap.name, exclude_id=cap.id
    ):
        raise ValueError(f"A capability named {cap.name!r} already exists in {domain.name}")
    _set_props(cap, {"domain_id": str(domain_id)})
    touched = [cap]
    for child in await l3_children_of(db, workspace_id, org_id, cap.id):
        _set_props(child, {"domain_id": str(domain_id)})
        touched.append(child)
    return touched


async def move_activity_to_capability(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    activity: MinEAObject,
    parent_id: UUID,
) -> MinEAObject:
    if not is_l3(activity.properties):
        raise ValueError("Move a capability to another domain, not under a capability")
    if parent_id == activity.id:
        raise ValueError("An activity cannot be its own parent")
    parent = await _get_capability(db, workspace_id, org_id, parent_id)
    if not parent:
        raise ValueError("Capability not found")
    if is_l3(parent.properties):
        raise ValueError("An activity cannot sit under another activity")
    parent_domain = (parent.properties or {}).get("domain_id")
    patch: dict = {"parent_id": str(parent.id)}
    patch["domain_id"] = str(parent_domain) if parent_domain else None
    _set_props(activity, patch)
    return activity


def _normalize_fitness(value: object | None) -> str:
    if isinstance(value, str) and value in VALID_FITNESS and value != "none":
        return value
    return "adequate"


async def load_domain_detail(
    db: AsyncSession, workspace_id: UUID, org_id: UUID, domain_id: UUID
) -> dict | None:
    domain = await get_domain(db, workspace_id, org_id, domain_id)
    if not domain:
        return None

    props = domain.properties or {}
    pinned_system_ids = [
        str(system_id)
        for system_id in props.get("mapping_system_ids", [])
        if str(system_id).strip()
    ]

    # Capabilities only. Activities are not listed or counted here; their apps roll up to
    # the parent capability (rollups and the mapping grid below).
    capabilities, activities = await load_domain_scope(db, workspace_id, org_id, domain_id)
    rollups = await enrich_map_capability_rollups(
        db, workspace_id, org_id, [domain], [*capabilities, *activities]
    )

    mappings: list[dict] = []
    rel_system_ids: set[str] = set()
    mapped_cap_ids: set[str] = set()

    if capabilities:
        canonical_by_id, name_to_domain_cap_id = rollup_targets(capabilities, activities)
        own_ids = [UUID(i) for i in canonical_by_id]
        alias_result = await db.execute(
            select(MinEAObject.id).where(
                MinEAObject.workspace_id == workspace_id,
                MinEAObject.org_id == org_id,
                MinEAObject.type == "capability",
                func.lower(MinEAObject.name).in_(list(name_to_domain_cap_id.keys())),
                MinEAObject.id.notin_(own_ids),
            )
        )
        alias_cap_ids = list(alias_result.scalars().all())

        from_ids = own_ids + alias_cap_ids
        if from_ids:
            rel_result = await db.execute(
                select(Relationship).where(
                    Relationship.workspace_id == workspace_id,
                    Relationship.org_id == org_id,
                    Relationship.type == "supported_by",
                    Relationship.from_object_id.in_(from_ids),
                    Relationship.to_type == "application",
                )
            )
            seen_pairs: set[tuple[str, str]] = set()
            alias_name_by_id: dict[UUID, str] = {}
            if alias_cap_ids:
                alias_names_result = await db.execute(
                    select(MinEAObject.id, MinEAObject.name).where(
                        MinEAObject.id.in_(alias_cap_ids)
                    )
                )
                alias_name_by_id = {
                    row[0]: row[1] for row in alias_names_result.all()
                }

            # A capability's own links come first, then links on its activities (strongest
            # fitness first), so a roll-up never replaces a direct link for the same app.
            cap_id_set = {str(c.id) for c in capabilities}

            def _rank(rel: Relationship) -> tuple[int, int]:
                rolled_up = 0 if str(rel.from_object_id) in cap_id_set else 1
                fitness = _normalize_fitness(rel.attributes.get("fitness"))
                return (rolled_up, -{"strong": 3, "adequate": 2, "weak": 1}.get(fitness, 0))

            for rel in sorted(rel_result.scalars().all(), key=_rank):
                from_id = str(rel.from_object_id)
                canonical_cap_id = canonical_by_id.get(from_id)
                if canonical_cap_id is None:
                    alias_name = alias_name_by_id.get(rel.from_object_id, "")
                    canonical_cap_id = name_to_domain_cap_id.get(alias_name.strip().lower())
                    if not canonical_cap_id:
                        continue

                pair = (canonical_cap_id, str(rel.to_object_id))
                if pair in seen_pairs:
                    continue
                seen_pairs.add(pair)

                fitness = _normalize_fitness(rel.attributes.get("fitness"))
                system_id = str(rel.to_object_id)
                rel_system_ids.add(system_id)
                mapped_cap_ids.add(canonical_cap_id)
                mappings.append(
                    {
                        "capability_id": canonical_cap_id,
                        "system_id": system_id,
                        "relationship_id": str(rel.id),
                        "fitness": fitness,
                    }
                )

    ordered_system_ids: list[str] = []
    seen: set[str] = set()
    for system_id in pinned_system_ids:
        if system_id not in seen:
            ordered_system_ids.append(system_id)
            seen.add(system_id)
    for system_id in sorted(rel_system_ids):
        if system_id not in seen:
            ordered_system_ids.append(system_id)
            seen.add(system_id)

    systems: list[dict] = []
    if ordered_system_ids:
        uuid_ids = [
            parsed
            for system_id in ordered_system_ids
            if (parsed := _parse_uuid(system_id)) is not None
        ]
        systems_by_id: dict[str, MinEAObject] = {}
        if uuid_ids:
            sys_result = await db.execute(
                select(MinEAObject).where(
                    MinEAObject.workspace_id == workspace_id,
                    MinEAObject.org_id == org_id,
                    MinEAObject.type == "application",
                    MinEAObject.id.in_(uuid_ids),
                )
            )
            systems_by_id = {str(system.id): system for system in sys_result.scalars().all()}
        for system_id in ordered_system_ids:
            system = systems_by_id.get(system_id)
            if not system:
                continue
            system_props = system.properties or {}
            systems.append(
                {
                    "id": str(system.id),
                    "name": system.name,
                    "category": system_props.get("category"),
                    "vendor": system_props.get("vendor"),
                    "status": system.status,
                    "hosting_model": system_props.get("hosting_model"),
                }
            )

    fitness_counts = {"strong": 0, "adequate": 0, "weak": 0}
    for mapping in mappings:
        fitness = mapping["fitness"]
        if fitness in fitness_counts:
            fitness_counts[fitness] += 1

    gap_count = sum(1 for cap in capabilities if str(cap.id) not in mapped_cap_ids)

    return {
        "id": str(domain.id),
        "name": domain.name,
        "icon": props.get("icon"),
        "color": props.get("color"),
        "owner": domain.owner,
        "description": domain.description,
        "source_template_id": props.get("source_template_id"),
        "capabilities": [
            {
                "id": str(cap.id),
                "name": cap.name,
                "domain_id": str(domain_id),
                "order_index": cap.properties.get("order_index"),
                "maturity": cap.properties.get("maturity"),
                "investment": cap.properties.get("investment"),
                "owner": rollups.get(str(cap.id), {}).get("owner"),
                "object_status": rollups.get(str(cap.id), {}).get("object_status"),
                "system_count": rollups.get(str(cap.id), {}).get("system_count", 0),
                "product_count": rollups.get(str(cap.id), {}).get("product_count", 0),
                "coverage_status": rollups.get(str(cap.id), {}).get("coverage_status", "no_system"),
            }
            for cap in capabilities
        ],
        "systems": systems,
        "mappings": mappings,
        "stats": {
            "capability_count": len(capabilities),
            "mapped_system_count": len(systems),
            "strong_count": fitness_counts["strong"],
            "adequate_count": fitness_counts["adequate"],
            "weak_count": fitness_counts["weak"],
            "gap_count": gap_count,
        },
    }


async def _ensure_mapping_system(
    db: AsyncSession, domain: MinEAObject, system_id: UUID
) -> None:
    props = dict(domain.properties or {})
    pinned = [str(item) for item in props.get("mapping_system_ids", []) if str(item).strip()]
    system_key = str(system_id)
    if system_key not in pinned:
        pinned.append(system_key)
    props["mapping_system_ids"] = pinned
    domain.properties = props


async def add_domain_mapping_system(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    domain_id: UUID,
    system_id: UUID,
    user_id: UUID | None = None,
) -> None:
    domain = await get_domain(db, workspace_id, org_id, domain_id)
    if not domain:
        raise ValueError("Domain not found")

    system_result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == system_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "application",
        )
    )
    system = system_result.scalar_one_or_none()
    if not system:
        raise ValueError("System not found")

    props = domain.properties or {}
    pinned = [str(item) for item in props.get("mapping_system_ids", []) if str(item).strip()]
    if str(system_id) not in pinned:
        from app.services.domain_history import log_system_added_to_mapping

        log_system_added_to_mapping(
            db,
            workspace_id=workspace_id,
            org_id=org_id,
            domain_id=domain_id,
            user_id=user_id,
            system_name=system.name,
            created=False,
        )

    await _ensure_mapping_system(db, domain, system_id)


async def create_domain_mapping_system(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    user_id: UUID | None,
    domain_id: UUID,
    name: str,
    category: str | None = None,
    vendor: str | None = None,
    hosting_model: str | None = None,
) -> MinEAObject:
    domain = await get_domain(db, workspace_id, org_id, domain_id)
    if not domain:
        raise ValueError("Domain not found")

    trimmed = name.strip()
    if not trimmed:
        raise ValueError("System name is required")

    system = MinEAObject(
        workspace_id=workspace_id,
        org_id=org_id,
        type="application",
        name=trimmed,
        status="active",
        tags=[],
        properties={
            **({"category": category} if category else {}),
            **({"vendor": vendor} if vendor else {}),
            **({"hosting_model": hosting_model} if hosting_model else {}),
        },
        created_by=user_id,
    )
    db.add(system)
    await db.flush()
    await _ensure_mapping_system(db, domain, system.id)
    from app.services.domain_history import log_system_added_to_mapping

    log_system_added_to_mapping(
        db,
        workspace_id=workspace_id,
        org_id=org_id,
        domain_id=domain_id,
        user_id=user_id,
        system_name=system.name,
        created=True,
    )
    return system


async def upsert_domain_mapping(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    user_id: UUID | None,
    domain_id: UUID,
    capability_id: UUID,
    system_id: UUID,
    fitness: str,
) -> None:
    if fitness not in VALID_FITNESS:
        raise ValueError("Invalid fitness value")

    domain = await get_domain(db, workspace_id, org_id, domain_id)
    if not domain:
        raise ValueError("Domain not found")

    capability_result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == capability_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "capability",
            MinEAObject.properties["domain_id"].astext == str(domain_id),
        )
    )
    capability = capability_result.scalar_one_or_none()
    if not capability:
        raise ValueError("Capability not found in this domain")

    system_result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == system_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "application",
        )
    )
    system = system_result.scalar_one_or_none()
    if not system:
        raise ValueError("System not found")

    rel_result = await db.execute(
        select(Relationship).where(
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
            Relationship.type == "supported_by",
            Relationship.from_object_id == capability_id,
            Relationship.to_object_id == system_id,
        )
    )
    existing = rel_result.scalar_one_or_none()
    from app.services.domain_history import log_mapping_fitness

    if fitness == "none":
        if existing:
            old_fitness = (existing.attributes or {}).get("fitness")
            await db.delete(existing)
            log_mapping_fitness(
                db,
                workspace_id=workspace_id,
                org_id=org_id,
                domain_id=domain_id,
                user_id=user_id,
                capability_name=capability.name,
                system_name=system.name,
                fitness="none",
                old_fitness=old_fitness if isinstance(old_fitness, str) else None,
                cleared=True,
            )
        return

    await _ensure_mapping_system(db, domain, system_id)

    if existing:
        old_fitness = (existing.attributes or {}).get("fitness")
        if old_fitness != fitness:
            existing.attributes = {**(existing.attributes or {}), "fitness": fitness}
            log_mapping_fitness(
                db,
                workspace_id=workspace_id,
                org_id=org_id,
                domain_id=domain_id,
                user_id=user_id,
                capability_name=capability.name,
                system_name=system.name,
                fitness=fitness,
                old_fitness=old_fitness if isinstance(old_fitness, str) else None,
            )
        return

    rel = Relationship(
        workspace_id=workspace_id,
        org_id=org_id,
        type="supported_by",
        from_object_id=capability_id,
        from_type="capability",
        to_object_id=system_id,
        to_type="application",
        attributes={"fitness": fitness},
        created_by=user_id,
    )
    db.add(rel)
    log_mapping_fitness(
        db,
        workspace_id=workspace_id,
        org_id=org_id,
        domain_id=domain_id,
        user_id=user_id,
        capability_name=capability.name,
        system_name=system.name,
        fitness=fitness,
    )


async def load_domain_products(
    db: AsyncSession, workspace_id: UUID, org_id: UUID, domain_id: UUID
) -> list[dict]:
    """Products linked via product_capabilities to this domain's L2 capabilities (incl. name aliases).

    Links on an L3 activity count for its parent capability; activities are never listed.
    """
    from app.services.product_stats import enrich_product

    domain = await get_domain(db, workspace_id, org_id, domain_id)
    if not domain:
        return []

    # Capabilities only. A product linked to an activity counts for the activity's parent.
    capabilities, activities = await load_domain_scope(db, workspace_id, org_id, domain_id)
    if not capabilities:
        return []

    canonical_by_id = {str(c.id): c for c in capabilities}
    canonical_ids, canonical_by_name = rollup_targets(capabilities, activities)
    own_ids = [UUID(i) for i in canonical_ids]

    match_ids: set[UUID] = set(own_ids)
    id_to_canonical: dict[UUID, str] = {UUID(i): canon for i, canon in canonical_ids.items()}

    alias_result = await db.execute(
        select(MinEAObject.id, MinEAObject.name).where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "capability",
            func.lower(MinEAObject.name).in_(list(canonical_by_name.keys())),
            MinEAObject.id.notin_(own_ids),
        )
    )
    for cap_id, cap_name in alias_result.all():
        match_ids.add(cap_id)
        canon = canonical_by_name.get(cap_name.strip().lower())
        if canon:
            id_to_canonical[cap_id] = canon

    pc_products = await db.execute(
        select(Product)
        .join(ProductCapability, ProductCapability.product_id == Product.id)
        .where(
            Product.workspace_id == workspace_id,
            Product.org_id == org_id,
            ProductCapability.capability_id.in_(list(match_ids)),
        )
        .distinct()
    )
    products = list(pc_products.scalars().unique().all())
    if not products:
        return []

    product_ids = [p.id for p in products]
    links_result = await db.execute(
        select(ProductCapability).where(
            ProductCapability.product_id.in_(product_ids),
            ProductCapability.capability_id.in_(list(match_ids)),
        )
    )
    links_by_product: dict[UUID, set[str]] = defaultdict(set)
    for link in links_result.scalars().all():
        canon_id = id_to_canonical.get(link.capability_id)
        if canon_id:
            links_by_product[link.product_id].add(canon_id)

    items: list[dict] = []
    for product in sorted(products, key=lambda p: p.name.lower()):
        linked_ids = sorted(links_by_product.get(product.id, set()))
        linked_capabilities = [
            {
                "id": cid,
                "name": canonical_by_id[cid].name if cid in canonical_by_id else cid,
            }
            for cid in linked_ids
        ]
        stats = await enrich_product(db, product)
        items.append(
            {
                "id": str(product.id),
                "name": product.name,
                "lifecycle": product.lifecycle,
                "owner": product.owner,
                "product_line": product.product_line,
                "system_count": stats["system_count"],
                "linked_capabilities": linked_capabilities,
            }
        )
    return items


async def clear_tech_debt_affects(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    deleted_ids: list[UUID],
) -> int:
    """Unlink tech debt items that pointed at deleted capabilities/activities.

    A tech debt item logged directly on a capability keeps ``properties.affects.object_id``.
    When that capability or activity is deleted the item stays, but the dangling link is
    cleared. The tech debt item itself is never deleted. Returns how many items were cleared.
    """
    if not deleted_ids:
        return 0
    gone = {str(i) for i in deleted_ids}
    rows = (
        await db.execute(
            select(MinEAObject).where(
                MinEAObject.workspace_id == workspace_id,
                MinEAObject.org_id == org_id,
                MinEAObject.type == "tech_debt",
            )
        )
    ).scalars().all()
    cleared = 0
    for debt in rows:
        affects = (debt.properties or {}).get("affects")
        if not isinstance(affects, dict):
            continue
        target = str(affects.get("object_id") or "").strip().lower()
        if target and target in gone:
            _set_props(debt, {"affects": None})
            cleared += 1
    return cleared
