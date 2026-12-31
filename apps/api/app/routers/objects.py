from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.schemas.assessment import NF_APP_TYPES, apply_nonfunctional_assessment
from app.models.objects import ChangeLog, MinEAObject
from app.models.relationships import Relationship
from app.models.tenancy import User
from app.schemas.objects import (
    LinkSystemProductRequest,
    ObjectCreate,
    ObjectHistoryEntry,
    ObjectHistoryResponse,
    ObjectListResponse,
    ObjectRead,
    ObjectTechDebtSummary,
    TechDebtMoveRequest,
    ObjectUpdate,
    SystemProductLinksResponse,
    TypeSwitchRequest,
    TypeSwitchResult,
)
from app.services.ai_features import apply_ai_features
from app.services.authorization import counted_types, object_room, require_object_room
from app.services.plan_features import is_system_architecture_properties, require_reference_architecture_room
from app.services.capability_validation import validate_object_write
from app.services.cost_lines import apply_cost_lines
from app.services.infra_fields import validate_infra_patch
from app.services.object_history import describe_object_history
from app.schemas.relationships import RelationshipRead
from app.services.type_switch import SwitchLink, apply_type_switch, plan_type_switch
from app.services.object_tech_debt import MoveTechDebtError, move_tech_debt, tech_debt_summary_for_object
from app.services.owner_fields import apply_ownership_write_resolved, ownership_from_body, ownership_read_payload
from app.services.system_products import (
    link_system_to_product,
    products_for_system,
    unlink_system_from_product,
)
from app.services.object_stats import (
    DATA_TYPES,
    SYSTEM_TYPES,
    UPDATED_BY_ONLY_TYPES,
    enrich_data_objects,
    enrich_single_data,
    enrich_single_system,
    enrich_single_updated_by,
    enrich_open_tech_debt_counts,
    enrich_tech_debt_view_items,
    enrich_system_objects,
    enrich_updated_by_objects,
    new_system_stats,
    updater_names,
)
from app.services import add_batch_idempotency as batch_idempotency
from app.services.add_batch import AddBatchRequest, AddBatchResult, AddUndoRequest, apply_add_batch, undo_add_batch
from app.services.snapshot_hooks import notify_workspace_data_changed
from app.services.tenancy import TenancyContext, get_workspace_context

router = APIRouter(
    prefix="/orgs/{org_slug}/workspaces/{workspace_slug}/objects",
    tags=["objects"],
)




def _create_properties(object_type: str, properties: dict) -> dict:
    merged = apply_ai_features(object_type, apply_cost_lines(object_type, properties))
    return _apply_assessment_properties(object_type, merged)


CAPABILITY_GAP_LIMIT = 50
CAPABILITY_GAP_TEXT_LIMIT = 500
CAPABILITY_NOTES_LIMIT = 4000


def _apply_capability_notes(object_type: str, properties: dict, patch: dict) -> None:
    """Capability Gaps & pain points (assessment_gaps) and Notes & context (notes).

    assessment_gaps: a list of {id, text, added_at?, added_by?} (plain strings are accepted);
    blank entries are dropped. notes: a string; blank removes it.
    """
    if "assessment_gaps" not in patch and "notes" not in patch:
        return
    if object_type != "capability":
        raise ValueError("assessment_gaps and notes are only valid on capabilities.")
    if "assessment_gaps" in patch and "assessment_gaps" in properties:
        raw = properties.get("assessment_gaps")
        if not isinstance(raw, list):
            raise ValueError("assessment_gaps must be a list.")
        gaps: list[dict] = []
        for entry in raw:
            if isinstance(entry, str):
                entry = {"text": entry}
            if not isinstance(entry, dict):
                raise ValueError("Each gap must be text or an object with text.")
            text = str(entry.get("text") or "").strip()
            if not text:
                continue
            if len(text) > CAPABILITY_GAP_TEXT_LIMIT:
                raise ValueError(f"A gap can be at most {CAPABILITY_GAP_TEXT_LIMIT} characters.")
            gap = {"id": str(entry.get("id") or uuid4()), "text": text}
            for key in ("added_at", "added_by"):
                if entry.get(key):
                    gap[key] = str(entry[key])[:120]
            gaps.append(gap)
        if len(gaps) > CAPABILITY_GAP_LIMIT:
            raise ValueError(f"A capability can have at most {CAPABILITY_GAP_LIMIT} gaps.")
        if gaps:
            properties["assessment_gaps"] = gaps
        else:
            properties.pop("assessment_gaps", None)
    if "notes" in patch and "notes" in properties:
        notes = properties.get("notes")
        if not isinstance(notes, str):
            raise ValueError("notes must be text.")
        notes = notes.strip()
        if len(notes) > CAPABILITY_NOTES_LIMIT:
            raise ValueError(f"Notes can be at most {CAPABILITY_NOTES_LIMIT} characters.")
        if notes:
            properties["notes"] = notes
        else:
            properties.pop("notes", None)


def _apply_assessment_properties(object_type: str, properties: dict) -> dict:
    if "nonfunctional_assessment" not in properties:
        return properties
    if object_type not in NF_APP_TYPES:
        raise ValueError("nonfunctional_assessment is only valid on applications.")
    return apply_nonfunctional_assessment(properties)


def _first_name(user: User | None) -> str | None:
    if user is None:
        return None
    if user.full_name:
        return user.full_name.split()[0]
    return user.email.split("@")[0]


async def _to_read(db: AsyncSession, obj: MinEAObject) -> ObjectRead:
    base = ObjectRead.model_validate(obj).model_copy(update=ownership_read_payload(obj))
    if obj.type in SYSTEM_TYPES:
        extra = await enrich_single_system(db, obj)
        return base.model_copy(update=extra)
    if obj.type in DATA_TYPES:
        extra = await enrich_single_data(db, obj)
        return base.model_copy(update=extra)
    if obj.type in UPDATED_BY_ONLY_TYPES:
        extra = await enrich_single_updated_by(db, obj)
        return base.model_copy(update=extra)
    return base


async def _to_reads(
    db: AsyncSession,
    objs: list[MinEAObject],
    *,
    fresh_ids: set[UUID],
    linked_ids: set[UUID],
) -> list[ObjectRead]:
    """_to_read for many objects in a constant number of queries (the add batch). Records created in
    this request with no links in it skip the relationship counts (all 0)."""
    names = await updater_names(db, objs)
    counted = [o for o in objs if o.type in SYSTEM_TYPES and (o.id not in fresh_ids or o.id in linked_ids)]
    system_stats = await enrich_system_objects(db, counted, user_map=names) if counted else {}
    data_objs = [o for o in objs if o.type in DATA_TYPES]
    data_stats = await enrich_data_objects(db, data_objs) if data_objs else {}
    reads: list[ObjectRead] = []
    for obj in objs:
        base = ObjectRead.model_validate(obj).model_copy(update=ownership_read_payload(obj))
        if obj.type in SYSTEM_TYPES:
            extra = system_stats.get(obj.id) or new_system_stats(obj, names)
        elif obj.type in DATA_TYPES:
            extra = data_stats.get(obj.id, {})
        elif obj.type in UPDATED_BY_ONLY_TYPES:
            extra = {"updated_by_name": names.get(obj.updated_by) if obj.updated_by else None}
        else:
            extra = {}
        reads.append(base.model_copy(update=extra) if extra else base)
    return reads


@router.get("", response_model=ObjectListResponse)
async def list_objects(
    type: str | None = Query(None),
    status: str | None = Query(None),
    owner: str | None = Query(None),
    search: str | None = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> ObjectListResponse:
    await ctx.require_read(db)
    assert ctx.workspace

    q = select(MinEAObject).where(
        MinEAObject.workspace_id == ctx.workspace.id,
        MinEAObject.org_id == ctx.org_id,
    )
    if type:
        q = q.where(MinEAObject.type == type)
    if status:
        q = q.where(MinEAObject.status == status)
    if owner:
        q = q.where(MinEAObject.owner == owner)
    if search:
        q = q.where(MinEAObject.name.ilike(f"%{search}%"))

    total_result = await db.execute(select(func.count()).select_from(q.subquery()))
    total = total_result.scalar_one()

    order_col = MinEAObject.created_at if type == "tech_debt" else MinEAObject.updated_at
    q = q.order_by(order_col.desc()).offset((page - 1) * page_size).limit(page_size)
    result = await db.execute(q)
    items = list(result.scalars().all())

    system_stats = await enrich_system_objects(db, items)
    updated_by_stats = await enrich_updated_by_objects(db, items)
    data_stats = await enrich_data_objects(db, items)
    debt_stats = await enrich_open_tech_debt_counts(db, items)
    tech_debt_view_stats = (
        await enrich_tech_debt_view_items(db, items) if type == "tech_debt" else {}
    )
    stats_map: dict[UUID, dict[str, Any]] = {}
    for partial in (
        system_stats,
        updated_by_stats,
        data_stats,
        debt_stats,
        tech_debt_view_stats,
    ):
        for obj_id, fields in partial.items():
            stats_map.setdefault(obj_id, {}).update(fields)
    reads: list[ObjectRead] = []
    for obj in items:
        base = ObjectRead.model_validate(obj).model_copy(update=ownership_read_payload(obj))
        extra = stats_map.get(obj.id)
        reads.append(base.model_copy(update=extra) if extra else base)

    return ObjectListResponse(items=reads, total=total, page=page, page_size=page_size)


async def _existing_external_party(
    db: AsyncSession, workspace_id: UUID, name: str
) -> MinEAObject | None:
    cleaned = name.strip()
    if not cleaned:
        return None
    result = await db.execute(
        select(MinEAObject)
        .where(
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.type == "external_party",
            func.lower(MinEAObject.name) == cleaned.lower(),
        )
        .order_by(MinEAObject.created_at, MinEAObject.id)
    )
    return result.scalars().first()


@router.post("", response_model=ObjectRead, status_code=status.HTTP_201_CREATED)
async def create_object(
    body: ObjectCreate,
    response: Response,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> MinEAObject:
    await ctx.require_permission(db, "object.create")
    assert ctx.workspace
    if body.type == "external_party":
        existing = await _existing_external_party(db, ctx.workspace.id, body.name)
        if existing is not None:
            response.status_code = status.HTTP_200_OK
            return await _to_read(db, existing)
    # Only apps and AI agents count towards the plan's limit; other types are unlimited.
    await require_object_room(db, ctx.org_id, ctx.workspace.id, adding=counted_types([body.type]))
    if body.type == "reference_architecture" and not is_system_architecture_properties(body.properties):
        # Free includes 1 reference architecture family (paid packs unlimited); versioning an existing family is allowed.
        raw_fam = (body.properties or {}).get("blueprint_family_id") if isinstance(body.properties, dict) else None
        fam_id = raw_fam.strip() if isinstance(raw_fam, str) and raw_fam.strip() else None
        await require_reference_architecture_room(db, ctx.org.plan, ctx.org_id, adding=1, family_id=fam_id)
    assert ctx.workspace

    await validate_object_write(db, ctx.workspace.id, ctx.org_id, body, object_type=body.type)
    try:
        validate_infra_patch(body.type, body.properties or {})
        properties = _create_properties(body.type, dict(body.properties or {}))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    obj = MinEAObject(
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        type=body.type,
        name=body.name,
        description=body.description,
        owner=None,
        status=body.status,
        tags=body.tags,
        external_id=body.external_id,
        source=body.source,
        properties=properties,
        created_by=ctx.user_id,
        updated_by=ctx.user_id,
    )
    db.add(obj)
    await db.flush()
    await apply_ownership_write_resolved(
        db,
        obj,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        **ownership_from_body(body),
    )

    db.add(ChangeLog(
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        object_id=obj.id,
        object_type=obj.type,
        action="created",
        diff={"action_type": "created_object", "name": obj.name, "type": obj.type},
        performed_by=ctx.user_id,
    ))

    if obj.type == "capability":
        from app.services.domain_history import capability_domain_id, log_capability_added

        domain_id = capability_domain_id(obj)
        if domain_id:
            log_capability_added(
                db,
                workspace_id=ctx.workspace.id,
                org_id=ctx.org_id,
                domain_id=domain_id,
                user_id=ctx.user_id,
                capability_name=obj.name,
                capability_id=obj.id,
            )

    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    await db.commit()
    await db.refresh(obj)
    return await _to_read(db, obj)


@router.post("/batch", response_model=AddBatchResult)
async def add_batch(
    body: AddBatchRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
    idempotency_key: str | None = Header(None, alias=batch_idempotency.HEADER),
) -> AddBatchResult:
    """Create, fill, and link in one transaction. Undo deletes only what this call created.
    A repeat with the same Idempotency-Key (and body) returns the first call's result."""
    await ctx.require_permission(db, "object.create")
    assert ctx.workspace
    claimed = await batch_idempotency.claim(
        db,
        key=batch_idempotency.checked_key(idempotency_key),
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        request_hash=batch_idempotency.fingerprint(body),
    )
    if claimed.replay is not None:
        return AddBatchResult.model_validate(claimed.replay)
    # Count only the apps/AI agents in the payload: a card that also creates a tenant, server or
    # location costs 1, and a list of servers costs nothing.
    await require_object_room(db, ctx.org_id, ctx.workspace.id, adding=counted_types(item.type for item in body.creates))
    await require_reference_architecture_room(
        db,
        ctx.org.plan,
        ctx.org_id,
        adding=sum(
            1
            for item in body.creates
            if item.type == "reference_architecture" and not is_system_architecture_properties(item.properties)
        ),
    )
    result = await apply_add_batch(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        body=body,
        read_many=_to_reads,
    )
    await batch_idempotency.store(db, claimed, workspace_id=ctx.workspace.id, result=result)
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    return result


@router.post("/batch/undo", status_code=status.HTTP_204_NO_CONTENT)
async def undo_batch(
    body: AddUndoRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    await ctx.require_permission(db, "object.delete")
    assert ctx.workspace
    await undo_add_batch(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        user_id=ctx.user_id,
        body=body,
    )
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)


@router.get("/limit")
async def object_limit(
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Items in this workspace and the org's real cap (org_limits overrides included), so the Add
    cards can say "N left on Free" and stop a batch the server would refuse."""
    await ctx.require_read(db)
    assert ctx.workspace
    return await object_room(db, ctx.org_id, ctx.workspace.id)


@router.get("/{object_id}", response_model=ObjectRead)
async def get_object(
    object_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> MinEAObject:
    await ctx.require_read(db)
    assert ctx.workspace

    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == object_id,
            MinEAObject.workspace_id == ctx.workspace.id,
            MinEAObject.org_id == ctx.org_id,
        )
    )
    obj = result.scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Object not found")
    return await _to_read(db, obj)


@router.put("/{object_id}", response_model=ObjectRead)
async def update_object(
    object_id: UUID,
    body: ObjectUpdate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> MinEAObject:
    await ctx.require_permission(db, "object.edit")
    assert ctx.workspace

    # Lock the row so a second save waits and merges into the committed
    # properties, instead of both writes starting from the same old JSON.
    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == object_id,
            MinEAObject.workspace_id == ctx.workspace.id,
            MinEAObject.org_id == ctx.org_id,
        ).with_for_update()
    )
    obj = result.scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Object not found")

    await validate_object_write(
        db,
        ctx.workspace.id,
        ctx.org_id,
        body,
        object_type=obj.type,
        existing_id=obj.id,
        existing_properties=obj.properties or {},
        existing_name=obj.name,
    )

    OWNERSHIP_FIELDS = {
        "owner",
        "owner_team_id",
        "owner_team_name",
        "point_of_contact_id",
        "point_of_contact_name",
    }
    updates = body.model_dump(exclude_none=True)
    ownership_updates = {k: updates.pop(k) for k in list(updates) if k in OWNERSHIP_FIELDS}
    if ownership_updates:
        await apply_ownership_write_resolved(
            db,
            obj,
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            user_id=ctx.user_id,
            **ownership_updates,
        )

    field_changes: dict[str, Any] = {}
    for field, value in updates.items():
        if field == "properties":
            try:
                validate_infra_patch(obj.type, value)
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
            merged = {**(obj.properties or {}), **value}
            for key, val in value.items():
                if val is None:
                    merged.pop(key, None)
            merged = apply_cost_lines(obj.type, merged)
            merged = apply_ai_features(obj.type, merged, strict="ai_features" in value)
            try:
                _apply_assessment_properties(obj.type, merged)
                _apply_capability_notes(obj.type, merged, value)
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
            if (
                obj.type == "reference_architecture"
                and is_system_architecture_properties(obj.properties)
                and not is_system_architecture_properties(merged)
            ):
                # Guard against converting an exempt system layout into a normal reference architecture
                # to bypass the Free plan's reference architecture cap.
                raw_fam = merged.get("blueprint_family_id") if isinstance(merged, dict) else None
                fam_id = raw_fam.strip() if isinstance(raw_fam, str) and raw_fam.strip() else None
                await require_reference_architecture_room(
                    db, ctx.org.plan, ctx.org_id, adding=1, family_id=fam_id
                )
            if merged != (obj.properties or {}):
                field_changes["properties"] = {"old": obj.properties, "new": merged}
            obj.properties = merged
        else:
            old_val = getattr(obj, field)
            if old_val != value:
                field_changes[field] = {"old": old_val, "new": value}
            setattr(obj, field, value)

    if field_changes:
        db.add(ChangeLog(
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            object_id=obj.id,
            object_type=obj.type,
            action="updated",
            diff={"action_type": "updated_fields", "changes": field_changes},
            performed_by=ctx.user_id,
        ))
        if obj.type == "capability":
            from app.services.domain_history import (
                capability_domain_id,
                domain_relevant_capability_changes,
                log_capability_updated,
            )

            domain_id = capability_domain_id(obj)
            domain_changes = domain_relevant_capability_changes(field_changes)
            if domain_id and domain_changes:
                cap_label = obj.name
                if "name" in domain_changes:
                    cap_label = domain_changes["name"].get("new") or cap_label
                log_capability_updated(
                    db,
                    workspace_id=ctx.workspace.id,
                    org_id=ctx.org_id,
                    domain_id=domain_id,
                    user_id=ctx.user_id,
                    capability_name=cap_label,
                    changes=domain_changes,
                )

    obj.updated_by = ctx.user_id

    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    await db.commit()
    await db.refresh(obj)
    return await _to_read(db, obj)


@router.post("/{object_id}/switch-type", response_model=TypeSwitchResult)
async def switch_object_type(
    object_id: UUID,
    body: TypeSwitchRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> TypeSwitchResult:
    await ctx.require_permission(db, "object.edit")
    assert ctx.workspace
    obj = (
        await db.execute(
            select(MinEAObject).where(
                MinEAObject.id == object_id,
                MinEAObject.workspace_id == ctx.workspace.id,
                MinEAObject.org_id == ctx.org_id,
            )
        )
    ).scalar_one_or_none()
    if obj is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Object not found")
    rows = (
        await db.execute(
            select(Relationship).where(
                Relationship.workspace_id == ctx.workspace.id,
                or_(Relationship.from_object_id == obj.id, Relationship.to_object_id == obj.id),
            )
        )
    ).scalars().all()
    links = [
        SwitchLink(
            id=str(rel.id),
            type=rel.type,
            from_object_id=str(rel.from_object_id),
            from_type=rel.from_type,
            to_object_id=str(rel.to_object_id),
            to_type=rel.to_type,
        )
        for rel in rows
    ]
    other_ids = [
        rel.to_object_id if rel.from_object_id == obj.id else rel.from_object_id
        for rel in rows
    ]
    names: dict[str, str] = {}
    if other_ids:
        for row_id, row_name in (
            await db.execute(select(MinEAObject.id, MinEAObject.name).where(MinEAObject.id.in_(other_ids)))
        ).all():
            names[str(row_id)] = row_name
    # Turning a server/platform/etc. into an app or AI agent adds one to what the plan counts.
    if counted_types([body.type]) > counted_types([obj.type]):
        await require_object_room(db, ctx.org_id, ctx.workspace.id, adding=1)
    try:
        plan = plan_type_switch(str(obj.id), obj.type, body.type, links, names)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    confirmed = {str(item) for item in body.drop_relationship_ids}
    blocking = [*plan.invalid, *plan.merged]
    if not {item.id for item in blocking} <= confirmed:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"invalid": [{"id": item.id, "line": item.line} for item in blocking]},
        )
    kept, removed = await apply_type_switch(
        db,
        obj,
        list(rows),
        plan,
        new_type=body.type,
        user_id=ctx.user_id,
    )
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    await db.commit()
    await db.refresh(obj)
    for rel in kept:
        await db.refresh(rel)
    return TypeSwitchResult(
        object=await _to_read(db, obj),
        relationships=[RelationshipRead.model_validate(rel) for rel in kept],
        removed_relationship_ids=removed,
    )


@router.get("/{object_id}/tech-debt", response_model=ObjectTechDebtSummary)
async def get_object_tech_debt(
    object_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> ObjectTechDebtSummary:
    await ctx.require_read(db)
    assert ctx.workspace

    summary = await tech_debt_summary_for_object(
        db, object_id, ctx.workspace.id, ctx.org_id
    )
    return ObjectTechDebtSummary.model_validate(summary)


@router.post("/{object_id}/tech-debt/move", response_model=ObjectRead)
async def move_object_tech_debt(
    object_id: UUID,
    body: TechDebtMoveRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> ObjectRead:
    """Move a tech debt item (e.g. one logged directly on a capability) onto a system."""
    await ctx.require_permission(db, "object.edit")
    assert ctx.workspace
    try:
        debt = await move_tech_debt(db, object_id, body.target_id, ctx.workspace.id, ctx.org_id, ctx.user_id)
    except MoveTechDebtError as exc:
        code = status.HTTP_404_NOT_FOUND if "not found" in str(exc) else status.HTTP_400_BAD_REQUEST
        raise HTTPException(status_code=code, detail=str(exc)) from exc
    target_affects = (debt.properties or {}).get("affects") or {}
    db.add(ChangeLog(
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        object_id=debt.id,
        object_type=debt.type,
        action="updated",
        diff={"action_type": "moved_tech_debt", "to": target_affects},
        performed_by=ctx.user_id,
    ))
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    await db.commit()
    await db.refresh(debt)
    return await _to_read(db, debt)


@router.get("/{object_id}/products", response_model=SystemProductLinksResponse)
async def get_system_products(
    object_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> SystemProductLinksResponse:
    await ctx.require_read(db)
    assert ctx.workspace

    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == object_id,
            MinEAObject.workspace_id == ctx.workspace.id,
            MinEAObject.org_id == ctx.org_id,
        )
    )
    obj = result.scalar_one_or_none()
    if obj is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Object not found")
    if obj.type not in SYSTEM_TYPES:
        return SystemProductLinksResponse(items=[])

    items = await products_for_system(db, object_id, ctx.workspace.id, ctx.org_id)
    return SystemProductLinksResponse(items=items)


@router.post("/{object_id}/products", response_model=SystemProductLinksResponse)
async def link_system_product(
    object_id: UUID,
    body: LinkSystemProductRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> SystemProductLinksResponse:
    await ctx.require_permission(db, "object.edit")
    assert ctx.workspace

    try:
        await link_system_to_product(
            db, object_id, body.product_id, ctx.workspace.id, ctx.org_id
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    items = await products_for_system(db, object_id, ctx.workspace.id, ctx.org_id)
    return SystemProductLinksResponse(items=items)


@router.delete("/{object_id}/products/{product_id}", response_model=SystemProductLinksResponse)
async def unlink_system_product(
    object_id: UUID,
    product_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> SystemProductLinksResponse:
    await ctx.require_permission(db, "object.edit")
    assert ctx.workspace

    try:
        await unlink_system_from_product(
            db, object_id, product_id, ctx.workspace.id, ctx.org_id
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    items = await products_for_system(db, object_id, ctx.workspace.id, ctx.org_id)
    return SystemProductLinksResponse(items=items)


@router.get("/{object_id}/history", response_model=ObjectHistoryResponse)
async def get_object_history(
    object_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> ObjectHistoryResponse:
    await ctx.require_read(db)
    assert ctx.workspace

    entries_result = await db.execute(
        select(ChangeLog)
        .where(
            ChangeLog.workspace_id == ctx.workspace.id,
            ChangeLog.object_id == object_id,
        )
        .order_by(ChangeLog.created_at.desc())
        .limit(50)
    )
    entries = entries_result.scalars().all()

    actor_ids = list({e.performed_by for e in entries if e.performed_by})
    user_map: dict[str, User] = {}
    if actor_ids:
        users_result = await db.execute(select(User).where(User.id.in_(actor_ids)))
        user_map = {str(u.id): u for u in users_result.scalars().all()}

    history: list[ObjectHistoryEntry] = []
    for entry in entries:
        actor_user = user_map.get(str(entry.performed_by)) if entry.performed_by else None
        actor_name = _first_name(actor_user) or "Someone"
        action, detail = describe_object_history(entry)
        history.append(ObjectHistoryEntry(
            id=str(entry.id),
            actor_name=actor_name,
            action=action,
            detail=detail,
            created_at=entry.created_at,
        ))

    return ObjectHistoryResponse(entries=history)


@router.delete("/{object_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_object(
    object_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    await ctx.require_permission(db, "object.delete")
    assert ctx.workspace

    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == object_id,
            MinEAObject.workspace_id == ctx.workspace.id,
            MinEAObject.org_id == ctx.org_id,
        )
    )
    obj = result.scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Object not found")

    deleted_ids: list[UUID] = [obj.id]

    if obj.type == "capability":
        from app.services.capability_map import is_l3
        from app.services.domain_history import capability_domain_id, log_capability_removed
        from sqlalchemy import select as _select

        if not is_l3(obj.properties):
            children = (
                await db.execute(
                    _select(MinEAObject).where(
                        MinEAObject.workspace_id == ctx.workspace.id,
                        MinEAObject.org_id == ctx.org_id,
                        MinEAObject.type == "capability",
                        MinEAObject.properties["parent_id"].astext == str(obj.id),
                    )
                )
            ).scalars().all()
            for child in children:
                await db.delete(child)
                deleted_ids.append(child.id)

        domain_id = capability_domain_id(obj)
        if domain_id:
            log_capability_removed(
                db,
                workspace_id=ctx.workspace.id,
                org_id=ctx.org_id,
                domain_id=domain_id,
                user_id=ctx.user_id,
                capability_name=obj.name,
                capability_id=obj.id,
            )

    if obj.type == "business_domain":
        from app.services.capability_map import delete_capabilities_for_domain, domain_capability_closure

        deleted_ids.extend(row.id for row in await domain_capability_closure(db, ctx.workspace.id, ctx.org_id, obj.id))
        await delete_capabilities_for_domain(db, ctx.workspace.id, ctx.org_id, obj.id)

    if obj.type in {"data_domain", "data_store", "data_object"}:
        from sqlalchemy import delete as _delete, or_ as _or

        from app.models.data_layer import DataLink

        # data_links has no foreign key to objects: drop links on either side of the deleted record.
        await db.execute(
            _delete(DataLink).where(
                DataLink.workspace_id == ctx.workspace.id,
                DataLink.org_id == ctx.org_id,
                _or(DataLink.subject_id == obj.id, DataLink.entity_id == obj.id),
            )
        )

    if obj.type == "data_domain":
        # Entities and stores assigned to this domain go back to Unassigned.
        assigned = (
            await db.execute(
                select(MinEAObject).where(
                    MinEAObject.workspace_id == ctx.workspace.id,
                    MinEAObject.org_id == ctx.org_id,
                    MinEAObject.type.in_(["data_object", "data_store"]),
                    MinEAObject.properties["data_domain_id"].astext == str(obj.id),
                )
            )
        ).scalars().all()
        for row in assigned:
            props = dict(row.properties or {})
            props.pop("data_domain_id", None)
            row.properties = props

    if obj.type in {"capability", "business_domain"}:
        from app.services.capability_map import clear_tech_debt_affects

        await clear_tech_debt_affects(db, ctx.workspace.id, ctx.org_id, deleted_ids)

    db.add(ChangeLog(
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        object_id=obj.id,
        object_type=obj.type,
        action="deleted",
        diff={"action_type": "deleted_object", "name": obj.name},
        performed_by=ctx.user_id,
    ))

    await db.delete(obj)
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    await db.commit()
