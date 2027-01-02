from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import or_
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.data_layer import DataLink
from app.models.objects import MinEAObject
from app.schemas.data_layer import (
    DataDomainCreate,
    DataDomainDetail,
    DataDomainUpdate,
    DataLinkCreate,
    DataObjectCreate,
    DataObjectDetail,
    DataObjectUpdate,
    DataStoreCreate,
    DataStoreDetail,
    DataStoreUpdate,
    FlowEndpointCatalog,
)
from app.services.data_layer import (
    add_data_link,
    flow_endpoint_catalog,
    get_domain_name,
    infer_capabilities_for_entity,
    infer_domain_summary,
    infer_processes_for_entity,
    load_data_links,
    validate_link_entity,
)
from app.services.data_domain_rollup import (
    clear_entity_domain_assignment,
    clear_entity_owner_assignment,
    clear_store_domain_assignment,
    enrich_entity_domain_links,
    enrich_entity_owner_links,
    load_assigned_domain_id,
    load_domain_rollup,
    load_entity_owner_system_id,
    load_entity_owner_system_ids,
    set_entity_owner_systems,
    replace_entity_domain_assignment,
    replace_entity_owner_assignment,
    replace_store_domain_assignment,
    sync_entity_domain_property,
    sync_store_domain_property,
)
from app.services.snapshot_hooks import notify_workspace_data_changed
from app.services.tenancy import TenancyContext, get_workspace_context

router = APIRouter(
    prefix="/orgs/{org_slug}/workspaces/{workspace_slug}/data",
    tags=["data"],
)


def _props(obj: MinEAObject) -> dict:
    return dict(obj.properties or {})


async def _assign_entity_data_domain(
    db: AsyncSession,
    ctx: TenancyContext,
    obj: MinEAObject,
    domain_id: UUID,
) -> None:
    assert ctx.workspace
    await replace_entity_domain_assignment(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        entity_id=obj.id,
        domain_id=domain_id,
        user_id=ctx.user_id,
    )
    await sync_entity_domain_property(obj, domain_id=domain_id)
    await add_data_link(
        db,
        ctx.workspace.id,
        ctx.org_id,
        "data_entity",
        obj.id,
        "data_domain",
        domain_id,
        "governed_by",
    )


async def _assign_store_data_domain(
    db: AsyncSession,
    ctx: TenancyContext,
    obj: MinEAObject,
    domain_id: UUID,
) -> None:
    assert ctx.workspace
    await replace_store_domain_assignment(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        store_id=obj.id,
        domain_id=domain_id,
        user_id=ctx.user_id,
    )
    await sync_store_domain_property(obj, domain_id=domain_id)
    await add_data_link(
        db,
        ctx.workspace.id,
        ctx.org_id,
        "data_store",
        obj.id,
        "data_domain",
        domain_id,
        "governed_by",
    )


async def _assign_entity_owner_system(
    db: AsyncSession,
    ctx: TenancyContext,
    obj: MinEAObject,
    system_id: UUID,
) -> None:
    assert ctx.workspace
    await replace_entity_owner_assignment(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        entity_id=obj.id,
        system_id=system_id,
        user_id=ctx.user_id,
    )
    await add_data_link(
        db,
        ctx.workspace.id,
        ctx.org_id,
        "data_entity",
        obj.id,
        "application",
        system_id,
        "managed_by",
    )


async def _set_entity_owner_systems(
    db: AsyncSession,
    ctx: TenancyContext,
    obj: MinEAObject,
    system_ids: list[UUID],
) -> None:
    assert ctx.workspace
    try:
        await set_entity_owner_systems(
            db,
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            entity=obj,
            system_ids=system_ids,
            user_id=ctx.user_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


async def _owner_systems_payload(
    db: AsyncSession,
    ctx: TenancyContext,
    obj: MinEAObject,
) -> tuple[UUID | None, str | None, list[UUID], list[str]]:
    """(primary id, primary name, all ids, all names) for the entity's Systems of Record."""
    assert ctx.workspace
    ids = await load_entity_owner_system_ids(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        entity_id=obj.id,
        entity=obj,
    )
    if not ids:
        return None, None, [], []
    result = await db.execute(
        select(MinEAObject.id, MinEAObject.name).where(
            MinEAObject.id.in_(ids),
            MinEAObject.workspace_id == ctx.workspace.id,
            MinEAObject.org_id == ctx.org_id,
            MinEAObject.type == "application",
        )
    )
    names = {row[0]: row[1] for row in result.all()}
    kept = [i for i in ids if i in names]
    if not kept:
        return None, None, [], []
    return kept[0], names[kept[0]], kept, [names[i] for i in kept]


async def _get_application_name(
    db: AsyncSession,
    workspace_id: UUID,
    org_id: UUID,
    application_id: UUID | None,
) -> str | None:
    if not application_id:
        return None
    result = await db.execute(
        select(MinEAObject.name).where(
            MinEAObject.id == application_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
            MinEAObject.type == "application",
        )
    )
    return result.scalar_one_or_none()


async def _get_object(
    db: AsyncSession,
    ctx: TenancyContext,
    object_id: UUID,
    expected_type: str,
) -> MinEAObject:
    assert ctx.workspace
    result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id == object_id,
            MinEAObject.workspace_id == ctx.workspace.id,
            MinEAObject.org_id == ctx.org_id,
            MinEAObject.type == expected_type,
        )
    )
    obj = result.scalar_one_or_none()
    if not obj:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{expected_type} not found")
    return obj


@router.get("/flow-endpoint-catalog", response_model=FlowEndpointCatalog)
async def get_flow_endpoint_catalog(
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> FlowEndpointCatalog:
    await ctx.require_read(db)
    assert ctx.workspace
    catalog = await flow_endpoint_catalog(db, ctx.workspace.id, ctx.org_id)
    return FlowEndpointCatalog(**catalog)


class EntityStoreLinkRead(BaseModel):
    entity_id: UUID
    store_id: UUID


class EntityStoreLinksResponse(BaseModel):
    items: list[EntityStoreLinkRead]


@router.get("/entity-store-links", response_model=EntityStoreLinksResponse)
async def list_entity_store_links(
    entity_ids: str = Query("", description="Comma-separated data entity ids"),
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> EntityStoreLinksResponse:
    """Read-only: store links for the given data entities, in one query.

    Includes links stored from the entity side (stored_in) and from the store side (stores).
    """
    await ctx.require_read(db)
    assert ctx.workspace
    ids: list[UUID] = []
    for raw in entity_ids.split(","):
        raw = raw.strip()
        if not raw:
            continue
        try:
            value = UUID(raw)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid entity id")
        if value not in ids:
            ids.append(value)
    if not ids:
        return EntityStoreLinksResponse(items=[])
    if len(ids) > 500:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Too many entity ids")

    result = await db.execute(
        select(DataLink.subject_type, DataLink.subject_id, DataLink.entity_kind, DataLink.entity_id, DataLink.link_kind).where(
            DataLink.workspace_id == ctx.workspace.id,
            DataLink.org_id == ctx.org_id,
            or_(
                (DataLink.subject_type == "data_entity")
                & (DataLink.subject_id.in_(ids))
                & (DataLink.entity_kind == "data_store")
                & (DataLink.link_kind == "stored_in"),
                (DataLink.subject_type == "data_store")
                & (DataLink.entity_kind == "data_object")
                & (DataLink.entity_id.in_(ids))
                & (DataLink.link_kind == "stores"),
            ),
        )
    )
    items: list[EntityStoreLinkRead] = []
    for subject_type, subject_id, _entity_kind, entity_id, _link_kind in result.all():
        pair = (
            EntityStoreLinkRead(entity_id=subject_id, store_id=entity_id)
            if subject_type == "data_entity"
            else EntityStoreLinkRead(entity_id=entity_id, store_id=subject_id)
        )
        if pair not in items:
            items.append(pair)
    return EntityStoreLinksResponse(items=items)


# ─── Data Entities ───────────────────────────────────────────────────────────


@router.post("/entities", response_model=DataObjectDetail, status_code=status.HTTP_201_CREATED)
async def create_entity(
    body: DataObjectCreate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> DataObjectDetail:
    await ctx.require_write(db)
    assert ctx.workspace

    obj = MinEAObject(
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        type="data_object",
        name=body.name.strip(),
        description=body.description,
        properties={
            "classification": body.classification or "core",
            "sensitivity": body.sensitivity,
        },
        created_by=ctx.user_id,
    )
    db.add(obj)
    await db.flush()

    if body.data_domain_id is not None:
        await _assign_entity_data_domain(db, ctx, obj, body.data_domain_id)
    create_patch = body.model_dump(exclude_unset=True)
    if create_patch.get("owner_system_ids") is not None:
        await _set_entity_owner_systems(db, ctx, obj, list(create_patch["owner_system_ids"] or []))
    elif create_patch.get("owner_system_id") is not None:
        await _set_entity_owner_systems(db, ctx, obj, [create_patch["owner_system_id"]])
    obj.properties = _props(obj)
    await db.flush()
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    detail = await _new_entity_detail(db, ctx, obj, body.data_domain_id)
    if create_patch.get("owner_system_ids") is not None or create_patch.get("owner_system_id") is not None:
        primary_id, primary_name, all_ids, all_names = await _owner_systems_payload(db, ctx, obj)
        detail = detail.model_copy(
            update={
                "owner_system_id": primary_id,
                "owner_system_name": primary_name,
                "owner_system_ids": all_ids,
                "owner_system_names": all_names,
            }
        )
    return detail


async def _new_entity_detail(
    db: AsyncSession,
    ctx: TenancyContext,
    obj: MinEAObject,
    requested_domain_id: UUID | None,
) -> DataObjectDetail:
    """Build the DataObjectDetail for a just-created entity without re-running get_entity.

    A brand-new entity has no owner system, related entities, managed_by / stored_in /
    moved_by links, or explicit capabilities / processes, so those lookups in get_entity
    are redundant. The only links it can have are the domain assignment written by
    _assign_entity_data_domain (belongs_to + governed_by), which are loaded the same way
    get_entity loads them so the response stays identical.
    """
    assert ctx.workspace
    # created_at / updated_at are server defaults; make sure they are loaded.
    await db.refresh(obj, attribute_names=["created_at", "updated_at"])
    props = _props(obj)

    domain_uuid: UUID | None = None
    links: list = []
    if requested_domain_id is not None:
        domain_uuid = await load_assigned_domain_id(
            db,
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            subject_id=obj.id,
            subject_type="data_object",
        )
        if domain_uuid is None:
            domain_id = props.get("data_domain_id")
            domain_uuid = UUID(str(domain_id)) if domain_id else None
        links = await load_data_links(
            db,
            ctx.workspace.id,
            ctx.org_id,
            "data_entity",
            obj.id,
            ["governed_by", "stored_in", "managed_by", "moved_by"],
        )
        links = await enrich_entity_domain_links(
            db,
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            entity_id=obj.id,
            links=links,
        )

    return DataObjectDetail(
        id=obj.id,
        workspace_id=obj.workspace_id,
        org_id=obj.org_id,
        name=obj.name,
        description=obj.description,
        classification=props.get("classification"),
        sensitivity=props.get("sensitivity"),
        data_domain_id=domain_uuid,
        data_domain_name=await get_domain_name(db, ctx.workspace.id, ctx.org_id, domain_uuid),
        owner_system_id=None,
        owner_system_name=None,
        related_entities=[],
        links=links,
        inferred_capabilities=[],
        inferred_processes=[],
        created_at=obj.created_at,
        updated_at=obj.updated_at,
    )


@router.get("/entities/{entity_id}", response_model=DataObjectDetail)
async def get_entity(
    entity_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> DataObjectDetail:
    await ctx.require_read(db)
    assert ctx.workspace

    obj = await _get_object(db, ctx, entity_id, "data_object")
    props = _props(obj)
    domain_uuid = await load_assigned_domain_id(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        subject_id=obj.id,
        subject_type="data_object",
    )
    if domain_uuid is None:
        domain_id = props.get("data_domain_id")
        domain_uuid = UUID(str(domain_id)) if domain_id else None

    related = await load_data_links(db, ctx.workspace.id, ctx.org_id, "data_entity", obj.id, ["related"])
    links = await load_data_links(
        db,
        ctx.workspace.id,
        ctx.org_id,
        "data_entity",
        obj.id,
        ["governed_by", "stored_in", "managed_by", "moved_by"],
    )
    links = await enrich_entity_domain_links(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        entity_id=obj.id,
        links=links,
    )
    links = await enrich_entity_owner_links(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        entity_id=obj.id,
        links=links,
    )
    explicit_caps = await load_data_links(db, ctx.workspace.id, ctx.org_id, "data_entity", obj.id, ["uses"])
    explicit_procs = await load_data_links(db, ctx.workspace.id, ctx.org_id, "data_entity", obj.id, ["reads_writes"])
    owner_uuid, owner_name, owner_ids, owner_names = await _owner_systems_payload(db, ctx, obj)

    return DataObjectDetail(
        id=obj.id,
        workspace_id=obj.workspace_id,
        org_id=obj.org_id,
        name=obj.name,
        description=obj.description,
        classification=props.get("classification"),
        sensitivity=props.get("sensitivity"),
        data_domain_id=domain_uuid,
        data_domain_name=await get_domain_name(db, ctx.workspace.id, ctx.org_id, domain_uuid),
        owner_system_id=owner_uuid,
        owner_system_name=owner_name,
        owner_system_ids=owner_ids,
        owner_system_names=owner_names,
        related_entities=related,
        links=links,
        inferred_capabilities=await infer_capabilities_for_entity(
            db, ctx.workspace.id, ctx.org_id, obj.id, explicit_caps
        ),
        inferred_processes=await infer_processes_for_entity(
            db, ctx.workspace.id, ctx.org_id, obj.id, explicit_procs
        ),
        created_at=obj.created_at,
        updated_at=obj.updated_at,
    )


@router.put("/entities/{entity_id}", response_model=DataObjectDetail)
async def update_entity(
    entity_id: UUID,
    body: DataObjectUpdate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> DataObjectDetail:
    await ctx.require_write(db)
    obj = await _get_object(db, ctx, entity_id, "data_object")
    props = _props(obj)

    if body.name is not None:
        obj.name = body.name.strip()
    if body.description is not None:
        obj.description = body.description
    if body.classification is not None:
        props["classification"] = body.classification
    if body.sensitivity is not None:
        props["sensitivity"] = body.sensitivity
    patch = body.model_dump(exclude_unset=True)
    if "data_domain_id" in patch:
        if patch["data_domain_id"] is None:
            await clear_entity_domain_assignment(
                db,
                workspace_id=ctx.workspace.id,
                org_id=ctx.org_id,
                entity_id=obj.id,
            )
            await sync_entity_domain_property(obj, domain_id=None)
        else:
            await _assign_entity_data_domain(db, ctx, obj, patch["data_domain_id"])
        props = _props(obj)
    if patch.get("owner_system_ids") is not None:
        # Full set replace: adds new Systems of Record and drops deselected ones.
        await _set_entity_owner_systems(db, ctx, obj, list(patch["owner_system_ids"] or []))
        props = _props(obj)
    elif "owner_system_id" in patch:
        # Legacy single-value callers replace the whole set with that one system (or clear it).
        await _set_entity_owner_systems(
            db, ctx, obj, [patch["owner_system_id"]] if patch["owner_system_id"] is not None else []
        )
        props = _props(obj)
    obj.properties = props
    await db.flush()
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    return await get_entity(entity_id, ctx, db)


@router.post("/entities/{entity_id}/links", status_code=status.HTTP_204_NO_CONTENT)
async def add_entity_link(
    entity_id: UUID,
    body: DataLinkCreate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    await ctx.require_write(db)
    obj = await _get_object(db, ctx, entity_id, "data_object")
    assert ctx.workspace
    try:
        await validate_link_entity(db, ctx.workspace.id, ctx.org_id, body.entity_kind, body.entity_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    if body.link_kind == "managed_by" and body.entity_kind == "application":
        await _assign_entity_owner_system(db, ctx, obj, body.entity_id)
        return

    if body.link_kind == "system_of_record" and body.entity_kind == "application":
        current = await load_entity_owner_system_ids(
            db, workspace_id=ctx.workspace.id, org_id=ctx.org_id, entity_id=obj.id, entity=obj
        )
        await _set_entity_owner_systems(db, ctx, obj, [*current, body.entity_id])
        await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
        return

    await add_data_link(
        db,
        ctx.workspace.id,
        ctx.org_id,
        "data_entity",
        entity_id,
        body.entity_kind,
        body.entity_id,
        body.link_kind,
        body.role_tag,
    )
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)


# ─── Data Stores ─────────────────────────────────────────────────────────────


@router.post("/stores", response_model=DataStoreDetail, status_code=status.HTTP_201_CREATED)
async def create_store(
    body: DataStoreCreate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> DataStoreDetail:
    await ctx.require_write(db)
    assert ctx.workspace

    obj = MinEAObject(
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        type="data_store",
        name=body.name.strip(),
        description=body.description,
        properties={
            "store_type": body.store_type or "relational_db",
            "technology": body.technology,
            "health": body.health or "healthy",
        },
        created_by=ctx.user_id,
    )
    db.add(obj)
    await db.flush()
    if body.data_domain_id is not None:
        await _assign_store_data_domain(db, ctx, obj, body.data_domain_id)
        obj.properties = _props(obj)
        await db.flush()
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    return await get_store(obj.id, ctx, db)


@router.get("/stores/{store_id}", response_model=DataStoreDetail)
async def get_store(
    store_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> DataStoreDetail:
    await ctx.require_read(db)
    assert ctx.workspace

    obj = await _get_object(db, ctx, store_id, "data_store")
    props = _props(obj)
    domain_id = props.get("data_domain_id")
    domain_uuid = UUID(str(domain_id)) if domain_id else None

    links = await load_data_links(
        db,
        ctx.workspace.id,
        ctx.org_id,
        "data_store",
        obj.id,
        ["governed_by", "stores", "hosts", "source_target"],
    )

    return DataStoreDetail(
        id=obj.id,
        workspace_id=obj.workspace_id,
        org_id=obj.org_id,
        name=obj.name,
        description=obj.description,
        store_type=props.get("store_type"),
        technology=props.get("technology"),
        health=props.get("health"),
        data_domain_id=domain_uuid,
        data_domain_name=await get_domain_name(db, ctx.workspace.id, ctx.org_id, domain_uuid),
        links=links,
        created_at=obj.created_at,
        updated_at=obj.updated_at,
    )


@router.put("/stores/{store_id}", response_model=DataStoreDetail)
async def update_store(
    store_id: UUID,
    body: DataStoreUpdate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> DataStoreDetail:
    await ctx.require_write(db)
    obj = await _get_object(db, ctx, store_id, "data_store")
    props = _props(obj)

    if body.name is not None:
        obj.name = body.name.strip()
    if body.description is not None:
        obj.description = body.description
    if body.store_type is not None:
        props["store_type"] = body.store_type
    if body.technology is not None:
        props["technology"] = body.technology
    if body.health is not None:
        props["health"] = body.health
    patch = body.model_dump(exclude_unset=True)
    if "data_domain_id" in patch:
        if patch["data_domain_id"] is None:
            await clear_store_domain_assignment(
                db,
                workspace_id=ctx.workspace.id,
                org_id=ctx.org_id,
                store_id=obj.id,
            )
            await sync_store_domain_property(obj, domain_id=None)
        else:
            await _assign_store_data_domain(db, ctx, obj, patch["data_domain_id"])
        props = _props(obj)
    obj.properties = props
    await db.flush()
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    return await get_store(store_id, ctx, db)


@router.post("/stores/{store_id}/links", status_code=status.HTTP_204_NO_CONTENT)
async def add_store_link(
    store_id: UUID,
    body: DataLinkCreate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    await ctx.require_write(db)
    await _get_object(db, ctx, store_id, "data_store")
    assert ctx.workspace
    try:
        await validate_link_entity(db, ctx.workspace.id, ctx.org_id, body.entity_kind, body.entity_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    await add_data_link(
        db,
        ctx.workspace.id,
        ctx.org_id,
        "data_store",
        store_id,
        body.entity_kind,
        body.entity_id,
        body.link_kind,
        body.role_tag,
    )
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)


# ─── Data Domains ────────────────────────────────────────────────────────────


@router.post("/domains", response_model=DataDomainDetail, status_code=status.HTTP_201_CREATED)
async def create_domain(
    body: DataDomainCreate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> DataDomainDetail:
    await ctx.require_write(db)
    assert ctx.workspace

    obj = MinEAObject(
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        type="data_domain",
        name=body.name.strip(),
        description=body.description,
        properties={
            "classification": body.classification,
            "owning_team": body.owning_team,
            "steward_name": body.steward_name,
            "steward_email": body.steward_email,
        },
        created_by=ctx.user_id,
    )
    db.add(obj)
    await db.flush()
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    return await get_domain(obj.id, ctx, db)


@router.get("/domains/{domain_id}", response_model=DataDomainDetail)
async def get_domain(
    domain_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> DataDomainDetail:
    await ctx.require_read(db)
    assert ctx.workspace

    obj = await _get_object(db, ctx, domain_id, "data_domain")
    props = _props(obj)
    cap_domain_id = props.get("capability_domain_id")
    cap_domain_uuid = UUID(str(cap_domain_id)) if cap_domain_id else None
    cap_domain_name = None
    if cap_domain_uuid:
        cap_result = await db.execute(
            select(MinEAObject.name).where(
                MinEAObject.id == cap_domain_uuid,
                MinEAObject.workspace_id == ctx.workspace.id,
                MinEAObject.org_id == ctx.org_id,
            )
        )
        cap_domain_name = cap_result.scalar_one_or_none()

    links = await load_data_links(
        db,
        ctx.workspace.id,
        ctx.org_id,
        "data_domain",
        obj.id,
        ["system_of_record"],
    )
    rollup = await load_domain_rollup(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        domain_id=obj.id,
    )

    return DataDomainDetail(
        id=obj.id,
        workspace_id=obj.workspace_id,
        org_id=obj.org_id,
        name=obj.name,
        description=obj.description,
        classification=props.get("classification"),
        owning_team=props.get("owning_team"),
        steward_name=props.get("steward_name"),
        steward_email=props.get("steward_email"),
        capability_domain_id=cap_domain_uuid,
        capability_domain_name=cap_domain_name,
        links=links,
        inferred_summary=await infer_domain_summary(db, ctx.workspace.id, ctx.org_id, obj.id),
        domain_rollup=rollup,
        created_at=obj.created_at,
        updated_at=obj.updated_at,
    )


@router.put("/domains/{domain_id}", response_model=DataDomainDetail)
async def update_domain(
    domain_id: UUID,
    body: DataDomainUpdate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> DataDomainDetail:
    await ctx.require_write(db)
    obj = await _get_object(db, ctx, domain_id, "data_domain")
    props = _props(obj)

    if body.name is not None:
        obj.name = body.name.strip()
    if body.description is not None:
        obj.description = body.description
    if body.classification is not None:
        props["classification"] = body.classification
    if body.owning_team is not None:
        props["owning_team"] = body.owning_team
    if body.steward_name is not None:
        props["steward_name"] = body.steward_name
    if body.steward_email is not None:
        props["steward_email"] = body.steward_email
    if body.capability_domain_id is not None:
        props["capability_domain_id"] = str(body.capability_domain_id)
    obj.properties = props
    await db.flush()
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
    return await get_domain(domain_id, ctx, db)


@router.post("/domains/{domain_id}/links", status_code=status.HTTP_204_NO_CONTENT)
async def add_domain_link(
    domain_id: UUID,
    body: DataLinkCreate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    await ctx.require_write(db)
    await _get_object(db, ctx, domain_id, "data_domain")
    assert ctx.workspace
    try:
        await validate_link_entity(db, ctx.workspace.id, ctx.org_id, body.entity_kind, body.entity_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    await add_data_link(
        db,
        ctx.workspace.id,
        ctx.org_id,
        "data_domain",
        domain_id,
        body.entity_kind,
        body.entity_id,
        body.link_kind,
        body.role_tag,
    )
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)


@router.delete("/links/{link_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_link(
    link_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    await ctx.require_write(db)
    assert ctx.workspace

    result = await db.execute(
        select(DataLink).where(
            DataLink.id == link_id,
            DataLink.workspace_id == ctx.workspace.id,
            DataLink.org_id == ctx.org_id,
        )
    )
    row = result.scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Link not found")
    await db.delete(row)
    await notify_workspace_data_changed(db, ctx.workspace.id, ctx.org_id)
