"""Postgres-backed YStore.

pycrdt ships FileYStore and SQLiteYStore only, so this implements BaseYStore against
the board_updates / board_snapshots tables. See ARCHITECTURE 3 for why the read path
looks the way it does.
"""

import hashlib
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from logging import Logger, getLogger

import anyio
from pycrdt import merge_updates
from pycrdt.store import BaseYStore
from sqlalchemy import Integer, cast, delete, func, literal, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db import SessionLocal
from app.models import Board, BoardSnapshot, BoardUpdate
from app.realtime.search_queue import search_queue

# How many snapshots to retain per board after a compaction run. Each row is full
# document state, so keeping every one grows faster than the log it replaced. More
# than one is a hedge against a corrupt write.
SNAPSHOTS_RETAINED = 3

# How stale `boards.updated_at` may get while someone is writing. Every keystroke is a
# store write, and rewriting the boards row on each one would be churn on the hottest
# row in the request path for a value the list shows as "N minutes ago" at best.
EDIT_TIME_RESOLUTION = text("interval '1 minute'")

# Namespace for the two-int advisory lock form, so compaction's key space cannot
# collide with any other advisory lock added later. Any int4 works; this is "MEAD".
ADVISORY_LOCK_NAMESPACE = 0x4D454144


def compaction_lock_key(board_id: uuid.UUID) -> int:
    """Fold a board uuid into the int4 an advisory lock key has room for.

    Application-side rather than Postgres `hashtext`, which is an internal function
    with no cross-version stability guarantee. Collisions only cost two unrelated
    boards serialising against each other, but they are near-undiagnosable after the
    fact, so this hashes the full uuid instead of truncating it.
    """
    digest = hashlib.blake2b(board_id.bytes, digest_size=4).digest()
    return int.from_bytes(digest, "big", signed=True)


class PostgresYStore(BaseYStore):
    """One store instance per board. `path` is the board id."""

    def __init__(
        self,
        path: str,
        metadata_callback: Callable[[], Awaitable[bytes] | bytes] | None = None,
        log: Logger | None = None,
    ) -> None:
        self.path = path
        self.board_id = uuid.UUID(path)
        self.metadata_callback = metadata_callback
        self.log = log or getLogger(__name__)
        # Updates the document has made and the database does not hold yet.
        self._unsaved = 0
        self._all_saved = anyio.Event()
        self._all_saved.set()

    def expect_write(self, _event: object = None) -> None:
        """Count an update the moment the document makes it, before anything queues it.

        Subscribed to the room's document. Counting in `write` would be too late: an
        update waits in the room's queue first, and that wait is where it can be lost.
        """
        if self._unsaved == 0:
            self._all_saved = anyio.Event()
        self._unsaved += 1

    async def wait_until_saved(self) -> None:
        """Return once every update counted so far has been written, or has failed to be."""
        await self._all_saved.wait()

    async def write(self, data: bytes) -> None:
        """Append one Yjs update. Never updates in place.

        Shielded from cancellation, and that is load-bearing rather than defensive.
        YRoom spawns this with `start_soon` on the *room's* task group, and
        `YRoom.stop()` cancels that group without waiting for its children. With
        auto_clean_rooms on, the last client leaving stops the room - so an update
        that arrived moments earlier races its own persistence and loses.

        That is the exact failure ARCHITECTURE 6 rules out with "always persist on
        last-client-disconnect": a user types, closes the tab, and the edit is gone on
        reload. The shield makes a started write run to completion regardless of who
        cancels the scope around it.

        Found by tests/test_persistence.py, which disconnects immediately after
        writing. It survived M0 only because real clients stayed connected long enough
        for the write to win the race.

        A failure is logged here and goes no further. Raised, it ends the room's task
        group, and for a room that has already been stopped pycrdt raises again while
        handling that, out of the room and into the *server's* task group. One failed
        save then refused every connect on every board until the process restarted.
        """
        try:
            with anyio.CancelScope(shield=True):
                await self._append(data)
        except Exception:  # noqa: BLE001 - see above: nothing may escape into the room
            self.log.exception("board %s: an update could not be saved", self.board_id)
            return
        finally:
            if self._unsaved > 0:
                self._unsaved -= 1
                if self._unsaved == 0:
                    self._all_saved.set()
        # After the commit, so the job can never read the log before this row is in it.
        search_queue.nudge(self.board_id)

    async def _append(self, data: bytes) -> None:
        """The insert itself, in one transaction with the board's edit time."""
        async with SessionLocal() as session:
            session.add(BoardUpdate(board_id=self.board_id, update=data))
            # A document write is an edit, and the board list's "Edited N ago", the
            # Recent view and the modified sort all read this column. The ORM's
            # onupdate only fires when the boards row itself changes, which a
            # document edit never does, so it has to be moved here.
            await session.execute(
                update(Board)
                .where(
                    Board.id == self.board_id,
                    Board.updated_at < func.now() - EDIT_TIME_RESOLUTION,
                )
                .values(updated_at=func.now())
            )
            await session.commit()

    async def read(self) -> AsyncIterator[tuple[bytes, bytes, float]]:
        """Yield the latest snapshot, then every surviving update row.

        There is deliberately no `id > up_to_update_id` filter. Compaction deletes
        exactly the rows it folded, so whatever survives is exactly what the snapshot
        does not contain. Filtering by a watermark strands rows that committed out of
        sequence order and loses them permanently.
        """
        async with SessionLocal() as session:
            snapshot = (
                await session.execute(
                    select(BoardSnapshot)
                    .where(BoardSnapshot.board_id == self.board_id)
                    .order_by(BoardSnapshot.created_at.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()

            if snapshot is not None:
                yield snapshot.state, b"", snapshot.created_at.timestamp()

            rows = (
                await session.execute(
                    select(BoardUpdate)
                    .where(BoardUpdate.board_id == self.board_id)
                    .order_by(BoardUpdate.id)
                )
            ).scalars()

            for row in rows:
                yield row.update, b"", row.created_at.timestamp()


async def compact_board(
    board_id: uuid.UUID, session_factory: async_sessionmaker[AsyncSession] | None = None
) -> int:
    """Fold surviving updates into a new snapshot. Returns rows folded.

    Not scheduled until M5; exercised manually in M0 to prove the transaction shape.

    Serialised by a Postgres transaction-level advisory lock, per ARCHITECTURE 3: it
    releases on commit or rollback, so a worker killed mid-run cannot strand a board
    behind a TTL, and the lock lives in the same transaction as the work it guards.

    `session_factory` exists because this does not run inside the API process. From
    M5 it is an arq job with its own event loop and its own engine, and an asyncpg
    pool belongs to the loop that first used it. Defaults to the API's for the manual
    and test call paths.
    """
    factory = session_factory or SessionLocal
    async with factory() as session, session.begin():
        # Two-int form. Both arguments are int4, and asyncpg would otherwise send
        # Python ints as int8 and resolve to the single-bigint overload instead.
        await session.execute(
            select(
                func.pg_advisory_xact_lock(
                    cast(literal(ADVISORY_LOCK_NAMESPACE), Integer),
                    cast(literal(compaction_lock_key(board_id)), Integer),
                )
            )
        )

        rows = list(
            (
                await session.execute(
                    select(BoardUpdate)
                    .where(BoardUpdate.board_id == board_id)
                    .order_by(BoardUpdate.id)
                )
            ).scalars()
        )
        if not rows:
            return 0

        merged_ids = [row.id for row in rows]

        snapshot = (
            await session.execute(
                select(BoardSnapshot)
                .where(BoardSnapshot.board_id == board_id)
                .order_by(BoardSnapshot.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()

        payloads = [row.update for row in rows]
        if snapshot is not None:
            payloads.insert(0, snapshot.state)
        state = merge_updates(*payloads)

        # Insert before delete, in one transaction. A crash between them costs a
        # harmless duplicate re-apply; the reverse order loses updates.
        session.add(
            BoardSnapshot(
                board_id=board_id,
                state=state,
                up_to_update_id=max(merged_ids),
            )
        )
        await session.flush()

        await session.execute(
            delete(BoardUpdate).where(
                BoardUpdate.board_id == board_id,
                BoardUpdate.id.in_(merged_ids),
            )
        )

        keep = (
            select(BoardSnapshot.id)
            .where(BoardSnapshot.board_id == board_id)
            .order_by(BoardSnapshot.created_at.desc())
            .limit(SNAPSHOTS_RETAINED)
        )
        await session.execute(
            delete(BoardSnapshot).where(
                BoardSnapshot.board_id == board_id,
                BoardSnapshot.id.not_in(keep.scalar_subquery()),
            )
        )

        return len(merged_ids)
