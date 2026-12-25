import logging
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.ask.graph import load_graph_cached
from app.services.workspace_settings import attach_company_context
from app.ai.ask.loop import _fallback, answer_with_model, error_detail, reason_step
from app.ai.ask.stream import ask_events, stream_ask
from app.ai.ask.timing import AskTiming
from app.ai.gemini_client import is_configured
from app.services.ask_quota import take_question
from app.ai.chat import stream_chat
from app.ai.ingestion import extract_from_text
from app.ai.data_model_suggest import suggest_data_model
from app.ai.insights import generate_insights, insight_to_dict
from app.database import get_db
from app.models.insights import AiInsight
from app.models.objects import MinEAObject
from app.models.relationships import Relationship
from app.routers.workspaces import build_workspace_context_graph
from app.schemas.relationships import triple_allowed
from app.services.relationship_write import save_relationship
from app.services.audit import log_audit
from app.services.authorization import counted_types, require_limit, require_object_room
from app.services.plan_features import assert_plan_allows_ai_chat, assert_plan_allows_ai_data_model
from app.services.tenancy import TenancyContext, get_workspace_context

logger = logging.getLogger(__name__)
router = APIRouter(
    prefix="/orgs/{org_slug}/workspaces/{workspace_slug}/ai",
    tags=["ai"],
)


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    messages: list[ChatMessage]


class IngestRequest(BaseModel):
    text: str


class AskTurn(BaseModel):
    """One earlier turn of the conversation on the answer page (browser tab only, never stored)."""

    question: str = Field(default="", max_length=500)
    summary: str = Field(default="", max_length=600)
    item_ids: list[str] = Field(default_factory=list, max_length=20)


class AskRequest(BaseModel):
    question: str
    # Up to the last 4 turns. Item ids are re-checked against the workspace before use.
    context: list[AskTurn] = Field(default_factory=list, max_length=4)


@router.post("/ask")
async def ask(
    body: AskRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """The model asks for a lookup, the server runs it, and the result goes back.

    When the model is off, times out, or fails the citation check, the response
    is source=fallback so the screen can answer from the fixed handlers.
    """
    timing = AskTiming()
    await ctx.require_read(db)
    try:
        timing.add("auth", timing.total)
        graph = await _load_for_ask(db, ctx, body.question, timing)  # before the quota commit (see ask_stream)
        quota_started = timing.clock()
        over = await _take_ai_question(db, ctx, body.question)
        timing.add("quota", timing.clock() - quota_started)
        if over is not None:
            return over
        return await answer_with_model(db, ctx, body.question, context=[turn.model_dump() for turn in body.context], timing=timing, graph=graph)
    except Exception as exc:  # a 500 here used to show as a bare "AI unavailable" in the browser
        return _server_error(exc)


async def _load_for_ask(db: AsyncSession, ctx: TenancyContext, question: str, timing: AskTiming):
    """The workspace graph (cached per revision) for a question the model will see, else None."""
    if not (ctx.workspace and question.strip() and is_configured()):
        return None
    started = timing.clock()
    graph, timing.cache_hit = await load_graph_cached(db, ctx.workspace.id, ctx.org_id, info=timing.cache)
    await attach_company_context(db, graph, ctx.workspace.id)
    timing.add("workspace", timing.clock() - started)
    return graph


def _server_error(exc: BaseException) -> dict[str, Any]:
    detail = error_detail(exc)
    logger.exception("ask failed before/around the model call: %s", detail)
    return {**_fallback("server_error", [], detail), "steps": [reason_step("server_error", detail)]}


async def _take_ai_question(db: AsyncSession, ctx: TenancyContext, question: str) -> dict[str, Any] | None:
    """Count this AI question against the org's monthly allowance (server-side, before any model call).
    Returns the "limit" fallback payload when the month is used up; None to go ahead. Questions the
    model never sees (blank, no workspace, no model configured) are not counted."""
    if not question.strip() or not ctx.workspace or not is_configured():
        return None
    quota = await take_question(db, ctx.org_id, ctx.org.plan)
    await db.commit()  # the streaming body runs after this session is closed
    if quota.allowed:
        return None
    return {**_fallback("limit", []), "quota": quota.as_dict(), "steps": []}


async def _one_final(payload: dict[str, Any]):
    yield {"event": "final", "data": payload}


async def _steps_then_final(payload: dict[str, Any]):
    for item in payload.get("steps") or []:
        yield {"event": "step", "data": item}
    yield {"event": "final", "data": {k: v for k, v in payload.items() if k != "steps"}}


@router.post("/ask/stream")
async def ask_stream(
    body: AskRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """POST /ask as Server-Sent Events: live working steps, then checked text, then the same final
    payload. See app/ai/ask/stream.py for the frames. The workspace graph is read here, before the
    response starts, because the request's DB session is closed once the streaming body runs."""
    timing = AskTiming()
    await ctx.require_read(db)
    headers = {"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"}
    try:
        # Workspace before the quota commit: on Vercel (NullPool) the commit closes the connection,
        # and the next query pays a fresh connect (~0.4s), which is what "workspace 0.5s (cached)" was.
        timing.add("auth", timing.total)
        graph = await _load_for_ask(db, ctx, body.question, timing)
        quota_started = timing.clock()
        over = await _take_ai_question(db, ctx, body.question)
        timing.add("quota", timing.clock() - quota_started)
        if over is not None:
            return StreamingResponse(ask_events(_one_final(over)), media_type="text/event-stream", headers=headers)
    except Exception as exc:
        payload = _server_error(exc)
        return StreamingResponse(ask_events(_steps_then_final(payload)), media_type="text/event-stream", headers=headers)
    return StreamingResponse(
        stream_ask(None, ctx, body.question, graph=graph, context=[turn.model_dump() for turn in body.context], timing=timing),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


@router.post("/chat")
async def chat(
    body: ChatRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    await ctx.require_read(db)
    assert_plan_allows_ai_chat(ctx.org.plan)
    context = await build_workspace_context_graph(ctx, db)

    return StreamingResponse(
        stream_chat(context, [m.model_dump() for m in body.messages]),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/ingest")
async def ingest(
    body: IngestRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    await ctx.require_permission(db, "extraction.run")
    await require_limit(db, ctx.org_id, "ai_extractions_per_month", pending_delta=1)
    payload = await extract_from_text(body.text)
    await log_audit(
        db,
        org_id=ctx.org_id,
        actor_user_id=ctx.user_id,
        action="extraction.run",
        target_type="workspace",
        target_id=ctx.workspace.id if ctx.workspace else None,
    )
    await db.commit()
    return payload.model_dump()


class IngestCommitItem(BaseModel):
    local_id: str
    type: str
    name: str
    description: str | None = None
    properties: dict = {}


class IngestCommitRelationship(BaseModel):
    type: str
    from_local_id: str
    to_local_id: str
    attributes: dict = {}


class IngestCommitRequest(BaseModel):
    objects: list[IngestCommitItem]
    relationships: list[IngestCommitRelationship]


@router.post("/ingest/commit")
async def ingest_commit(
    body: IngestCommitRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    await ctx.require_permission(db, "object.create")
    assert ctx.workspace
    # Ingest can create apps/AI agents: those count; everything else is unlimited.
    await require_object_room(db, ctx.org_id, ctx.workspace.id, adding=counted_types(item.type for item in body.objects))

    local_id_to_db_id: dict[str, uuid.UUID] = {}
    created_objects = []

    for item in body.objects:
        obj = MinEAObject(
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            type=item.type,
            name=item.name,
            description=item.description,
            properties=item.properties,
            source="ai_extraction",
            confidence=0.85,
            created_by=ctx.user_id,
        )
        db.add(obj)
        await db.flush()
        local_id_to_db_id[item.local_id] = obj.id
        created_objects.append(str(obj.id))

    created_rels = []
    for rel in body.relationships:
        from_id = local_id_to_db_id.get(rel.from_local_id)
        to_id = local_id_to_db_id.get(rel.to_local_id)
        if not from_id or not to_id:
            continue

        from_obj = next((o for o in body.objects if o.local_id == rel.from_local_id), None)
        to_obj = next((o for o in body.objects if o.local_id == rel.to_local_id), None)
        if not from_obj or not to_obj:
            continue

        if not triple_allowed(rel.type, from_obj.type, to_obj.type):
            continue

        r = Relationship(
            workspace_id=ctx.workspace.id,
            org_id=ctx.org_id,
            type=rel.type,
            from_object_id=from_id,
            from_type=from_obj.type,
            to_object_id=to_id,
            to_type=to_obj.type,
            attributes=rel.attributes,
            created_by=ctx.user_id,
        )
        stored, created = await save_relationship(db, r)
        if created:
            created_rels.append(str(stored.id))

    await db.commit()
    return {"created_objects": created_objects, "created_relationships": created_rels}


@router.post("/insights/generate")
async def trigger_insights(
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    await ctx.require_permission(db, "extraction.run")
    assert ctx.workspace
    insights = await generate_insights(ctx.workspace.id, ctx.org_id, db)
    return {"generated": len(insights)}


@router.get("/insights")
async def list_insights(
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    await ctx.require_read(db)
    assert ctx.workspace

    result = await db.execute(
        select(AiInsight)
        .where(
            AiInsight.workspace_id == ctx.workspace.id,
            AiInsight.org_id == ctx.org_id,
        )
        .order_by(AiInsight.created_at.desc())
    )
    insights = result.scalars().all()
    analysed_at = insights[0].created_at.isoformat() if insights else None
    return {
        "insights": [insight_to_dict(i) for i in insights],
        "analysed_at": analysed_at,
        "count": len(insights),
    }


@router.get("/governance/pii-agents")
async def pii_agents(
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    await ctx.require_read(db)
    assert ctx.workspace

    pii_data_objects_result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.workspace_id == ctx.workspace.id,
            MinEAObject.type == "data_object",
            MinEAObject.properties["classification"].astext == "pii",
        )
    )
    pii_obj_ids = {str(o.id) for o in pii_data_objects_result.scalars().all()}
    if not pii_obj_ids:
        return []

    tool_rels_result = await db.execute(
        select(Relationship).where(
            Relationship.workspace_id == ctx.workspace.id,
            Relationship.type == "accesses",
            Relationship.to_object_id.in_([uuid.UUID(oid) for oid in pii_obj_ids]),
        )
    )
    tool_ids = {str(r.from_object_id) for r in tool_rels_result.scalars().all()}
    if not tool_ids:
        return []

    agent_rels_result = await db.execute(
        select(Relationship).where(
            Relationship.workspace_id == ctx.workspace.id,
            Relationship.type == "can_call",
            Relationship.to_object_id.in_([uuid.UUID(tid) for tid in tool_ids]),
        )
    )
    agent_ids = {str(r.from_object_id) for r in agent_rels_result.scalars().all()}
    if not agent_ids:
        return []

    agents_result = await db.execute(
        select(MinEAObject).where(MinEAObject.id.in_([uuid.UUID(aid) for aid in agent_ids]))
    )
    agents = agents_result.scalars().all()
    return [{"id": str(a.id), "name": a.name, "properties": a.properties} for a in agents]


@router.get("/governance/autonomous-risks")
async def autonomous_risks(
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    await ctx.require_read(db)
    assert ctx.workspace

    autonomous_agents_result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.workspace_id == ctx.workspace.id,
            MinEAObject.type == "agent",
            MinEAObject.properties["autonomy_level"].astext == "act_autonomously",
        )
    )
    autonomous_agents = autonomous_agents_result.scalars().all()
    agent_ids = [a.id for a in autonomous_agents]
    if not agent_ids:
        return []

    tool_rels_result = await db.execute(
        select(Relationship).where(
            Relationship.workspace_id == ctx.workspace.id,
            Relationship.type == "can_call",
            Relationship.from_object_id.in_(agent_ids),
        )
    )
    tool_ids = {str(r.to_object_id) for r in tool_rels_result.scalars().all()}
    if not tool_ids:
        return []

    irreversible_tools_result = await db.execute(
        select(MinEAObject).where(
            MinEAObject.id.in_([uuid.UUID(tid) for tid in tool_ids]),
            MinEAObject.properties["reversibility"].astext == "irreversible",
        )
    )
    irreversible_tools = irreversible_tools_result.scalars().all()
    return [{"id": str(t.id), "name": t.name, "properties": t.properties} for t in irreversible_tools]


class DataModelSuggestRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=2000)


@router.post("/data-model-suggest")
async def data_model_suggest(
    body: DataModelSuggestRequest,
    ctx: TenancyContext = Depends(get_workspace_context),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    await ctx.require_write(db)
    assert_plan_allows_ai_data_model(ctx.org.plan)
    assert ctx.workspace
    try:
        return await suggest_data_model(db, ctx.workspace.id, ctx.org_id, body.prompt)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
