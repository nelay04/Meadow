"""Boards CRUD and board membership.

Every endpoint below resolves access through `app.services.permissions.resolve_role`,
via the `board_*` dependencies. No router computes a role itself.
"""

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.auth.deps import (
    CurrentPrincipal,
    CurrentUser,
    Session,
    board_editor,
    board_owner,
    board_owner_trashed,
    board_viewer,
    board_viewer_or_token,
)
from app.config import settings
from app.models import (
    Board,
    BoardAccessRequest,
    BoardInvitation,
    BoardMember,
    BoardPin,
    BoardSearchState,
    BoardText,
    BoardThumbnail,
    User,
    WorkspaceMember,
)
from app.realtime.rooms import WS_CLOSE_FORBIDDEN, SocketRegistry
from app.schemas.boards import (
    AccessRequestCreate,
    AccessRequestDecision,
    AccessRequestOut,
    BoardCreate,
    BoardMemberAdd,
    BoardOut,
    BoardPassOut,
    BoardPasswordSet,
    BoardPasswordVerify,
    BoardPatch,
    BoardRecoveryOut,
    BoardRecoveryRedeem,
    BoardRecoveryStartOut,
    BoardSearchHit,
    BoardSearchMatch,
    InvitationOut,
    InviteCreate,
    InviteResultOut,
    MemberOut,
    MyAccessRequestOut,
    ShareSettings,
    ShareState,
    TitleSuggestion,
    TrashedBoardOut,
)
from app.services import (
    access_requests,
    api_tokens,
    board_password,
    board_recovery,
    mail,
    sharing,
    trash,
)
from app.services.board_kinds import BoardKind
from app.services.naming import DEFAULT_TITLE, generate_unique_board_title
from app.services.permissions import (
    FULL_GRANT,
    BoardRole,
    TokenGrant,
    at_least,
    can_write,
    rank,
    resolve_access,
    resolve_role,
    resolve_roles,
)
from app.services.ratelimit import check as rate_limit_check
from app.services.sharing import SHAREABLE_ROLES, ShareMode

router = APIRouter(prefix="/boards", tags=["boards"])

# A board preview, not an export. 512px of webp lands well under this; the cap exists
# to keep a misbehaving client from writing megabytes into a row nobody reads closely.
MAX_THUMBNAIL_BYTES = 512 * 1024
ALLOWED_THUMBNAIL_TYPES = frozenset({"image/webp", "image/png"})


def _out(
    board: Board, role: BoardRole, grant: TokenGrant = FULL_GRANT, *, pinned: bool = False
) -> BoardOut:
    # `can_write` is computed here rather than left to the client so the lock and the
    # role are answered together, in the same place and the same way the websocket
    # handshake answers them. A client deriving it from the two fields beside it would
    # be the second implementation of a rule, which is what ARCHITECTURE 7 says not to
    # have; these two exist alongside it only so the UI can say *why*.
    locked = board.locked_at is not None
    writable = can_write(role) and not locked
    return BoardOut(
        id=board.id,
        workspace_id=board.workspace_id,
        title=board.title,
        kind=BoardKind(board.kind),
        is_archived=board.is_archived,
        created_at=board.created_at,
        updated_at=board.updated_at,
        role=role,
        share_mode=ShareMode(board.share_mode),
        share_role=BoardRole(board.share_role),
        is_locked=locked,
        locked_by=board.locked_by,
        # `grant` is what an access token allows here, which narrows writing at any role
        # for the same reason the lock does. See `resolve_access`.
        can_write=writable and (grant.edit or grant.delete),
        can_edit=writable and grant.edit,
        can_delete=writable and grant.delete,
        # Only whether there is one. The board still appears in the list and still
        # answers with its title and its role: what the password holds back is the
        # document, and hiding the board's existence from people who were deliberately
        # given it would be a second, different feature.
        has_password=board_password.is_set(board),
        password_expires_at=board.password_expires_at,
        pinned=pinned,
    )


async def _evict(request: Request, board_id: uuid.UUID, reason: str) -> None:
    """Close every socket on this board so the handshake decides again.

    Called after anything that changes what a live connection is allowed to do: the
    lock, the share mode, the link. The read-only filter is chosen once at join time
    (ARCHITECTURE 6), so there is no way to change a connection's mind except to end it
    - and the watchdog that would eventually notice runs on a fifteen-minute clock,
    which is the wrong timescale entirely for a button somebody just pressed and is
    watching.

    Best effort by design. The registry is in-process, so this reaches the sockets this
    instance is serving and no others; everything else closes on the watchdog. It is
    also absent in tests that mount the router without the lifespan, which is why the
    attribute is fetched defensively rather than assumed.
    """
    sockets: SocketRegistry | None = getattr(request.app.state, "sockets", None)
    if sockets is None:
        return
    await sockets.evict(str(board_id), code=WS_CLOSE_FORBIDDEN, reason=reason)


@router.get("", response_model=list[BoardOut])
async def list_boards(
    principal: CurrentPrincipal,
    session: Session,
    workspace_id: Annotated[uuid.UUID | None, Query()] = None,
    archived: Annotated[bool, Query()] = False,
) -> list[BoardOut]:
    """Boards reachable through workspace membership or an explicit board grant.

    The union matters: a board shared directly with someone outside the workspace is
    invisible if you only join on workspace membership.

    A personal access token may list. A fine-grained one sees only the glades it names.
    """
    user = principal.user
    query = (
        select(Board)
        .outerjoin(
            WorkspaceMember,
            (WorkspaceMember.workspace_id == Board.workspace_id)
            & (WorkspaceMember.user_id == user.id),
        )
        .outerjoin(
            BoardMember, (BoardMember.board_id == Board.id) & (BoardMember.user_id == user.id)
        )
        .where(
            or_(WorkspaceMember.user_id.is_not(None), BoardMember.user_id.is_not(None)),
            Board.is_archived == archived,
            # The trash is its own view, at `/boards/trash`. A deleted board would be
            # filtered out by `resolve_role` below anyway - this is the query saying
            # the same thing, so the list does not fetch rows it is about to drop.
            Board.deleted_at.is_(None),
        )
        .order_by(Board.updated_at.desc())
    )
    if workspace_id is not None:
        query = query.where(Board.workspace_id == workspace_id)

    boards = list((await session.execute(query)).scalars())
    # One query for every pin rather than one per card. Read as a set of ids and matched
    # against what survived the role check below, so a pin is never what puts a board here.
    pins = set(
        (await session.execute(select(BoardPin.board_id).where(BoardPin.user_id == user.id)))
        .scalars()
        .all()
    )
    # Asked once for every board rather than once per card. A board missing from either
    # answer is one this caller may not see.
    ids = [board.id for board in boards]
    grants = await principal.grants_for(session, ids)
    roles = await resolve_roles(session, user_id=user.id, board_ids=ids)
    out = []
    for board in boards:
        grant = grants.get(board.id)
        role = roles.get(board.id)
        if grant is None or role is None:
            continue
        out.append(_out(board, role, grant, pinned=board.id in pins))
    return out


# Before `/{board_id}`, for the reason the note below `suggested-title` gives: a
# literal path segment declared after the parameterised one never matches.
@router.get("/trash", response_model=list[TrashedBoardOut])
async def list_trash(
    user: CurrentUser,
    session: Session,
    workspace_id: Annotated[uuid.UUID | None, Query()] = None,
) -> list[TrashedBoardOut]:
    """Boards in the trash that this caller may act on.

    Owners only, and that is not the same filter the board list uses. Restore and
    permanent delete are both owner actions, so a trash entry an editor could see would
    be a row with nothing on it they could do - and, worse, a list of what somebody else
    threw away. The reachability rule is unchanged underneath: `resolve_roles` is still
    what says whether this person has a role here at all.
    """
    query = (
        select(Board)
        .outerjoin(
            WorkspaceMember,
            (WorkspaceMember.workspace_id == Board.workspace_id)
            & (WorkspaceMember.user_id == user.id),
        )
        .outerjoin(
            BoardMember, (BoardMember.board_id == Board.id) & (BoardMember.user_id == user.id)
        )
        .where(
            or_(WorkspaceMember.user_id.is_not(None), BoardMember.user_id.is_not(None)),
            Board.deleted_at.is_not(None),
        )
        # Most recently thrown away first: the thing you are looking for in a trash is
        # almost always the thing you just did.
        .order_by(Board.deleted_at.desc())
    )
    if workspace_id is not None:
        query = query.where(Board.workspace_id == workspace_id)

    boards = list((await session.execute(query)).scalars())
    roles = await resolve_roles(
        session,
        user_id=user.id,
        board_ids=[board.id for board in boards],
        include_deleted=True,
    )
    out = []
    for board in boards:
        role = roles.get(board.id)
        if role is not BoardRole.owner or board.deleted_at is None:
            continue
        out.append(
            TrashedBoardOut(
                id=board.id,
                workspace_id=board.workspace_id,
                title=board.title,
                kind=BoardKind(board.kind),
                role=role,
                created_at=board.created_at,
                updated_at=board.updated_at,
                deleted_at=board.deleted_at,
                deleted_by=board.deleted_by,
                purge_after=trash.purge_after(board.deleted_at),
            )
        )
    return out


# Shorter than this and a search matches nearly every board, which is noise rather
# than an answer. Titles still match from the first letter, in the browser.
SEARCH_MIN_CHARS = 2
SEARCH_MAX_CHARS = 200
SEARCH_LIMIT = 50
# Objects named per board. The rest are counted: a board that says "and 14 more" has
# said what matters, and the dropdown has room for three lines under each name.
SEARCH_MATCHES_PER_BOARD = 3
# Characters of context either side of a match in the snippet.
SNIPPET_CONTEXT = 60


def _like_escape(value: str) -> str:
    """A search term as a literal inside ILIKE: `%` and `_` mean themselves."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _snippet(window: str, *, clipped_start: bool, clipped_end: bool) -> str:
    """The text around a match, on one line, cut at word edges where it was cut."""
    text = " ".join(window.split())
    if clipped_start and " " in text:
        text = "..." + text.split(" ", 1)[1]
    if clipped_end and " " in text:
        text = text.rsplit(" ", 1)[0] + "..."
    return text


# Before `/{board_id}`, for the same reason as `/trash`.
@router.get("/search", response_model=list[BoardSearchHit])
async def search_boards(
    user: CurrentUser,
    session: Session,
    q: Annotated[str, Query(max_length=SEARCH_MAX_CHARS)],
    kind: Annotated[BoardKind | None, Query()] = None,
) -> list[BoardSearchHit]:
    """Boards whose contents contain `q`, ignoring case, anywhere in a word.

    Contents only. Titles are already in the list the client holds and it matches them
    as you type; asking the server for them too would put a round trip in front of the
    one match that can be instant.

    Reads `board_texts`, never the CRDT log, so it costs an indexed lookup however
    large the boards are. The worker keeps that table within a minute of the boards.

    A board with a password is excluded here as well as never being indexed. The two
    are independent on purpose: either one alone keeps its contents out of the results,
    so a mistake in one of them is not a leak.

    Reachability is the board list's, and every hit is then put to `resolve_role`,
    which is what decides access everywhere else.
    """
    needle = q.strip()
    if len(needle) < SEARCH_MIN_CHARS:
        return []

    position = func.strpos(func.lower(BoardText.body), func.lower(needle))
    start = func.greatest(position - SNIPPET_CONTEXT, 1)
    length = len(needle) + SNIPPET_CONTEXT * 2
    matched = (
        select(
            Board.id.label("board_id"),
            BoardText.object_id,
            BoardText.object_type,
            func.substr(BoardText.body, start, length).label("window"),
            start.label("start"),
            func.length(BoardText.body).label("total"),
            # Within a board, the objects where the words come earliest and whose text
            # is shortest first: a label that *is* the search term is the answer, and a
            # paragraph that mentions it in passing is a footnote.
            func.row_number()
            .over(
                partition_by=Board.id,
                order_by=(position, func.length(BoardText.body), BoardText.object_id),
            )
            .label("rank_in_board"),
            func.count().over(partition_by=Board.id).label("matches"),
            func.dense_rank()
            .over(order_by=(Board.updated_at.desc(), Board.id))
            .label("board_rank"),
        )
        .join(BoardText, BoardText.board_id == Board.id)
        .outerjoin(
            WorkspaceMember,
            (WorkspaceMember.workspace_id == Board.workspace_id)
            & (WorkspaceMember.user_id == user.id),
        )
        .outerjoin(
            BoardMember, (BoardMember.board_id == Board.id) & (BoardMember.user_id == user.id)
        )
        .where(
            or_(WorkspaceMember.user_id.is_not(None), BoardMember.user_id.is_not(None)),
            Board.is_archived.is_(False),
            Board.deleted_at.is_(None),
            Board.password_hash.is_(None),
            BoardText.body.ilike(f"%{_like_escape(needle)}%", escape="\\"),
        )
    )
    if kind is not None:
        matched = matched.where(Board.kind == kind.value)
    ranked = matched.subquery()
    query = (
        select(ranked)
        .where(
            ranked.c.rank_in_board <= SEARCH_MATCHES_PER_BOARD,
            ranked.c.board_rank <= SEARCH_LIMIT,
        )
        .order_by(ranked.c.board_rank, ranked.c.rank_in_board)
    )

    hits: dict[uuid.UUID, BoardSearchHit] = {}
    rows = (await session.execute(query)).all()
    roles = await resolve_roles(
        session, user_id=user.id, board_ids={row.board_id for row in rows}
    )
    for row in rows:
        if row.board_id not in roles:
            continue
        hit = hits.get(row.board_id)
        if hit is None:
            hit = hits[row.board_id] = BoardSearchHit(
                id=row.board_id, snippet="", match_count=row.matches, matches=[]
            )
        snippet = _snippet(
            row.window,
            clipped_start=row.start > 1,
            clipped_end=row.start + length <= row.total,
        )
        if hit.snippet == "":
            hit.snippet = snippet
        hit.matches.append(
            BoardSearchMatch(
                object_id=row.object_id, object_type=row.object_type, snippet=snippet
            )
        )
    return list(hits.values())


# Before `/{board_id}`, which would otherwise claim this path and reject it as a
# malformed uuid.
@router.get("/suggested-title", response_model=TitleSuggestion)
async def suggested_title(
    user: CurrentUser,
    session: Session,
    workspace_id: Annotated[uuid.UUID, Query()],
) -> TitleSuggestion:
    """The name the create dialog starts with.

    The same generator `create_board` falls back to, offered up front so the person can
    keep it or type over it before anything exists. Uniqueness is checked against the
    workspace as it is now; the create itself is still the authority, and two dialogs
    open at once may agree on a name. That is a duplicate title, not a duplicate board.
    """
    member = await session.get(WorkspaceMember, (workspace_id, user.id))
    if member is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")
    return TitleSuggestion(title=await generate_unique_board_title(session, workspace_id))


@router.post("", response_model=BoardOut, status_code=status.HTTP_201_CREATED)
async def create_board(
    body: BoardCreate, principal: CurrentPrincipal, session: Session
) -> BoardOut:
    """Create a board, owned by the caller.

    A classic access token may create one. A fine-grained token may only when it was
    given the permission, and then the glade it makes is added to its own list with edit
    and delete - see `api_tokens.grant_created`. Without that grant the token would make
    a glade it could not then open, which is worse than refusing.

    The workspace is still the account's to write in: a token narrows its owner and never
    reaches past them, so a workspace they are not a member of answers 403 here as it
    does for a session.
    """
    user = principal.user
    token = principal.api_token
    if token is not None and not api_tokens.can_create_glades(token):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="token may not create")
    # The list a fine-grained token names is capped, and creating is the one way it grows
    # by itself. Refusing at the cap keeps that growth bounded, and says why: the answer
    # is to prune the token's glades, not to retry.
    if (
        token is not None
        and not api_tokens.is_classic(token)
        and await api_tokens.grant_count(session, token) >= api_tokens.MAX_GRANTS
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"this token already names {api_tokens.MAX_GRANTS} glades; "
                "remove one before creating another"
            ),
        )
    member = await session.get(WorkspaceMember, (body.workspace_id, user.id))
    if member is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    # A bare "Untitled" means the caller never supplied a name (BoardsPage.tsx's
    # create() sends exactly this literal as its fallback). Give it a random tail so
    # boards stay distinguishable in the list, and so no two in this workspace collide.
    title = body.title
    if title == DEFAULT_TITLE:
        title = await generate_unique_board_title(session, body.workspace_id)

    board = Board(
        workspace_id=body.workspace_id,
        title=title,
        kind=body.kind,
        created_by=user.id,
    )
    session.add(board)
    await session.flush()

    # Explicit owner grant for the creator. Workspace membership alone would make a
    # plain `member` an editor on a board they created, unable to delete it.
    session.add(BoardMember(board_id=board.id, user_id=user.id, role=BoardRole.owner))
    # In the same transaction as the board: a glade made through a fine-grained token and
    # left ungranted would be one its own maker cannot open.
    if token is not None:
        api_tokens.grant_created(session, token, board.id)
    await session.commit()
    await session.refresh(board)
    return _out(board, BoardRole.owner)


@router.get("/{board_id}", response_model=BoardOut)
async def get_board(
    board_id: uuid.UUID,
    session: Session,
    principal: CurrentPrincipal,
    role: Annotated[BoardRole, Depends(board_viewer_or_token)],
) -> BoardOut:
    """Metadata only, never content. Content arrives over the websocket."""
    board = await session.get(Board, board_id)
    grant = await principal.grant_for(session, board_id)
    if board is None or grant is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")
    pinned = await session.get(BoardPin, (principal.user.id, board_id)) is not None
    return _out(board, role, grant, pinned=pinned)


@router.put(
    "/{board_id}/pin",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(board_viewer)],
)
async def pin_board(board_id: uuid.UUID, session: Session, user: CurrentUser) -> None:
    """Keep a board at the top of the caller's own list.

    Any role may, because it changes nothing anybody else sees. Idempotent: a second
    pin from another tab is the state the person already wanted, not a conflict.
    """
    await session.execute(
        pg_insert(BoardPin)
        .values(user_id=user.id, board_id=board_id)
        .on_conflict_do_nothing(index_elements=[BoardPin.user_id, BoardPin.board_id])
    )
    await session.commit()


@router.delete(
    "/{board_id}/pin",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(board_viewer)],
)
async def unpin_board(board_id: uuid.UUID, session: Session, user: CurrentUser) -> None:
    """Let a board fall back into the ordinary order. Idempotent, as pinning is."""
    await session.execute(
        delete(BoardPin).where(BoardPin.user_id == user.id, BoardPin.board_id == board_id)
    )
    await session.commit()


@router.patch("/{board_id}", response_model=BoardOut)
async def patch_board(
    board_id: uuid.UUID,
    body: BoardPatch,
    request: Request,
    user: CurrentUser,
    session: Session,
    role: Annotated[BoardRole, Depends(board_viewer)],
) -> BoardOut:
    board = await session.get(Board, board_id)
    if board is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    if body.title is not None:
        if not at_least(role, BoardRole.editor):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="insufficient role")
        board.title = body.title

    if body.is_archived is not None:
        # Archiving hides a board for everyone in the workspace, so it is an owner
        # action even though renaming is not.
        if role is not BoardRole.owner:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="insufficient role")
        board.is_archived = body.is_archived

    lock_changed = (
        body.is_locked is not None and body.is_locked != (board.locked_at is not None)
    )
    if lock_changed:
        # Owner only. An editor already has a lock - the per-tab one in
        # `doc/mutations.ts` - and it does what an editor is entitled to do, which is
        # stop *their* hands. Freezing everybody else's is a different power and it
        # belongs to whoever the board belongs to.
        if role is not BoardRole.owner:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="insufficient role")
        board.locked_at = datetime.now(UTC) if body.is_locked else None
        board.locked_by = user.id if body.is_locked else None

    await session.commit()
    await session.refresh(board)

    if lock_changed:
        # Unlocking evicts too, and that is not symmetry for its own sake: everybody
        # currently on the board is holding a read-only channel chosen when they
        # joined, and nothing but a reconnect gives it back.
        await _evict(request, board_id, "lock changed")

    return _out(board, role)


@router.delete("/{board_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_board(
    board_id: uuid.UUID,
    request: Request,
    user: CurrentUser,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> None:
    """Move a board to the trash. Recoverable until the window runs out.

    This used to be the hard delete, and the hard delete is still what eventually
    happens - it is `DELETE /{board_id}/purge` now, reached from the trash by the owner
    or by the worker's sweep. What changed is that the irreversible half no longer
    happens on the same click as the reversible one. Nothing is taken apart here: the
    update log, the snapshots, the members and the share link stay exactly where they
    are, and restoring is one column going back to null.

    The sockets still go, and for the same reason they always did. Leaving them to the
    watchdog meant up to fifteen minutes of people typing into a board that is no longer
    reachable - accepted, relayed between them, and written to a document nobody can
    open - and then finding the work gone with no account of where. Closing now makes
    their next reconnect resolve to no access, which is the truth and says so.
    """
    board = await session.get(Board, board_id)
    if board is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    board.deleted_at = datetime.now(UTC)
    board.deleted_by = user.id
    await session.commit()
    await _evict(request, board_id, "glade deleted")


@router.post("/{board_id}/restore", response_model=BoardOut)
async def restore_board(
    board_id: uuid.UUID,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner_trashed)],
) -> BoardOut:
    """Take a board back out of the trash.

    Returns the ordinary board, because that is what it is again: the row never moved,
    so its content, its history and everybody's access come back with it rather than
    being rebuilt. Restoring something that is not in the trash is not an error - it is
    the state the caller asked for, most likely from a second tab.
    """
    board = await session.get(Board, board_id)
    if board is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    if board.deleted_at is not None:
        board.deleted_at = None
        board.deleted_by = None
        await session.commit()
        await session.refresh(board)

    return _out(board, role)


@router.delete("/{board_id}/purge", status_code=status.HTTP_204_NO_CONTENT)
async def purge_board(
    board_id: uuid.UUID,
    request: Request,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner_trashed)],
) -> None:
    """Delete a board for good. board_updates and board_snapshots cascade away with it.

    Only from the trash: a board that is still in the list has to be deleted first,
    which is what makes "delete" a click you can take back and this one a click you
    cannot. The sweep in `app/workers/compaction.py` does exactly this, to boards whose
    window has passed.
    """
    board = await session.get(Board, board_id)
    if board is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")
    if board.deleted_at is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="board is not in the trash"
        )

    await trash.purge_board(session, board_id)
    await session.commit()
    # Belt and braces: the delete evicted everybody, but a socket that joined in the
    # window between is holding a room for a board that no longer exists.
    await _evict(request, board_id, "glade deleted")


@router.put("/{board_id}/thumbnail", status_code=status.HTTP_204_NO_CONTENT)
async def put_thumbnail(
    board_id: uuid.UUID,
    request: Request,
    session: Session,
    role: Annotated[BoardRole, Depends(board_editor)],
) -> None:
    """Store a preview image for the board list.

    Editor and above: a thumbnail is a rendering of the board's content, so anyone who
    could not have changed that content has nothing new to say about it.

    Raw bytes rather than multipart. There is exactly one file, it comes from
    `canvas.toBlob` on the client, and multipart would be a parser in the request path
    for no gain.
    """
    content_type = request.headers.get("content-type", "")
    if content_type not in ALLOWED_THUMBNAIL_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"expected one of {sorted(ALLOWED_THUMBNAIL_TYPES)}",
        )

    image = await request.body()
    if not image:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="empty image")
    if len(image) > MAX_THUMBNAIL_BYTES:
        # A cap, not a resize. The client decides the dimensions; this only refuses
        # something that is clearly not a thumbnail before it reaches the database.
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"thumbnail exceeds {MAX_THUMBNAIL_BYTES} bytes",
        )

    existing = await session.get(BoardThumbnail, board_id)
    if existing is None:
        session.add(
            BoardThumbnail(board_id=board_id, image=image, content_type=content_type)
        )
    else:
        # Rewritten in place. One row per board, never a history.
        existing.image = image
        existing.content_type = content_type

    await session.commit()


@router.delete("/{board_id}/thumbnail", status_code=status.HTTP_204_NO_CONTENT)
async def delete_thumbnail(
    board_id: uuid.UUID,
    session: Session,
    role: Annotated[BoardRole, Depends(board_editor)],
) -> None:
    """Drop the preview image.

    The client calls this when the board has been emptied. Without it, deleting every
    object leaves the last picture standing and the list keeps advertising content the
    board no longer has. Absent row, no error: the end state is the same either way.
    """
    await session.execute(delete(BoardThumbnail).where(BoardThumbnail.board_id == board_id))
    await session.commit()


@router.get("/{board_id}/thumbnail")
async def get_thumbnail(
    board_id: uuid.UUID,
    session: Session,
    role: Annotated[BoardRole, Depends(board_viewer)],
) -> Response:
    """The board's preview image, or 404 if it has never been rendered.

    Behind the same role check as the board itself: a thumbnail is a picture of the
    content, so serving it more freely than the content would leak it. For the same
    reason it is not served at all while the board has a password: the role check does
    not ask for one, and a preview in the list would show what the password holds back.
    404 rather than 403, so the list draws it as a board with no picture yet.
    """
    board = await session.get(Board, board_id)
    if board is not None and board_password.is_set(board):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="no thumbnail")

    thumbnail = await session.get(BoardThumbnail, board_id)
    if thumbnail is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="no thumbnail")

    return Response(
        content=thumbnail.image,
        media_type=thumbnail.content_type,
        headers={
            # Private: it is behind auth. must-revalidate so a board that changed does
            # not keep showing a stale picture of itself.
            "Cache-Control": "private, max-age=0, must-revalidate",
            "ETag": f'"{thumbnail.updated_at.timestamp()}"',
        },
    )


@router.get("/{board_id}/members", response_model=list[MemberOut])
async def list_board_members(
    board_id: uuid.UUID,
    session: Session,
    role: Annotated[BoardRole, Depends(board_viewer)],
) -> list[MemberOut]:
    rows = (
        await session.execute(
            select(User, BoardMember.role)
            .join(BoardMember, BoardMember.user_id == User.id)
            .where(BoardMember.board_id == board_id)
            .order_by(BoardMember.created_at)
        )
    ).all()
    return [
        MemberOut(
            user_id=u.id,
            email=u.email,
            display_name=u.display_name,
            role=member_role,
            avatar_url=u.avatar_url,
        )
        for u, member_role in rows
    ]


@router.post(
    "/{board_id}/members", response_model=MemberOut, status_code=status.HTTP_201_CREATED
)
async def add_board_member(
    board_id: uuid.UUID,
    body: BoardMemberAdd,
    request: Request,
    user: CurrentUser,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> MemberOut:
    """Grant or change one person's role. This is also the demote path.

    Unlike `invite`, which only ever raises somebody, this sets the role to exactly
    what was asked for. That is the difference between the two controls in the share
    dialog: typing an address is an offer, and changing the dropdown beside a name
    already in the list is an instruction.
    """
    target = await session.get(User, body.user_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="user not found")

    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    # Read before the write, because it is the only thing that can tell a change from a
    # restatement - and a mail announcing that nothing happened is how people learn to
    # ignore the ones that do.
    before = await resolve_role(session, user_id=body.user_id, board_id=board_id)

    existing = await session.get(BoardMember, (board_id, body.user_id))
    if existing is not None:
        existing.role = body.role
    else:
        session.add(BoardMember(board_id=board_id, user_id=body.user_id, role=body.role))
    await session.commit()

    # The effective role can exceed what was just granted: a workspace admin added as
    # a board viewer is still an owner through the workspace. Return the truth, so a
    # caller is not misled into thinking the downgrade took effect.
    effective = await resolve_role(session, user_id=body.user_id, board_id=board_id)

    if effective is not None and effective != before:
        if before is not None:
            # A change to somebody who already had access, which is the case worth
            # writing about: they have a mental model of what they can do here and it
            # is now wrong. Somebody who had nothing gets the invitation mail from the
            # invite endpoint instead, which says more useful things.
            await sharing.notify_role_change(
                board=board, member=target, role=effective, actor=user
            )
        # Whatever they were allowed to do a moment ago, they are allowed to do
        # something else now, and the socket they are holding was configured for the
        # old answer.
        await _evict(request, board_id, "role changed")

    return MemberOut(
        user_id=target.id,
        email=target.email,
        display_name=target.display_name,
        role=str(effective or body.role),
        avatar_url=target.avatar_url,
    )


@router.delete("/{board_id}/membership", status_code=status.HTTP_204_NO_CONTENT)
async def leave_board(
    board_id: uuid.UUID,
    request: Request,
    session: Session,
    principal: CurrentPrincipal,
) -> None:
    """Take a glade shared with the caller off their list by dropping their own grant.

    Only a direct board grant can be left. The owner cannot leave, and neither can
    someone the workspace still lets in: deleting their row would change nothing they
    can see, and a button that appears to work and does not is worse than a refusal.
    """
    user = principal.user
    role = await resolve_role(session, user_id=user.id, board_id=board_id)
    if role is None or await principal.grant_for(session, board_id) is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")
    if role is BoardRole.owner:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="owner cannot leave")

    board = await session.get(Board, board_id)
    assert board is not None
    via_workspace = await session.scalar(
        select(WorkspaceMember.user_id).where(
            WorkspaceMember.workspace_id == board.workspace_id,
            WorkspaceMember.user_id == user.id,
        )
    )
    if via_workspace is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="access comes from the workspace"
        )

    await session.execute(
        delete(BoardMember).where(BoardMember.board_id == board_id, BoardMember.user_id == user.id)
    )
    await session.commit()
    await _evict(request, board_id, "access changed")


@router.delete("/{board_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_board_member(
    board_id: uuid.UUID,
    user_id: uuid.UUID,
    request: Request,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> None:
    await session.execute(
        delete(BoardMember).where(
            BoardMember.board_id == board_id, BoardMember.user_id == user_id
        )
    )
    await session.commit()
    # Someone whose grant is gone may still hold an open socket on the board, writing
    # into it. The mint would refuse them now; the connection they already have would
    # not notice until the watchdog next looked.
    await _evict(request, board_id, "access changed")


# --- sharing ---------------------------------------------------------------------
#
# Owner-only, all of it. `can_manage` in `app/services/permissions.py` has always
# listed share links beside membership and deletion, and the reason is that every
# control below decides who else can be here: an editor who could hand out an editor
# link would be able to grant more than they were granted.


async def _share_state(session: Session, board: Board, request: Request) -> ShareState:
    """Everything the share dialog draws, assembled once.

    One response rather than three, because the dialog is one screen and three requests
    would give it three chances to render half of itself. It is also the read that
    follows every write below, so what the dialog shows after an action is what the
    server actually holds rather than what the client guessed it would hold.
    """
    member_rows = (
        await session.execute(
            select(User, BoardMember.role)
            .join(BoardMember, BoardMember.user_id == User.id)
            .where(BoardMember.board_id == board.id)
            .order_by(BoardMember.created_at)
        )
    ).all()

    invitations = list(
        (
            await session.execute(
                select(BoardInvitation)
                .where(
                    BoardInvitation.board_id == board.id,
                    BoardInvitation.accepted_at.is_(None),
                    BoardInvitation.revoked_at.is_(None),
                )
                .order_by(BoardInvitation.created_at)
            )
        ).scalars()
    )

    waiting = await access_requests.waiting(session, board.id)

    link = await sharing.active_link(session, board.id)

    return ShareState(
        mode=ShareMode(board.share_mode),
        role=BoardRole(board.share_role),
        url=sharing.board_url(board.id, board.kind),
        # Shown even while the mode is restricted, and shown as dormant rather than
        # hidden. An owner switching sharing off and on again is not issuing a new
        # link, and a dialog that made the field disappear would imply they were.
        link_url=(
            None if link is None else sharing.board_url(board.id, board.kind, link_token=link.token)
        ),
        is_locked=board.locked_at is not None,
        has_password=board_password.is_set(board),
        members=[
            MemberOut(
                user_id=u.id,
                email=u.email,
                display_name=u.display_name,
                role=str(member_role),
                avatar_url=u.avatar_url,
            )
            for u, member_role in member_rows
        ],
        invitations=[
            InvitationOut(
                id=invitation.id,
                email=invitation.email,
                role=invitation.role,
                link=sharing.invite_url(invitation.token),
                created_at=invitation.created_at,
            )
            for invitation in invitations
        ],
        requests=[
            AccessRequestOut(
                id=request.id,
                user_id=asker.id,
                email=asker.email,
                display_name=asker.display_name,
                avatar_url=asker.avatar_url,
                role=request.role,
                created_at=request.created_at,
            )
            for request, asker in waiting
        ],
    )


@router.get("/{board_id}/share", response_model=ShareState)
async def get_share(
    board_id: uuid.UUID,
    request: Request,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> ShareState:
    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")
    return await _share_state(session, board, request)


@router.put("/{board_id}/share", response_model=ShareState)
async def put_share(
    board_id: uuid.UUID,
    body: ShareSettings,
    request: Request,
    user: CurrentUser,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> ShareState:
    """Set who may open the board, and what they get.

    Switching to public mints the link if the board has never had one, and reuses it if
    it has. Reuse is the point: "share, change my mind, share again" must not quietly
    hand out a second address while the first is still in somebody's chat history, and
    it must not break the one they already have either. Replacing a link is a separate,
    louder action - see `rotate_share`.
    """
    if body.role not in SHAREABLE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"a link may grant {' or '.join(sorted(str(r) for r in SHAREABLE_ROLES))}",
        )

    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    changed = board.share_mode != body.mode or board.share_role != str(body.role)
    board.share_mode = body.mode
    board.share_role = str(body.role)

    if body.mode is ShareMode.public:
        await sharing.ensure_link(session, board_id, user.id)

    await session.commit()
    await session.refresh(board)

    if changed:
        # Closing a board to the public has to actually remove the people who are on
        # it, and lowering an editor link to a viewer one has to actually stop them
        # typing. Both are decided at the handshake, so both mean ending the sockets.
        await _evict(request, board_id, "sharing changed")

    return await _share_state(session, board, request)


@router.post("/{board_id}/share/rotate", response_model=ShareState)
async def rotate_share(
    board_id: uuid.UUID,
    request: Request,
    user: CurrentUser,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> ShareState:
    """Replace the link, invalidating the old one.

    The undo for a link that went somewhere it was not meant to go. Deliberately its own
    button rather than something the mode switch does implicitly: an owner toggling
    sharing off for a minute is not asking to break every copy of the address they have
    already sent out, and an owner who *is* asking for that should have to say so.
    """
    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    await sharing.rotate_link(session, board_id, user.id)
    await session.commit()
    await session.refresh(board)
    # Everybody who came in on the old link is still here on it. The whole point of
    # rotating was to stop that.
    await _evict(request, board_id, "share link rotated")
    return await _share_state(session, board, request)


@router.post(
    "/{board_id}/invites",
    response_model=InviteResultOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_invite(
    board_id: uuid.UUID,
    body: InviteCreate,
    request: Request,
    user: CurrentUser,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> InviteResultOut:
    """Invite one address, by whichever of the two routes applies to it.

    The branch - account, or no account - is in `app.services.sharing.invite`, along
    with why the second route sends no mail. What matters here is that both come back
    through one response shape, so the dialog has one thing to render and the difference
    is a word in it rather than a second code path in the client.
    """
    if body.role not in SHAREABLE_ROLES:
        grantable = " or ".join(sorted(str(r) for r in SHAREABLE_ROLES))
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"an invitation may grant {grantable}",
        )

    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    result = await sharing.invite(
        session, board=board, email=str(body.email), role=body.role, inviter=user
    )
    await session.commit()

    if result.status == "granted":
        # They may have been on the board already as a viewer, holding a read-only
        # channel that an editor grant does not upgrade.
        await _evict(request, board_id, "access changed")

    return InviteResultOut(
        status=result.status,
        email=result.email,
        role=result.role,
        user_id=result.user_id,
        display_name=result.display_name,
        link=result.link,
        mailed=result.mailed,
    )


@router.delete(
    "/{board_id}/invites/{invitation_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def revoke_invite(
    board_id: uuid.UUID,
    invitation_id: uuid.UUID,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> None:
    """Withdraw an invitation that has not been accepted yet.

    Revoked rather than deleted, so the link says "this invitation was withdrawn"
    instead of "no such invitation". Somebody who was sent an address and finds nothing
    there assumes they mistyped it and tries again; somebody told it was withdrawn asks
    the person who sent it, which is the conversation that should happen.

    Scoped by board id as well as by invitation id. Without it an owner of any board
    could revoke an invitation belonging to any other, since the id alone is enough to
    find the row.
    """
    invitation = await session.get(BoardInvitation, invitation_id)
    if invitation is None or invitation.board_id != board_id:
        return
    if invitation.accepted_at is None and invitation.revoked_at is None:
        invitation.revoked_at = datetime.now(UTC)
        await session.commit()


# --- the board's password ---------------------------------------------------------
#
# Setting and clearing are owner-only, like everything under sharing above, and for a
# sharper version of the same reason: this control decides who may open the board at
# all, over the top of every grant anybody else has been given.
#
# Neither one asks for the current password, and that is the deliberate escape hatch. An
# owner proves who they are with their session; making them also produce a password they
# may have forgotten would turn the only route out of a forgotten password into another
# thing it locks. The cost is that an owner can always take the lock off their own board,
# which is not a hole - it is what "the owner set it" means.


@router.put("/{board_id}/password", response_model=BoardOut)
async def set_board_password(
    board_id: uuid.UUID,
    body: BoardPasswordSet,
    request: Request,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> BoardOut:
    """Put a password on the board, or replace the one it has.

    Everybody currently on the board is thrown off, including the owner doing this.
    That is the point rather than a side effect: the usual reason to change a password
    is that the old one reached somebody it should not have, and a change that left
    them connected until they happened to reload would not be a change. The owner's own
    tab asks them for the new one on its next connect, which takes one keystroke more
    than they have already typed.
    """
    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    board_password.set_password(board, body.password)
    # The search copy of its contents goes in the same transaction as the password
    # arrives. See `app.workers.search_index` for the lock that stops a pass already
    # reading this board from writing it back.
    await session.execute(delete(BoardText).where(BoardText.board_id == board_id))
    await session.execute(delete(BoardSearchState).where(BoardSearchState.board_id == board_id))
    await session.commit()
    await session.refresh(board)
    await _evict(request, board_id, "password changed")
    return _out(board, role)


@router.delete("/{board_id}/password", response_model=BoardOut)
async def clear_board_password(
    board_id: uuid.UUID,
    request: Request,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> BoardOut:
    """Take the password off, so the board is back to being decided by roles alone.

    Evicts too. Nothing anybody holds is *lost* by this - a pass that no longer matches
    a board with no password is simply not consulted - but the sockets carry a resolved
    answer from before, and one reconnect is how every other change here lands.
    """
    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    if board_password.is_set(board):
        board_password.clear(board)
        await session.commit()
        await session.refresh(board)
        await _evict(request, board_id, "password removed")
    return _out(board, role)


@router.post("/{board_id}/password/verify", response_model=BoardPassOut)
async def verify_board_password(
    board_id: uuid.UUID,
    body: BoardPasswordVerify,
    request: Request,
    user: CurrentUser,
    session: Session,
) -> BoardPassOut:
    """Type the password, get the pass. For a caller who is signed in.

    Not behind `board_viewer`, because a signed-in visitor on a public link has no
    membership row and is exactly who this has to answer. It resolves through
    `resolve_access` instead - the same function the handshake uses - so somebody with
    neither a grant nor a live link is refused before any comparison happens rather than
    finding out this board id is real by being asked for a password.

    An anonymous link visitor posts to `/share/{token}/password/verify` instead. Same
    split as the ws-token routes, for the same reason: one requires a session and the
    other must not have one.

    The refusal for a wrong password is 403 and says only that. Not 401, which would
    read as a problem with the session; not 404, which would say something about the
    board.
    """
    if settings.rate_limit_enabled:
        allowed = await rate_limit_check(
            request.app.state.redis,
            action="board-password",
            identity=f"{user.id}:{board_id}",
            spec=settings.rate_limit_board_password,
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="too many attempts"
            )

    # Standing to be asked at all: a role, or the public link they arrived on. Without
    # this the route is a password oracle for any board id a signed-in stranger cares
    # to type.
    access = await resolve_access(
        session, board_id=board_id, user_id=user.id, link_token=body.link_token
    )
    if access is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - resolve_access already loaded it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    if not board_password.check(board, body.password):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="that is not the password"
        )

    return BoardPassOut(
        pass_token=board_password.mint_pass(
            str(board.id), board.password_version, not_after=board.password_expires_at
        ),
        expires_in=board_password.pass_lifetime(board),
    )


# --- forgetting the board's password ----------------------------------------------
#
# The two routes above are the escape hatch from a forgotten password - neither asks for
# the current one - and both of them are inside the board, which is what the forgotten
# password is holding shut. These two are how an owner reaches that hatch from the
# password screen instead.
#
# Owner-only, like the rest of it, and there is nothing in either request that names a
# recipient: the code goes to the address on the account that is asking. So this is not
# a way to send mail to anybody, including with a board id somebody else owns.
#
# See `app/services/board_recovery.py` for why it is a code rather than a link, and why
# what it buys is a new password with two hours on it rather than the old one.


def _mask(email: str) -> str:
    """"ada@example.com" -> "a…a@example.com". Enough to name an inbox, not to read it.

    The owner already knows the address; what they need from it is which of theirs the
    mail went to. A short local part masks to a single character rather than growing
    a second one out of nothing.
    """
    local, _, domain = email.partition("@")
    if domain == "":  # pragma: no cover - addresses are validated on the way in
        return "…"
    if len(local) <= 2:
        return f"{local[:1]}…@{domain}"
    return f"{local[0]}…{local[-1]}@{domain}"


@router.post("/{board_id}/password/forgot", response_model=BoardRecoveryStartOut)
async def forgot_board_password(
    board_id: uuid.UUID,
    request: Request,
    user: CurrentUser,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> BoardRecoveryStartOut:
    """Mail this owner a code for this board.

    404 when the board has no password, rather than sending a code that would replace
    nothing. It is not a secret - the caller is the owner and `has_password` is on every
    board they can see - and quietly mailing a code to reset a password that does not
    exist is worse than saying so.

    A relay failure is a 502 and says so. An owner told to check their mail for a message
    that was never accepted has no way to tell that from a slow relay, and the difference
    is whether waiting is the right thing to do.
    """
    if settings.rate_limit_enabled:
        allowed = await rate_limit_check(
            request.app.state.redis,
            action="board-recovery",
            identity=f"{user.id}:{board_id}",
            spec=settings.rate_limit_board_recovery,
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="a code was sent recently - check your mail",
            )

    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")
    if not board_password.is_set(board):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="this board has no password"
        )

    try:
        await board_recovery.request(session, board=board, owner=user)
    except mail.MailError:
        # Rolled back, so no code is left behind that nobody was told. A row saying a
        # code exists for a message that never arrived would make the next honest
        # attempt look like a replay.
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="could not send the code - try again in a moment",
        ) from None
    await session.commit()
    return BoardRecoveryStartOut(
        sent_to=_mask(user.email),
        expires_in_minutes=settings.board_recovery_code_ttl_minutes,
    )


@router.post("/{board_id}/password/recover", response_model=BoardRecoveryOut)
async def recover_board_password(
    board_id: uuid.UUID,
    body: BoardRecoveryRedeem,
    request: Request,
    user: CurrentUser,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> BoardRecoveryOut:
    """Spend the code, and get a temporary password that lasts two hours.

    Evicts every socket on the board, exactly like `PUT /password` and for the same
    reason: the password changed, so everybody proving the old one stops. The owner
    doing this is included - what they are holding is a screen with a new password on
    it, which is the thing they need next.

    The refusals are distinguished, unlike a wrong board password. Nothing here is a
    secret somebody else chose: the caller is the owner, the code went to their inbox,
    and "expired" and "you have run out of attempts" are both instructions to ask for
    another one, which a flat "wrong" would not be.
    """
    if settings.rate_limit_enabled:
        allowed = await rate_limit_check(
            request.app.state.redis,
            action="board-recovery-verify",
            identity=f"{user.id}:{board_id}",
            spec=settings.rate_limit_board_recovery_verify,
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="too many attempts"
            )

    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    outcome, recovered = await board_recovery.redeem(
        session, board=board, owner=user, code=body.code.strip()
    )
    # Committed on every path, not only the one that worked: a wrong guess increments
    # the attempt counter, and a counter that only persisted on success would not be
    # one.
    await session.commit()

    if recovered is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                board_recovery.Outcome.expired: "that code has expired - ask for another",
                board_recovery.Outcome.exhausted: (
                    "too many wrong codes - ask for another"
                ),
            }.get(outcome, "that is not the code"),
        )

    await _evict(request, board_id, "password reset")
    mailed = await board_recovery.announce(owner=user, board=board, recovered=recovered)
    return BoardRecoveryOut(
        password=recovered.password, expires_at=recovered.expires_at, mailed=mailed
    )


# --- access requests -------------------------------------------------------------
#
# The other direction of sharing. Everything above is an owner deciding who else may be
# here; this is somebody who already has the address asking to be one of them, which is
# the case a restricted board previously answered with a flat refusal and no next step.
#
# Nothing here grants anything. A request is a record that a named, signed-in account
# asked for viewer or editor, and the only thing that ever grants access is the
# `board_members` row `decide_access_request` writes - resolved afterwards through
# `resolve_role` like every other grant.


async def _my_request_state(
    session: Session, *, board_id: uuid.UUID, user_id: uuid.UUID
) -> MyAccessRequestOut:
    """What the person who asked is allowed to know: the state of their own request.

    Deliberately answerable for a board that does not exist, and answerable the same
    way. This is the one endpoint in the API a caller can point at a board id they have
    no relationship with at all, and an answer that differed between "no such board"
    and "no request on this board" would turn it into a way to test whether an id is
    real. So a stranger gets "none" either way, and the request they then send is
    recorded only if there is something to record it against.
    """
    role = await resolve_role(session, user_id=user_id, board_id=board_id)
    existing = await access_requests.mine(session, board_id=board_id, user_id=user_id)

    return MyAccessRequestOut(
        status="none" if existing is None else existing.status,
        role=None if existing is None else existing.role,
        has_access=role is not None,
    )


@router.get("/{board_id}/access-requests/mine", response_model=MyAccessRequestOut)
async def my_access_request(
    board_id: uuid.UUID,
    user: CurrentUser,
    session: Session,
) -> MyAccessRequestOut:
    """Where the waiting screen looks while somebody decides.

    `has_access` rather than the request's own status is what that screen actually
    acts on. An owner may let somebody in by a route that has nothing to do with the
    request - adding them as a member, or opening the board to the public - and a
    screen watching only its own row would leave them staring at "waiting" while the
    board sat open behind it.
    """
    return await _my_request_state(session, board_id=board_id, user_id=user.id)


@router.post(
    "/{board_id}/access-requests",
    response_model=MyAccessRequestOut,
    status_code=status.HTTP_202_ACCEPTED,
)
async def request_access(
    board_id: uuid.UUID,
    body: AccessRequestCreate,
    request: Request,
    user: CurrentUser,
    session: Session,
) -> MyAccessRequestOut:
    """Ask to be let in.

    202, not 201: nothing was created that the caller can go and look at, and the thing
    they actually want has not happened yet. It is an accepted request awaiting a
    person.

    No role dependency on this route, which makes it the only board route reachable
    without any access to the board - that is the entire point of it. What stands in
    for the check is that it grants nothing, reveals nothing, and is rate limited per
    account, because each new ask puts mail in somebody else's inbox.
    """
    if body.role not in access_requests.ASKABLE_ROLES:
        askable = " or ".join(sorted(str(r) for r in access_requests.ASKABLE_ROLES))
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"you may ask for {askable}",
        )

    if settings.rate_limit_enabled:
        allowed = await rate_limit_check(
            request.app.state.redis,
            action="access-request",
            identity=str(user.id),
            spec=settings.rate_limit_access_request,
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="too many requests"
            )

    board = await session.get(Board, board_id)
    if board is None:
        # Answered exactly as a real board with no request on it would be - see
        # `_my_request_state`. Nothing is written, because there is nothing to write it
        # against.
        return MyAccessRequestOut(status="none", role=None, has_access=False)

    existing_role = await resolve_role(session, user_id=user.id, board_id=board_id)
    if existing_role is not None and at_least(existing_role, body.role):
        # They already have what they are asking for. Recording a request would put a
        # decision in front of an owner that has already been made, and the honest
        # answer is that the door is open.
        return MyAccessRequestOut(status="granted", role=body.role, has_access=True)

    _, notify = await access_requests.ask(
        session, board_id=board_id, user_id=user.id, role=body.role
    )
    await session.commit()

    if notify:
        await access_requests.notify_owners(session, board=board, asker=user, role=body.role)

    return MyAccessRequestOut(
        status="pending", role=body.role, has_access=existing_role is not None
    )


@router.get("/{board_id}/access-requests", response_model=list[AccessRequestOut])
async def list_access_requests(
    board_id: uuid.UUID,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> list[AccessRequestOut]:
    """Who is waiting. Owner only, like every other control over who may be here."""
    return [
        AccessRequestOut(
            id=request.id,
            user_id=asker.id,
            email=asker.email,
            display_name=asker.display_name,
            avatar_url=asker.avatar_url,
            role=request.role,
            created_at=request.created_at,
        )
        for request, asker in await access_requests.waiting(session, board_id)
    ]


@router.post("/{board_id}/access-requests/{request_id}", response_model=ShareState)
async def decide_access_request(
    board_id: uuid.UUID,
    request_id: uuid.UUID,
    body: AccessRequestDecision,
    request: Request,
    user: CurrentUser,
    session: Session,
    role: Annotated[BoardRole, Depends(board_owner)],
) -> ShareState:
    """Let somebody in, or turn them down.

    Approving writes the same `board_members` row an invitation would, through the same
    rule: never lower what somebody already holds. Somebody who asked to view while
    already an editor through their workspace is asking for less than they have, and
    granting it must not take the rest away.

    Answers with the whole share state, like every other write in this section, so the
    dialog redraws from what the server holds rather than from what it guessed.
    """
    board = await session.get(Board, board_id)
    if board is None:  # pragma: no cover - board_owner already resolved it
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="no access")

    pending = await session.get(BoardAccessRequest, request_id)
    # Scoped by board as well as by id, for the reason `revoke_invite` is: an id alone
    # is enough to find a row belonging to somebody else's board.
    if pending is None or pending.board_id != board_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="no such request")

    granted = body.role or pending.role
    if body.approve and granted not in access_requests.ASKABLE_ROLES:
        askable = " or ".join(sorted(str(r) for r in access_requests.ASKABLE_ROLES))
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"a request may be granted {askable}",
        )

    pending.status = access_requests.GRANTED if body.approve else access_requests.DECLINED
    pending.decided_at = datetime.now(UTC)
    pending.decided_by = user.id

    target = await session.get(User, pending.user_id)
    before = await resolve_role(session, user_id=pending.user_id, board_id=board_id)

    if body.approve:
        existing = await session.get(BoardMember, (board_id, pending.user_id))
        if existing is None:
            session.add(
                BoardMember(board_id=board_id, user_id=pending.user_id, role=granted)
            )
        elif rank(granted) > rank(existing.role):
            existing.role = granted

    await session.commit()

    if body.approve:
        effective = await resolve_role(session, user_id=pending.user_id, board_id=board_id)
        if target is not None and effective is not None and effective != before:
            await sharing.notify_role_change(
                board=board, member=target, role=effective, actor=user
            )
        # They may be sitting on the waiting screen with a socket that was refused, or
        # already here as a viewer holding a read-only channel. Either way the answer
        # the handshake gave them is out of date.
        await _evict(request, board_id, "access granted")

    return await _share_state(session, board, request)
