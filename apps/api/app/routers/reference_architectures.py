"""AI draw/edit suggestions for Reference Architectures."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.services.tenancy import TenancyContext, get_workspace_context

router = APIRouter(
    prefix="/orgs/{org_slug}/workspaces/{workspace_slug}/reference-architectures",
    tags=["reference-architectures"],
)


class RefArchRolePayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=120)
    description: str | None = None
    object_ids: list[str] = Field(default_factory=list)
    width_weight: float | None = None
    min_height: int | None = None


class RefArchLayerPayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=120)
    kind: Literal["layer", "pillar"] = "layer"
    roles: list[RefArchRolePayload] = Field(default_factory=list)
    width_px: int | None = None
    min_height: int | None = None


class RefArchFlowPayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    from_role_id: str = Field(..., min_length=1, max_length=64)
    to_role_id: str = Field(..., min_length=1, max_length=64)
    label: str | None = None
    dashed: bool | None = None


class RefArchCurrentPayload(BaseModel):
    name: str | None = None
    summary: str | None = None
    layers: list[RefArchLayerPayload] = Field(default_factory=list)
    flows: list[RefArchFlowPayload] = Field(default_factory=list)


class SuggestRefArchRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=2000)
    current: RefArchCurrentPayload | None = None


class SuggestedRefArchPattern(BaseModel):
    name: str
    summary: str | None = None
    layers: list[RefArchLayerPayload]
    flows: list[RefArchFlowPayload]


class SuggestRefArchResponse(BaseModel):
    pattern: SuggestedRefArchPattern | None = None
    warning: str | None = None


@router.post("/suggest", response_model=SuggestRefArchResponse)
async def suggest_reference_architecture_endpoint(
    body: SuggestRefArchRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> SuggestRefArchResponse:
    """Propose or edit a Reference Architecture pattern using AI. Does not save anything."""
    await ctx.require_permission(db, "object.create")
    if body.current is None:
        # Drawing a new pattern: a Free org already at its cap can't save a second one, so refuse
        # before spending an AI call. Editing the existing pattern (current set) stays allowed.
        from app.services.plan_features import require_reference_architecture_room

        await require_reference_architecture_room(db, ctx.org.plan, ctx.org_id, drawing_new=True)
    from app.services.reference_architecture_suggest import suggest_reference_architecture

    result = await suggest_reference_architecture(
        prompt=body.prompt,
        current=body.current.model_dump() if body.current else None,
    )
    return SuggestRefArchResponse(**result)
