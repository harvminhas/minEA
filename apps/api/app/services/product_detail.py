"""Rich Layer-1 detail for the product drawer."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.objects import MinEAObject
from app.models.relationships import Relationship
from app.models.views_graph import Product
from app.services.portfolio_signals import (
    _debt_attached_to_product,
    _debt_attached_to_scope,
    _debt_scope_ids,
    _is_open_debt,
    _normalize_object_id,
)
from app.services.product_integration import integration_detail_for_product

DEBT_TYPE_LABEL = {
    "eol_software": "EOL software",
    "security_vulnerability": "Security vulnerability",
    "performance_scaling": "Performance / scaling",
    "missing_tests": "Missing tests",
    "outdated_dependency": "Outdated dependency",
    "compliance_gap": "Compliance gap",
    "documentation": "Documentation",
    "architecture_drift": "Architecture drift",
    "vendor_contract": "Vendor / contract",
    "other": "Other",
}

ROADMAP_KIND_LABEL = {
    "feature": "Feature",
    "epic": "Epic",
    "initiative": "Initiative",
    "migration": "Migration",
    "sunset": "Sunset",
    "discovery": "Discovery",
}

EFFORT_SPEND_RATES = {"s": 50_000, "m": 200_000, "l": 500_000, "xl": 1_000_000}
EFFORT_DISPLAY = {"s": "S · <2 wk", "m": "M · 2–8 wk", "l": "L · 2–6 mo", "xl": "XL · 6+ mo"}

ROADMAP_STATUS_LABEL = {
    "discovery": "Discovery",
    "planned": "Planned",
    "in_progress": "In flight",
    "blocked": "Blocked",
    "delivered": "Delivered",
    "deferred": "Deferred",
    "cancelled": "Cancelled",
}

SEVERITY_RANK = {"critical": 0, "high": 1, "medium": 2, "low": 3}

DebtRow = tuple[uuid.UUID, str, dict, datetime]


def _debt_type_label(props: dict) -> str:
    debt_type = props.get("debt_type") or "other"
    if debt_type == "other" and props.get("debt_type_other"):
        return str(props["debt_type_other"]).strip()
    return DEBT_TYPE_LABEL.get(debt_type, debt_type.replace("_", " ").title())


def _age_days(created_at: datetime) -> int:
    now = datetime.now(timezone.utc)
    created = created_at if created_at.tzinfo else created_at.replace(tzinfo=timezone.utc)
    return max(0, (now - created).days)


def compute_health_dimensions(
    *,
    lifecycle: str,
    owner: str | None,
    open_debt: int,
    critical_debt: int,
    maturity_indicator: str | None,
    system_count: int,
) -> dict[str, str]:
    ownership = "critical" if not (owner or "").strip() else "healthy"

    if critical_debt > 0:
        debt = "critical"
    elif open_debt > 0:
        debt = "warning"
    else:
        debt = "healthy"

    if lifecycle in ("retiring", "retired"):
        lifecycle_status = "critical"
    elif lifecycle in ("planned", "beta"):
        lifecycle_status = "warning"
    else:
        lifecycle_status = "healthy"

    if system_count == 0:
        ops = "warning"
    elif maturity_indicator == "manual":
        ops = "warning"
    elif maturity_indicator in ("partial", "outsourced"):
        ops = "warning"
    else:
        ops = "healthy"

    return {"ops": ops, "debt": debt, "lifecycle": lifecycle_status, "ownership": ownership}


def _debt_item_from_row(row: DebtRow) -> dict | None:
    debt_id, name, props, created_at = row
    if not _is_open_debt(props):
        return None
    affects = props.get("affects") or {}
    severity = props.get("severity") or "medium"
    return {
        "id": str(debt_id),
        "name": name,
        "severity": severity,
        "debt_type": props.get("debt_type"),
        "debt_type_label": _debt_type_label(props),
        "age_days": _age_days(created_at),
        "affects_name": affects.get("object_name") or "Unknown",
        "affects_kind": affects.get("object_kind") or "application",
        "identified_by": props.get("identified_by"),
        "debt_status": props.get("debt_status") or "open",
        "_rank": SEVERITY_RANK.get(severity, 9),
        "_affect_oid": _normalize_object_id(affects.get("object_id")),
    }


async def _object_owner_map(
    db: AsyncSession, object_ids: set[uuid.UUID], workspace_id: uuid.UUID
) -> dict[str, str | None]:
    if not object_ids:
        return {}
    result = await db.execute(
        select(MinEAObject.id, MinEAObject.owner).where(
            MinEAObject.id.in_(object_ids),
            MinEAObject.workspace_id == workspace_id,
        )
    )
    return {str(row[0]): row[1] for row in result.all()}


async def _debt_remediation_map(
    db: AsyncSession,
    debt_ids: set[uuid.UUID],
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
) -> dict[str, dict]:
    if not debt_ids:
        return {}

    mapping: dict[str, dict] = {}

    rel_result = await db.execute(
        select(
            Relationship.to_object_id,
            MinEAObject.id,
            MinEAObject.name,
        )
        .join(MinEAObject, MinEAObject.id == Relationship.from_object_id)
        .where(
            Relationship.type == "resolves",
            Relationship.from_type == "roadmap_item",
            Relationship.to_type == "tech_debt",
            Relationship.to_object_id.in_(debt_ids),
            Relationship.workspace_id == workspace_id,
            Relationship.org_id == org_id,
        )
    )
    for debt_id, roadmap_id, roadmap_name in rel_result.all():
        mapping[str(debt_id)] = {"roadmap_id": str(roadmap_id), "roadmap_title": roadmap_name}

    roadmap_result = await db.execute(
        select(MinEAObject.id, MinEAObject.name, MinEAObject.properties).where(
            MinEAObject.type == "roadmap_item",
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
        )
    )
    for roadmap_id, roadmap_name, props in roadmap_result.all():
        for ref in (props or {}).get("resolves_debt") or []:
            debt_id = ref.get("debt_id")
            if debt_id and debt_id not in mapping:
                mapping[debt_id] = {"roadmap_id": str(roadmap_id), "roadmap_title": roadmap_name}

    return mapping


async def _tech_debt_items_for_product(
    db: AsyncSession,
    product_id: uuid.UUID,
    product_owner: str | None,
    scope_ids: set[uuid.UUID],
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
) -> list[dict]:
    scope_strs = {_normalize_object_id(sid) for sid in scope_ids}
    scope_strs.discard(None)
    seen: set[uuid.UUID] = set()
    ranked_items: list[tuple[int, dict]] = []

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

    def collect_row(row: DebtRow) -> None:
        debt_id = row[0]
        if debt_id in seen:
            return
        item = _debt_item_from_row(row)
        if not item:
            return
        seen.add(debt_id)
        ranked_items.append((item.pop("_rank"), item))

    if scope_ids:
        rel_result = await db.execute(
            debt_cols.join(Relationship, Relationship.from_object_id == MinEAObject.id).where(
                Relationship.type == "affects",
                Relationship.from_type == "tech_debt",
                Relationship.to_object_id.in_(scope_ids),
            )
        )
        for row in rel_result.all():
            collect_row(row)

    all_debt = await db.execute(debt_cols)
    for row in all_debt.all():
        debt_id, _, props, _ = row
        if debt_id in seen:
            continue
        if not _debt_attached_to_product(props, product_id) and not _debt_attached_to_scope(
            props, scope_strs
        ):
            continue
        collect_row(row)

    ranked_items.sort(key=lambda x: x[0])
    items = [item for _, item in ranked_items]
    debt_ids = {uuid.UUID(item["id"]) for item in items}
    remediation = await _debt_remediation_map(db, debt_ids, workspace_id, org_id)

    affect_uuid_set: set[uuid.UUID] = set()
    affect_oid_by_debt: dict[str, str | None] = {}
    for item in items:
        oid = item.pop("_affect_oid", None)
        affect_oid_by_debt[item["id"]] = oid
        if oid:
            try:
                affect_uuid_set.add(uuid.UUID(oid))
            except ValueError:
                pass

    owners = await _object_owner_map(db, affect_uuid_set, workspace_id)

    result_items: list[dict] = []
    for item in items:
        debt_id = item["id"]
        affect_oid = affect_oid_by_debt.get(debt_id)
        owner = owners.get(affect_oid or "", None) or item.get("identified_by") or product_owner
        rem = remediation.get(debt_id)
        result_items.append({**item, "owner": owner, "remediation": rem})
    return result_items


def _format_spend_label(props: dict) -> str:
    cost = props.get("cost")
    if cost is not None and float(cost) > 0:
        amount = float(cost)
        if amount >= 1_000_000:
            return f"${amount / 1_000_000:.1f}M"
        if amount >= 1_000:
            return f"${round(amount / 1_000)}k"
        return f"${int(amount)}"
    effort = props.get("effort_estimate") or ""
    rate = EFFORT_SPEND_RATES.get(effort)
    if rate:
        if rate >= 1_000_000:
            return f"${rate / 1_000_000:.1f}M est"
        if rate >= 1_000:
            return f"${round(rate / 1_000)}k est"
        return f"${rate} est"
    return "—"


def _effort_label(props: dict) -> str:
    effort = props.get("effort_estimate") or ""
    return EFFORT_DISPLAY.get(effort, "—")


_MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _segment_date_label(iso: str) -> str:
    # "2026-03-15" -> "Mar 15, 2026"
    try:
        y, m, d = iso.split("-")
        return f"{_MONTH_SHORT[int(m) - 1]} {int(d)}, {y}"
    except (ValueError, IndexError):
        return iso


def _flatten_segments(props: dict) -> list[dict]:
    """All segments across tracks sorted by start date.

    Falls back to converting legacy milestones (point-in-time, quarter-keyed)
    into segment-shaped dicts so card strips keep working pre-migration.
    """
    tracks = props.get("tracks")
    if tracks is not None:
        segments = [s for t in tracks for s in (t.get("segments") or [])]
        return sorted(segments, key=lambda s: s.get("start_date") or "")

    milestones = props.get("milestones") or []
    ordered = sorted(milestones, key=lambda m: m.get("target_resolution") or "")
    converted = []
    for m in ordered:
        target = m.get("target_resolution") or ""
        label = target
        if "_q" in target:
            parts = target.split("_q")
            if len(parts) == 2:
                label = f"Q{parts[1]} {parts[0]}"
        converted.append(
            {
                "label": m.get("title", ""),
                "status": m.get("status", "not_started"),
                "_target_label": label,
            }
        )
    return converted


def _milestone_strip(segments: list[dict]) -> list[dict]:
    return [{"status": s.get("status") or "not_started"} for s in segments]


def _roadmap_timeline_label(props: dict) -> str:
    mode = props.get("timeline_mode")
    if mode == "relative" or (props.get("timeline_duration") and props.get("timeline_unit")):
        n = props.get("timeline_duration") or 12
        unit = props.get("timeline_unit") or "weeks"
        return f"{n} {unit}"
    start = props.get("timeline_start_date") or ""
    end = props.get("timeline_end_date") or ""
    if start and end:
        return f"{_segment_date_label(start)} – {_segment_date_label(end)}"
    target = props.get("target_resolution") or ""
    if target and "_q" in target:
        y, q = target.split("_q", 1)
        return f"Q{q} {y}"
    if target and target != "no_target":
        return target
    return "—"


def _next_milestone(segments: list[dict]) -> dict | None:
    for s in segments:
        if s.get("status") != "done":
            label = s.get("_target_label") or _segment_date_label(s.get("end_date") or "")
            return {"title": s.get("label", ""), "target_label": label}
    return None


async def _roadmap_items_for_product(
    db: AsyncSession,
    product_id: uuid.UUID,
    workspace_id: uuid.UUID,
    org_id: uuid.UUID,
) -> list[dict]:
    from app.models.tenancy import User

    pid = str(product_id)
    result = await db.execute(
        select(
            MinEAObject.id,
            MinEAObject.name,
            MinEAObject.owner,
            MinEAObject.properties,
            MinEAObject.updated_at,
            MinEAObject.updated_by,
        ).where(
            MinEAObject.type == "roadmap_item",
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
        )
    )

    rows = result.all()
    updater_ids = {row[5] for row in rows if row[5] is not None}
    updater_names: dict[uuid.UUID, str | None] = {}
    if updater_ids:
        users = await db.execute(select(User.id, User.full_name, User.email).where(User.id.in_(updater_ids)))
        for uid, full_name, email in users.all():
            updater_names[uid] = (full_name.split()[0] if full_name else None) or email.split("@")[0]

    items: list[dict] = []
    for obj_id, name, owner, props, updated_at, updated_by in rows:
        props = props or {}
        product_ref = props.get("product") or {}
        if product_ref.get("product_id") != pid:
            continue
        segments = _flatten_segments(props)
        done = sum(1 for s in segments if s.get("status") == "done")
        target_label = _roadmap_timeline_label(props)

        resolves_debt = props.get("resolves_debt") or []
        items.append(
            {
                "id": str(obj_id),
                "name": name,
                "kind": props.get("roadmap_kind"),
                "kind_label": ROADMAP_KIND_LABEL.get(props.get("roadmap_kind") or "", "Item"),
                "status": props.get("roadmap_status") or "discovery",
                "status_label": ROADMAP_STATUS_LABEL.get(
                    props.get("roadmap_status") or "discovery", "Discovery"
                ),
                "target_label": target_label,
                "owner": owner,
                "product_name": product_ref.get("product_name"),
                "spend_label": _format_spend_label(props),
                "effort_label": _effort_label(props),
                "resolves_debt_count": len(resolves_debt),
                "milestone_strip": _milestone_strip(segments),
                "milestones_done": done,
                "milestones_total": len(segments),
                "next_milestone": _next_milestone(segments),
                "updated_at": updated_at,
                "updated_by_name": updater_names.get(updated_by) if updated_by else None,
            }
        )

    priority = {"in_progress": 0, "planned": 1, "discovery": 2, "deferred": 3, "delivered": 4, "cancelled": 5}
    items.sort(key=lambda i: priority.get(i["status"], 9))
    return items


async def enrich_product_detail(
    db: AsyncSession,
    product: Product,
    *,
    open_debt: int,
    critical_debt: int,
    maturity_indicator: str | None,
    system_count: int,
) -> dict:
    # Snapshot ORM columns before any await — expired instances trigger async lazy-load errors.
    pid = product.id
    ws_id = product.workspace_id
    org_id = product.org_id
    lifecycle = product.lifecycle
    owner = product.owner

    scope_ids = await _debt_scope_ids(db, pid, ws_id, org_id)
    integration = await integration_detail_for_product(db, pid, ws_id, org_id)

    return {
        "health_dimensions": compute_health_dimensions(
            lifecycle=lifecycle,
            owner=owner,
            open_debt=open_debt,
            critical_debt=critical_debt,
            maturity_indicator=maturity_indicator,
            system_count=system_count,
        ),
        "tech_debt_items": await _tech_debt_items_for_product(
            db, pid, owner, scope_ids, ws_id, org_id
        ),
        "roadmap_items": await _roadmap_items_for_product(db, pid, ws_id, org_id),
        **integration,
    }
