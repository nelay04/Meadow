"""Permission resolution. The single authority, per ARCHITECTURE 7.

Every REST router and the websocket handshake resolve access through `resolve_role`
here. That is the whole point of the module: if board access is computed in two
places they drift, and the copy that drifts is the one nobody is testing.

Effective role = max(workspace role mapped to a board role, explicit board_members
role). Owner > editor > commenter > viewer.

`commenter` is inert in v1 - comments are v2 scope, so it resolves with the same
capabilities as `viewer`. The enum value exists now so v2 does not need a migration.

`resolve_role` answers only "what role does this person hold". Since sharing there are
two more things that decide what a caller may actually do - a public share link, which
lets in somebody with no membership row and possibly no account, and the owner's
board-wide lock, which stops writes at any role. `resolve_access` folds all three into
one answer, and is what the websocket handshake and the ws-token endpoint call. Adding
a third way in means editing that function; it does not mean remembering to edit four
routers.

Since board passwords there is a fourth thing, and it is not a fourth *way in*: it is a
gate in front of the other three. A board with a password is closed to everybody who
has not typed it, at every role, through every route - see
`app/services/board_password.py`. It is resolved here because a rule that outranks the
role has to be answered wherever the role is, or there is a route that forgets it.
"""

import uuid
from collections.abc import Collection
from dataclasses import dataclass
from enum import StrEnum

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession


class BoardRole(StrEnum):
    owner = "owner"
    editor = "editor"
    commenter = "commenter"
    viewer = "viewer"


class WorkspaceRole(StrEnum):
    owner = "owner"
    admin = "admin"
    member = "member"


_RANK: dict[BoardRole, int] = {
    BoardRole.viewer: 0,
    BoardRole.commenter: 1,
    BoardRole.editor: 2,
    BoardRole.owner: 3,
}

# Belonging to a workspace grants a baseline role on every board in it. An explicit
# board_members row can only raise the result, never lower it - a board-level
# downgrade would be silently undone by the workspace grant, so it is not offered.
_WORKSPACE_TO_BOARD: dict[WorkspaceRole, BoardRole] = {
    WorkspaceRole.owner: BoardRole.owner,
    WorkspaceRole.admin: BoardRole.owner,
    WorkspaceRole.member: BoardRole.editor,
}


def rank(role: BoardRole) -> int:
    return _RANK[role]


def at_least(role: BoardRole, minimum: BoardRole) -> bool:
    return _RANK[role] >= _RANK[minimum]


def can_write(role: BoardRole) -> bool:
    """Whether this role may mutate the CRDT document.

    The websocket read-only filter and the client's tool palette both derive from
    this, so a viewer and a commenter are refused in exactly the same way.
    """
    return at_least(role, BoardRole.editor)


def link_role(share_role: BoardRole, *, signed_in: bool) -> BoardRole:
    """What a public link grants its holder. Editing through a link needs an account.

    An anonymous visitor on an editor link can view, and signs in to edit. Every route
    that turns a link into a role goes through here, so the guest routes and the
    handshake cannot disagree about it.
    """
    return share_role if signed_in else BoardRole.viewer


def can_manage(role: BoardRole) -> bool:
    """Membership changes, deletion, share links."""
    return role is BoardRole.owner


def _effective(
    workspace_role: WorkspaceRole | None, board_role: BoardRole | None
) -> BoardRole | None:
    """The higher of what the two membership rows grant, or None when neither exists.

    The one copy of the rule. `resolve_role` and `resolve_roles` differ in how many boards
    they ask about and in nothing else.
    """
    candidates = [
        _WORKSPACE_TO_BOARD[workspace_role] if workspace_role is not None else None,
        board_role,
    ]
    granted: list[BoardRole] = [role for role in candidates if role is not None]
    if not granted:
        return None
    return max(granted, key=_RANK.__getitem__)


async def resolve_role(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    board_id: uuid.UUID,
    include_deleted: bool = False,
) -> BoardRole | None:
    """Return the user's effective role on a board, or None for no access.

    None also covers "no such board". Callers must not distinguish the two in a
    response: telling an unauthorised caller that a board id exists is a leak, and it
    is the same 403 either way.

    A board in the trash is one more thing None covers, and that is deliberately here
    rather than in each router. A deleted board must be unreachable from the board
    routes, the share routes, the ws-token mint and the socket handshake alike, and the
    only way to get that without four filters that can each be forgotten is for the
    function they all already call to answer no.

    `include_deleted` is for the trash itself - listing it, restoring from it, emptying
    it - and nothing else. It is a keyword with a False default so that every existing
    caller keeps refusing deleted boards without being edited, which is the property
    worth having: forgetting to pass it fails closed.
    """
    from app.models import Board, BoardMember, WorkspaceMember

    row = (
        await session.execute(
            select(WorkspaceMember.role, BoardMember.role)
            .select_from(Board)
            .outerjoin(
                WorkspaceMember,
                and_(
                    WorkspaceMember.workspace_id == Board.workspace_id,
                    WorkspaceMember.user_id == user_id,
                ),
            )
            .outerjoin(
                BoardMember,
                and_(BoardMember.board_id == Board.id, BoardMember.user_id == user_id),
            )
            .where(Board.id == board_id)
            # A board in the trash resolves to no access at all, at every role
            # including its owner's. The owner reaches it through the trash routes,
            # which ask for it by name.
            .where(*([] if include_deleted else [Board.deleted_at.is_(None)]))
        )
    ).first()

    if row is None:
        return None

    workspace_role, board_role = row
    return _effective(workspace_role, board_role)


async def resolve_roles(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    board_ids: Collection[uuid.UUID],
    include_deleted: bool = False,
) -> dict[uuid.UUID, BoardRole]:
    """`resolve_role` for many boards in one query. For listings, not for opening a board.

    A board the user cannot reach is absent, for every reason `resolve_role` answers None:
    no membership, no such board, or in the trash. Absent rather than None so that a caller
    iterating the result never meets a board it was refused; use `.get` and treat a miss as
    no access.

    `include_deleted` means what it means there, and is False by default for the same
    reason. `tests/test_bulk_roles.py` holds the two functions to the same answers.
    """
    from app.models import Board, BoardMember, WorkspaceMember

    if not board_ids:
        return {}

    rows = await session.execute(
        select(Board.id, WorkspaceMember.role, BoardMember.role)
        .select_from(Board)
        .outerjoin(
            WorkspaceMember,
            and_(
                WorkspaceMember.workspace_id == Board.workspace_id,
                WorkspaceMember.user_id == user_id,
            ),
        )
        .outerjoin(
            BoardMember,
            and_(BoardMember.board_id == Board.id, BoardMember.user_id == user_id),
        )
        .where(Board.id.in_(board_ids))
        .where(*([] if include_deleted else [Board.deleted_at.is_(None)]))
    )
    roles: dict[uuid.UUID, BoardRole] = {}
    for board_id, workspace_role, board_role in rows:
        role = _effective(workspace_role, board_role)
        if role is not None:
            roles[board_id] = role
    return roles


@dataclass(frozen=True)
class TokenGrant:
    """What a personal access token allows on one board, before the role is applied.

    A classic token is `FULL` everywhere. A fine-grained token has one of these per glade
    it names, and none for every other glade, which is no access at all. Read is the
    grant itself: there is no grant that can edit or delete without being able to read.
    """

    edit: bool
    delete: bool


#: Everything the role allows. A classic token, and every caller that is not a token.
FULL_GRANT = TokenGrant(edit=True, delete=True)


@dataclass(frozen=True)
class Access:
    """Everything that decides what a caller may do to a board, resolved together.

    `resolve_role` answers "what is this person's role", which was the whole question
    while a board was reachable one way and always writable at that role. Sharing adds a
    second way in and the lock adds a reason a role is not enough, and the moment those
    are two more checks the callers each remember to make, one of them forgets. So they
    are folded in here and `can_write` is a field rather than something a router derives:
    the websocket handshake, the ws-token endpoint and the REST routes all read the same
    answer.
    """

    role: BoardRole
    #: True when the role came from the public link rather than from a membership row.
    #: The ws layer needs it because a link visitor may have no account at all, and the
    #: watchdog must re-resolve them through the link rather than through `board_members`.
    via_link: bool
    #: The owner's board-wide edit lock, as it stands right now.
    locked: bool
    #: Role permits writing *and* the board is not locked. The one boolean the read-only
    #: filter and the client's tool palette both come from.
    can_write: bool
    #: The board has a password and this caller has not proved it. Nobody may open the
    #: document while this is True - not a viewer, not a link visitor, not the owner who
    #: set it. A separate field rather than folding into `can_write` because it is a
    #: different refusal with a different way out: `can_write` is answered by asking
    #: somebody for more access, and this one is answered by typing.
    password_required: bool = False
    #: May change the document other than by removing objects, and may remove them.
    #: Both are `can_write` unless a fine-grained token split them; the websocket
    #: enforces each on its own (see `app/realtime/guard.py`).
    can_edit: bool = False
    can_delete: bool = False


async def resolve_access(
    session: AsyncSession,
    *,
    board_id: uuid.UUID,
    user_id: uuid.UUID | None = None,
    link_token: str | None = None,
    pass_version: int | None = None,
    grant: TokenGrant = FULL_GRANT,
) -> Access | None:
    """The effective access a caller has to a board, or None for no access at all.

    Two independent sources, and the higher one wins:

    - a membership role, resolved exactly as `resolve_role` always has;
    - the public share link, when one was presented and the board is currently public.

    Taking the maximum is what stops a share link *lowering* anybody. An owner who
    opens their own board through the link they just copied is still the owner, and a
    viewer link handed to an editor does not demote them for that visit.

    `user_id` may be None: that is an anonymous visitor on a public link, which is the
    whole point of the mode. `link_token` may be None, which is every request that was
    not made through a shared link.

    The lock is read from the board here rather than checked separately, so no caller
    can hold a role and forget to ask. The board's password is read here for the same
    reason and is the strongest of the three: `pass_version` is the version a caller
    has proved - from a pass token at the REST mint, or carried in the ws-token at the
    handshake - and anything short of the board's current one leaves
    `password_required` set, whatever role was resolved above it.

    `grant` is what a personal access token allows on this board. It is folded in here
    beside the lock for the lock's reason: it stops writing at any role, and a caller
    that had to remember to check it separately would be the one that forgets. It only
    narrows. The role reported is still the account's, and a grant of edit to a viewer
    edits nothing. A caller whose token has no grant for this board does not call this
    at all: that is no access, answered before anything is resolved.
    """
    from app.models import Board
    from app.services import board_password, sharing

    board = await session.get(Board, board_id)
    if board is None:
        return None
    # The trash, again in one place. A public share link is a capability on a board
    # that exists; deleting the board suspends it along with everything else, and
    # restoring gives it back rather than minting a new one.
    if board.deleted_at is not None:
        return None

    granted: list[BoardRole] = []
    via_link = False

    if user_id is not None:
        membership = await resolve_role(session, user_id=user_id, board_id=board_id)
        if membership is not None:
            granted.append(membership)

    if link_token is not None:
        resolved = await sharing.resolve_link(session, link_token)
        # Scoped to the board being asked about. A token for board A presented on
        # board B grants nothing, exactly as the ws-token's scope check does - and for
        # the same reason: an authentic credential for somewhere else is not a
        # credential for here.
        if resolved is not None and resolved[0].id == board_id:
            granted.append(link_role(resolved[1], signed_in=user_id is not None))
            via_link = True

    if not granted:
        return None

    role = max(granted, key=_RANK.__getitem__)
    locked = board.locked_at is not None
    # The owner is in here too. A password whose author is exempt from it is a
    # password on other people, which is not what the control says it is - and the
    # owner is the one person who can never be shut out by it, since removing it is an
    # owner-only route that does not ask for the current one.
    password_required = board_password.is_set(board) and pass_version != board.password_version
    writable = can_write(role) and not locked and not password_required
    return Access(
        role=role,
        # Only true when the link is the *only* thing that got them in. Somebody with a
        # membership row is not a link visitor even if they arrived through the link.
        via_link=via_link and len(granted) == 1,
        locked=locked,
        # The lock stops the owner too. It is a lock on the document rather than a way
        # of holding other people off it: an owner who wants to write unlocks first,
        # which is one click and is the same gesture everybody else sees the reason for.
        #
        # An unproved password makes this False as well. It would be a contradiction
        # otherwise - a caller who may not read the document cannot be told they may
        # write to it - and it means a caller that ignores `password_required` fails
        # closed rather than open.
        can_write=writable and (grant.edit or grant.delete),
        password_required=password_required,
        can_edit=writable and grant.edit,
        can_delete=writable and grant.delete,
    )
