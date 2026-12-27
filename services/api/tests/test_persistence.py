"""Durability of the CRDT log, and the compaction transaction from ARCHITECTURE 3."""

import asyncio
import time
import uuid
from typing import Any

import anyio
import asyncpg
import pytest
from pycrdt import Channel, Doc
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.testclient import TestClient

from tests import ywire
from tests.conftest import TEST_DATABASE_URL, Actor, _asyncpg_dsn
from tests.wsclient import (
    board_objects,
    drain_until_update,
    make_update,
    write_object,
    ws_url,
)


def compact(board_id: str) -> int:
    """Run compaction the way the M5 worker will: its own loop, its own engine.

    The API's engine is bound to the TestClient's event loop, and an asyncpg pool
    cannot be shared across loops.
    """
    from app.realtime.ystore import compact_board

    async def run() -> int:
        engine = create_async_engine(TEST_DATABASE_URL)
        try:
            return await compact_board(uuid.UUID(board_id), async_sessionmaker(engine))
        finally:
            await engine.dispose()

    return asyncio.run(run())


def _count_updates(board_id: str) -> int:
    async def run() -> int:
        conn = await asyncpg.connect(_asyncpg_dsn(TEST_DATABASE_URL))
        try:
            value: int = await conn.fetchval(
                "select count(*) from board_updates where board_id = $1", uuid.UUID(board_id)
            )
            return value
        finally:
            await conn.close()

    return asyncio.run(run())


def test_last_client_disconnect_persists_the_update(client: TestClient, owner: Actor) -> None:
    """A write followed immediately by a disconnect must survive.

    This is the regression test for the cancellation race in PostgresYStore.write.
    YRoom spawns the store write on the room's task group, and stopping the room -
    which auto_clean_rooms does the moment the last client leaves - cancels that group
    without waiting. Without the shield in `write`, this test finds zero rows.

    It is the ordinary case, not an exotic one: a user makes an edit and closes the
    tab. ARCHITECTURE 6 requires persistence on last-client-disconnect precisely here.
    """
    board_id = owner.create_board()
    write_object(client, owner, board_id, alpha={"id": "alpha", "type": "rect"})

    assert _count_updates(board_id) > 0, "update lost between the last write and disconnect"
    assert "alpha" in board_objects(client, owner, board_id)


def test_reopening_waits_for_a_save_still_in_flight(
    client: TestClient, owner: Actor, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A board reopened during the last save must show what that save holds.

    The shield in `write` keeps the save alive after the room is gone, but nothing made
    the next room wait for it, so a quick reopen rebuilt the board from the rows before
    it. The save is slowed here because on a fast machine it nearly always wins.
    """
    from app.realtime.ystore import PostgresYStore

    real = PostgresYStore._append

    async def slow(self: PostgresYStore, data: bytes) -> None:
        await anyio.sleep(0.5)
        await real(self, data)

    monkeypatch.setattr(PostgresYStore, "_append", slow)

    board_id = owner.create_board()
    write_object(client, owner, board_id, alpha={"id": "alpha", "type": "rect"})

    assert "alpha" in board_objects(client, owner, board_id)


def test_an_update_still_queued_when_the_last_client_leaves_is_saved(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An update and the disconnect behind it, read without a pause between them.

    The room passes updates to the store through a queue. A client that sends and leaves
    can have its room stopped with the update still in there: the save has not started,
    so the shield in `write` has nothing to protect. Driven without a socket, because
    only then is the order of the two exact.
    """
    from app.realtime.server import MeadowWebsocketServer
    from app.realtime.ystore import PostgresYStore

    saved: list[bytes] = []

    async def record(self: PostgresYStore, data: bytes) -> None:
        saved.append(data)

    async def nothing_stored(self: PostgresYStore, ydoc: Any) -> None:
        return None

    monkeypatch.setattr(PostgresYStore, "_append", record)
    monkeypatch.setattr(PostgresYStore, "apply_updates", nothing_stored)

    class SendsThenLeaves(Channel):
        path = str(uuid.uuid4())

        def __init__(self) -> None:
            self.messages = [ywire.sync_update(make_update(alpha={"id": "alpha"}))]

        async def send(self, message: bytes) -> None:
            return None

        async def recv(self) -> bytes:
            return self.messages.pop(0)

        async def __anext__(self) -> bytes:
            if not self.messages:
                raise StopAsyncIteration
            return await self.recv()

    async def run() -> None:
        async with MeadowWebsocketServer() as server:
            await server.serve(SendsThenLeaves())
            assert server.rooms == {}

    asyncio.run(run())
    assert len(saved) == 1


def test_a_save_that_fails_after_everyone_left_does_not_stop_realtime(
    client: TestClient, owner: Actor, monkeypatch: pytest.MonkeyPatch
) -> None:
    """One board's failed save must not end live editing on every other board.

    The save runs on the room's task group. With the room already stopped, pycrdt's
    handling of the failure raised a second error out of the room and into the server's
    task group, and every connect after that was refused until the process restarted.
    """
    from app.realtime import ystore

    real = ystore.SessionLocal
    failing = False

    class FailsLate:
        async def __aenter__(self) -> None:
            await anyio.sleep(0.3)
            raise ConnectionError("the database went away")

        async def __aexit__(self, *exc: object) -> None:
            return None

    monkeypatch.setattr(ystore, "SessionLocal", lambda: FailsLate() if failing else real())

    first, second = owner.create_board(), owner.create_board()
    with client.websocket_connect(ws_url(first, owner.ws_token(first)["token"])) as websocket:
        websocket.send_bytes(ywire.sync_step1(Doc().get_state()))
        drain_until_update(websocket)
        failing = True
        websocket.send_bytes(ywire.sync_update(make_update(alpha={"id": "alpha"})))
        websocket.send_bytes(ywire.sync_step1(Doc().get_state()))
        drain_until_update(websocket)
    time.sleep(0.6)
    failing = False

    write_object(client, owner, second, beta={"id": "beta", "type": "rect"})
    assert "beta" in board_objects(client, owner, second)


def test_state_reloads_from_postgres_after_room_eviction(
    client: TestClient, owner: Actor
) -> None:
    """Second connection must rebuild from the database, not from a cached room."""
    board_id = owner.create_board()
    write_object(client, owner, board_id, alpha={"id": "alpha", "type": "rect"})

    from app.main import app

    # auto_clean_rooms evicts on last disconnect, so the room is already gone and the
    # read below can only come from board_updates / board_snapshots.
    assert board_id not in app.state.ws_server.rooms

    assert set(board_objects(client, owner, board_id)) == {"alpha"}


def test_compaction_folds_updates_without_losing_any(client: TestClient, owner: Actor) -> None:
    """Compaction replaces the log with a snapshot and the document is unchanged.

    Also asserts the read path does not filter by `up_to_update_id`: after compaction
    the surviving rows are exactly what the snapshot lacks, and a watermark filter is
    the data-loss bug ARCHITECTURE 3 spends a page on.
    """
    board_id = owner.create_board()
    for index in range(3):
        write_object(client, owner, board_id, **{f"obj{index}": {"id": f"obj{index}"}})

    assert _count_updates(board_id) >= 3

    folded = compact(board_id)
    assert folded >= 3
    assert _count_updates(board_id) == 0, "compaction must delete exactly the rows it folded"

    assert set(board_objects(client, owner, board_id)) == {"obj0", "obj1", "obj2"}

    # A second run has nothing to do. Re-snapshotting an empty log every night would
    # grow board_snapshots without bound.
    assert compact(board_id) == 0


def test_updates_after_compaction_are_kept(client: TestClient, owner: Actor) -> None:
    """A write landing after a snapshot must survive the next load."""
    board_id = owner.create_board()
    write_object(client, owner, board_id, before={"id": "before"})
    compact(board_id)

    write_object(client, owner, board_id, after={"id": "after"})

    assert set(board_objects(client, owner, board_id)) == {"before", "after"}


def _age_board(board_id: str, seconds: int) -> None:
    """Set the board's edit time into the past, as a board nobody has touched would be."""

    async def run() -> None:
        conn = await asyncpg.connect(_asyncpg_dsn(TEST_DATABASE_URL))
        try:
            await conn.execute(
                "update boards set updated_at = now() - make_interval(secs => $2) "
                "where id = $1",
                uuid.UUID(board_id),
                float(seconds),
            )
        finally:
            await conn.close()

    asyncio.run(run())


def _seconds_since_edit(board_id: str) -> float:
    async def run() -> float:
        conn = await asyncpg.connect(_asyncpg_dsn(TEST_DATABASE_URL))
        try:
            value: float = await conn.fetchval(
                "select extract(epoch from now() - updated_at)::float8 "
                "from boards where id = $1",
                uuid.UUID(board_id),
            )
            return value
        finally:
            await conn.close()

    return asyncio.run(run())


def test_a_document_edit_moves_the_board_edit_time(client: TestClient, owner: Actor) -> None:
    """Writing to the document is an edit, and the board list must say so.

    The list's "Edited N days ago", the Recent view and the modified sort all read
    `boards.updated_at`. Before this, only a rename or a settings change moved it, so a
    lea written in every day still read "Edited 58 days ago".
    """
    board_id = owner.create_board()
    _age_board(board_id, 58 * 86400)

    write_object(client, owner, board_id, alpha={"id": "alpha", "type": "rect"})

    assert _seconds_since_edit(board_id) < 60


def test_opening_a_board_without_writing_is_not_an_edit(
    client: TestClient, owner: Actor
) -> None:
    board_id = owner.create_board()
    _age_board(board_id, 58 * 86400)

    board_objects(client, owner, board_id)

    assert _seconds_since_edit(board_id) > 57 * 86400


def test_edit_time_is_written_at_most_once_a_minute(client: TestClient, owner: Actor) -> None:
    """Every keystroke is a write. Rewriting the boards row on each one would be churn."""
    board_id = owner.create_board()
    _age_board(board_id, 30)

    write_object(client, owner, board_id, alpha={"id": "alpha", "type": "rect"})

    assert _seconds_since_edit(board_id) >= 30
