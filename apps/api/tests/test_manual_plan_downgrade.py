"""Downgrade safeguards for platform-admin manual plan changes."""

import uuid

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from app.auth import AuthContext, get_auth_context
from app.database import get_db
from app.routers import platform_admin, platform_catalog
from app.services import manual_plan as mp
from tests.test_manual_plan import _run, _seed, pg


@pytest.mark.parametrize(
    "before,after,expected",
    [
        ("free", "starter", False),
        ("free", "business", False),
        ("starter", "business", False),
        ("business", "starter", True),
        ("business", "free", True),
        ("starter", "free", True),
        ("business", "business", False),
        ("team", "starter", True),
        ("team", "business", False),
        ("growth", "starter", True),
        (None, "free", False),
    ],
)
def test_downgrade_detection(before, after, expected):
    assert mp.is_downgrade(before, after) is expected


def test_preview_endpoint_is_platform_admin_only():
    route = next(r for r in platform_admin.router.routes if r.path.endswith("/plan/downgrade-preview"))
    assert platform_catalog.require_platform_admin in [d.call for d in route.dependant.dependencies]
    assert route.methods == {"GET"}


def _scenario(fn, monkeypatch):
    async def run(db):
        ids, tag = await _seed(db)
        ids["extra"] = [uuid.uuid4(), uuid.uuid4()]
        state = {"user": AuthContext(f"admin-{tag}", f"downgrade-admin-{tag}@dev.local", True)}
        monkeypatch.setenv("PLATFORM_ADMIN_EMAILS", state["user"].email)

        async def verified(db, uid):
            return {"email_verified": True}

        monkeypatch.setattr(platform_catalog, "get_auth_status", verified)
        app = FastAPI()
        app.include_router(platform_admin.router, prefix="/api/v1")

        async def session():
            try:
                yield db
                await db.commit()
            except Exception:
                await db.rollback()
                raise

        app.dependency_overrides[get_db] = session
        app.dependency_overrides[get_auth_context] = lambda: state["user"]
        client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        path = f"/api/v1/platform/admin/orgs/org-{tag}/plan"

        async def post(**body):
            return await client.post(path, json=body)

        async def preview(plan):
            return await client.get(path + "/downgrade-preview", params={"plan": plan})

        try:
            await fn(db, ids, tag, post, preview, state, client)
        finally:
            await client.aclose()
            await db.rollback()
            for table in ("share_links", "invites", "ai_question_usage", "objects", "audit_log"):
                await db.execute(text(f"DELETE FROM {table} WHERE org_id = :o"), ids)
            await db.execute(text("DELETE FROM workspace_memberships WHERE workspace_id IN (SELECT id FROM workspaces WHERE org_id = :o)"), ids)
            await db.execute(text("DELETE FROM workspaces WHERE org_id = :o"), ids)
            await db.execute(text("DELETE FROM orgs WHERE id = :o"), ids)
            for uid in [ids["u"], ids["a"], *ids["extra"]]:
                await db.execute(text("DELETE FROM users WHERE id = :id"), {"id": uid})
            await db.commit()

    _run(run)


async def _plan(db, ids):
    return (await db.execute(text("SELECT plan FROM orgs WHERE id = :o"), ids)).scalar_one()


async def _audits(db, ids):
    return list((await db.execute(
        text("SELECT metadata FROM audit_log WHERE org_id = :o AND action = 'billing.manual_plan'"), ids
    )).scalars())


async def _usage(db, ids, tag):
    w1, w2 = uuid.uuid4(), uuid.uuid4()
    for i, w in enumerate((w1, w2)):
        await db.execute(text("INSERT INTO workspaces (id, org_id, name, slug) VALUES (:w, :o, :n, :s)"),
                         {"w": w, "o": ids["o"], "n": f"Workspace {i+1}", "s": f"w{i+1}"})
    for i, (uid, role) in enumerate(zip(ids["extra"], ("member", "viewer"))):
        await db.execute(text("INSERT INTO users (id, firebase_uid, email) VALUES (:id, :f, :e)"),
                         {"id": uid, "f": f"extra-{i}-{tag}", "e": f"extra-{i}-{tag}@example.com"})
        await db.execute(text("INSERT INTO workspace_memberships (user_id, workspace_id, role) VALUES (:u, :w, :r)"),
                         {"u": uid, "w": w1, "r": role})
    await db.execute(text("""INSERT INTO invites (id, org_id, email, role, expires_at, token_hash, status)
                             VALUES (:id, :o, :e, 'admin', now() + interval '7 days', :t, 'pending')"""),
                     {"id": uuid.uuid4(), "o": ids["o"], "e": f"invited-{tag}@example.com", "t": uuid.uuid4().hex})
    rows = [("agent" if i == 0 else "application", "{}") for i in range(26)]
    rows += [
        ("vendor", "{}"),
        ("reference_architecture", '{"blueprint_family_id":"one"}'),
        ("reference_architecture", '{"blueprint_family_id":"one"}'),
        ("reference_architecture", "{}"),
        ("reference_architecture", '{"architecture_kind":"system_architecture"}'),
    ]
    for i, (kind, props) in enumerate(rows):
        await db.execute(text("INSERT INTO objects (id, workspace_id, org_id, type, name, properties) VALUES (:id,:w,:o,:t,:n,CAST(:p AS jsonb))"),
                         {"id": uuid.uuid4(), "w": w1, "o": ids["o"], "t": kind, "n": f"Object {i}", "p": props})
    for status in ("active", "active", "revoked"):
        await db.execute(text("""INSERT INTO share_links (id, token_hash, org_id, workspace_id, resource_type, resource_key, title, status, expires_at)
                                 VALUES (:id,:t,:o,:w,'view','views/products','Share',:s,now() + interval '7 days')"""),
                         {"id": uuid.uuid4(), "t": uuid.uuid4().hex, "o": ids["o"], "w": w1, "s": status})
    await db.commit()


@pg
@pytest.mark.parametrize("steps", [["starter", "business"], ["business"]])
def test_upgrades_need_no_reason_or_confirmation(steps, monkeypatch):
    async def run(db, ids, tag, post, preview, state, client):
        for plan in steps:
            res = await post(plan=plan)
            assert res.status_code == 200, res.text
            assert await _plan(db, ids) == plan
        audits = await _audits(db, ids)
        assert len(audits) == len(steps)
        for audit in audits:
            assert set(audit) == {"from", "to", "reason", "actor_email"}
            assert audit["reason"] == ""

    _scenario(run, monkeypatch)


@pg
@pytest.mark.parametrize("before,after", [("business", "starter"), ("business", "free"), ("starter", "free")])
def test_downgrade_requires_reason_and_exact_name_and_records_impact(before, after, monkeypatch):
    async def run(db, ids, tag, post, preview, state, client):
        name = f"Org {tag}"
        await _usage(db, ids, tag)
        assert (await post(plan=before)).status_code == 200

        res = await preview(after)
        assert res.status_code == 200, res.text
        data = res.json()
        assert (data["from"], data["to"]) == (before, after)
        usage = {u["key"]: u for u in data["usage"]}
        # Owner + editor + pending invite; viewers are free.
        assert (usage["max_editor_seats"]["current"], usage["max_editor_seats"]["limit"], usage["max_editor_seats"]["over"]) == (3, 1, 2)
        if after == "free":
            assert (usage["max_objects_per_workspace"]["current"], usage["max_objects_per_workspace"]["over"]) == (26, 1)
            assert (usage["max_reference_architectures"]["current"], usage["max_reference_architectures"]["over"]) == (2, 1)
            assert usage["max_workspaces"]["over"] == 1
            assert usage["max_active_share_links"]["current"] == 2
            assert set(data["features_lost"]) >= {"AI chat", "AI Data Model Builder", "Inviting teammates"}
        else:
            assert usage["max_objects_per_workspace"]["limit"] is None
            assert usage["max_reference_architectures"]["limit"] is None
            assert data["features_lost"] == ["4 hours of onboarding"]
            assert any("AI answers" in r for r in data["reductions"])
        assert await _plan(db, ids) == before
        assert len(await _audits(db, ids)) == 1

        rejected = [
            ({}, "reason_required"),
            ({"reason": "   too short   ", "confirm_name": name}, "reason_required"),
            ({"reason": "Pilot has ended"}, "confirm_name_mismatch"),
            ({"reason": "Pilot has ended", "confirm_name": name.lower()}, "confirm_name_mismatch"),
            ({"reason": "Pilot has ended", "confirm_name": name + " "}, "confirm_name_mismatch"),
        ]
        for body, code in rejected:
            res = await post(plan=after, **body)
            assert res.status_code == 422, res.text
            assert res.json()["detail"]["code"] == code
            assert res.json()["detail"]["message"]
            assert await _plan(db, ids) == before
        assert len(await _audits(db, ids)) == 1

        res = await post(plan=after, reason="  1234567890  ", confirm_name=name)
        assert res.status_code == 200, res.text
        assert await _plan(db, ids) == after
        audit = next(a for a in await _audits(db, ids) if a.get("direction") == "downgrade")
        assert (audit["reason"], audit["from"], audit["to"]) == ("1234567890", before, after)
        assert audit["impact"]["features_lost"] == data["features_lost"]
        assert audit["impact"]["usage"][0]["current"] == 3
        assert audit["impact"]["usage"][0]["over"] == 2

    _scenario(run, monkeypatch)


@pg
def test_stripe_and_non_admin_remain_blocked(monkeypatch):
    async def run(db, ids, tag, post, preview, state, client):
        assert (await post(plan="business")).status_code == 200
        assert (await preview("business")).status_code == 422
        assert (await preview("team")).status_code == 422
        missing = await client.get("/api/v1/platform/admin/orgs/no-such-org/plan/downgrade-preview?plan=free")
        assert missing.status_code == 404

        admin = state["user"]
        state["user"] = AuthContext(f"uid-{tag}", f"owner-{tag}@example.com", True)
        assert (await preview("free")).status_code == 403
        assert (await post(plan="free", reason="Pilot has ended", confirm_name=f"Org {tag}")).status_code == 403
        state["user"] = admin

        await db.execute(text("UPDATE orgs SET stripe_subscription_id = 'sub_test' WHERE id = :o"), ids)
        await db.commit()
        for body in ({"plan": "free"}, {"plan": "free", "reason": "Pilot has ended", "confirm_name": f"Org {tag}"}):
            res = await post(**body)
            assert res.status_code == 409 and res.json()["detail"]["code"] == "stripe_subscription"
        res = await preview("starter")
        assert res.status_code == 409 and res.json()["detail"]["code"] == "stripe_subscription"
        assert await _plan(db, ids) == "business"
        assert len(await _audits(db, ids)) == 1

    _scenario(run, monkeypatch)
