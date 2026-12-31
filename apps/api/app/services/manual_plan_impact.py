"""Read-only impact of a manual plan downgrade, using the same counts as plan enforcement."""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.exc import ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.objects import Workspace
from app.models.shares import ShareLink
from app.models.tenancy import Org
from app.services import authorization as authz
from app.services import plan_features as pf
from app.services.ask_quota import read_quota
from app.services.licences import load_usage
from app.services.plans import PLAN_CATALOG
from app.utils.time import utc_now

SHARE_LABELS = {
    "view": "views",
    "roadmap": "roadmaps",
    "object": "objects",
    "capability_map": "capability maps",
    "capability_domain": "capability domains",
}


def _list(items: list[str]) -> str:
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


async def downgrade_impact(db: AsyncSession, org: Org, previous: str, target: str) -> dict:
    limits = pf.limits_for_plan(target, stripe_managed=True)
    label = PLAN_CATALOG[target]["label"]
    usage: list[dict] = []

    def add(key: str, name: str, current: int, cap: int | None, **extra) -> None:
        over = max(current - cap, 0) if cap is not None else 0
        allowed = "unlimited" if cap is None else f"{cap:,}"
        message = f"{name}: {current:,} in use; {label} allows {allowed}."
        if over:
            message += f" {over:,} over the limit."
        usage.append({"key": key, "label": name, "current": current, "limit": cap, "over": over, "message": message, **extra})

    licences = await load_usage(db, org.id)
    add(pf.EDITOR_SEATS_KEY, "Licences (including pending invites)", licences.used, limits.get(pf.EDITOR_SEATS_KEY))

    workspaces = (await db.execute(
        select(Workspace.id, Workspace.name).where(Workspace.org_id == org.id).order_by(Workspace.name, Workspace.id)
    )).all()
    workspace_caps = [c for c in (limits.get("max_workspaces"), pf.plan_max_own_workspaces(target)) if c is not None]
    workspace_cap = min(workspace_caps) if workspace_caps else None
    add("max_workspaces", "Workspaces", len(workspaces), workspace_cap)

    object_cap = limits.get("max_objects_per_workspace")
    largest = 0
    over_workspaces = []
    for ws in workspaces:
        count = await authz.count_workspace_objects(db, ws.id)
        largest = max(largest, count)
        if object_cap is not None and count > object_cap:
            over_workspaces.append((ws, count))
    if over_workspaces:
        for ws, count in over_workspaces:
            add("max_objects_per_workspace", f"Apps & AI agents in {ws.name}", count, object_cap, workspace_id=str(ws.id))
    else:
        add("max_objects_per_workspace", "Apps & AI agents in the largest workspace", largest, object_cap)

    refs = await pf.count_reference_architectures(db, org.id)
    add("max_reference_architectures", "Reference architectures", refs, pf.plan_max_reference_architectures(target))

    share_count = (await db.execute(
        select(func.count()).select_from(ShareLink).where(
            ShareLink.org_id == org.id, ShareLink.status == "active", ShareLink.expires_at > utc_now()
        )
    )).scalar_one()
    share_caps = [c for c in (limits.get("max_active_share_links"), pf.plan_max_active_share_links(target)) if c is not None]
    add("max_active_share_links", "Active share links", int(share_count), min(share_caps) if share_caps else None)

    pending = await authz._count_pending_invites(db, org.id)
    pending_cap = limits.get("max_pending_invites")
    if pending_cap is not None and pending > pending_cap:
        add("max_pending_invites", "Pending invites", pending, pending_cap)

    current_limits = pf.limits_for_plan(previous, stripe_managed=True)
    for key, role, name in (
        ("max_admins", "admin", "Admins"),
        ("max_members", "member", "Members"),
        ("max_viewers", "viewer", "Viewers"),
    ):
        cap = limits.get(key)
        before = current_limits.get(key)
        lowered = cap is not None and (before is None or cap < before)
        if lowered:
            count = await authz._count_role_usage(db, org.id, role)
            if count > cap:
                add(key, f"{name} (including pending invites)", count, cap)

    try:
        async with db.begin_nested():
            before_ai = await read_quota(db, org.id, previous)
            after_ai = await read_quota(db, org.id, target)
    except ProgrammingError:
        before_ai = after_ai = None

    reductions: list[str] = []
    ai_reductions: list[str] = []
    if before_ai is not None and after_ai is not None and before_ai.limit != after_ai.limit:
        a = "unlimited" if before_ai.limit is None else f"{before_ai.limit:,}"
        b = "unlimited" if after_ai.limit is None else f"{after_ai.limit:,}"
        reductions.append(f"AI answers per month: {a} → {b} ({after_ai.used:,} used this month)")
        ai_reductions.append(reductions[-1])
    if after_ai is not None and after_ai.limit is not None and after_ai.used > after_ai.limit:
        add("ai_questions_per_month", "AI answers this month", after_ai.used, after_ai.limit)

    before_limits = {
        "Workspaces": min([c for c in (current_limits.get("max_workspaces"), pf.plan_max_own_workspaces(previous)) if c is not None], default=None),
        "Apps & AI agents per workspace": current_limits.get("max_objects_per_workspace"),
        "Reference architectures": pf.plan_max_reference_architectures(previous),
        "Active share links": min([c for c in (current_limits.get("max_active_share_links"), pf.plan_max_active_share_links(previous)) if c is not None], default=None),
    }
    after_limits = {
        "Workspaces": workspace_cap,
        "Apps & AI agents per workspace": object_cap,
        "Reference architectures": pf.plan_max_reference_architectures(target),
        "Active share links": min(share_caps) if share_caps else None,
    }
    for name, before in before_limits.items():
        after = after_limits[name]
        if after is not None and (before is None or after < before):
            old = "unlimited" if before is None else f"{before:,}"
            reductions.append(f"{name}: {old} → {after:,}")

    lost: list[str] = []
    if pf.plan_allows_ai_chat(previous) and not pf.plan_allows_ai_chat(target):
        lost.append("AI chat")
    if pf.is_paid_plan(previous) and not pf.is_paid_plan(target):
        lost.append("AI Data Model Builder")
    if pf.plan_allows_invites(previous) and not pf.plan_allows_invites(target):
        lost.append("Inviting teammates")
    shared = sorted(
        t for t in pf.PLAN_SHARE_RESOURCE_TYPES.get(previous, set())
        if not pf.plan_allows_share(target, t)
    )
    if shared:
        lost.append("Sharing " + _list([SHARE_LABELS.get(t, t) for t in shared]))
    views = sorted(k for k in pf.PLAN_VIEW_KEYS.get(previous, pf.ALL_VIEW_KEYS) if not pf.plan_allows_view(target, k))
    if views:
        lost.append("Views: " + _list([v.split("/")[-1] for v in views]))
    old_hours = PLAN_CATALOG[previous].get("onboarding_hours") or 0
    new_hours = PLAN_CATALOG[target].get("onboarding_hours") or 0
    if new_hours < old_hours:
        if new_hours == 0:
            lost.append(f"{old_hours} hours of onboarding")
        else:
            reductions.append(f"Onboarding hours: {old_hours} → {new_hours}")

    return {
        "slug": org.slug,
        "name": org.name,
        "from": previous,
        "to": target,
        "usage": usage,
        "over_limit": [u["key"] for u in usage if u["over"]],
        "features_lost": lost,
        "reductions": reductions,
        "additional_reductions": ai_reductions,
    }
