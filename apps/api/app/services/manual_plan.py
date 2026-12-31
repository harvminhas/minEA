"""Platform admin: set an org's plan by hand (Free / Starter / Business).

Orgs with a Stripe subscription are blocked (cancel in Stripe first), otherwise the next
Stripe event would overwrite the change. Hand-set plans get the pack limits, same as Stripe
(stripe_managed=True: Business = 10 licences). Every change writes a billing.manual_plan audit row.
"""
from __future__ import annotations

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tenancy import Org
from app.services.audit import log_audit
from app.services.plan_apply import apply_plan_to_org
from app.services.plan_features import normalize_plan
from app.services.plans import PLAN_KEYS

MANUAL_ACTION = "billing.manual_plan"
HAND_PLANS = ("free", "starter", "business")
MAX_REASON = 200
MIN_DOWNGRADE_REASON = 10


class ManualPlanError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def is_downgrade(previous: str | None, target: str) -> bool:
    """Lower plan in the catalogue order: Free < Starter < Team < Business."""
    before, after = normalize_plan(previous), normalize_plan(target)
    return PLAN_KEYS.index(after) < PLAN_KEYS.index(before)


def _target(plan: str) -> str:
    target = (plan or "").strip().lower()
    if target not in HAND_PLANS:
        raise ManualPlanError(422, "bad_plan", "Choose Free, Starter or Business.")
    return target


async def preview_downgrade(db: AsyncSession, org_slug: str, plan: str) -> dict:
    """Read-only preview; no locks, no writes."""
    from app.services.manual_plan_impact import downgrade_impact
    from app.services.tenancy import _set_rls_org

    target = _target(plan)
    org = (await db.execute(select(Org).where(Org.slug == org_slug))).scalar_one_or_none()
    if not org:
        raise ManualPlanError(404, "org_not_found", "Org not found.")
    if org.stripe_subscription_id:
        raise ManualPlanError(409, "stripe_subscription", "This org pays through Stripe. Cancel in Stripe first.")
    previous = normalize_plan(org.plan)
    if not is_downgrade(previous, target):
        raise ManualPlanError(422, "not_downgrade", "This change is not a downgrade. Choose a lower plan to preview.")
    await _set_rls_org(db, org.id)
    return await downgrade_impact(db, org, previous, target)


async def set_plan_by_hand(
    db: AsyncSession,
    org_slug: str,
    plan: str,
    *,
    reason: str,
    admin_email: str,
    admin_uid: str,
    confirm_name: str | None = None,
) -> dict:
    target = (plan or "").strip().lower()
    if target not in HAND_PLANS:
        raise ManualPlanError(422, "bad_plan", "Choose Free, Starter or Business.")
    org = (await db.execute(select(Org).where(Org.slug == org_slug).with_for_update())).scalar_one_or_none()
    if not org:
        raise ManualPlanError(404, "org_not_found", "Org not found.")
    if org.stripe_subscription_id:
        raise ManualPlanError(409, "stripe_subscription", "This org pays through Stripe. Cancel in Stripe first.")
    previous = normalize_plan(org.plan)
    if previous == target:
        raise ManualPlanError(409, "same_plan", f"Already on {target.title()}.")
    downgrade = is_downgrade(previous, target)
    if downgrade:
        if len((reason or "").strip()) < MIN_DOWNGRADE_REASON:
            raise ManualPlanError(422, "reason_required", f"Enter a reason for the downgrade (at least {MIN_DOWNGRADE_REASON} characters).")
        if not confirm_name or confirm_name != org.name:
            raise ManualPlanError(422, "confirm_name_mismatch", "Type the org's exact name to confirm the downgrade.")
    from app.services.tenancy import _set_rls_org

    await _set_rls_org(db, org.id)
    impact = None
    if downgrade:
        from app.services.manual_plan_impact import downgrade_impact

        impact = await downgrade_impact(db, org, previous, target)
    actor = (await db.execute(text("SELECT id FROM users WHERE firebase_uid = :uid"), {"uid": admin_uid})).scalar_one_or_none()
    await apply_plan_to_org(db, org.id, target, stripe_managed=True)
    note = (reason or "").strip()[:MAX_REASON]
    metadata: dict = {"from": previous, "to": target, "reason": note, "actor_email": admin_email.strip().lower()}
    if impact is not None:
        metadata["direction"] = "downgrade"
        metadata["impact"] = {
            "usage": [{k: u[k] for k in ("key", "label", "current", "limit", "over")} for u in impact["usage"]],
            "features_lost": impact["features_lost"],
            "reductions": impact["reductions"],
        }
    await log_audit(
        db,
        org_id=org.id,
        actor_user_id=actor,
        action=MANUAL_ACTION,
        target_type="org",
        target_id=org.id,
        metadata=metadata,
    )
    await db.commit()
    return {"slug": org.slug, "plan": target, "previous": previous, "manual": {"by": admin_email.strip().lower(), "reason": note}}
