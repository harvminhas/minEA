"""Organization display-name changes. Database tests use a migrated scratch Postgres only."""
import asyncio
import os
import uuid

import pytest
from pydantic import ValidationError

from app.schemas.tenancy import OrgUpdate

DB_URL = os.getenv("ERASE_TEST_DATABASE_URL")
pg = pytest.mark.skipif(not DB_URL, reason="set ERASE_TEST_DATABASE_URL to a migrated scratch Postgres")


def test_org_update_trims_name():
    assert OrgUpdate(name="  New Name  ").name == "New Name"
    assert OrgUpdate(name="a" * 255).name == "a" * 255
    assert OrgUpdate(name="  " + "a" * 255 + "  ").name == "a" * 255


@pytest.mark.parametrize("body", [{}, {"name": ""}, {"name": " \t\n "}, {"name": None}, {"name": 123}, {"name": "a" * 256}])
def test_org_update_rejects_invalid_names(body):
    with pytest.raises(ValidationError):
        OrgUpdate.model_validate(body)


@pg
def test_org_rename_permissions_and_stable_identifiers():
    from httpx import ASGITransport, AsyncClient
    from sqlalchemy import text
    from sqlalchemy.engine import make_url
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

    assert make_url(DB_URL).host in {"127.0.0.1", "localhost", "::1"}

    from app.auth import AuthContext, get_auth_context
    from app.database import get_db
    from app.main import app

    async def go():
        engine = create_async_engine(DB_URL)
        tag = uuid.uuid4().hex[:8]
        org, ws = uuid.uuid4(), uuid.uuid4()
        slug = "rename-" + tag
        users = {role: uuid.uuid4() for role in ("owner", "admin", "member", "viewer", "outsider")}
        current = {"role": "owner"}

        async with AsyncSession(engine, expire_on_commit=False) as db:
            await db.execute(text("INSERT INTO orgs (id, name, slug) VALUES (:o, 'Original', :s)"), {"o": org, "s": slug})
            await db.execute(text("INSERT INTO workspaces (id, org_id, name, slug) VALUES (:w, :o, 'Default', 'default')"), {"w": ws, "o": org})
            for role, uid in users.items():
                await db.execute(
                    text("INSERT INTO users (id, firebase_uid, email) VALUES (:u, :f, :e)"),
                    {"u": uid, "f": f"{role}-{tag}", "e": f"{role}-{tag}@example.com"},
                )
                if role != "outsider":
                    await db.execute(
                        text("INSERT INTO org_memberships (user_id, org_id, role) VALUES (:u, :o, :r)"),
                        {"u": uid, "o": org, "r": "member" if role == "viewer" else role},
                    )
            # A workspace admin who is only an org member still cannot rename the org.
            await db.execute(
                text("INSERT INTO workspace_memberships (user_id, workspace_id, role) VALUES (:u, :w, 'admin')"),
                {"u": users["member"], "w": ws},
            )
            await db.execute(
                text("INSERT INTO workspace_memberships (user_id, workspace_id, role) VALUES (:u, :w, 'viewer')"),
                {"u": users["viewer"], "w": ws},
            )
            await db.commit()

        async def scratch_db():
            async with AsyncSession(engine, expire_on_commit=False) as session:
                try:
                    yield session
                    await session.commit()
                except Exception:
                    await session.rollback()
                    raise

        def auth():
            role = current["role"]
            return AuthContext(f"{role}-{tag}", email=f"{role}-{tag}@example.com", email_verified=True)

        app.dependency_overrides[get_db] = scratch_db
        app.dependency_overrides[get_auth_context] = auth
        try:
            url = f"/api/v1/orgs/{slug}"
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as client:
                before = await client.get(url)
                assert before.status_code == 200, before.text

                expected = "Original"
                for role in ("owner", "admin"):
                    current["role"] = role
                    expected = f"Renamed by {role}"
                    res = await client.patch(url, json={
                        "name": f"  {expected}  ",
                        "slug": "changed-slug",
                        "id": str(uuid.uuid4()),
                    })
                    assert res.status_code == 200, res.text
                    got = await client.get(url)
                    assert got.status_code == 200, got.text
                    assert res.json() == got.json()
                    assert got.json()["name"] == expected
                    assert got.json()["id"] == str(org)
                    assert got.json()["slug"] == slug
                    assert got.json()["role"] == role
                    listed = await client.get("/api/v1/orgs")
                    assert [o["name"] for o in listed.json() if o["id"] == str(org)] == [expected]

                for body in ({}, {"name": ""}, {"name": "   "}, {"name": None}, {"name": "a" * 256}):
                    res = await client.patch(url, json=body)
                    assert res.status_code == 422, (body, res.text)

                for role in ("member", "viewer", "outsider"):
                    current["role"] = role
                    res = await client.patch(url, json={"name": "Not allowed"})
                    assert res.status_code == 403, (role, res.text)

                app.dependency_overrides.pop(get_auth_context)
                res = await client.patch(url, json={"name": "Anonymous"})
                assert res.status_code in (401, 403), res.text

            async with AsyncSession(engine) as db:
                row = (await db.execute(text("SELECT id, name, slug FROM orgs WHERE id = :o"), {"o": org})).one()
                assert (row.id, row.name, row.slug) == (org, expected, slug)
        finally:
            app.dependency_overrides.clear()
            async with AsyncSession(engine) as db:
                await db.execute(text("DELETE FROM orgs WHERE id = :o"), {"o": org})
                for uid in users.values():
                    await db.execute(text("DELETE FROM users WHERE id = :u"), {"u": uid})
                await db.commit()
            await engine.dispose()

    asyncio.run(go())
