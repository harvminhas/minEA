from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.objects import MinEAObject
from app.models.relationships import Relationship
from app.schemas.relationships import (
    RelationshipAttributesUpdate,
    RelationshipCreate,
    RelationshipRead,
    identical_relationship,
    merge_attributes,
)
from app.services.relationship_rules import (
    assert_data_entity_ownership_allowed,
    assert_data_store_ownership_allowed,
    assert_entity_domain_belongs_to_allowed,
    assert_system_domain_belongs_to_allowed,
)
from app.services.data_domain_rollup import (
    replace_entity_domain_assignment,
    replace_entity_owner_assignment,
    set_entity_owner_systems,
    replace_system_domain_assignment,
    sync_entity_domain_property,
)
from app.services.catalog_cache import mark_catalog_dirty
from app.services.relationship_labels import is_mutual, relationship_words
from app.services.relationship_write import relationship_http_status, save_relationship, without_vendor_text
from app.services.data_layer import add_data_link
from app.services.tenancy import TenancyContext, get_workspace_context

router = APIRouter(
    prefix="/orgs/{org_slug}/workspaces/{workspace_slug}/relationships",
    tags=["relationships"],
)


@router.get("", response_model=list[RelationshipRead])
async def list_relationships(
    from_object_id: UUID | None = Query(None),
    to_object_id: UUID | None = Query(None),
    type: str | None = Query(None),
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> list[Relationship]:
    await ctx.require_read(db)
    assert ctx.workspace

    q = select(Relationship).where(
        Relationship.workspace_id == ctx.workspace.id,
        Relationship.org_id == ctx.org_id,
    )
    if from_object_id:
        q = q.where(Relationship.from_object_id == from_object_id)
    if to_object_id:
        q = q.where(Relationship.to_object_id == to_object_id)
    if type:
        q = q.where(Relationship.type == type)

    result = await db.execute(q.order_by(Relationship.created_at.desc()))
    return list(result.scalars().all())


async def _require_object_in_workspace(
    db: AsyncSession,
    *,
    workspace_id: UUID,
    org_id: UUID,
    object_id: UUID,
    role: str,
) -> None:
    result = await db.execute(
        select(MinEAObject.id).where(
            MinEAObject.id == object_id,
            MinEAObject.workspace_id == workspace_id,
            MinEAObject.org_id == org_id,
        )
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{role} object {object_id} was not found in this workspace",
        )


def reversed_duplicate_message(rel_type: str, source_name: str, source_type: str, target_name: str, target_type: str) -> str:
    """Friendly 409 text for B -[t]-> A when A -[t]-> B is already stored: say it both ways."""
    words = relationship_words(rel_type, source_type, target_type)
    return (
        f"Already recorded: {words.sentence(source_name, target_name)}, which also reads "
        f"\u201c{words.reverse_sentence(source_name, target_name)}\u201d. Edit or remove that link instead "
        "of adding it the other way round."
    )


async def _reject_reversed_duplicate(db: AsyncSession, ctx: TenancyContext, body: RelationshipCreate) -> None:
    """The unique index is direction-sensitive, so stop "Azure runs on Salesforce" next to
    "Salesforce runs on Azure". Mutual types (depends_on, sends_data_to, ...) may go both ways."""
    if is_mutual(body.type) or body.from_object_id == body.to_object_id:
        return
    assert ctx.workspace
    reverse = (
        await db.execute(
            select(Relationship).where(
                Relationship.workspace_id == ctx.workspace.id,
                Relationship.org_id == ctx.org_id,
                Relationship.type == body.type,
                Relationship.from_object_id == body.to_object_id,
                Relationship.to_object_id == body.from_object_id,
            )
        )
    ).scalars().first()
    if reverse is None:
        return
    names = dict(
        (
            await db.execute(
                select(MinEAObject.id, MinEAObject.name).where(
                    MinEAObject.id.in_((reverse.from_object_id, reverse.to_object_id))
                )
            )
        ).all()
    )
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=reversed_duplicate_message(
            reverse.type,
            names.get(reverse.from_object_id, "This item"),
            reverse.from_type,
            names.get(reverse.to_object_id, "the other item"),
            reverse.to_type,
        ),
    )


@router.post("", response_model=RelationshipRead)
async def create_relationship(
    body: RelationshipCreate,
    response: Response,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> Relationship:
    await ctx.require_permission(db, "object.edit")
    assert ctx.workspace

    await _require_object_in_workspace(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        object_id=body.from_object_id,
        role="Source",
    )
    await _require_object_in_workspace(
        db,
        workspace_id=ctx.workspace.id,
        org_id=ctx.org_id,
        object_id=body.to_object_id,
        role="Target",
    )

    existing_rows = (
        await db.execute(
            select(Relationship)
            .where(
                Relationship.workspace_id == ctx.workspace.id,
                Relationship.org_id == ctx.org_id,
                Relationship.type == body.type,
                Relationship.from_object_id == body.from_object_id,
                Relationship.to_object_id == body.to_object_id,
            )
            .order_by(Relationship.created_at, Relationship.id)
        )
    ).scalars().all()
    existing = identical_relationship(
        existing_rows, body.type, body.from_object_id, body.to_object_id
    )
    if existing is not None:
        response.status_code = relationship_http_status(False)
        return existing
    await _reject_reversed_duplicate(db, ctx, body)
    response.status_code = relationship_http_status(True)

    if body.type == "owns" and body.from_type == "application" and body.to_type == "data_store":
        await assert_data_store_ownership_allowed(
            db,
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            store_id=body.to_object_id,
            owner_system_id=body.from_object_id,
        )
    if body.type == "owns" and body.from_type == "application" and body.to_type == "data_object":
        # Legacy single-owner assignment: replaces the entity's Systems of Record with this one.
        entity_result = await db.execute(
            select(MinEAObject).where(
                MinEAObject.id == body.to_object_id,
                MinEAObject.workspace_id == ctx.workspace.id,
                MinEAObject.org_id == ctx.org_id,
            )
        )
        entity_obj = entity_result.scalar_one_or_none()
        if entity_obj is not None:
            await set_entity_owner_systems(
                db,
                workspace_id=ctx.workspace.id,
                org_id=ctx.org_id,
                entity=entity_obj,
                system_ids=[body.from_object_id],
                user_id=ctx.user_id,
            )
        else:
            await replace_entity_owner_assignment(
                db,
                workspace_id=ctx.workspace.id,
                org_id=ctx.org_id,
                entity_id=body.to_object_id,
                system_id=body.from_object_id,
                user_id=ctx.user_id,
            )
            await add_data_link(
                db,
                ctx.workspace.id,
                ctx.org_id,
                "data_entity",
                body.to_object_id,
                "application",
                body.from_object_id,
                "managed_by",
            )
        await db.flush()
        rel_result = await db.execute(
            select(Relationship).where(
                Relationship.workspace_id == ctx.workspace.id,
                Relationship.org_id == ctx.org_id,
                Relationship.type == "owns",
                Relationship.from_object_id == body.from_object_id,
                Relationship.from_type == "application",
                Relationship.to_object_id == body.to_object_id,
                Relationship.to_type == "data_object",
            )
        )
        rel = rel_result.scalar_one()
        await db.refresh(rel)
        return rel

    if body.type == "belongs_to" and body.from_type == "data_object" and body.to_type == "data_domain":
        await assert_entity_domain_belongs_to_allowed(
            db,
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            entity_id=body.from_object_id,
            domain_id=body.to_object_id,
        )
        await replace_entity_domain_assignment(
            db,
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            entity_id=body.from_object_id,
            domain_id=body.to_object_id,
            user_id=ctx.user_id,
        )
        entity_result = await db.execute(
            select(MinEAObject).where(
                MinEAObject.id == body.from_object_id,
                MinEAObject.workspace_id == ctx.workspace.id,
                MinEAObject.org_id == ctx.org_id,
            )
        )
        entity_obj = entity_result.scalar_one_or_none()
        if entity_obj:
            await sync_entity_domain_property(entity_obj, domain_id=body.to_object_id)
        await db.flush()
        rel_result = await db.execute(
            select(Relationship).where(
                Relationship.workspace_id == ctx.workspace.id,
                Relationship.org_id == ctx.org_id,
                Relationship.type == "belongs_to",
                Relationship.from_object_id == body.from_object_id,
                Relationship.from_type == "data_object",
                Relationship.to_object_id == body.to_object_id,
                Relationship.to_type == "data_domain",
            )
        )
        rel = rel_result.scalar_one()
        await db.refresh(rel)
        return rel

    if body.type == "belongs_to" and body.from_type == "application" and body.to_type == "data_domain":
        await assert_system_domain_belongs_to_allowed(
            db,
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            system_id=body.from_object_id,
            domain_id=body.to_object_id,
        )
        await replace_system_domain_assignment(
            db,
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            system_id=body.from_object_id,
            domain_id=body.to_object_id,
            user_id=ctx.user_id,
        )
        await db.flush()
        rel_result = await db.execute(
            select(Relationship).where(
                Relationship.workspace_id == ctx.workspace.id,
                Relationship.org_id == ctx.org_id,
                Relationship.type == "belongs_to",
                Relationship.from_object_id == body.from_object_id,
                Relationship.from_type == "application",
                Relationship.to_object_id == body.to_object_id,
                Relationship.to_type == "data_domain",
            )
        )
        rel = rel_result.scalar_one()
        await db.refresh(rel)
        return rel

    if (
        body.type == "belongs_to"
        and body.from_type == "data_store"
        and body.to_type == "data_domain"
    ):
        duplicate = await db.execute(
            select(Relationship.id).where(
                Relationship.workspace_id == ctx.workspace.id,
                Relationship.org_id == ctx.org_id,
                Relationship.type == "belongs_to",
                Relationship.from_object_id == body.from_object_id,
                Relationship.from_type == "data_store",
                Relationship.to_object_id == body.to_object_id,
                Relationship.to_type == "data_domain",
            )
        )
        if duplicate.scalar_one_or_none() is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This store already belongs to this data domain.",
            )

    rel, created = await save_relationship(
        db,
        Relationship(
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            type=body.type,
            from_object_id=body.from_object_id,
            from_type=body.from_type,
            to_object_id=body.to_object_id,
            to_type=body.to_type,
            attributes=body.attributes,
            created_by=ctx.user_id,
        ),
    )
    response.status_code = relationship_http_status(created)
    if created:
        await mark_catalog_dirty(db, ctx.workspace.id)
    return rel


@router.patch("/{relationship_id}", response_model=RelationshipRead)
async def update_relationship_attributes(
    relationship_id: UUID,
    body: RelationshipAttributesUpdate,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> Relationship:
    """Edit a link's attributes in place (the region on an app → tenant runs_on link)."""
    await ctx.require_permission(db, "object.edit")
    assert ctx.workspace
    rel = (
        await db.execute(
            select(Relationship).where(
                Relationship.id == relationship_id,
                Relationship.workspace_id == ctx.workspace.id,
                Relationship.org_id == ctx.org_id,
            ).with_for_update()
        )
    ).scalar_one_or_none()
    if rel is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Relationship not found")
    try:
        rel.attributes = merge_attributes(rel.type, rel.attributes, body.attributes)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    await mark_catalog_dirty(db, ctx.workspace.id)
    await db.commit()
    await db.refresh(rel)
    return rel


@router.delete("/{relationship_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_relationship(
    relationship_id: UUID,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> None:
    await ctx.require_permission(db, "object.edit")
    assert ctx.workspace

    result = await db.execute(
        select(Relationship).where(
            Relationship.id == relationship_id,
            Relationship.workspace_id == ctx.workspace.id,
            Relationship.org_id == ctx.org_id,
        )
    )
    rel = result.scalar_one_or_none()
    if not rel:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Relationship not found")

    if rel.type == "belongs_to" and rel.from_type == "data_object" and rel.to_type == "data_domain":
        entity_result = await db.execute(
            select(MinEAObject).where(
                MinEAObject.id == rel.from_object_id,
                MinEAObject.workspace_id == ctx.workspace.id,
                MinEAObject.org_id == ctx.org_id,
            )
        )
        entity_obj = entity_result.scalar_one_or_none()
        if entity_obj:
            await sync_entity_domain_property(entity_obj, domain_id=None)

    if rel.type == "supplied_by":
        source_result = await db.execute(
            select(MinEAObject).where(
                MinEAObject.id == rel.from_object_id,
                MinEAObject.workspace_id == ctx.workspace.id,
                MinEAObject.org_id == ctx.org_id,
            )
        )
        source = source_result.scalar_one_or_none()
        if source is not None:
            source.properties = without_vendor_text(source.properties)

    await db.delete(rel)
    await db.flush()
    await mark_catalog_dirty(db, ctx.workspace.id)
