"""Resolving many glades at once must answer exactly what resolving each one answers.

The list, the trash and the search each asked `resolve_role` once per glade. They now ask
once for all of them, and that is only acceptable if nobody sees one glade more, one glade
fewer, or a different role. So the rule is pinned three ways: against `resolve_role`
itself, against a table written out by hand (two functions sharing a bug would agree with
each other), and through the routes people actually use.
"""

import asyncio
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import Any

import asyncpg
import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.testclient import TestClient

from tests.conftest import TEST_DATABASE_URL, Actor, _asyncpg_dsn
from tests.test_api_tokens import _as_token, _classic, _fine, _mint
from tests.test_search import _doc_with, _index, _store


def _sql(statement: str, *args: Any) -> None:
    async def run() -> None:
        conn = await asyncpg.connect(_asyncpg_dsn(TEST_DATABASE_URL))
        try:
            await conn.execute(statement, *args)
        finally:
            await conn.close()

    asyncio.run(run())


@dataclass
class World:
    """One person, and a glade for every way they can or cannot reach one."""

    me: Actor
    #: Glade name -> id, and the role this person should have on it (None for no access).
    ids: dict[str, str] = field(default_factory=dict)
    expected: dict[str, str | None] = field(default_factory=dict)
    trashed: set[str] = field(default_factory=set)


@pytest.fixture
def world(client: TestClient, make_user: Any) -> World:
    me: Actor = make_user("Me")
    member_of: Actor = make_user("Member workspace")
    admin_of: Actor = make_user("Admin workspace")
    stranger: Actor = make_user("Stranger")
    built = World(me=me)

    for host, role in ((member_of, "member"), (admin_of, "admin")):
        _sql(
            "insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)",
            uuid.UUID(host.workspace_id),
            uuid.UUID(me.user_id),
            role,
        )

    # name, whose workspace, direct role, what it should come to
    cases: list[tuple[str, Actor, str | None, str | None]] = [
        ("mine", me, None, "owner"),
        ("as member", member_of, None, "editor"),
        ("as admin", admin_of, None, "owner"),
        ("direct viewer", stranger, "viewer", "viewer"),
        ("direct commenter", stranger, "commenter", "commenter"),
        ("direct editor", stranger, "editor", "editor"),
        ("direct owner", stranger, "owner", "owner"),
        ("member and viewer", member_of, "viewer", "editor"),
        ("member and owner", member_of, "owner", "owner"),
        ("none", stranger, None, None),
    ]
    for prefix in ("", "trashed "):
        for name, host, direct, expected in cases:
            title = prefix + name
            board_id = host.create_board(title)
            built.ids[title] = board_id
            built.expected[title] = expected
            if direct is not None:
                _sql(
                    "insert into board_members (board_id, user_id, role) values ($1, $2, $3)",
                    uuid.UUID(board_id),
                    uuid.UUID(me.user_id),
                    direct,
                )
            if prefix:
                gone = client.delete(f"/api/v1/boards/{board_id}", headers=host.auth)
                assert gone.status_code == 204, gone.text
                built.trashed.add(title)
    return built


@pytest.fixture
def queries(client: TestClient) -> Iterator[Callable[[Callable[[], Any]], int]]:
    """Counts the SQL statements the app issues while something runs."""
    from app.db import engine

    seen = [0]

    def count(*_: Any) -> None:
        seen[0] += 1

    event.listen(engine.sync_engine, "before_cursor_execute", count)

    def measure(action: Callable[[], Any]) -> int:
        seen[0] = 0
        action()
        return seen[0]

    yield measure
    event.remove(engine.sync_engine, "before_cursor_execute", count)


# --- the function -------------------------------------------------------------------


@pytest.mark.parametrize("include_deleted", [False, True])
def test_the_bulk_answer_is_the_single_answer(world: World, include_deleted: bool) -> None:
    from app.services.permissions import resolve_role, resolve_roles

    me = uuid.UUID(world.me.user_id)
    unknown = uuid.uuid4()
    ids = [*(uuid.UUID(value) for value in world.ids.values()), unknown]

    async def run() -> tuple[dict[uuid.UUID, Any], dict[uuid.UUID, Any]]:
        engine = create_async_engine(TEST_DATABASE_URL)
        try:
            async with async_sessionmaker(engine)() as session:
                bulk = await resolve_roles(
                    session, user_id=me, board_ids=ids, include_deleted=include_deleted
                )
                single = {
                    board_id: await resolve_role(
                        session, user_id=me, board_id=board_id, include_deleted=include_deleted
                    )
                    for board_id in ids
                }
                return bulk, single
        finally:
            await engine.dispose()

    bulk, single = asyncio.run(run())

    assert {board_id: bulk.get(board_id) for board_id in ids} == single
    # And both against the table, so agreeing on a wrong answer is still a failure.
    for title, board_id in world.ids.items():
        hidden = title in world.trashed and not include_deleted
        assert bulk.get(uuid.UUID(board_id)) == (None if hidden else world.expected[title]), title
    # Absent, not present as None: a caller that iterates must not meet a refused glade.
    assert None not in bulk.values()
    assert unknown not in bulk
    assert uuid.UUID(world.ids["none"]) not in bulk


def test_asking_about_nothing_answers_nothing(world: World) -> None:
    from app.services.permissions import resolve_roles

    async def run() -> dict[uuid.UUID, Any]:
        engine = create_async_engine(TEST_DATABASE_URL)
        try:
            async with async_sessionmaker(engine)() as session:
                return await resolve_roles(
                    session, user_id=uuid.UUID(world.me.user_id), board_ids=[]
                )
        finally:
            await engine.dispose()

    assert asyncio.run(run()) == {}


# --- the routes ---------------------------------------------------------------------


def _listed(client: TestClient, actor: Actor, path: str = "/api/v1/boards") -> dict[str, str]:
    response = client.get(path, headers=actor.auth)
    assert response.status_code == 200, response.text
    return {board["title"]: board["role"] for board in response.json()}


def test_the_list_is_every_reachable_glade_with_its_role(client: TestClient, world: World) -> None:
    assert _listed(client, world.me) == {
        title: role
        for title, role in world.expected.items()
        if role is not None and title not in world.trashed
    }


def test_the_trash_is_only_what_the_caller_owns(client: TestClient, world: World) -> None:
    assert _listed(client, world.me, "/api/v1/boards/trash") == {
        title: "owner" for title in world.trashed if world.expected[title] == "owner"
    }


def test_a_classic_token_lists_what_its_owner_does(client: TestClient, world: World) -> None:
    raw = _classic(client, world.me)["token"]
    assert _listed(client, _as_token(client, world.me, raw)) == _listed(client, world.me)


def test_a_fine_grained_token_lists_only_what_it_names(client: TestClient, world: World) -> None:
    """Including when a named glade has since gone, or stopped being the owner's to see."""
    named = ["mine", "as member", "direct viewer", "direct editor", "as admin"]
    created = _fine(client, world.me, {world.ids[title]: {"read", "edit"} for title in named})
    holder = _as_token(client, world.me, created["token"])
    assert set(_listed(client, holder)) == set(named)

    _sql(
        "delete from board_members where board_id = $1 and user_id = $2",
        uuid.UUID(world.ids["direct editor"]),
        uuid.UUID(world.me.user_id),
    )
    _sql("update boards set deleted_at = now() where id = $1", uuid.UUID(world.ids["mine"]))
    assert set(_listed(client, holder)) == {"as member", "direct viewer", "as admin"}


def test_a_fine_grained_token_naming_nothing_lists_nothing(
    client: TestClient, world: World
) -> None:
    """An empty set of grants is no access. For a classic token the same emptiness is all."""
    created = _mint(client, world.me, {"kind": "fine_grained", "grants": [], "can_create": True})
    assert _listed(client, _as_token(client, world.me, created["token"])) == {}


def test_search_finds_exactly_the_reachable_glades(client: TestClient, world: World) -> None:
    for title, board_id in world.ids.items():
        _store(board_id, _doc_with(f"marmalade {title}"))
    _sql(
        "update boards set password_hash = 'x', password_version = 1 where id = $1",
        uuid.UUID(world.ids["as admin"]),
    )
    _index()

    response = client.get("/api/v1/boards/search?q=marmalade", headers=world.me.auth)
    assert response.status_code == 200, response.text
    titles = {board_id: title for title, board_id in world.ids.items()}
    assert {titles[hit["id"]] for hit in response.json()} == {
        title
        for title, role in world.expected.items()
        if role is not None and title not in world.trashed and title != "as admin"
    }


# --- the reason for all this --------------------------------------------------------


def test_the_cost_does_not_grow_with_the_number_of_glades(
    client: TestClient, owner: Actor, queries: Callable[[Callable[[], Any]], int]
) -> None:
    def grow(count: int) -> list[str]:
        live = [owner.create_board(f"live {uuid.uuid4().hex}") for _ in range(count)]
        for board_id in live:
            _store(board_id, _doc_with("marmalade"))
        for _ in range(count):
            gone = owner.create_board("gone")
            assert client.delete(f"/api/v1/boards/{gone}", headers=owner.auth).status_code == 204
        _index()
        return live

    def costs(live: list[str]) -> dict[str, int]:
        token = _fine(client, owner, {board_id: {"read"} for board_id in live})["token"]
        holder = _as_token(client, owner, token)

        def get(path: str, actor: Actor, at_least: int) -> int:
            def action() -> None:
                response = client.get(path, headers=actor.auth)
                assert response.status_code == 200, response.text
                assert len(response.json()) >= at_least

            return queries(action)

        return {
            "list": get("/api/v1/boards", owner, len(live)),
            "trash": get("/api/v1/boards/trash", owner, len(live)),
            "search": get("/api/v1/boards/search?q=marmalade", owner, len(live)),
            "list by token": get("/api/v1/boards", holder, len(live)),
        }

    few = grow(1)
    first = costs(few)
    many = [*few, *grow(11)]
    assert costs(many) == first
