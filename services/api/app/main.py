"""Meadow API: REST plus the CRDT websocket."""

import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from logging import getLogger

import anyio
from fastapi import FastAPI, Response, WebSocket, status
from pycrdt.websocket import YRoom
from redis.asyncio import Redis
from sqlalchemy import text as sa_text

from app import request_log
from app.api.v1 import router as api_router
from app.api.v1.connect import well_known as connect_well_known
from app.config import settings
from app.db import SessionLocal, engine
from app.realtime import wstoken
from app.realtime.guard import GrantedChannel, ReadOnlyChannel
from app.realtime.rooms import (
    WS_CLOSE_FORBIDDEN,
    WS_CLOSE_ROOM_FULL,
    WS_CLOSE_UNAUTHORIZED,
    SocketRegistry,
)
from app.realtime.search_queue import search_queue
from app.realtime.server import FastAPIChannel, MeadowWebsocketServer, awareness_snapshot
from app.services import api_tokens, board_password
from app.services.permissions import FULL_GRANT, Access, resolve_access

logger = getLogger(__name__)

request_log.install()

# Re-exported from `app.realtime.rooms`, which is where they moved once the evictor
# needed them too. Kept in this namespace because that is where they have always been
# read from.
__all__ = ["WS_CLOSE_FORBIDDEN", "WS_CLOSE_ROOM_FULL", "WS_CLOSE_UNAUTHORIZED", "app"]


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Schema is owned by Alembic from M1 on: `alembic upgrade head`. Creating tables
    # at boot would silently diverge from the migrations nobody then runs.
    app.state.redis = Redis.from_url(settings.redis_url, decode_responses=True)
    app.state.ws_server = MeadowWebsocketServer()
    # Which sockets are open on which board, so the share dialog's lock and mode
    # switches can close them and have the handshake decide again. See
    # `app/realtime/rooms.py`.
    app.state.sockets = SocketRegistry()
    # Nudges the worker to re-index a board's text shortly after it is edited. See
    # `app/realtime/search_queue.py`.
    await search_queue.start()

    async with app.state.ws_server:
        yield

    await search_queue.close()
    await app.state.redis.aclose()
    await engine.dispose()


app = FastAPI(title="Meadow API", lifespan=lifespan)
app.include_router(api_router)
app.include_router(connect_well_known)


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    """Liveness: this process is up and answering.

    Deliberately touches nothing. It is the container's HEALTHCHECK and what
    `compose up -d --wait` blocks on, so a dependency failing must not mark the API
    unhealthy and hold up a deploy that would have recovered. Readiness is `/readyz`.
    """
    return {"status": "ok"}


#: A probe that hangs is worse than one that fails, so each dependency gets a budget
#: well inside nginx's 5s read timeout for this location.
_READY_TIMEOUT_SECONDS = 2.0


async def _postgres_ready() -> bool:
    async with engine.connect() as conn:
        await conn.execute(sa_text("select 1"))
    return True


async def _redis_ready() -> bool:
    await app.state.redis.ping()
    return True


@app.get("/readyz")
async def readyz(response: Response) -> dict[str, object]:
    """Readiness: this process can actually serve, dependencies included.

    `/healthz` answers `ok` without touching anything, which is right for liveness and
    was the only health endpoint until 1.27.4. The consequence was that every gate the
    deployment has - the container healthcheck, `compose --wait`, the post-deploy curl
    against the public URL, and any external uptime monitor - reported a healthy stack
    while Redis was unreachable and nobody could sign in or open a glade. Redis is a
    hard dependency, not a nice-to-have: see `docs/DECISIONS.md`.

    Unauthenticated, like `/healthz`, because the deploy and an external monitor both
    have to call it before anybody is signed in. So the body carries a boolean per
    dependency and nothing else. Which dependency is down is operationally necessary
    and worth little to a stranger; the exception, with its host and driver detail,
    goes to the log instead.
    """
    checks: dict[str, bool] = {}
    for name, probe in (("postgres", _postgres_ready), ("redis", _redis_ready)):
        try:
            with anyio.fail_after(_READY_TIMEOUT_SECONDS):
                checks[name] = await probe()
        except Exception:  # noqa: BLE001 - every failure means the same thing here
            logger.warning("readiness probe failed: %s", name, exc_info=True)
            checks[name] = False

    ready = all(checks.values())
    # 503 so a monitor, a load balancer and `curl -f` all agree without parsing a body.
    response.status_code = status.HTTP_200_OK if ready else status.HTTP_503_SERVICE_UNAVAILABLE
    return {"status": "ready" if ready else "not ready", "checks": checks}


class _TokenRefused(Exception):
    """The access token behind a ws-token is no longer good for this board."""

    def __init__(self, code: int, reason: str) -> None:
        super().__init__(reason)
        self.code = code
        self.reason = reason


async def _resolve(claims: wstoken.WsTokenClaims) -> Access | None:
    """Access for a ws-token's holder, as it stands now. The handshake and the watchdog.

    One function for both so they cannot disagree. A socket minted through a personal
    access token re-proves the token every time: revoked or expired is 4401, a glade the
    token does not name (or no longer names) is 4403, and its grant narrows the answer
    inside `resolve_access`, beside the lock, rather than in a check of its own.
    """
    board_uuid = uuid.UUID(claims.board_id)
    async with SessionLocal() as session:
        grant = FULL_GRANT
        if claims.api_token_id is not None:
            token = (
                None
                if claims.user_id is None
                else await api_tokens.load_live(session, claims.api_token_id, claims.user_id)
            )
            if token is None:
                raise _TokenRefused(WS_CLOSE_UNAUTHORIZED, "access token revoked")
            token_grant = await api_tokens.grant_for(session, token, board_uuid)
            if token_grant is None:
                raise _TokenRefused(WS_CLOSE_FORBIDDEN, "no access")
            grant = token_grant

        return await resolve_access(
            session,
            board_id=board_uuid,
            user_id=claims.user_id,
            link_token=claims.link_token,
            pass_version=claims.pass_version,
            grant=grant,
        )


async def _watch_session(
    websocket: WebSocket, claims: wstoken.WsTokenClaims, granted: Access
) -> None:
    """Close the socket when the session behind it ends or its access changes.

    Without this the handshake is a one-time check: a socket held open for days keeps
    whatever it was granted on day one, and revoking access has no effect until the
    user happens to reconnect.

    Wakes at the earlier of the revalidation interval (ARCHITECTURE 6: every 15
    minutes) and the access token's own expiry, so an expiring session closes promptly
    rather than at the next interval boundary. A link visitor has no session to inherit
    and gets an invented one of the same length, so a revoked share link closes its
    sockets on the same schedule.

    This is the backstop and not the mechanism for anything a person does and watches
    for: locking a board, or closing it to the public, evicts its sockets immediately
    through `app.state.sockets`. Fifteen minutes is right for a grant quietly revoked
    and much too slow for a button somebody just pressed.
    """
    while True:
        remaining = claims.session_expires_at - time.time()
        if remaining <= 0:
            await _close(websocket, WS_CLOSE_UNAUTHORIZED, "session expired")
            return

        await anyio.sleep(min(float(settings.ws_revalidate_interval_seconds), remaining))

        if time.time() >= claims.session_expires_at:
            await _close(websocket, WS_CLOSE_UNAUTHORIZED, "session expired")
            return

        try:
            current = await _resolve(claims)
        except _TokenRefused as refused:
            await _close(websocket, refused.code, refused.reason)
            return

        # The role *and* the lock, because the read-only filter is chosen once at join
        # time from both of them. A board locked while this socket was open is a
        # connection still holding a writable channel, which is the same problem as a
        # demotion and has the same only-safe answer: close, and be re-evaluated.
        # The password is in here through `can_write` and through the None: a board
        # given a password while this socket was open resolves to a version this
        # connection cannot match, and `resolve_access` answers that the same way it
        # answers a demotion. The eviction on the owner's press gets there first; this
        # is what catches it when the press happened on another instance.
        changed = current is None or (
            current.role,
            current.can_write,
            current.can_edit,
            current.can_delete,
            current.password_required,
        ) != (
            granted.role,
            granted.can_write,
            granted.can_edit,
            granted.can_delete,
            granted.password_required,
        )
        if changed:
            logger.info(
                "closing ws for board %s: %s/%s -> %s",
                claims.board_id,
                granted.role,
                "rw" if granted.can_write else "ro",
                "none"
                if current is None
                else f"{current.role}/{'rw' if current.can_write else 'ro'}",
            )
            await _close(websocket, WS_CLOSE_FORBIDDEN, "access changed")
            return


async def _greet_with_presence(room: YRoom, channel: FastAPIChannel) -> None:
    """Tell a joining client who is already on the board.

    Without it the faces on a reconnect arrive up to fifteen seconds late, which covers
    every eviction the app does on purpose - see `awareness_snapshot`.

    Best effort: a socket that is already gone raises from `send`, and a client that
    missed the snapshot still heals on the peers' next re-announce, which is exactly
    where it was before this existed.
    """
    message = awareness_snapshot(room)
    if message is None:
        return
    with suppress(Exception):  # noqa: BLE001 - the socket is on its way out either way
        await channel.send(message)


async def _close(websocket: WebSocket, code: int, reason: str) -> None:
    # The watchdog closes from a different task than the one serving the room, so it
    # can race a peer disconnect that already tore the socket down.
    with suppress(RuntimeError):
        await websocket.close(code=code, reason=reason)


@app.websocket("/ws/board/{board_id}")
async def board_socket(websocket: WebSocket, board_id: str, token: str = "") -> None:
    """The security boundary. Validate before joining the room, never after.

    Order matters. Every rejection below happens before the connection is attached to
    a room, because once it is attached it is already receiving document state.
    """
    await websocket.accept()

    try:
        # Parsed only to refuse a malformed id before touching Redis. `_resolve` parses
        # the token's own copy, which the scope check has just proved is this one.
        uuid.UUID(board_id)
    except ValueError:
        await _close(websocket, WS_CLOSE_FORBIDDEN, "no access")
        return

    redis: Redis = websocket.app.state.redis
    try:
        claims = await wstoken.verify(token, board_id, redis)
    except wstoken.TokenScopeMismatch as exc:
        # Authentic token, wrong board. Authorisation, not authentication - see
        # wstoken.TokenScopeMismatch.
        logger.info("ws scope violation for board %s: %s", board_id, exc)
        await _close(websocket, WS_CLOSE_FORBIDDEN, "no access")
        return
    except wstoken.TokenError as exc:
        logger.info("ws rejected for board %s: %s", board_id, exc)
        await _close(websocket, WS_CLOSE_UNAUTHORIZED, str(exc))
        return

    # Resolved now, against current state, and through the one function that knows
    # about all three ways access is decided - membership, the public link, and the
    # owner's lock. The token proves who the caller is, never what they may do: it may
    # have been minted up to 60 seconds ago, and the board can have been deleted, the
    # grant revoked, the link rotated, the board locked, or the access token that minted
    # it revoked since.
    try:
        access = await _resolve(claims)
    except _TokenRefused as refused:
        await _close(websocket, refused.code, refused.reason)
        return

    if access is None:
        await _close(websocket, WS_CLOSE_FORBIDDEN, "no access")
        return

    # The password, re-asked here for the same reason the role is: the mint that issued
    # this token happened up to sixty seconds ago, and the owner may have changed the
    # password since. A read-only channel is not the fallback - somebody who has not
    # proved the password does not get the document at all.
    if access.password_required:
        await _close(websocket, WS_CLOSE_FORBIDDEN, board_password.PASSWORD_REQUIRED)
        return

    server: MeadowWebsocketServer = websocket.app.state.ws_server
    room = await server.get_room(board_id)
    if len(room.clients) >= settings.max_clients_per_room:
        await _close(websocket, WS_CLOSE_ROOM_FULL, "room full")
        return

    channel: FastAPIChannel
    if access.can_write and access.can_edit and access.can_delete:
        channel = FastAPIChannel(websocket, path=board_id)
    elif access.can_write:
        # A fine-grained access token allowed one of edit and delete and not the other.
        # Every write is checked against the grant before the room sees it: see
        # `GrantedChannel`. Nothing else ever gets here, since a role and the lock only
        # ever allow both or neither.
        channel = GrantedChannel(
            websocket,
            path=board_id,
            log=logger,
            board=lambda: bytes(room.ydoc.get_update()),
            can_edit=access.can_edit,
            can_delete=access.can_delete,
        )
    else:
        # Viewers, commenters, and anybody at all while the board is locked: awareness
        # and sync requests pass, document writes are dropped. The client already knows
        # from the mint response and refuses the write first; this is the backstop for
        # a tampered client, and the reason the lock is a real lock rather than a
        # request that everyone behave.
        channel = ReadOnlyChannel(websocket, path=board_id, log=logger)

    sockets: SocketRegistry = websocket.app.state.sockets
    token_key = None if claims.api_token_id is None else str(claims.api_token_id)
    sockets.add(board_id, websocket, api_token_id=token_key)
    try:
        async with anyio.create_task_group() as task_group:
            task_group.start_soon(_watch_session, websocket, claims, access)
            task_group.start_soon(_greet_with_presence, room, channel)
            await server.serve(channel)
            task_group.cancel_scope.cancel()
    finally:
        sockets.discard(board_id, websocket)
        if token_key is not None:
            sockets.discard_token(token_key, websocket)
