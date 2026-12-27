# Meadow — Architecture & Implementation Plan

> **Meadow** — an infinite-canvas collaborative notes app: freeform notebook
> editing combined with whiteboarding. Text, tables, shapes, arrows,
> charts, and diagrams all live as objects on one shared surface.
>
> Naming: repo/package slug `meadow`, board unit called a **glade**, cursor presence
> called **wanderers**. Dev deploy at `meadow.creara.in`. Tagline: *an open field for
> your ideas.*
>
> **Renamed in M6: a board is a glade, not a field.** "Field" is one of the most
> overloaded words in software, and it collides with its own technical sense in this
> document: a CRDT field, a form field, a signed distance field. A glade is a
> clearing in a wood, which is what an infinite canvas is, and it sits naturally
> beside **wanderers**. `board_id` in the DB and the API is unchanged, as is the
> route's old `#/field/<id>` spelling, which still resolves.
>
> This document is the source of truth for anyone, human or agent, writing code here. Read it before writing code.
> If a decision here conflicts with something you'd do by default, follow this doc
> or raise the conflict explicitly.

---

## 0. Core mental model

**There is no page. There is only the canvas.**

Everything the user creates is an *object* positioned on an infinite 2D surface.
A "note" is not a document — it is a text object placed at (x, y). A table is an
object. A chart is an object. This is the freeform-canvas model, and it means:

- One object model
- One selection system
- One transform (move/resize/rotate) system
- One undo stack
- One CRDT document per board

Do **not** build a document editor and a canvas as separate features. Text editing
is a mode that activates on a text-bearing object.

### Two-layer rendering

Rich text cannot be edited inside WebGL — no caret, no selection, no IME, no
accessibility. So the canvas is two synchronised layers sharing one camera:

```
┌─────────────────────────────────────────┐
│  DOM overlay  (z-index above)           │  text objects, tables, charts,
│  absolutely-positioned elements         │  active TipTap editors
├─────────────────────────────────────────┤
│  PixiJS / WebGL canvas                  │  shapes, arrows, ink, connectors,
│                                         │  selection handles, grid
└─────────────────────────────────────────┘
         ↑ both transformed by the same camera matrix
```

Camera state lives in one place. Both layers read it. They must never drift.

---

## 1. Stack

### Frontend — `apps/web`

| Concern | Choice | Notes |
|---|---|---|
| Framework | React 19 + TypeScript | strict mode on |
| Build | Vite 6 | not Next.js — app is behind auth, nothing to SSR |
| Canvas renderer | PixiJS 8 | WebGL; Canvas2D fallback not required |
| Text editing | TipTap 3 (ProseMirror) | one instance per active text object |
| CRDT | yjs | document state lives here, not in React |
| CRDT ↔ editor | y-prosemirror | binds `Y.XmlFragment` to TipTap |
| Offline | y-indexeddb | local persistence + offline edits |
| Transport | y-websocket client | talks to FastAPI ws endpoint |
| Spatial index | rbush | R-tree for hit-testing and viewport culling |
| UI state | hand-rolled `useSyncExternalStore` stores | **UI only** - never document data |
| Styling | one hand-written stylesheet | `apps/web/src/styles.css`, CSS custom properties |
| Validation | zod | in `packages/schema`; no form library |
| Tests | Vitest + Playwright | |

**Corrected after v1: this table is what shipped, not what was planned.** Four of the
original picks never arrived and the rows above now name what is actually installed.
Zustand went because UI state here is a handful of independent values (viewport,
breakpoint, tool selection) and each is read through `useSyncExternalStore` anyway,
which is the same subscription the document uses; a store library would have added a
second pattern for no gain. Tailwind went because the canvas is drawn, not laid out, so
the chrome is small enough for one stylesheet, and the theme tokens it needs are
already CSS custom properties. react-hook-form went because there are no forms worth a
library, only sign-in and a rename. Recharts was for charts, which are a v2 feature
that is not built: when it lands, it is a decision to re-make, not a dependency to
restore.

### Typography

| Role | Family | Notes |
|---|---|---|
| UI chrome | Comic Neue by default | one of nine, per browser, `data-font` on the root (`ui/font.ts`) |
| Text objects | Comic Neue by default | one of nine per object, stored in `props.fontFamily` |
| Code | JetBrains Mono | code blocks inside text objects |
| Indic scripts | nine Noto Sans families | in every `--ui-font` stack, not a `FONT_FAMILIES` slug |

**Changed in M6: Comic Neue is the app's face, not an option inside it.** Inter was the
chrome and the text-object default; both are now Comic Neue, and Inter stays as a
`props.fontFamily` slug so a document that asks for it keeps it. The reasoning is that
an app whose chrome speaks in a grotesque and whose content speaks in a handwriting
face reads as two products stitched together, and the canvas is the product. Inter is
kept rather than dropped because `FONT_FAMILIES` is CRDT-visible and removing a slug
would change what existing objects render as.

Note the metrics consequence, which is the reason this is recorded here rather than in
a stylesheet. `textProps.fontFamily` defaults to `comic` now, so a text object written
before M6 that never set a family measures against a different face than it did, and
its auto-height is re-derived on next open. Acceptable pre-launch; it would not be
after.

**Corrected after M6: there are nine faces, not three.** `FONT_FAMILIES` is
`inter, comic, mono, poppins, patrick, caveat, kalam, quicksand, nunito`
(`packages/schema/src/text.ts`), and the same nine are offered for the chrome, which
the earlier wording did not anticipate either: the chrome face is a per-browser
preference, not a constant. Each one is a `:root[data-font=...]` block redefining
`--ui-font`, so only the chosen face is ever downloaded, a `@font-face` costing nothing
until something on screen is set in it. The count is worth keeping right here because
every slug added is CRDT-visible and permanent by the paragraph above.

Self-host all nine as woff2 under `apps/web/public/fonts`, fetched by `pnpm fonts`,
alongside the Noto families for Indic scripts. No Google Fonts CDN: the app is behind
auth on a single VPS, and a third-party font request on every board load is a needless
dependency and a privacy leak.

Fonts are a canvas concern, not just CSS. Text objects are measured in the DOM overlay
and their bounding boxes are written into the CRDT, so a font that loads late changes
`w`/`h` after the fact and shifts layout for everyone. Preload the default text-object
face and gate first canvas render on `document.fonts.ready`. Adding a text-object face
later is a schema-visible decision, not a style tweak.

**Corrected in M3: `font-display: block`, not `swap`.** A swap paints fallback glyphs
first, and the measurer would measure *those* and write the resulting height into the
CRDT before the real face arrived. A short invisible period is the cheaper failure.

### Backend — `services/api`

| Concern | Choice | Notes |
|---|---|---|
| Framework | FastAPI | REST + WebSocket in one app |
| CRDT server | pycrdt + pycrdt-websocket | Rust-backed Yjs bindings, wire-compatible |
| ORM | SQLAlchemy 2.0 (async) | |
| Migrations | Alembic | |
| DB | PostgreSQL 16 | |
| Cache/queue | Redis 7 | job broker, presence, rate limits |
| Jobs | arq | async-native, same codebase as API |
| Auth | pyjwt + argon2-cffi | JWT + password hashing |
| Object storage | MinIO (S3 API) | **planned, never deployed** - see §8 and §9; arrives with images in v2 |
| Validation | Pydantic v2 | |
| Tests | pytest + pytest-asyncio + httpx | |

### Infra

Docker Compose · nginx · GitHub Actions → GHCR → VPS over SSH · structured JSON logs

Sentry was listed here and is not installed. Errors are the structured logs plus the
health endpoints; a hosted error service on a single-tenant VPS was a cost without a
question it answered. Worth re-opening if the deployment ever stops being one box.

---

## 2. Repository layout

Single **public** monorepo. pnpm workspaces for JS, uv for Python.

Four JS packages: `apps/web`, `packages/schema`, `packages/document-core` and
`packages/mcp`. The schema package holds the CRDT document types and Zod validators,
imported by the web app, and mirrored (not shared) in Python for export rendering.
`document-core` (1.26.0) holds the one Y.Doc write path, extracted from the web app so
the MCP server stops reaching into it; see §4. The MCP server (1.4.0) imports all three.

```
meadow/
├── apps/
│   └── web/
│       ├── src/
│       │   ├── canvas/          # engine — camera, renderer, hit-test, tools
│       │   │   ├── engine.ts
│       │   │   ├── camera.ts
│       │   │   ├── spatial-index.ts
│       │   │   ├── renderers/   # shapeBatch (instanced SDF) + arrowPass (Graphics)
│       │   │   ├── overlay/     # textLayer — mounting and camera sync, no editor
│       │   │   ├── text/        # measurement, font loading, shared text styles
│       │   │   └── tools/       # select, rect, arrow, text, pen...
│       │   ├── overlay/         # TipTap editing session; ProseMirror lives only here
│       │   ├── doc/             # React bindings, canvas host, clipboard, schema shim
│       │   ├── sync/            # provider setup, awareness, offline
│       │   ├── features/        # auth, boards list, sharing, settings
│       │   ├── components/      # shared UI
│       │   └── lib/
│       └── tests/
├── packages/
│   └── schema/              # CRDT doc types + Zod validators (TS)
│       └── src/
│           ├── objects.ts   # ObjectType, BaseObject, per-type props
│           ├── text.ts      # text props and defaults — layout is measurement input
│           ├── arrows.ts    # arrow props; points are relative to the object origin
│           ├── arrowBinding.ts  # anchor resolution, outline intersection, routing
│           ├── bindings.ts
│           ├── doc.ts
│           ├── interchange.ts   # the .meadow.json file format
│           ├── graph.ts     # a glade as nodes and edges, for the MCP server
│           └── index.ts
│   └── document-core/       # the one Y.Doc write path, shared by the app and the MCP server
│       └── src/
│           ├── mutations.ts     # every write; Y.transact, one origin, undo
│           ├── interchange.ts   # a live document to and from the file format
│           ├── richText.ts      # Y.XmlFragment to nodes and static HTML
│           └── roles.ts         # BoardRole, which the write path gates on
│   └── mcp/                 # Model Context Protocol server; docs/mcp.md
│       └── src/             # server (tools), plan, room (headless peer), mermaid, layout
├── services/
│   └── api/
│       ├── app/
│       │   ├── main.py
│       │   ├── config.py
│       │   ├── db.py
│       │   ├── models/          # SQLAlchemy
│       │   ├── schemas/         # Pydantic
│       │   ├── api/v1/          # REST routers
│       │   ├── auth/            # jwt, deps, password, refresh rotation
│       │   ├── realtime/        # ws endpoint, room manager, ystore
│       │   ├── workers/         # arq tasks
│       │   └── services/        # business logic
│       ├── alembic/
│       └── tests/
├── docker/
│   ├── api/Dockerfile           # api, worker, and the one-shot migrator
│   ├── web/Dockerfile           # SPA build baked into nginx
│   ├── mcp/Dockerfile           # meadow-mcp over Streamable HTTP, at /mcp behind nginx
│   ├── nginx/                   # base conf + the site template
│   ├── backup/                  # pg_dump sidecar
│   └── pgadmin/
├── docker-compose.yml           # production; a bare `up -d` on the VPS is the deploy
├── docker-compose.local.yml     # dev: postgres, redis, pgadmin only
├── .github/workflows/
└── README.md
```

**Rule:** `apps/web/src/canvas` must not import from `features/`. The engine is
independent of the app shell and should be extractable.

---

## 3. Data model (PostgreSQL)

Relational tables hold *metadata and permissions*. Board **content** lives in the
CRDT blob, not in normalised tables. Do not try to mirror canvas objects into SQL.

```
users
  id              uuid pk
  email           citext unique not null   -- the account identity, see section 7
  password_hash   text                     -- null for an OAuth-only account (M6)
  activated_at    timestamptz              -- null until the address answers; no login
  display_name    text not null            -- the user's own, seeded from a provider once
  avatar_url      text                     -- derived from avatar_source, not typed in
  avatar_source   text not null            -- 'none' | 'github' | 'google'
  created_at      timestamptz
  updated_at      timestamptz

user_identities                            -- M6. A provider's copy of the user,
  id                uuid pk                -- read-only to everything except sign-in.
  user_id           uuid fk -> users on delete cascade
  provider          text not null          -- 'github' | 'google'
  provider_user_id  text not null          -- github's id / google's sub; survives a rename
  username          text not null          -- github login; google has none, so the email
  provider_name     text
  provider_email    text                   -- the verified address matched on
  avatar_url        text
  profile_url       text
  created_at, updated_at, last_login_at    timestamptz
  unique (provider, provider_user_id)      -- one provider account -> one meadow account
  unique (user_id, provider)               -- and one identity per provider per account
  -- No OAuth access token column, deliberately. See section 7.

email_verifications                        -- M6. Activation links, hashed and single use
  id              uuid pk
  user_id         uuid fk -> users on delete cascade
  token_hash      text not null          -- sha256 of the raw token; the link is in the mail
  expires_at      timestamptz not null
  used_at         timestamptz            -- kept, not deleted: a second click is not a forgery
  created_at      timestamptz

refresh_tokens
  id              uuid pk
  user_id         uuid fk -> users on delete cascade
  token_hash      text not null          -- sha256 of the raw token
  family_id       uuid not null          -- rotation lineage
  expires_at      timestamptz not null
  revoked_at      timestamptz
  user_agent      text
  ip              inet
  index (user_id), index (token_hash)

workspaces
  id, name, slug unique, owner_id fk -> users, created_at

workspace_members
  workspace_id, user_id, role enum(owner|admin|member), joined_at
  pk (workspace_id, user_id)

boards
  id              uuid pk
  workspace_id    uuid fk -> workspaces
  title           text not null default 'Untitled'
  kind            text not null default 'glade'   -- check in ('glade','lea')
  created_by      uuid fk -> users
  thumbnail_url   text
  is_archived     bool default false
  share_mode      text not null default 'restricted'  -- check in ('restricted','public')
  share_role      text not null default 'viewer'      -- check in ('viewer','editor')
  locked_at       timestamptz            -- the owner's board-wide edit lock
  locked_by       uuid fk -> users on delete set null
  deleted_at      timestamptz            -- in the trash since; null is every live board
  deleted_by      uuid fk -> users on delete set null
  created_at, updated_at
  index (workspace_id, is_archived)
  index (deleted_at) where deleted_at is not null   -- the trash sweep's query

board_members                            -- per-board override of workspace role
  board_id, user_id, role enum(owner|editor|viewer|commenter)
  pk (board_id, user_id)

board_pins                               -- a person's own pins; never read as access
  user_id         uuid fk -> users on delete cascade
  board_id        uuid fk -> boards on delete cascade
  created_at      timestamptz default now()
  pk (user_id, board_id)

board_updates                            -- append-only Yjs update log
  id              bigserial pk
  board_id        uuid fk -> boards on delete cascade
  update          bytea not null
  created_at      timestamptz default now()
  index (board_id, id)

board_snapshots                           -- compacted state vectors
  id              uuid pk
  board_id        uuid fk -> boards
  state           bytea not null
  up_to_update_id bigint not null         -- DIAGNOSTIC ONLY, never filter loads by it
  created_at      timestamptz not null default now()   -- load + prune order both key on this
  index (board_id, created_at desc)

share_links                              -- the public link, as a capability
  id              uuid pk
  board_id        uuid fk -> boards on delete cascade
  token           text unique not null   -- RAW, not hashed. See below.
  created_by      uuid fk -> users on delete set null
  created_at      timestamptz
  revoked_at      timestamptz            -- rotation revokes rather than deletes
  unique (board_id) where revoked_at is null   -- one live link per board

  -- The role lives on `boards.share_role`, not here: the mode and what it grants are
  -- one setting the owner holds, and a link that carried its own role would make
  -- "switch sharing off for a minute" lose it.
  --
  -- The token is stored raw, alone in this schema. A digest works for
  -- `email_verifications` because those links are single use and never shown again -
  -- recognising one is all the server has to do. This one is copied out of the share
  -- dialog every time the owner reaches for it, so the server has to be able to
  -- *produce* it, and no digest can. What replaces secrecy at rest is narrowness:
  -- 192 bits, one live link per board, rotation as one button, and it grants nothing
  -- at all while `boards.share_mode` is 'restricted'.

board_invitations                        -- a grant waiting for an account to exist
  id              uuid pk
  board_id        uuid fk -> boards on delete cascade
  email           citext not null        -- matched against users.email when one opens
  role            enum(viewer|editor)
  token           text unique not null
  invited_by      uuid fk -> users on delete set null
  created_at, accepted_at, revoked_at
  unique (board_id, email) where accepted_at is null and revoked_at is null
  index (email)

  -- Only ever written for an address with NO account. An invitation to somebody who
  -- has one is a board_members row plus a mail, with nothing to accept. **Nothing is
  -- mailed on this path**: sending to an arbitrary unverified address a stranger typed
  -- into a form is an open relay wearing our from-address, and the first thing it costs
  -- is delivery of the activation mail people are actually waiting on. The owner gets
  -- a link to pass on themselves, and activation applies the grant.

board_access_requests                    -- somebody asking to be let in
  id              uuid pk
  board_id        uuid fk -> boards on delete cascade
  user_id         uuid fk -> users on delete cascade
  role            enum(viewer|editor)    -- what was asked for, never what was granted
  status          text check (pending|granted|declined)
  created_at, decided_at, decided_by
  unique (board_id, user_id)

  -- The other direction of board_invitations: an owner reaching out, versus somebody
  -- who already has the address reaching back. **Nothing here is access.** The only
  -- thing that grants access is the board_members row the owner's decision writes,
  -- resolved afterwards through resolve_role like every other grant.
  --
  -- One row per person per board, rewritten on a second ask. Asking twice is the same
  -- request repeated, and a row per attempt would let one person fill an owner's
  -- dialog. Re-asking while already pending mails nobody: each *new* ask notifies the
  -- board's owners, so without that rule the one endpoint a signed-in stranger can
  -- reach is also a way to send them a message per click. Rate limited per account for
  -- the same reason.
  --
  -- The read side is uniform for a board that does not exist: this is the only board
  -- route reachable with no access to the board, and an answer that distinguished "no
  -- such board" from "no request" would be an oracle for which board ids are real.

assets
  id, board_id, uploader_id, s3_key, mime, size_bytes, width, height, created_at
```

### Persistence strategy

1. Every Yjs update arriving on the websocket is appended to `board_updates`.
2. A background job (or a threshold of N surviving updates) merges updates into a new
   `board_snapshots` row and deletes the exact rows it folded.
3. On room load: read the latest snapshot + **all surviving `board_updates` rows** for
   the board. No id filter.

**Compaction must not derive its read set from a watermark — this is a silent
data-loss bug.** Postgres sequences are non-transactional: `nextval()` is handed out
at insert time, so a transaction holding `id=98` can commit *after* one holding
`id=99`. A compaction that reads `max(id) = 99`, folds rows `<= 99`, and records
`up_to_update_id = 99` will never see row 98 — and a room load filtering
`id > up_to_update_id` skips it forever. A per-board lock does not help; it
serialises compactions against each other, not against live writers.

The fix is cheap because Yjs updates are commutative and idempotent — delete exactly
the rows you folded, and read everything that survives:

```sql
-- COMPACTION — one transaction, and the order matters
BEGIN;
  SELECT pg_advisory_xact_lock(:ns, :board_key);   -- see "Serialise compaction" below
  -- (rows were SELECTed and merged in application code -> :merged_ids)
  INSERT INTO board_snapshots (board_id, state, up_to_update_id) VALUES (...);
  DELETE FROM board_updates  WHERE board_id = :b AND id = ANY(:merged_ids);
  DELETE FROM board_snapshots WHERE board_id = :b
    AND id NOT IN (SELECT id FROM board_snapshots WHERE board_id = :b
                   ORDER BY created_at DESC LIMIT 3);
COMMIT;

-- ROOM LOAD — latest snapshot + ALL surviving update rows, no id filter
SELECT update FROM board_updates WHERE board_id = :b ORDER BY id;
```

**Insert the snapshot before deleting the folded rows, in one transaction.** A crash
between them costs a harmless duplicate re-apply. Delete-first — or the same two
statements in separate transactions — loses updates permanently.

**Prune old snapshots in that same transaction.** Each row is full document state, so
one snapshot per compaction run grows faster than the update log it replaced, which
defeats the point. Keep the last 3 as a hedge against a corrupt write.

A late-committing row is simply picked up on the next load rather than stranded, and
re-applying an update already folded into the snapshot is harmless.

> `up_to_update_id` is a **diagnostic column only**. Do not filter room loads by it.
> Reintroducing that filter reintroduces the bug.

**Serialise compaction runs with a Postgres transaction-level advisory lock, not a
Redis one.** `pg_advisory_xact_lock` releases on commit *or* rollback, so a worker that
is OOM-killed mid-run cannot strand a board behind a TTL that has to expire before the
next attempt. It also puts the lock in the same transaction as the work it guards, which
removes the lock/work split-brain a separate Redis lock allows — a Redis TTL can lapse
while the compaction transaction is still open, letting a second worker start.

Advisory lock keys are `bigint`, or a pair of `int4`. `board_id` is a uuid, so it has
to be hashed down either way. Use the **two-int form with a namespace constant** —
`pg_advisory_xact_lock(:ns, :board_key)` — rather than truncating the uuid into the
single-bigint form. The namespace keeps compaction's key space from colliding with any
other advisory lock added later, and the intent is legible in `pg_locks`. Collisions
within the namespace are benign, two unrelated boards simply serialise against each
other, but they are close to undiagnosable after the fact, so do not make them more
likely than the hash already does.

Derive `board_key` in application code (a stable digest of the uuid bytes), not with
Postgres's internal `hashtext`, which carries no cross-version stability guarantee.

**This compaction job is not optional.** Yjs update logs grow without bound and
will fill the VPS disk. Build it in Milestone 5, not "later".

**Built in M5.** `app/workers/compaction.py`: an arq cron sweeps every ten minutes for
boards past `COMPACTION_THRESHOLD` updates and enqueues one job per board, capped per
sweep so a backlog is worked through over several ticks rather than flooding the queue.
Jobs carry a per-board id, so a board still queued from the previous tick is not queued
twice. The worker runs as its own process with its own engine: an asyncpg pool belongs
to the loop that created it, and compaction merges whole documents in memory, which is
not something a request-serving process should be doing.

    cd services/api && .venv/bin/arq app.workers.settings.WorkerSettings

---

## 4. CRDT document schema

**Lock this down before writing canvas code.** It is the one decision that is
expensive to change later.

```ts
// packages/schema — shared types (TS side; mirror in Python for exports)

Y.Doc {
  "objects":  Y.Map<ObjectId, Y.Map<...>>   // FLAT, not nested
  "bindings": Y.Map<BindingId, Y.Map<...>>  // arrow ↔ object attachments
  "order":    Y.Array<ObjectId>             // z-order, index = depth
  "meta":     Y.Map<...>                    // title, background, grid settings
}
```

`meta` was reserved here and unused until M6, when the lea surface needed somewhere to
put what belongs to the diary rather than to anything on it: `pages`, a `Y.Array` of
one small `Y.Map` per page (`id`, `slot`, `subject`, `date`, `lines`, and later
`deletedAt` and `order`), and `pagePaper`,
which is the whole lea's stock. The test for what belongs in it rather than in
`objects` is whether the thing could sensibly exist twice. A note on the page could; a
page's date could not, and two of them is a state the surface should not be able to
reach. `meta` is deliberately outside the UndoManager's scope - undo is for what you
wrote, and Ctrl+Z shortening the paper under writing that is already on it would be
worse than not being able to undo it at all.

(See "Interchange file" at the end of this section for how the document is written out
as a file.)

The single-page keys that came first - `pageLines`, `pageSubject`, `pageDate` - are
still read when there is no `pages` array, as that document's one page, and the first
write materialises them into the list. They are never written again: two copies of one
number is exactly what §4 exists to prevent.

### Object

Objects are `Y.Map`s at runtime. The shape below is **descriptive** — it is not the
type you write in `packages/schema`. That package should export a plain-fields
`ObjectData` type (for validation, exports, and tests) plus typed accessors that read
and write the underlying `Y.Map`. Decide this before M2, not during it.

```ts
type BaseObject = {
  id: string            // 12-char id, `nanoid()` in packages/schema/src/doc.ts
  type: ObjectType
  x: number             // canvas coords, not screen
  y: number
  w: number
  h: number
  rotation: number      // radians
  opacity: number
  locked: boolean
  parentId: string | null   // frame/group membership
  createdBy: string
  props: Y.Map          // type-specific
  text?: Y.XmlFragment  // ONLY on text-bearing types
}

type ObjectType =
  | 'text' | 'sticky' | 'rect' | 'ellipse' | 'diamond' | 'parallelogram' | 'triangle'
  | 'trapezoid' | 'polygon' | 'cylinder'
  | 'line' | 'arrow' | 'freedraw' | 'image'
  | 'table' | 'chart' | 'frame' | 'embed'
```

**Why flat:** nested `Y.Map` trees make reparenting (dragging an object into a
frame) require delete+recreate, which loses concurrent edits. A flat map with a
`parentId` pointer makes reparenting a single field write.

**Why `Y.XmlFragment` for text:** it is what `y-prosemirror` binds to. Two users
typing in the same text object merge character-by-character. A plain string field
would last-write-wins and lose keystrokes.

### Bindings

Arrows attach to objects rather than storing absolute endpoints, so an arrow
follows its shape when moved:

```ts
type Binding = {
  id: string
  arrowId: string
  end: 'start' | 'end'
  targetId: string | null      // null = free-floating endpoint
  anchor: { nx: number, ny: number }   // normalised 0..1 within target bounds
  gap: number                  // px standoff from target edge
}
```

Deleting an object must null out bindings that reference it — the arrow survives
as a free endpoint rather than disappearing.

### Undo

Use `Y.UndoManager` scoped to the local client's origin, tracking `objects`,
`bindings`, and `order`. Do **not** hand-roll an undo stack — it will diverge from
CRDT state under concurrency.

Known sharp edge to document in the README: local undo can resurrect an object a
remote user deleted. Accept it, document it; it is common to collaborative editors.

**Measured in M5, and narrower than that sentence implies.** Only one of the three
plausible readings is true, per `packages/document-core/src/convergence.test.ts`:

| | |
|---|---|
| You delete, a peer deletes concurrently, you undo | **resurrected, for everyone** |
| You edit a field, a peer deletes, you undo the edit | not resurrected |
| You create, a peer deletes, you undo then redo | not resurrected |

Only undoing *your own* delete brings an object back, because the undo re-inserts and
an insert beats a tombstone. Restoring a field value does not restore the map that
held it. Worth stating precisely: the loose version implies undo is hazardous near any
concurrent delete, and it is not.

### Interchange file (1.3.0)

A whole glade as one JSON file, `.meadow.json`, format `meadow.glade` version 1. It is a
representation of this section, not a change to it: the Y.Doc stays the state.

```jsonc
{
  "format": "meadow.glade", "version": 1, "exportedAt": "...", "app": "meadow-web 1.3.0",
  "board":    { "title": "...", "kind": "glade" },
  "meta":     { "pagePaper": "cream", "pages": { "$y": "array", "value": [ ... ] } },
  "order":    ["id", ...],                            // z-order, bottom to top
  "objects":  [{ ...ObjectData, "text": RichNode[] | null }],
  "bindings": [BindingData],
  "assets":   {}                                      // reserved for images
}
```

- **Where it lives.** Schema and validation in `packages/schema/src/interchange.ts`, with
  `packages/schema/glade.schema.json` generated from it for readers outside this code.
  Reading a document into a file is `packages/document-core/src/interchange.ts`; writing a file
  into a document is `importGlade` in `mutations.ts`, like every other write. None of it
  needs a DOM.
- **The promise is an exact round trip**: export, import, export gives the same bytes.
  So import writes what the file says and solves nothing. Arrows are not reflowed, order
  is not rebuilt, and an object with no fragment is kept apart from one with an empty
  fragment.
- **Ids are kept**, so `importGlade` only writes into an empty document. A file dropped
  onto a board with content goes through `insertSnapshot` (via `gladeToSnapshot`, or a
  paste of the file's text), which remaps ids like any paste and ignores `meta`.
- **`meta` is written tagged.** JSON cannot tell a Y.Map from an object, and reading one
  back as the other would change how concurrent edits to it merge, so shared types are
  `{ "$y": "map" | "array" | "text" | "xml", "value": ... }` and plain values are written
  as themselves.
- **Unknown data survives.** `props` is carried verbatim, so a newer build's styling
  passes through an older one.
- **Validation per entry (section 12).** A malformed object, binding or `meta` key is
  dropped and counted, a binding whose target is missing becomes a free end, and `order`
  is repaired the way `reconcileOrder` repairs it. The import reports what it did. A
  non-glade, an unknown version, or more than 50,000 objects is refused outright.
- **Not on the undo stack.** The import writes under `IMPORT_ORIGIN`, one transaction, so
  a peer sees an empty board or the whole one, and Ctrl+Z does not empty a board that
  was just imported.

### Batched edits and the MCP server (1.4.0)

`applyEdits(session, { remove, create, update, connect })` in `mutations.ts` is the
write a caller that is not a pointer makes: create, relabel, restyle, remove and attach
arrow ends in **one transaction**, with `ref` names so later steps can refer to objects
created earlier in the same batch. Every reference is checked before anything is
written, because a Y.Doc has no rollback and a half-applied batch would leave half a
diagram behind. It is a new mutation on the existing write path, not a schema change.

`packages/mcp` is the Model Context Protocol server built on it (client setup in
`docs/mcp.md`). What it does and does not do:

- **It is a peer, not a second write path.** It joins a board over the websocket
  through the ordinary ws-token handshake, keeps its own Y.Doc, and writes through the
  web app's `mutations.ts`, compiled in from `apps/web/src/doc`. The server still has no
  REST route that edits a document. Its presence is a wanderer named after the client
  ("<client> (via MCP)"), keyed `<user id>:mcp` so it is not merged with the same
  person's browser.
- **Reads go through a graph.** `gladeToGraph` in `packages/schema/src/graph.ts` joins
  objects, text, bindings and arrow heads into nodes and edges (`from`, `to`, `label`,
  `direction`). It is lossy, one-way and pure. The full interchange file is also
  available for a field the graph leaves out.
- **It knows its boundaries.** It reads `GET /tokens/current` before it starts and writes
  the token's kind and grants into the server instructions. Tools the token can use on no
  glade are disabled, and `list_glades` and `get_my_access` report per-glade permissions.
  Each write is checked against the glade's `can_edit` and `can_delete` before it is
  sent, so a refusal names the exact permission. This is guidance only: the boundary is
  the socket.
- **Writes are planned, then applied.** `packages/mcp/src/plan.ts` turns tool input
  into an `EditBatch`. Every write takes `preview` and returns the plan instead. Nodes
  without coordinates are placed by an ELK layered layout, to the right of the existing
  content. `apply_diagram` matches by id, then by a unique exact label, and never
  deletes.
- **Layout is fitted to what the canvas can draw (1.5.0).** At 1.5.0 the canvas drew an
  elbow as one Z along the longer axis; since 1.11.1 it routes square to the sides it is
  attached to (see the arrows section), but it still avoids only the two shapes it
  connects, so the server chooses the inputs:
  - `sizing.ts` sizes nodes to their label. It estimates glyph widths and uses the
    overlay's inscribed-rectangle ratios.
  - `layout.ts` gives ELK the label sizes and widens a layer gap when an edge across it
    drops further than the gap is wide. Loops are cut by the listed node order
    (1.11.1): ELK's default greedy cut could reverse an edge in the middle of the flow and
    move every node after it to the start of the diagram.
  - `route.ts` picks each edge's sides, a binding anchor per end (spread along a shared
    side, ordered so neighbours do not cross), and the `elbow` fraction.

  Every candidate is scored on `solveArrowEnds`, the solver reflow runs, so what is
  scored is what gets drawn. `tidy.ts` holds `check_layout`, which reports overflow,
  overlaps, lines through shapes and label collisions, and `tidy_layout`, which re-plans
  an existing diagram. This replaced 1.4.0's curved return edge. Routes with more than
  one bend would need stored waypoints and a canvas change, which is a separate
  decision.
- **Snapshots are drawn in the MCP server, from the document (1.6.0).**
  `packages/mcp/src/snapshot.ts` builds SVG from the interchange file with the schema's
  geometry (arrow routes, heads, shape outlines, ink outlines) and the canvas's theme
  defaults, mirrored from `canvas/style.ts` because that module imports the renderer.
  resvg compiled to WebAssembly turns the SVG into PNG, using the web app's fonts
  converted to TrueType at build time. Two alternatives were rejected:
  - a headless browser screenshot, because it is exact but ships Chromium and needs a
    browser session made from a token;
  - the stored thumbnail, because it is stale and only exists if a browser uploaded one.

  Writes attach a picture of what they touched by default (`look.ts`), and a preview
  draws a throwaway Y.Doc copy with the plan applied. The copy has no provider, so it
  cannot sync. The default is deliberate: looking has to be the path of least resistance
  or a model will not do it. Operators can turn it off for clients without image
  support.

  Access is the room's: a snapshot is as visible as `export_glade`, so there is no new
  route. The SVG is escaped text and finite numbers with no references, and output is
  capped in pixels, objects and characters, rendered one at a time, and never stored.
- **Undo.** An agent's writes are `LOCAL_ORIGIN` in the agent's own process, so they
  sit on its own undo stack. A person's Ctrl+Z never reaches them, because each undo
  manager only tracks its own client's transactions. That is intended.
- **Moved into a package, after all.** Reversed in 1.26.0. `src/doc` used to stay in
  `apps/web` with `packages/mcp` importing it by relative path, left as "a decision to
  raise, not one taken in passing". It was raised by an external review in Oct-2026 and
  taken: see `docs/REVIEW-2026-10.md`.

  The write path now lives in `packages/document-core`, which both `apps/web` and
  `packages/mcp` depend on through `workspace:*`. What forced it was not tidiness but
  that the old arrangement was five imports of the form
  `'../../../apps/web/src/doc/mutations'` climbing out of a package into an app, and
  **no manifest declared the dependency**: it worked only because esbuild bundles the
  MCP server, so the coupling was invisible to every tool that reads a manifest. A
  `BoardRole` union had also been copied into both API clients, which is the first
  duplicate the single write path was supposed to prevent.

  The boundary is "reads or writes a Y.Doc and needs neither a browser nor React":
  `mutations`, `interchange`, `richText` and the `BoardRole` it gates on. The React
  bindings (`useObjects`), the canvas host (`engineHost`), the clipboard and the
  app-facing schema shim stayed in `apps/web/src/doc`, which is still exempt from the
  write-path rule in `scripts/check-staged.mjs` because they wrap the same mutations.

---

## 5. Canvas engine

### Camera

```ts
type Camera = { x: number, y: number, zoom: number }

screen = (world - camera.xy) * zoom
world  = screen / zoom + camera.xy
```

Zoom range 0.1 → 8. Zoom to cursor, not to viewport centre. The DOM overlay applies
the same transform via CSS: `transform: translate(...) scale(...)` on a wrapper,
with `transform-origin: 0 0`.

### Rendering loop

- Never render on every state change. Mark dirty, render once per rAF.
- Viewport culling: query the R-tree for objects intersecting the visible rect.
- Target: 60fps with 5,000 objects on screen, 20,000 in document.

**Batching caveat — read before writing the renderer.** A `Container` + `Graphics`
per object is the obvious structure and it breaks PixiJS's batching: each `Graphics`
becomes its own draw call, and you will not hit 5k at 60fps. Plan for:

- Shared geometry + instancing for repeated primitives (rects, ellipses, stickies)
- Sprite-based rendering from a texture atlas for simple shapes
- One `Graphics` reserved for genuinely irregular paths (freedraw, custom arrows)
- Batch by material/blend state, not by logical object

Prototype the renderer against 5k objects on day one of M2. Discovering this at the
milestone exit means rewriting the renderer.

### Arrows are a separate pass, and a separate layer

Settled in M4, and it deliberately contradicts the batching rule above. That rule
exists because 5,000 rectangles at one draw call each is 5,000 draw calls. Arrows do
not have that problem: a board carries tens of them against thousands of shapes, so
their draw calls are noise. What they do have is genuinely dynamic geometry, since any
endpoint can move when an unrelated object is dragged, and instancing is the wrong tool
for that.

So: **one shared `Graphics`, cleared and re-recorded every frame**, not one per arrow.
Arrowheads are part of the path rather than sprites, because the sprite batching win is
worth nothing once the pass is not batched, and a path head rotates and scales for
free. Within the pass, geometry is still grouped by stroke style before being recorded
— that is the same "batch by material, not by logical object" rule, and it took the
per-arrow cost from 19 microseconds to 10.9.

Measured by `pnpm bench:arrows`, in the case that would have overturned it: one arrow
moving among many static ones, which invalidates the whole pass every frame.

| | |
|---|---|
| Per arrow | **10.9 µs** |
| 200 arrows, a busy board | 2.2 ms of a 16.7 ms frame |
| Arrow pass alone fills a frame at | ~1,500 arrows |

Past roughly 400 arrows this wants dirty-rect rebuilding. That would be a change to
*when* the pass is rebuilt, not to the layer or batching decisions.

**Arrows always draw above shapes.** The pass is a sibling of the batch, added after,
so z-order between an individual arrow and an individual rectangle is not expressible.
Most whiteboards behave the same way, and users essentially never want a
connector tucked behind a box.

> **Known constraint, chosen rather than inherited.** A global arrows-on-top layer
> means arrows escape frame clipping. If frames later clip their contents visually, an
> arrow inside a frame will spill over the frame's edge instead of being cut off.
> Frames are v2 scope so this costs nothing now. The fix, when it matters, is one arrow
> pass per frame rather than one globally, which is a change in how many `Graphics`
> exist and nothing else.

### Ink is a third pass, and it is invalidated rather than cleared

Added in M6 with the pen. It is the third rendering strategy in the engine, and it
disagrees with both of the others on purpose.

The instanced batch exists because 5,000 rectangles at one draw call each is 5,000
draw calls, and it can only draw what a signed distance field can express. A stroke is
a polygon of a few hundred points shaped by somebody's wrist. There is no SDF for that.

The arrow pass rebuilds its geometry every frame because arrow geometry is genuinely
dynamic: move a box and every arrow bound to it moves with it. Ink is the opposite. A
stroke is finished the moment the pointer lifts and never changes again unless it is
dragged or resized, so rebuilding it on a pan is work with a guaranteed identical
result. So `InkPass` is **invalidated**, not cleared: the engine holds an `inkDirty`
flag, set by a change to a `freedraw` object and by a theme change, and the layer is
rebuilt only when it is set. Geometry is in world coordinates inside the world
container, so panning and zooming over a page of handwriting costs nothing.

Two consequences follow and are worth stating rather than discovering.

**Ink is not culled.** The pass holds every stroke on the board, on screen or not,
because a rebuild is triggered by editing and not by looking. Culling would turn every
pan back into a rebuild, which is the cost the design exists to avoid. What it costs
instead is vertices held on the GPU for ink nobody is looking at, which is the cheap
side of that trade.

**Outlines are cached per stroke**, keyed on the identity of the stored points array.
Yjs hands back the same array until somebody writes a new one, so adding the five
hundredth stroke to a board re-tessellates one stroke rather than five hundred.

Layer order is fixed, as it is for arrows, and for the same kind of reason: shapes,
then arrows, then dry ink, then the stroke currently under the pointer. Ink over the
rest because annotation that goes under the thing it annotates is not annotation. It
sits under the DOM overlay like everything else in WebGL, which is what makes the
highlighter highlight text rather than obliterate it.

### A nib is a swept shape, not a special case per pen

`freedraw` was in the object type union from M2 and unimplemented until M6. It stores
`points` as a **stride-3** flat array, `[x, y, pressure, ...]`, relative to the
object's own x,y with w/h holding the painted extent. The stride is the only thing that
differs from how an arrow stores its path, and it differs because pressure belongs with
the point it was sampled at: a parallel array would be a second thing to keep the same
length as the first. §4 is otherwise untouched, and a client that has never heard of
the pen renders a document containing strokes as a document containing nothing where
they are, rather than incorrectly.

Five tips ship: `round`, `felt`, `chisel`, `brush`, `highlighter`. They are not five
branches in the outline builder. Every one is the region swept by a shape dragged along
the path, and two shapes cover all five:

- A **disc** sweeps an outline offset along the path's own normal by the radius at that
  sample. Pressure changes the radius, which is where the swell in a ballpoint line
  comes from.
- A **blade** held at a fixed angle sweeps an outline offset by that segment and
  nothing else. Broad across the nib, hairline along it. Calligraphy falls out of the
  construction rather than being faked with a direction test.

Everything else about a tip is numbers in `TIP_PROFILES`: how much of the width
pressure may take, whether the ends are cut flat or rounded, the multiplier that makes
one size control mean the same thing on every nib, the resting opacity, the taper, and
the angle the nib is naturally held at. Traits compose and names do not, which is what
the first version got wrong: a highlighter is a chisel that does not taper and a felt
tip that is not round, and it needed no branch of its own once the profile carried
those three facts.

The nib's natural angle is part of the profile rather than of the person, because
getting it wrong does not read as a preference. A highlighter held at a calligraphy
pen's angle lays its blade along the sweep and leaves nothing behind it, which reads as
a broken tool.

**Both nibs are one nib, and it is an ellipse.** The obvious way to draw a chisel is to
offset the path along the nib's own direction, which is what a segment-shaped nib does.
It is also broken, and it took a rendered sheet of samples to see it: the offset no
longer follows the path's normal, so the two edges swap sides wherever the stroke turns
through the nib's angle, the closed polygon through them crosses itself, and
triangulating that fills the loop the crossing encloses. A chisel drawing a circle came
out with a solid black wedge across a quarter of it.

Taking the ellipse's **support point** in the direction of the path's normal fixes it at
the root, because that offset always has a positive component along the normal: the left
edge stays left and the right edge stays right whatever the stroke does. Broad across the
nib and hairline along it still falls out of the shape rather than out of a direction
test, since that is what a flat ellipse is, and a disc is the same formula with equal
axes. One code path, and the nib's short axis is where the hairline comes from: a nib
with no thickness sweeps no area when the stroke runs along it, and a chisel dragged in
its own direction vanished for that stretch of the line.

One intermediate design was thrown away on the way, and its failure is worth keeping
because it looks like the shipped one. Growing each segment's quad outwards to give the
nib its thickness made neighbouring quads overlap by a whole nib rectangle, and at the
highlighter's opacity that drew a dark stripe at every segment boundary. Doing it along
the segment's normal instead shrank them, because the sign of that offset depends on
the winding rather than on the nib. The ellipse removed the need for either: the offset
it produces already carries the thickness.

**A stroke is filled as convex pieces, not as one closed outline, and self-crossing
strokes are why.** This was found in the running app rather than by a test, from a
screenshot of a scribble that had come out as a solid slab. The outline of a stroke
that crosses itself crosses itself too, and a triangulator handed a polygon that is not
simple may do anything; earcut emits triangles spanning distant vertices. So the mark
you make to cross something out covered it up instead, and a loop filled itself in.

The web has not had to think about this, which is why it is easy to walk into: an SVG
or canvas path fills by winding rule and takes self-intersection in its stride. A WebGL
triangulator does not, and ARCHITECTURE 5's whole premise is that this canvas is WebGL.

The fix is to hand the filler only shapes it can be trusted with. The body of a stroke
is one quad per segment, from the two offsets at one end to the two at the other, and
each cap is a piece of its own. Neighbouring quads share an edge exactly, both vertices
being the same two offsets, so there is no seam, no gap on the outside of a turn, and
nothing drawn twice. Where a stroke really does cross itself the pieces from the two
passes overlap, which is invisible for opaque ink and is what a highlighter does on
paper.

What remains is the ordinary limit of offset-curve rendering: a turn tighter than the
nib itself folds one quad over, for a disc exactly as for a blade. It costs a single
segment rather than the stroke. `apps/web/src/canvas/ink.test.ts` asserts the property
that actually failed, and asserts it on a figure that crosses itself repeatedly: no
piece of a stroke may be larger than one step of that stroke plus the nib drawing it.
A triangle spanning a scribble fails that by an order of magnitude.

### Pressure is often a lie, so width comes from speed instead

A stylus reports what it is being leant on. A mouse reports a constant, and browsers do
not agree on which constant. A constant run through a pressure curve is a line of
uniform width, which is the flattest a stroke can look, so when `pointerType` is not
`pen` the width is driven by speed: fast is thin, slow is thick, which is what a real
nib does because a hand moving fast has less time to press. This is the difference
between mouse-drawn ink that reads as handwriting and mouse-drawn ink that reads as a
graph.

Two more things stand between a pointer and a line that looks drawn by a person.

**The pointer is noisy.** The nib does not follow the cursor, it chases it, closing a
fraction of the gap per sample. The lag that buys is why the line feels like ink. It is
also why the pen runs the chase on to completion when the pointer lifts and ends the
stroke on the pointer's own position: without that, every stroke stops short of where
the hand stopped, which is invisible on a sweep and glaring on a tick or a full stop.

**Frames are slower than hands.** A quick flick between two frames is one straight line
if you only read the event that woke you, so `Tool.usesCoalesced` tells the engine to
deliver `getCoalescedEvents()` instead. It is opt-in: for a marquee the extra samples
are the same answer computed more often, and for ink they are the stroke.

### A stroke reaches the document once, when the pointer lifts

Ink under the pointer is **wet**: transient engine state beside the marquee rect, drawn
by its own `Graphics` and not in the Y.Doc. Streaming it in would mean a Yjs update per
pointer sample, each rewriting the whole points array, for a shape that is not final
until the pointer lifts.

What that costs is that a peer sees a stroke when it is finished rather than as it is
drawn. It is worth accepting here
because presence still shows the hand moving, so nobody is watching a frozen board, and
because the alternative buys smoother spectating at the price of the two things that
matter more: one object per stroke and one undo step per stroke. A sketch should undo a
stroke at a time.

On commit the samples are simplified with Ramer-Douglas-Peucker at well under a pixel
at the drawing zoom, so it removes redundancy and never smooths. Sixty samples a second
for four seconds is a thousand points, most of them on the line between their
neighbours, and keeping them costs document size, sync bandwidth and tessellation
forever for a shape nobody can tell apart.

Two smaller departures, both deliberate. The pen does **not** hand back to `select`
after drawing, unlike every other creation tool: nobody draws one stroke, and a pen
that had to be picked up again after each one would be unusable. And a resize scales a
stroke's samples and its nib, in `applyRectToObject`, because ink is the one object
whose drawing is not implied by its box: writing bounds and stopping would leave the
original scribble inside a box that no longer fits it.

### The pen can be asked to correct what was drawn, in two degrees

**Added in M6.** A pen puts down exactly what the hand did, and most of the time that
is what a pen is for. The rest of the time somebody is drawing a box, and a hand-drawn
box on a diagram is a box that cannot be resized, cannot carry a label and does not
line up with the one above it. So `PenSettings.assist` has three values and `off` is
the default: a pen that silently rewrote the first thing somebody drew is a pen they
stop trusting.

**Both assisted modes ask the same question and differ only in the answer's clothes.**
`tidy` replaces the stroke with the object it was and leaves that object looking like
the mark it replaced, in the pen's own colour and weight and unfilled. `shapes`
replaces it with the same object carrying no style at all, which is what a shape drawn
from the rail carries, so it takes the surface's own fill and outline in both themes
and is not distinguishable from one drawn with the shape tool. Writing the pen's colour
in that second mode would produce something that merely resembled a shape from the rail
and then diverged from it the moment somebody switched theme.

There was a third thing here first, a smoother that kept the ink and merely took the
tremor out of it, and it was cut: what it produced was a slightly neater version of a
wobbly line, which is not worth a mode. The recognition is the feature.

The recogniser lives in `packages/schema/src/recognise.ts`, because the candidate
shapes are built from the same geometry the renderer draws, `parallelogramSlant`
included, and a recogniser that disagreed with the renderer about where a shape's edges
are would place shapes that do not match what was drawn. There is one of it, not one
per mode: two would be two sets of thresholds to keep in step, and the first stroke
they disagreed about would be a bug nobody could describe.

**A closed stroke is classified by fitting, not by counting features.** The obvious
classifier counts corners: four is a rectangle, none is an ellipse. It is also the one
that fails on real strokes, because a corner count is a threshold on a threshold. A
rounded rectangle has four soft corners, a hurried circle has two sharp ones where the
hand changed direction, and a diamond and a square have the same four corners in
different places. Instead every primitive is built at the size the stroke actually has
and the one whose outline the stroke sits closest to wins, which is the question being
asked, asked directly. It degrades honestly, since a scribble is far from all four and
is refused, and adding a fifth primitive means adding its outline and nothing else.

**An open stroke is classified by structure, because there is no area to fit.** What
separates a line from an elbow from a curve is where along the path the direction
changes, and the barbs of a hand-drawn arrowhead are the same signal read at the ends.
A head is cut at the earliest junction that doubles back, once rather than repeatedly:
trimming until nothing matched was the first version and it is how a recogniser talks
itself into an answer, eating one hump of a wave per pass until a scribble came out as
a confident arrow. The arrow still ends at the far point of the head rather than at the
cut, because that is where it was aimed.

Corners are measured on a smoothed copy and applied to the original. Direction is a
derivative and the derivative of a noisy signal is noise: a wobble of a few units over
a window of twenty reads as a thirty degree turn, so a scan run on the raw samples
reports corners all along a line somebody drew straight.

**The assist is offered on the ballpoint and the fineliner only.** The other three nibs
exist because of what they do to a line: a calligraphy nib is broad one way and a
hairline the other, a brush tapers, a highlighter is a translucent sweep. Nobody
reaches for one of those to draw a rectangle with, and a highlighter sweep turned into
a rectangle has thrown away the only reason it was drawn with a highlighter. The rail
hides the row on those nibs and `penTool` withholds the mode independently, because the
setting is remembered across sessions and the nib can change under it.

Three refusals matter more than any of the acceptances, and they are what the tests are
mostly about: handwriting is not a connector, a scribble is not a rectangle, and a
stroke shorter than 36 screen pixels is not anything at all. That last one is a screen
distance rather than a world distance because it is a fact about the hand: the dot over
an i is the same flick of the wrist at any zoom. A refused stroke is kept exactly as it
was drawn, with nothing smoothed on the way past.

A recognised connector binds to whatever its ends landed on, through the same
`bindTarget` and `attachArrowEnd` the arrow tool uses. An arrow drawn between two boxes
with the pen has to behave like one drawn between them with the arrow tool, or the
recognition is a trick rather than a feature.

### Antialiasing: MSAA on, and why it is not redundant

**Changed in M6.** The renderer ran with `antialias: false`, on the reasoning that the
SDF batch antialiases itself: the shader evaluates the distance field with `fwidth`, so
a shape's edge is exactly one screen pixel soft at any zoom, and multisampling the
batch buys nothing.

That reasoning was right about the batch and wrong about the frame. Everything *not* in
the batch is tessellated `Graphics` and has no such edge treatment: arrows, lines, the
marquee, the selection box, the resize handles, the snap guides, the wanderer cursors.
Without MSAA, every diagonal among them is a staircase, and a whiteboard is mostly
diagonals. It is the single most visible difference between this canvas and a finished
one.

MSAA costs fill rate, not draw calls, so it does not touch the budget the batch was
built to protect — the 5k-object target is a draw-call and instance-upload story.
`pnpm bench:arrows` is the check if that ever stops being true.

**Measured, not assumed.** A vertical scan across a shallow diagonal arrow at dpr 1
reads `127, 0, 127`: one fully covered pixel with a half-covered one either side. The
coverage is correct, and a 2-unit stroke gives it exactly one intermediate level to
work with, which is why a hairline connector still read as stepped. The default arrow
stroke is 3 units for that reason as much as for the look. The SDF batch was checked
the same way at 6x zoom and its edges are clean, so pixelation complaints about shapes
at high zoom are not an antialiasing problem.

Two colours follow the theme rather than being constants, and both are read out of CSS
through `readCanvasBackground` / `readCanvasInk` on the canvas host, because WebGL
cannot see the cascade: the board's background, and the default stroke for connectors.
A shape's outline sits on the shape's own light fill and stays dark in both themes; an
arrow is drawn straight onto the board, and a dark arrow on a dark board is an
invisible arrow. The ink is only ever a *default* — an arrow whose document carries an
explicit `stroke` keeps it in both themes.

### Connectors: what a selected arrow is, and how a curve is stored

**An arrow is not transformed like a shape, and giving it a bounding box was the
mistake.** Eight resize handles and a rotation are meaningless for a two-point path:
there is no visible sense in which a diagonal line is "resized", and rotating about the
box centre moves both ends at once. A selected arrow gets its own chrome instead — the
two ends, plus one or two bend handles — and no box at all. `canvas/arrowHandles.ts` is
the single definition of where they are, shared by the tool that hit-tests them and the
engine that draws them, because two answers to "where is the middle of this arrow"
produces a handle you can see and cannot grab.

**The shape is chosen on the tool, not on the selection.** The routing picker lives in
the rail beside the arrow tool and applies to the next arrow drawn, the way a stroke
width applies to the next stroke. A picker floating over the selected arrow was the
first version and it is the wrong relationship: it makes choosing a shape and correcting
one the same gesture, so every click on an existing connector is an invitation to change
it. Both the arrow tool and a drag from a connector dot read `ToolContext.arrowRouting`,
because both are drawing an arrow and it would be strange for one of them to ignore the
choice made one panel away.

**Three routings, and they are not stored the same way.** `straight` and `orthogonal`
write their waypoints into `points`: what the document holds is what gets drawn, and the
elbow's dogleg is regenerated by the solver whenever an end moves. `curved` stores no
path at all, only two signed bows, and the polyline is derived on read. That asymmetry
is deliberate. A flattened curve in the document freezes it at one tessellation, so
zooming in turns it into a polygon; deriving it means the segment count can follow the
zoom, which `curveSegments` in the engine does. It also means a changed routing has to
rebuild the points — `setArrowRouting` in `document-core`'s `mutations.ts` does both writes in one
transaction, and skipping the second is how the elbow shipped unreachable.

**A cubic with two bows, not a quadratic with one.** One number can only describe a C:
the whole arrow leaning one way. Each control point sits a third along the chord and
then off it along the chord's normal, so same-signed bows give an arc and opposite ones
inflect. The S is not a nicety — it is what a connector between two boxes on the same
row actually looks like, leaving one shape going right and arriving at the other going
right. The bows are fractions of the chord length rather than distances, so a curve
keeps its shape when either end moves.

An elbow's handle slides its dogleg rather than bending it, and the two wrong answers on
the way there are worth recording because the second looked like the safe one. Turning
an elbow into a curve is not what grabbing a corner means, so the handle came out — and
removing it was worse, because the press then fell through to the arrow itself and
started a move, and moving an arrow with one end pinned to a shape stretches it. Reaching
for the dogleg sent the connector across the board. The dogleg's position is one fraction
stored on the arrow, not a waypoint, for the same reason the bows are fractions: a stored
waypoint is a second source for a shape that is regenerated on every solve, and the two
disagree the moment an endpoint moves.

**Elbows are side-aware (1.11.1), reversing the single Z.** The elbow used to be one Z
turning along whichever axis its endpoints were further apart on, with centre anchors
aimed along that axis. That ignored which side an end was attached to: an arrow on a
shape's top connector, with the shapes further apart sideways, arrived horizontally
along the top edge, and since the head follows the last segment it pointed along the
edge instead of into the shape. Dragging made it worse, because the axis flipped as the
distances crossed over. It also left the MCP router scoring around a drawing limit.

Now each bound end has a side: the nearest edge of an explicit anchor, or for a centre
anchor the side facing the other end, judged on the gap between the two boxes rather
than their centres. The route leaves and enters square to those sides with a 20-unit
stub, and `elbowRoute` in `arrowBinding.ts` picks among a few candidates (two doglegs
steered by the `elbow` fraction, two single corners, four detours outside both shapes)
by cost: a backtrack or a line through either connected shape is never chosen over a
clean route, then fewer bends, then length. Still derived on every solve and never
stored, and still not avoiding shapes other than the two it connects. The elbow handle
sits on the middle segment of whatever route was chosen (`elbowSlide`), and a single
corner has none.

Dragging a bend handle *solves* for the bow rather than accumulating a delta. At
parameter `t` the offset from the chord is `(B1(t)·c0 + B2(t)·c1)·length`, which inverts
to one division given the other bow. A delta drifts away from the pointer over a long
drag, and a handle that does not stay under the cursor is what makes curve editing feel
broken.

**Bounds are measured over the drawn path.** A bow leaves the box its two endpoints
span, so an arrow bounded by its endpoints is culled while the bulge is still on screen
and unclickable where it is painted. `arrowGeometry` takes the curve and measures the
flattened path; the stored points stay the endpoints.

**Rotation moved to the corners.** The gesture lives in the empty
quarter-square just outside each corner, past the resize handle on both axes and within
reach on both. Bounding it on both axes rather than using a radius is what keeps it off
the edge handles on a small selection. There is no affordance drawn for it; the cursor
is the signal, which is why `HANDLE_CURSORS.rotate` is an inline SVG data URI rather
than a stock keyword — no CSS cursor means "rotate", and `grab` and `crosshair` already
mean pan and draw on this canvas.

**A label belongs to the arrow, not beside it.** Arrows joined `TEXT_BEARING` in M6 for
the same reason the primitives did: half of what a connector means on a diagram is
written on the connector, and a floating text object parked nearby does not move when
the arrow is re-routed. It is positioned differently from every other label, though —
on the middle of the drawn path rather than inside the object's box, because a
horizontal arrow's box is one unit tall and a label laid out in it would be a sliver
with the text clipped out. It gets no plate behind it either: an opaque strip under the
caption keeps the line off the type and puts a solid rectangle on a surface that
otherwise has none, and on any board that is not the default colour it reads as a
sticker. Instead the *shaft* is cut around it — the overlay measures the mounted
caption and the arrow pass clips its polyline against that box, which is what a person
drawing this by hand does.

Two things about that gap are worth keeping. The clip is a per-segment slab
intersection rather than a test of whether each vertex is inside the box: vertex
classification is correct for a finely tessellated curve and silently wrong for the
commonest case there is, a straight arrow whose two points are both far outside with
the caption sitting on the segment between them. And the measurement is a frame behind
by construction, because the overlay is laid out after the scene is painted, so the
engine records the box it cut around and asks for one more frame when the real one
turns out to differ. Without that, a caption's first frame draws through the words and
nothing redraws until something unrelated happens. `autoHeight` is off for arrows and that is load-bearing, not
cosmetic: an arrow's `h` *is* its bounding box, and letting the overlay write a measured
text height into it would overwrite the arrow's geometry.

### Labels: never clip, and fit the shape rather than its box

Two rules, both learned by getting them wrong.

**A label is never clipped.** It is centred on both axes, so a block taller than its box
is cut at *both* ends - the first and last lines go first, and past a certain size the
whole caption does. From the outside that is indistinguishable from the text never
having been written, which is the worst failure a text feature can have. Text that does
not fit spills instead. A shape whose caption overflows is visibly wrong and can be
fixed by whoever is looking at it; one that has swallowed a sentence is invisibly wrong.

**A label fits the shape, not the bounding box.** The corners of a diamond's box are
outside the diamond, so a caption laid out in the box runs over the slanted edge while
appearing to have room. Labels in a diamond and an ellipse use the largest centred
axis-aligned rectangle that fits inside the shape - half the box, and 1/sqrt(2) of it,
both of which fall out of those shapes' own equations. The cost is that a diamond holds
less text than its box suggests, which is true of a real diamond. The fit is per axis,
not one ratio: a parallelogram's top and bottom edges are horizontal, so it keeps the
full height and loses only the slant off each end of every line.

There is one function that styles a text box, taking a variant, and it assigns every
property it cares about every time. The earlier arrangement had a second function
layered on top for arrow captions, overriding three properties after the fact — and
overlay nodes are pooled, so every property one set and the other did not was carried
to the next object to reuse the node. `align-items` was the live example: a node that
had been a caption laid the next shape's text out shrink-to-fit, and the words ran out
of the shape instead of wrapping inside it. `beginEdit` and `endEdit` do not touch
style either; the editing flag is part of the style key, because toggling `overflow`
from those two is how a caption's own `visible` came back as `hidden`.

### Alignment: three kinds of help, not one

Edge and centre alignment was the whole of it through M5, and it is the least of the
three. Two boxes sharing an edge is easy to see without help; three boxes *evenly
spaced* is not, and eyeballing it is what makes a hand-made diagram look hand-made.

`snapping.ts` now answers three questions. Alignment, as before. Distribution: equalise
the gap either side of the object being dragged, or repeat a gap that already exists
further along the same row, drawn as a measuring bar with end ticks rather than as
another line — a bar spanning a gap looks exactly like an edge lining up with nothing.
And size parity during a resize, so a column of boxes can be made the same width without
anybody typing a number.

Alignment beats distribution on the same axis when both are in range. They usually
disagree by a pixel or two, and an edge visibly lining up is a stronger claim about what
the user meant than one gap equalling another.

Only the edges a handle actually drags are snapped during a resize. Snapping the fixed
edge as well moves the side the user is holding still, which reads as the shape sliding
out from under the pointer.

### Hit-testing

`rbush` gives you candidate objects by bounding box; then run precise per-type
tests (point-in-polygon for shapes, distance-to-segment for arrows/lines with a
tolerance of ~8px at zoom 1). Test in reverse z-order, return the first hit.

### Tools (state machine)

One active tool at a time. Each implements:

```ts
interface Tool {
  onPointerDown(e: CanvasPointerEvent): void
  onPointerMove(e: CanvasPointerEvent): void
  onPointerUp(e: CanvasPointerEvent): void
  onKeyDown(e: KeyboardEvent): void
  cursor: string
}
```

Tools: `select` `lasso` `hand` `text` `sticky` `rect` `ellipse` `diamond` `parallelogram`
`triangle` `trapezoid` `polygon` `cylinder` `arrow` `line` `freedraw` `frame` `table`
`image` `laser`

The shape tools share one button on the rail, the way the connector's three routings
share the arrow's. They are still separate tools rather than options on one - each
writes a different type - but they are one decision, and a rail that spends eight of its
slots asking it reads as a much longer list than it is. Behind the button they are a
grid of four by two rather than a row, because a row of eight beside the rail is wider
than the rail is tall.

The polygon carries one thing the others do not: how many sides it has, in `props` so
that it syncs. The stepper under the grid arms the next polygon and reshapes the
selected ones, since a side count is the shape rather than a mode it was drawn in.

**A rail button wears what it is holding.** The shape button shows the armed shape's
own icon and the arrow shows its armed routing, both reverting to their family's mark
when the tool hands back to select. A choice made in a flyout and used later has
nowhere else to live until the object exists, and the button is where somebody looks
for it. A folded corner marks every button with a flyout behind it.

### Selection & transform

- Click to select, shift-click to add, drag-marquee for area select
- Lasso (1.22.0, glades only): the select tool with a freehand loop in place of the
  marquee. Containment is tested against each object's drawn outline (`outlineOf` in
  `src/canvas/hitTest.ts`), not its box, since a loop round a circle cuts the box
  corners.
- 8 resize handles + rotation handle
- Shift = preserve aspect, Alt = resize from centre
- Snapping: object edges/centres, spacing guides, grid — with a 5px threshold
- Multi-select transforms operate on the union bounding box

### DOM overlay

**Layer drift is the hard part, not the mounting.** CSS `transform: scale()` and your
WebGL camera matrix disagree at fractional zoom levels, and browsers round subpixel
positions differently. The symptom is text sitting 1–2px off its shape border at
zoom 1.37 — which reads as "broken app" rather than "minor bug". Mitigations:

- Derive overlay transforms from the *same* camera object, never a parallel copy
- Snap the composed transform to device pixels: `Math.round(v * dpr) / dpr`
- Set `will-change: transform` and avoid nested transformed ancestors
- Test explicitly at zoom 0.33 / 0.67 / 1.37 / 2.5, not just 1 and 2

**Resolved in M3.** `viewTransform(camera, dpr)` in `src/canvas/camera.ts` is computed
once per frame and handed to three consumers: the Pixi world container, the overlay
root's CSS transform, and the screen-space selection chrome. Nobody else projects.

One decision worth keeping: the snap lives in the render transform, not in the camera.
Quantising `camera.x` itself would look tidier and would break trackpad panning, since
a fractional delta would round to zero and never accumulate. So input reads the
continuous camera and rendering reads the snapped transform. They differ by at most
half a device pixel and that error cannot compound.

Verified against pixels, not arithmetic, by `scripts/overlay-smoke.mjs`: it screenshots
the canvas at each of the zooms above at dpr 1 and 2, finds the sticky note's fill
colour in the image, and compares that rectangle with the overlay element's client
rect. Both must land within one CSS pixel of where the shared transform says.

Only mount overlay elements for objects **in the viewport**. A board with 500 text
objects must not create 500 contenteditable nodes.

Text object lifecycle:
1. Idle → rendered as static HTML in the overlay
2. Double-click → mount a TipTap instance bound to that object's `Y.XmlFragment`
3. Blur/Escape → destroy the instance, revert to static HTML

The static half of that lifecycle is `document-core`'s `richText.ts`, which serialises a
`Y.XmlFragment` to HTML directly rather than mounting a headless editor to read one.
It is also an escaping boundary: the server never inspects CRDT payloads, so any
string a peer writes into a fragment reaches `innerHTML` through this function.

The set of node types the editor can produce and the set the serialiser can render are
one decision in two files. A node type only the editor knows would look right while
being typed and vanish when the editor closed.

**Undo is deliberately two stacks.** The Collaboration extension brings its own
`Y.UndoManager` over the fragment, so Ctrl+Z inside an editor undoes typing. The
session's UndoManager in `mutations.ts` tracks only `LOCAL_ORIGIN`, which the
editor's writes do not use, so an object-level undo never reaches inside a paragraph.
One stack for both would mean undoing a move reverted someone's sentence.

**Text metrics are CRDT data, not layout.** A text object's height is measured from
rendered glyphs and written back to the document, so the measurement has to be
zoom-independent (it happens in an offscreen element outside the camera transform) and
font-dependent (the engine gates its first render on the three faces being loaded). A
client that measured against a fallback face would write a height every other client
disagreed with.

Tables are real `<table>` elements in the overlay. Each cell's content is a
`Y.XmlFragment` in the table object's `props`. Do not reimplement cell editing on
canvas.

---

## 6. Backend

### REST API (`/api/v1`)

```
POST   /auth/register           { email, password, display_name }
POST   /auth/login              -> { access_token, refresh_token }
POST   /auth/refresh            rotates; reuse detection revokes family
POST   /auth/logout
GET    /auth/me
PATCH  /auth/me                 { display_name?, avatar_source? }  the user's own fields
GET    /auth/providers          which third-party sign-ins this deployment offers
GET    /auth/github/start       -> 302 to github, sets the single-use state cookie
GET    /auth/github/callback    -> 303 back to the app, sets the refresh cookie

GET    /workspaces
POST   /workspaces
GET    /workspaces/{id}/members
POST   /workspaces/{id}/members
DELETE /workspaces/{id}/members/{user_id}

GET    /boards?workspace_id=&archived=
GET    /boards/trash                  owner-only; what is recoverable, and until when
POST   /boards
GET    /boards/{id}                   metadata only, not content
PATCH  /boards/{id}                   title, archive, lock (lock is owner-only)
DELETE /boards/{id}                   to the trash, not gone; owner only
POST   /boards/{id}/restore           back out of the trash, whole
DELETE /boards/{id}/purge             for good; only from the trash
PUT    /boards/{id}/pin               to the top of the caller's own list; any role
DELETE /boards/{id}/pin               back into the ordinary order
POST   /boards/{id}/duplicate
GET    /boards/{id}/members
POST   /boards/{id}/members           also the demote path; inviting never lowers
DELETE /boards/{id}/members/{user_id}

GET    /boards/{id}/share             owner: mode, link, members, invitations, requests
PUT    /boards/{id}/share             { mode, role }; mints the link on going public
POST   /boards/{id}/share/rotate      replaces the link, breaking every copy
POST   /boards/{id}/invites           { email, role } -> granted | pending | member
DELETE /boards/{id}/invites/{id}      withdraw one nobody has accepted

-- asking to be let in. The first of these is the only board route reachable with no
-- access at all to the board, which is the point of it: it grants nothing, reveals
-- nothing, and answers a board that does not exist exactly as it answers one that does.
POST   /boards/{id}/access-requests           { role: viewer|editor } -> my request
GET    /boards/{id}/access-requests/mine      status + whether the board opens now
GET    /boards/{id}/access-requests           owner: who is waiting
POST   /boards/{id}/access-requests/{req}     owner: { approve, role? } -> share state

-- unauthenticated, on purpose. See app/api/v1/share.py and app/api/v1/config.py.
GET    /config                        the retention window; read before a session exists
GET    /share/{token}                 what a public link opens, for a caller with nothing
POST   /share/{token}/ws-token        a ws credential for an anonymous guest
GET    /invites/{token}               what a #/join/ link says, before registering
POST   /invites/{token}/accept        signed in; the address still has to match

-- planned, not built: no MinIO (§8, §9) and no export job. Exports are client-side today.
POST   /boards/{id}/assets            presigned MinIO upload
POST   /boards/{id}/export            { format: pdf|png|svg } -> job id
GET    /jobs/{id}

POST   /ws-token                      short-lived (60s) token for ws handshake

-- personal access tokens (1.4.0). Session only, except /current: a token cannot manage tokens.
GET    /tokens                        live tokens with their grants; never the secret
POST   /tokens                        { name, kind: classic|fine_grained,
                                        grants?: [{ board_id, read, edit, delete }],
                                        expires_in_days? } -> the secret, once
PATCH  /tokens/{id}                   { name?, grants? }; a grant change closes its sockets
DELETE /tokens/{id}                   revoke; closes every socket it opened
GET    /tokens/current                the calling token describing its own boundaries
```

A personal access token (`mdw_...`) is accepted on exactly these routes and refused with
401 on every other: `GET /auth/me`, `GET /boards`, `GET /boards/{id}`, `POST /boards`
(classic only), `POST /ws-token`, and `GET /tokens/current`. A route opts in by taking
`CurrentPrincipal` instead of `CurrentUser`, so a route added later is closed to tokens
until somebody decides otherwise.

### WebSocket

```
/ws/board/{board_id}?token=<ws_token>
```

Handshake sequence — **this is the security boundary**:

1. Accept connection
2. Validate `ws_token` (60s TTL, single-use, scoped to one board_id)
3. Resolve the caller's effective access on the board — **live, at connect time**,
   never from anything baked into the token. The 60s lifetime is a window in which
   access can be revoked, the board deleted, the share link rotated or the board
   locked.
4. Reject with close code 4403 if no access
5. Reject with 4401 if the token is invalid/expired
6. Join the pycrdt room; attach the resolved access to the connection
7. If the caller may not write, drop inbound updates (accept awareness only)

Step 3 goes through `resolve_access`, which is the single authority and folds in all
three ways access is decided: a membership role, the public share link, and the owner's
board-wide lock. The token carries *identity* — a user id, or a random per-visit guest
id for an anonymous link visitor — plus the share token the browser arrived with, and
never a role.

An anonymous visitor is a real case, not an edge one: a public link that needed an
account first would be a link to a sign-up form. They have no session to inherit, so
one is invented at mint time (15 minutes), which is what makes a revoked link
eventually close the sockets it opened.

**4401 means the credential is bad; 4403 means it is good but does not authorise this
board.** The split matters for a token presented to the wrong board: it is authentic
and unexpired, so 4401 would tell a client holding a perfectly valid token to go and
refresh it, which cannot help, and would bury a real access violation in ordinary
expiry noise. Scope mismatch is checked *before* the token is consumed, so presenting
A's token to board B does not burn it for the legitimate holder.

Never distinguish "no access" from "no such board" — same 4403 for both, or the
socket becomes an oracle for which board ids exist.

**Server-side dropping is defense-in-depth, not the UX.** A viewer's local Y.Doc still
applies their own edits — they will see changes appear, persist, and then silently
vanish on reload. The handshake must return the resolved role to the client, and the
client must disable the tool palette and refuse writes in `document-core`. Build
both halves together in M1; don't leave the client half for M5.

Re-validate every 15 minutes, **and whenever the access token behind the connection
expires, whichever comes first**. Otherwise the handshake is a one-time check: a
socket held open for days keeps the role it was granted on day one, and revoking
access does nothing until the user happens to reconnect. The watchdog closes on 4401
when the session lapses and 4403 when the access changes — the role *or* the lock,
because step 7 is decided once from both — and either way the client reconnects and is
re-evaluated from scratch.

Fifteen minutes is the right interval for a grant quietly revoked and much too slow for
a button somebody just pressed in front of other people. So anything an owner does and
then watches — the lock, the share mode, the link, a role change, a removal — **evicts
the board's sockets immediately** (`app/realtime/rooms.py`), and they reconnect through
the handshake. Eviction never adjusts anybody's permissions; it only ends connections so
the one place access is decided gets asked again. The registry is in-process, matching
the rooms: a second API instance closes its own sockets on the watchdog.

**The websocket is the door.** REST permission checks are decorative if this is
wrong. Write tests for it first — see `services/api/tests/test_ws_handshake.py`,
which was written before the implementation.

### Room manager

```python
class RoomManager:
    # board_id -> Room
    # Room owns: YDoc, connected clients, awareness, dirty flag
    async def get_or_create(board_id) -> Room   # loads snapshot + tail updates
    async def close_if_empty(board_id)          # persist, then evict after 30s grace
```

- Persist updates debounced: every 2s of quiet, or every 50 updates, whichever first
- Always persist on last-client-disconnect
- Cap: reject a room join beyond 50 concurrent clients

⚠️ **"Always persist on last-client-disconnect" is not free with pycrdt-websocket.**
`YRoom` spawns each store write on the *room's* task group, and `YRoom.stop()` cancels
that group without waiting for its children. With `auto_clean_rooms` on, the last
client leaving stops the room — so an update that arrived moments earlier races its own
persistence and loses. A user types, closes the tab, and the edit is gone on reload.
`PostgresYStore.write` therefore shields its transaction from cancellation. Regression
test: `tests/test_persistence.py::test_last_client_disconnect_persists_the_update`.

The shield covers only a save that has started. An update can still be in the room's
queue when the room stops, and a board reopened during the save was rebuilt without it.
So since 1.31.4 the store counts each update as the document makes it, and `delete_room`
waits for that count to reach zero, holding the board's lock so `get_room` waits too. The
wait is capped at ten seconds. A failed save is logged inside `write` and never raised:
out of an already stopped room it ended the server's task group, and with it every board.

Also note `WebsocketServer.delete_room` is not idempotent, and `serve` calls it
whenever the client it was serving was the last one out — two clients disconnecting
together both see an empty client set and the second raises out of the teardown path.
`MeadowWebsocketServer` overrides it.

⚠️ **A relay must never let one connection end the layer.** `YRoom.serve` fans a
message out with `tg.start_soon(client.send, ...)` on the *room's* task group, and a
room is started as a child of the *server's* task group. So an exception in a single
write walks straight up both: room, then server. After that `WebsocketServer` has no
task group and every connect on every board answers "The WebsocketServer is not
running" for the life of the process. It happened in production from the most ordinary
event there is — a peer disconnecting while the room was writing to it — and it
presented to users as the connection pill sitting on Offline for hours.

Two guards, and both are needed. `FastAPIChannel.send` treats the departure family as
routine and drops the message, because that is what it is: the socket is gone, there is
nobody to deliver to, and the serve loop removes the client a moment later.
`MeadowWebsocketServer` then passes an `exception_handler` that handles *everything*,
which is deliberate rather than lazy — there is no exception a relay can hit for which
"stop relaying for every board until a human notices" is the better outcome. Handled is
not hidden: a departed peer logs at debug, everything else logs its traceback at error.

⚠️ **Room creation must be locked per board.** `get_room` checks whether a room exists
and then awaits — the store replaying the board's history — before registering the one
it built, and an await is a place another connection runs. Two clients arriving inside
that window both found no room, both built one, and the second overwrote the first in
`self.rooms`. Nothing raised, and that is the problem: the first client went on being
served by a room nobody could reach any more, and **two rooms on one board are two
documents.** Neither side sees the other's edits or the other's cursor, both append to
the same store, and the board that comes back on reload is whichever history
interleaved last. It presents as the app losing sync at random, and it fires exactly
where clients arrive together: two people opening a board at once, and every eviction,
since an eviction is everybody reconnecting at the same instant. The lock is per board
rather than one for the server, because replaying a long history is a database read and
one lock would put every board's first join behind every other board's.

### Background jobs (arq)

| Job | Trigger |
|---|---|
| `compact_board(board_id)` | `count(*)` of surviving `board_updates` > 500, or nightly |
| `generate_thumbnail(board_id)` | 5 min after last edit, debounced |
| `export_board(board_id, format)` | on request |
| `index_search` | every minute: rewrites `board_texts` (plain text, trigram index) for boards changed since last read; never for a board with a password |
| `cleanup_expired_tokens()` | hourly cron |

---

## 7. Auth specifics

- Passwords: argon2id
- Access token: JWT, 15 min, `{ sub, jti, exp }`

  `workspace_ids` was in this list and is deliberately **not** implemented. Putting
  memberships in a bearer token means authorisation data that is 15 minutes stale by
  design: a user removed from a workspace keeps access until their token expires.
  Every path that needs a role already resolves it live through `permissions.py`, so
  the claim would be either unused or a bug waiting to be written. `sub` is the
  identity; roles are resolved, never asserted by the client.
- Refresh token: opaque 32-byte random, sha256-hashed in DB, 30 days, **rotated on
  every use**. On reuse of an already-rotated token, revoke the entire `family_id`
  (theft detection).
- Refresh token in httpOnly + secure + SameSite=Lax cookie. Access token in memory
  only — never localStorage.
- ws-token: separate short-lived token, 60s, single board scope, consumed on use.
  Carries `sub` and the *parent access token's* expiry, so a ws-token can never
  outlive the session that minted it — otherwise it is a way to launder an expiring
  session into a connection that stays open past it. It does **not** carry a role,
  for the same reason the access token does not carry `workspace_ids`.

  ⚠️ Single-use tokens fight `y-websocket`'s auto-reconnect: the provider composes its
  URL once and retries on its own schedule, so a flaky connection loops forever on a
  spent token. Fetch a fresh token per connection attempt — likely a thin wrapper
  around the provider rather than a plain URL string. **Verify what the pinned
  version supports during M0** (five minutes then, an annoying detour in M1).
- Rate limits (Redis): login 5/min/IP, register 3/hour/IP, ws-token 30/min/user,
  access requests 10/hour/user. The last one is keyed on the account rather than the
  address because it is the one endpoint an ordinary signed-in caller can point at
  somebody else's inbox: a new ask mails the board's owners.

### Third-party sign-in (GitHub added in M6, Google alongside it)

Optional and per provider: a provider is on only when both `MEADOW_<PROVIDER>_CLIENT_ID`
and `MEADOW_<PROVIDER>_CLIENT_SECRET` are set. Off means `/api/v1/auth/<provider>/*`
answers 404 and `/auth/providers` reports it false, so the client hides a button it
cannot complete. Either, both or neither is a supported deployment.

**An account is its email address.** A sign-in whose *verified* email matches an
existing user signs in to that user, whatever door they originally came in through, and
that includes a second provider: GitHub and Google on one verified address are one
account with two `user_identities` rows. The decision lives in exactly one function,
`app/services/accounts.py::link_oauth_profile`, for the same reason `resolve_role` is one
function: a second place deciding whether two logins are the same person is a bug, not a
feature. Once linked, matching is on the provider's own id - GitHub's numeric user id,
Google's `sub` - so a rename or an email change over there is a refreshed row here.

**A sign-in and a registration are different requests, and the flow carries which.**
Any of the three doors can register - the password form, GitHub, Google - and any of them
can sign in, but the round trip says which one it is: `/auth/<provider>/start?intent=`
stores `login` or `register` in the state, and the callback answers accordingly.

* Register an address that already has an account: refused, `already_registered`. They
  said they were new; silently signing them in answers a question they did not ask.
* Sign in with an address that has none: refused, `no_account`, sent to register. This
  is what stops a mistyped or wrong-account choice at a consent screen from producing an
  account nobody meant to open while the person's real one sits empty.
* Connect (`intent=link`, from the profile page): the account being connected is fixed at
  `/start` from the refresh cookie and stored in the state, and the callback attaches the
  provider to *that* account or refuses. A provider account on a different address is
  `email_mismatch`, not a sign-in. Without this the flow fell through to the email match
  and signed the person into whichever other account held that address, which is a
  surprising place to arrive from a button labelled Connect. No session is issued on this
  path: they were already signed in, and connecting has no business changing as whom.

The intent travels in the state and never in the callback URL. Everything in that URL is
attacker-supplied by the time it comes back, and "may this request create an account" is
not a decision to hand over. Anything that is not exactly `register` is read as a
sign-in, so an unrecognised value fails closed.

**A registration is not finished until the address answers.** Every door writes the
account and stops: the row holds the email so nobody else can claim it, and no method
signs in to it until the link in the activation mail is followed. `POST /auth/register`
answers 202 with no session at all, because a session for an account every other endpoint
refuses would be a lie the client has to unpick. `GET /auth/activate?token=` spends the
link and issues the session there - the click proves control of the address, which is
what was missing. The token is 256 bits, stored as a sha256 digest, single use, and
expires in `MEADOW_ACTIVATION_TTL_HOURS`; asking for a new one retires the old, so two
working keys never sit in one inbox. `POST /auth/activation/resend` is the one endpoint
here that says nothing about who exists - not for enumeration, which login and
registration already permit, but because it posts mail to an address the caller chose.

The address matters more here than in most apps: it *is* the account identity, the thing
a GitHub or Google sign-in matches on. An unconfirmed address is an identity nobody has
proved.

**Passwords are set by the same kind of link.** `email_verifications` carries a `purpose`
(`activation` or `password_reset`) rather than a second table, since both are a hashed,
single-use, expiring token proving the same fact - that whoever followed the link reads
mail at that address. The purpose is checked on redemption, so neither can be spent at
the other's endpoint. `POST /auth/password/reset-request` posts the link (quiet, 204
either way, like the activation resend); `POST /auth/password/reset` spends it, sets the
hash, and revokes every refresh family on the account, including the caller's - someone
resetting a password they did not lose believes somebody else has it, and leaving that
somebody's token alive would make the reset decorative. Reset links last
`MEADOW_PASSWORD_RESET_TTL_HOURS` (1) rather than a day: this one opens an account that
already has something in it.

The same endpoint gives a *first* password to an account opened through GitHub or Google,
which is the profile page's "Set a password" button. Adding and replacing are one
request; only the wording of the mail differs. Asking to reset an account that has never
been activated sends the activation link instead - it has no password to reset, and the
link it does need proves the same thing.

With no SMTP configured (`MEADOW_SMTP_HOST` blank) accounts are created already
activated, and the API logs a warning every time. That is a development convenience, and
a production deployment reaching it has a misconfiguration rather than a feature.

An unverified email is refused. Matching on an unverified address means anyone who adds
`you@example.com` to their own account at a provider can sign in as you.

**The refusals are specific, and that is a reversal too.** Login and registration used to
answer every failure identically so that neither could be used to enumerate accounts.
That protected a fact of low value (whether an address has an account) at the cost of the
two cases a real person actually hits: an address that never registered, and one that
registered through another door. Both were told only "no", which reads as the app being
broken rather than as an instruction. So `/login` now distinguishes "email is not
registered", "account has no password", "account is not activated" (403, checked after
the password so the state of somebody else's account is not readable without it), and a
wrong password; `/register` says "email is already registered"; and the OAuth callback
has `no_account`, `already_registered` and `not_activated`. Account existence is
therefore probeable, held down by the rate limits (5/min login, 3/hour register, 20/min
OAuth, per IP) and nothing else. Nothing beyond existence is revealed: no name, no
provider, no hash. If this ever needs reversing again, reverse it in
`app/api/v1/auth.py`, where the three refusals are defined together with this reasoning.

- **One implementation, N providers.** A provider module (`app/services/oauth/github.py`,
  `google.py`) does one job: turn an authorization code into an `OAuthProfile`, or raise.
  Everything with a security decision in it - state, the order of the checks, what a
  failure may say, how an account is resolved - is shared, and `app/api/v1/oauth.py`
  builds the same pair of routes for each entry in `app/services/oauth.PROVIDERS`. A
  check that held for one provider and not another is the failure mode this shape rules
  out.
- **The flow.** `GET /auth/<provider>/start` redirects to the provider and sets a state
  cookie scoped to that provider's path. `GET /auth/<provider>/callback` verifies,
  exchanges, resolves the account, issues the session, and redirects back to
  `MEADOW_WEB_BASE_URL`. The session travels as the ordinary httpOnly refresh cookie set
  on that redirect - never in the URL, which would put it in history, the referrer, and
  every proxy log on the way.
- **CSRF.** The state value must match in two places: a single-use Redis key (GETDEL, so
  a replayed callback URL finds nothing) and an httpOnly cookie, so the callback also has
  to arrive in the browser that started the flow. Redis alone would accept a state minted
  in any browser anywhere, which is the login-CSRF attack this defends against. The
  stored state records which provider it was minted for, so one provider's state cannot
  be spent on another's callback.
- **Open redirect.** Every redirect the callback builds is `MEADOW_WEB_BASE_URL` plus a
  path this code chose. A `next` parameter is reduced to a `#/` hash route before it is
  stored with the state, so it can never name a host.
- **No provider token is stored.** The access token is exchanged, used for the profile
  read, and dropped. Nothing after sign-in calls the provider, so keeping it would be
  storing a credential to someone's repositories or mailbox for no purpose. Google's
  authorize request asks for `access_type=online` so no refresh token is issued at all.
- **Google's profile is read from `userinfo`, not from the `id_token`.** Both are
  authoritative, but a JWT is worth exactly what its signature check is worth, and that
  means JWKS fetching, caching and rotation done correctly. A TLS call to Google carrying
  a token Google just issued needs none of it. `email_verified` is checked against both
  the boolean and the string form, because `"false"` is truthy.
- **`users.password_hash` is nullable.** An account registered through a provider has no
  password, and `login` answers "account has no password" rather than imitating a wrong
  one. A placeholder hash would have been an unrevocable credential nobody holds the
  input to.
- **A provider's fields are never written by the profile editor.** `user_identities`
  holds each provider's copy - username, name, email, avatar, profile URL - refreshed on
  every sign-in. `users.display_name` and `users.avatar_source` are the user's own,
  seeded at registration and never overwritten by a provider.
  `avatar_source` names the provider the picture came from, which is what makes one
  provider's avatar keep following its account while a second provider linked later
  leaves it alone, and what keeps "initials" chosen through the next sign-in.
- Rate limits: 20/min/IP on each of start and callback, per provider.

### Personal access tokens (1.4.0)

For clients that cannot hold a browser session: the MCP server, scripts. A row in
`api_tokens`, of one of two kinds, as GitHub has them:

- **classic**: everything the owner can do, on every glade the owner can open.
- **fine_grained**: only the glades in `api_token_grants`, one row per glade with
  `can_edit` and `can_delete`. A row is the grant of read, so there is no grant that can
  edit or delete without reading. A glade with no row answers exactly as a glade that
  does not exist. Grants cascade with the board.

**Creating (1.7.0).** `api_tokens.can_create` is the one permission that is not about a
glade that exists. A classic token has it implicitly. A fine-grained token has it only
when its owner granted it, and then `POST /boards` writes the new board's grant into
`api_token_grants` with edit and delete, in the same transaction as the board: a glade
made through a token that could not then open it would be worse than a refusal. That is
the only way a token's list grows without its owner editing it, and it is bounded -
creating is refused at `MAX_GRANTS`. A fine-grained token may hold create with no grants
at all, which is the narrowest useful shape for an assistant: it can reach only what it
made itself.

Only a sha256 digest and a display prefix are stored. Tokens have an optional expiry,
`last_used_at` is written at most once a minute, and `revoked_at` marks revocation.

**A token only narrows.** The role is still resolved live by `resolve_role`. A token's
grant for a board (`TokenGrant`, `FULL_GRANT` for a classic token and for every session)
is folded into `resolve_access` beside the lock. `Access.can_edit` and `can_delete` are
the role and lock intersected with the grant, and `can_write` is either of them. A
viewer's edit grant edits nothing.

**The socket enforces edit and delete apart.**
- A connection that may do both, or neither, gets the existing channels.
- One that may do only one gets `GrantedChannel` (`app/realtime/guard.py`). It replays
  each incoming document update on a fresh copy of the room's document (`effect_of`),
  using pycrdt's deep events to classify the update:
  - removing a key from `objects` is a removal;
  - the tidy-up a removal brings (its `order` entry deleted, its arrows' bindings
    deleted, arrow ends pointing at it set to null) is cleanup;
  - anything else is an edit.
- An update is dropped whole if it removes without delete or edits without edit, since a
  Y.Doc has no rollback and part of an update is never applied. The copy is rebuilt per
  message: a board's worth of decoding per write, paid only by these token connections,
  never by a browser.

**Where a token is accepted.** A route opts in by taking `CurrentPrincipal` rather than
`CurrentUser`, and must apply `Principal.grant_for` to every glade it touches. Today that
is `GET /auth/me`, `GET /boards` (only granted glades), `GET /boards/{id}`, `POST /boards`
(a classic token, or a fine-grained one with `can_create`), `POST /ws-token`, and
`GET /tokens/current`. Token management and
sessions are session only, so a token cannot widen itself.

**Revocation and change.**
- The ws-token carries the minting token's id (`api_token_id`). The handshake and the
  watchdog reload the token and its grant every time:
  - revoked or expired closes with 4401;
  - a glade no longer granted closes with 4403.
- `SocketRegistry` indexes sockets by token id:
  - revoking closes them with 4401;
  - changing a grant (`PATCH /tokens/{id}`) closes them with 4403, so clients re-mint
    under the new grant;
  - the same person's browser is untouched.

Tests came first, in `tests/test_api_tokens.py`. They include raw Yjs updates that bypass
every client check and must still be dropped.

### Permission resolution

Effective role = max(workspace role mapped to board role, explicit board_members role).
Owner > editor > commenter > viewer. Implement once in
`app/services/permissions.py`; every router and the ws handshake calls it.

Note: `commenter` exists in the enum and the hierarchy but is **inert in v1** —
comments are v2 scope. In v1 it resolves with the same capabilities as `viewer`.
Keep the enum value so the migration isn't needed later.

An explicit `board_members` row can only *raise* the effective role, never lower it —
`max()` of the two grants means a board-level downgrade would be silently undone by
the workspace grant. So a board-level downgrade is not offered in the UI, and the
members endpoint returns the *effective* role rather than the one just written, so a
caller is never told a downgrade took effect when it did not.

**The glade lock is not part of this, and that is the point.** Added in M6: a client
can lock a glade so it stops accepting edits, which is a guard against your own hands
while presenting or reading, not a permission. It lives entirely in
`packages/document-core/src/mutations.ts`, where `createDocSession` folds it into the one
`canWrite` boolean every mutation already passes through, so the tools, the keyboard
shortcuts, undo and the text editor obey it without any of them knowing it exists.
It is per-tab, never written to the Y.Doc, and never sent to the server. Unlocking
grants nothing: the role half of `roleCanWrite(role) && !locked` is untouched, and
the server remains the only authority on what a client may do. If a second place ever
starts deciding whether an edit is allowed, that is the same bug this section warns
about for roles.

---

## 8. Docker & deployment

`docker-compose.yml` is production; `docker-compose.local.yml` is development. As
built:

```yaml
# docker-compose.yml (production) — services, project name meadow-prod
postgres:  postgres:16-alpine        named volume, shm_size: 1g, no host port
redis:     redis:7-alpine            appendonly yes, no host port
migrate:   api image, alembic upgrade head, one-shot; api gates on its exit
api:       docker/api/Dockerfile     one uvicorn worker, --proxy-headers
worker:    same image, arq entrypoint, healthcheck is `arq --check`
web:       docker/web/Dockerfile     SPA baked into nginx, proxies /api + /ws
backup:    docker/backup/Dockerfile  from postgres:16-alpine, verified pg_dump
```

Deliberately absent: **MinIO** (nothing in v1 writes to it; thumbnails are rows) and
**TLS** (host state with a renewal timer, terminated by the host's edge proxy).

```yaml
# docker-compose.local.yml — services, project name meadow
postgres:  published on 5435, redis on 6382, pgadmin on 5051 - all bound to 127.0.0.1,
           and only for what runs outside the network; the app uses service names

# started by a plain `up -d` as well, so one command is the whole app with hot reload.
# `up -d postgres redis pgadmin` is the data services alone, for running a server on
# the host. These four were behind a `--profile app` flag until M6.
migrate:   api dev image, alembic upgrade head, one-shot
api:       uvicorn --reload, source bind-mounted, published on 8012
worker:    arq under watchfiles, so a compaction edit restarts it
web:       vite dev server, source bind-mounted, published on 3012
```

The application containers sit behind a profile rather than starting by default,
because they hold the two ports the M0 gate and the e2e scripts need for the servers
those spawn themselves. A plain `up -d` is infrastructure only, which is what the
default workflow wants.

Two details there are load-bearing. The web container bind-mounts `apps/web` and then
puts **anonymous volumes over the `node_modules` directories**, so the container keeps
its own dependencies: the host tree is installed for the host platform and pnpm's
symlinked layout does not survive being half-overlaid, and the symptom reads as a vite
fault rather than a mount one. And the API dev stage is a **separate stage**, not a
flag on the runtime one, because `--reload` adds a file watcher, a supervisor process,
and re-execution of code from a writable mount, none of which belongs in the image
that faces the internet. The suite is mounted rather than baked in, so
`services/api/.dockerignore` can keep tests out of the deployed artefact while
`exec api pytest` still works.

Postgres notes (decided earlier — do not revisit):
- **Named volume**, not a bind mount (avoids UID/GID startup failures)
- `shm_size: 1g` — the 64MB default causes confusing query failures
- Nightly `pg_dump` via the backup sidecar, 7-day retention. Offsite push to
  Backblaze B2 is **not wired**: the dumps are on the same disk as the database they
  protect, which covers a bad migration and not a lost VPS.
- No WAL archiving / PITR — disproportionate for this project
- Major version upgrades: dump → fresh volume → restore. Not a tag bump.

nginx sets `proxy_http_version 1.1`, `Upgrade`/`Connection` on `/ws`, and
`proxy_read_timeout 3600s`. The `Connection` value comes from a `map` on
`$http_upgrade` rather than being hardcoded, or every REST call through the same
server block loses keepalive. See M6 in §9 for the forwarded-header rules, which are
the part that is easy to get wrong quietly.

### CI (GitHub Actions)

```
lint      ruff + mypy (api) · tsc (web)
test      pytest (with postgres+redis services) · vitest
e2e       playwright against a real API and vite, on postgres+redis services
stack     build both images, run docker-compose.yml, assert against it
build     docker build both images -> GHCR (on main)
deploy    ssh to VPS, pull, docker compose up -d (on main)
```

`docker-compose.yml` is the production stack and `docker-compose.local.yml` is the
development one, rather than the other way round. The file that runs unattended on a
server is the one that should not need a flag to select, because the command that gets
typed under pressure is the short one.

---

## 9. Build order

Ship in this sequence. Do not start a milestone before the previous one works.

This section is the design record and holds the reasoning. `CHANGELOG.md` is the
delivery record for the same phases, dated from the commit that completed each one. If
the two disagree, one of them is wrong and it is worth finding out which.

**On the estimates below:** they are focused-work estimates and assume nothing goes
wrong. Solo, alongside a job search, expect roughly **2× wall-clock** — most of the
overrun lands in M2 (renderer batching) and M3 (overlay drift). Plan for ~3 months to
v1, not 7 weeks. The *ordering* is what matters; the numbers are relative weights.

### M0 — Spike (2–3 days) ⚠️ GATE
Prove the foundation before committing to the stack.
- FastAPI ws endpoint + pycrdt room, one hardcoded board
- Token validated on connect
- Two browser tabs with a yjs client; edits converge
- Updates persisted to Postgres and **correctly reloaded after a full server restart**
  (not just after a client reconnect — the restart is what actually tests the design)
- One client edits while offline, reconnects, and both converge

`pycrdt-websocket` is the load-bearing unknown here. pycrdt itself is solid (Rust
`yrs` bindings, wire-compatible with yjs); the websocket layer is thinner and less
battle-tested than Hocuspocus. Treat this gate as a genuine decision point, not a
formality.

**If it fails:** switch to Node 22 + Fastify + Hocuspocus for the whole backend. The
React/PixiJS/yjs frontend is byte-identical — only the server changes, so the cost is
these three days, not three weeks. In that case Python re-enters in v2 as a separate
`services/worker` (arq or Celery) handling exports, thumbnails, compaction, and LLM
features — off the request path, no shared ORM, no duplicated auth. Do **not**
pre-build that worker now; a third service before v1 exists is how this project dies
at week four.

### M1 — Auth & boards CRUD (1 week) ✅ done
Users, workspaces, boards, membership, JWT + refresh rotation, ws-token endpoint,
permission service, board list UI, login/register.

The handshake's five rejection paths were written as failing tests before any of it
existed. Alembic owns the schema from here; the API no longer creates tables at boot.

### M2 — Canvas core (2 weeks) ✅ done
Camera, pan/zoom, rect/ellipse/diamond, rbush hit-testing, viewport culling,
multi-select, transform handles, snapping, z-order, `Y.UndoManager`.
**Exit criteria: 60fps with 5,000 objects.**

The renderer was benchmarked on day one, as §5 demands, and the batching caveat proved
real: a `Graphics` per object issued ~2,700 draw calls per frame at 5,000 objects, and
sharing a `GraphicsContext` per style bucket did not help (~2,760, since each instance
still has its own transform). The instanced SDF renderer issues **one**. See
`apps/web/src/canvas/renderers/shapeBatch.ts` and `pnpm bench:renderer`.

`packages/schema` now exists and owns the object model, per §4: a plain `ObjectData`
type plus accessors over the live `Y.Map`. The two are deliberately not the same type.

### M3 — Text objects (1.5 weeks) ✅ done
DOM overlay glued to camera, TipTap per object, `Y.XmlFragment` binding, sticky
notes, mount/unmount lifecycle, viewport-only mounting.

Layer drift was the budgeted risk and it is closed: one `viewTransform` feeds both
layers, and `scripts/overlay-smoke.mjs` proves it against screenshots at every zoom in
§5 at dpr 1 and 2. Inter, Comic Neue and JetBrains Mono are self-hosted under
`apps/web/public/fonts` (236KB, latin and latin-ext), fetched reproducibly by
`pnpm fonts`, and the engine waits on them before its first frame because their metrics
end up in the document.

Not built, and deliberately: tables. §5 describes them as `<table>` elements in the
overlay, which the mount and camera machinery now supports, but they are a v2 feature
and jumping to them before v1 ships would violate the milestone order.

### M4 — Arrows & binding (1 week) ✅ done
Arrow tool, endpoint attachment, anchor recalculation on target move, orthogonal
routing option, survival on target delete.

An arrow's endpoints are **derived, not authored**. The document stores a binding; the
point is recomputed by a solver in `mutations.ts` that runs inside the same
transaction as the move that caused it. That placement is the whole design: a peer
never observes an arrow detached from the shape it is attached to, and one undo step
puts both back.

A centre anchor is directional — it aims at the target's centre and stops at the real
outline, so an arrow into an ellipse lands on the ellipse rather than in the corner of
its bounding box. An explicit anchor is honoured exactly. `anchorFor` picks between the
two by where the endpoint was dropped, which is what makes plain "drag between two
boxes" do the right thing with no modifier key.

Orthogonal routing regenerates its waypoints on every solve rather than storing and
adjusting them, so a route cannot drift out of step with its endpoints. It is not
obstacle-aware, on purpose: that is a genuinely hard problem, it is the part of arrows
that matters least when missing, and a route that reshuffles itself as unrelated
objects move is worse than one that runs straight through them.

Arrow-to-arrow bindings are expressible in the schema and are refused by the tool. The
target has no interior to aim at, so the anchor maths degenerates, and chains of them
can cycle.

### M5 — Realtime polish (1 week) ✅ done
Awareness cursors + selection highlights, offline reconnect convergence, snapshot
compaction job, thumbnails, presence avatars.

Also owns the concurrency and extreme-condition suite in §12. Those scenarios need a
real second peer and a real failure to inject, so they cannot be retrofitted cheaply
once the realtime surface is finished.

**Awareness never touches the Y.Doc.** It rides the same socket and the room relays it,
but a cursor position written into the CRDT would land in the update log, the snapshot,
and the undo stack, and a board would accumulate a permanent record of where everyone's
mouse had been. Cursors publish at ~30Hz; selection is unthrottled, because it is
discrete and rare and a late highlight reads worse than a late cursor.

**The laser rides awareness for the same reason, and pays a different price for it.**
A laser mark is a trail that goes out a moment after it is drawn, so it is presence
rather than document - but unlike a cursor it is a *shape*, and a shape has to arrive
ready to draw. Timestamps cannot cross the wire: two clients' clocks can be minutes
apart, so a point stamped on the sender's machine means nothing on the receiver's. The
sender therefore does all the ageing and publishes the result - the points still lit,
one alpha for the whole mark, and the colour and width its author chose - and the
receiver has nothing left to interpret. The setting travels because the beam is
*theirs*: redrawing a peer's mark in this client's own colour would be the board
overruling a choice they made about how they appear while pointing. Both are bounded on
the way in, because a peer asking every client in the room to stroke at ten thousand
pixels is a red screen.

**It is one line, one width, one opacity.** The first version tapered the trail and
faded it per point, over a soft halo. That is three gradients, and the cost of them is
not only that they look cheap: a stroke whose width and alpha change along its length
cannot be one path, so it becomes dozens of separate strokes with a seam at every joint,
which is what made it read as blurry rather than bright. A single crisp path at a
constant width is both cheaper and better. The mark still fades, but as a whole and over
time, which is a different thing from a gradient baked along its length: the shape that
was drawn stays readable to the last frame instead of dissolving from the tail forward.

**Two filters make it look like a beam rather than a scribble.** A hand resting on a
mouse moves it continuously, and a trail that follows the pointer exactly records every
twitch and then has to draw it. So the beam *chases* the pointer, closing a fraction of
the gap per event - the same low-pass the pen calls streamline, at a higher constant
because a laser must not visibly lag the cursor it comes out of - and samples are taken
by distance rather than by event, at a spacing coarse enough that a twitch never becomes
a point. What is left is smoothed again at draw time, by curving through the midpoints
of the samples so that a sampled point steers the line rather than appearing on it.

Two consequences worth naming. The engine publishes from the render loop rather than
from the pointer event, because a mark goes on changing while the pointer sits still.
And the laser is the only tool a read-only role may use: it has no write for
`doc/mutations` to refuse, which is what makes pointing at something the one thing a
viewer can do on a board they cannot touch.

**A joining client is introduced from both sides.** `YRoom.serve` sends a sync message
and nothing else, so the newest peer used to sit in an apparently empty room until
somebody re-announced on the keepalive, roughly fifteen seconds later. `pnpm
e2e:presence` caught it as an asymmetry no single-page test could produce: the first
peer saw two avatars, the second saw one.

Two halves, and both are needed. In `sync/awareness.ts`, a peer we have not seen
appearing makes us re-publish our own state so they learn about us in the same round
trip; it cannot ping-pong, because a re-announce arrives at the other side as an update
to a client it already knows. And the server sends a joining client the room's current
awareness (`awareness_snapshot` in `app/realtime/server.py`), which is what the
reference y-websocket server does.

**A server-side snapshot was tried in M6 and reverted before it worked.** Encoding the
room's awareness and writing it to the socket *during the handshake* deadlocked the
room intermittently — it writes to the channel before `YRoom.serve` has taken it over —
and the backend suite hung on `test_a_viewer_write_never_reaches_the_live_room` in
three of five full runs. The fault was the placement, not the idea. It is sent from
inside the connection's own task group now, alongside the room, through the channel's
send lock.

⚠️ **A reconnect is invisible to y-protocols unless both sides move a clock.**
`applyAwarenessUpdate` accepts an update for a client only when its clock has advanced,
and a clock advances only on `setLocalState` — which reconnecting does not do. So peers
read a reconnecting client's re-announcement as old news and dropped it, while the
reconnecting client, which deletes every remote *state* when its socket closes but
keeps the *clock* it last saw for each, dropped the room snapshot and every peer
re-announce in return. Both sides waited out the fifteen-second keepalive, which is
what "the collaborator circles vanish when I sit idle" was: sitting idle is what a
reconnect leaves you doing, and every eviction in this design is a reconnect.
`PresenceHandle.resync`, called on every connect, forgets the clocks of peers whose
state it no longer holds and bumps its own.

Compaction is scheduled from here, in `app/workers/`. The fold itself stayed in
`realtime/ystore.py`, next to the read path it has to remain consistent with.

Thumbnails are stored **in Postgres**, not MinIO, which is a deliberate departure from
§1's "object storage: images, attachments, exports". A preview is a few kilobytes,
there is one per board, and it is rewritten in place. Standing up MinIO to hold one
small row per board would be a second system to back up, secure, and keep consistent
with the row pointing at it. `boards.thumbnail_url` stays unused and reserved: v2's
user-uploaded images and exports genuinely do need object storage.

The capture renders the whole board unculled into a fitted frame, then draws the text
on with 2D canvas calls. The real text lives in the DOM overlay, so extracting the
WebGL canvas alone produces a board on which every sticky note is blank.

### M6 — Ship v1
Infrastructure, README, deploy. In progress: the images, the production compose, the
proxy config and CI exist and are exercised; the deploy to `meadow.creara.in` and the
demo recording are not done, and the licence is unchosen.

The milestone also absorbed a round of interaction work the design record had left
unstated, because "canvas engine done" turned out to mean the geometry was done and the
tools around it were not. Shapes carry labels, arrows carry labels, connectors are
drawn by dragging a dot on a shape rather than by picking a tool first, an arrow can be
re-aimed and bent after it exists, and the alignment help learned to distribute as well
as to align. The reasoning for each lives in §5 rather than here; what belongs in the
record is that none of it was a schema change beyond two additive props on arrows.

**The pen was pulled forward out of v2, and this is the argument for it.** `freedraw`
was on the v2 list beside tables and charts, and the working agreement in CLAUDE.md
says not to jump ahead. It is listed here rather than quietly done because that rule
was knowingly broken.

The case for moving it: a canvas app you cannot draw on freehand is missing the thing
people reach for first, and it is not in the same class as the rest of that list.
Tables and charts are new object models with their own editors; a chart needs data
binding and a table needs a layout engine. A stroke is a run of points in the `objects`
map the schema has had a type for since M2, drawn by a pass that behaves like the arrow
pass with one flag changed. It touched no migration, no API, no permission path and no
part of §4, and it shipped with its own unit tests and eleven checks in
`pnpm smoke:canvas`. The cost of doing it now is a week's work that was already
budgeted for later; the cost of not doing it was shipping v1 without a pen.

What did *not* come with it, and stays in v2: an eraser, per-stroke restyling after the
fact, and pressure-aware smoothing tuned per input device.

**Glades have kinds, and a kind is paper rather than a mode.** `boards.kind` is a
plain string with a check constraint, `'glade'` or `'lea'`, backfilled to `'glade'`
because that is what every board already was. A **lea** is a diary: kraft stock, ruled
for writing, opening with the caret already on the first line.

Nothing about the CRDT changes. A lea is the same Y.Doc, the same flat `objects` map,
the same `text` object carrying a `Y.XmlFragment`, and a client that has never heard of
leas renders one correctly as a text object on a canvas. What the kind decides is three
things on the client: which surface the host element wears, which tools the rail and the
keyboard shortcuts offer, and whether the camera is fenced.

That fence is the part worth arguing about, because §1 says there is no page and no
document editor. A lea is fenced to a 760-unit column at zoom 1, scrolls down forever
and no higher than its first line, and creates one text object sized to the column when
it is opened empty. Every one of those is a constraint on the *camera* and one ordinary
object; the engine, the schema, the sync path and the permission model are untouched,
and `src/canvas/` still knows nothing about diaries - it knows about ruled paper and
about a fence, both of which are generic. The rule holds: it is still one canvas with
objects at (x, y), and dropping the fence would leave a working glade with kraft paper
on it. Anything that *would* need a page - flowing text across sheet breaks, per-page
anything - is out, and stays out.

One consequence worth stating, because it is the difference between a diary and a
glade with kraft paper on it: on a fenced board the page is *paper*, not an object. Its
rows draw no selection chrome, a single click starts writing on the rule under the
pointer rather than selecting, `deleteSelection` refuses them, and leaving the editor
clears the selection so nothing downstream believes it is holding one.

**Each rule is a row, and a row is one `text` object at `(0, row * spacing)`.** The
first version was a single flowing column, which is a text box wearing a page: it could
only be appended to, and which rule line fifty landed on depended on how much had been
written above it. Rows are created by the click that needs them and discarded by
`discardIfEmpty` when the caret leaves an untouched one. Nothing in the schema knows
what a row is - the position and the type metrics are the whole of it - so a client that
has never heard of leas still renders one correctly, which is the same test every part
of this feature has to pass.

**A lea has pages, and a page is a strip of the world rather than a document.** A
diary that could only ever be one page was a diary in look and not in use, so `meta`
carries a list of them and each is `id`, `slot`, `subject`, `date` and `lines`. The
writing itself did not move: a row is still one ordinary `text` object, now at
`(slot * (width + gap), band * spacing)`, and which page it is on is *where it is* and
nothing else. No id is stamped on a row, exactly as no rule number is stamped on one.

`slot` is not the page's index in the list, and that is the load-bearing distinction.
Slots are handed out once, never reused, and survive the pages before them being torn
out, so removing page two can never hand its writing to whatever becomes page two next.
Pages are side by side rather than stacked on one column because a page's length is its
own: lengthening page one would otherwise move every line of every page after it.

Pages can be put in another order (1.24.0), and the order is a third number again,
`order` on each page's map, rather than the array's own order. A `Y.Array` has no move:
moving an entry is deleting it and inserting a copy, so two people moving one page at
once would each insert one and the page would be in the diary twice, and a subject typed
into it mid-move would land on the deleted copy. A number on the page's own map is one
last-writer-wins value instead. It is fractional, so a move writes one page, ties break
on the array index every client agrees on, and a gap split past what a double can hold
renumbers the diary. A page with no `order` sorts at its array index, which is the order
every lea had before. Reordering never touches `slot`, so no writing moves.

Which page is open is the *client's*, not the document's - two people reading one diary
are rarely on the same page - so it is React state, and the engine hears only
`setPageSlot`. It is held as the page's id, so a peer moving pages does not turn the
diary under you. Turning a page is a re-fence and a jump to the top of the new one; the
fence is still the only thing that makes a page a page. Removing one is the single
change in this app that deliberately sits outside undo: undo is scoped to `objects`, so
an undo would restore the writing without the page, leaving rows in a strip of the world
nothing can scroll to. Being final, it asks first.

The stock moved the other way in the same change. It was a page value; it is now the
lea's, because a notebook is bound with one paper and turning a page to find a
different stock reads as a bug rather than as a choice.

The extension point is `apps/web/src/features/boards/kinds.ts`. The sidebar's Kinds
filters, the create composer, the card badges, the tool rail and the page geometry are
all read off that one array, so a third kind is an entry there plus a value in
`app/services/board_kinds.py` and its check constraint.

Three things were built and thrown away here. A spiral binding down the left edge,
drawn as tiled CSS gradients, read as hatching at the sizes it actually appeared at and
was cut. So did the paper's first texture, a `repeating-linear-gradient` at 115 degrees
standing in for fibre: a repeating gradient is a comb, and at any alpha you can see it
reads as diagonal hatching ruled across the page, which is the one texture paper does
not have. The replacement is two scales of `feTurbulence` as data-URI backgrounds -
fine tooth stretched along the grain, and slow cloudy pulp at a scale of inches - which
is irregular in the way real stock is. `stitchTiles` joins the tile edges; the coarse
layer tiles at 900px rather than 420 because stitching rounds the base frequency to
something the tile divides evenly, and at that frequency the rounding was large enough
to leave a visible seam down the middle of the page. And the first paper was a cream two shades off the app's own with pale blue rules,
which is an exercise book, not a journal; kraft with thin dark rules is the second
attempt and the reason the palette sits outside `light-dark()` - paper does not invert
at night, so the sheet is fixed and the desk under it is themed.

**`docker-compose.yml` is production and `docker-compose.local.yml` is development**,
which is the reverse of the usual arrangement. The file that runs unattended on a
server is the one that should not need a flag to select, because the command typed
under pressure is the short one. The two pin different compose project names, so a
development machine can run both without either treating the other's containers as
orphans.

**One API image, three entrypoints.** The web process, the arq worker, and a one-shot
migrator share a codebase and a dependency set. The migrator is a compose service the
API declares `service_completed_successfully` on, so a failed migration stops the
deploy rather than producing a running API that 500s on its first query.

**The API runs a single uvicorn worker, and this is a ceiling, not a default.** Rooms
are in-process state. Two workers would each hold their own `YRoom` for the same board
and the two halves would see each other only through the Postgres update log. Scaling
past one process means a Redis-backed room registry, which is v2.

**`--proxy-headers` without a trust list is a vulnerability, not a flag.**
X-Forwarded-For is client-supplied and uvicorn's `*` mode reads the leftmost entry, so
any caller could name their own rate-limit bucket and their own audit-log address.
`FORWARDED_ALLOW_IPS` is pinned to the web container's fixed address on a fixed subnet.

nginx sets `real_ip_recursive off`, which is the counter-intuitive half. `on` walks the
forwarded list right to left and stops at the first untrusted address, which sounds
stricter and is the opposite: with a single trusted hop, a header the client sent
themselves puts a forged address at the far left and that is exactly where the walk
lands. `off` takes the last entry, the one the terminator appended, which no client can
write. `MEADOW_TRUSTED_PROXY_CIDR` defaults to `127.0.0.1` so an unconfigured
deployment ignores the header entirely and falls back to the TCP peer.

`scripts/stack-check.mjs` asserts this against the running stack by registering six
times behind six forged addresses and requiring a 429. Written against the earlier
config it failed, which is how the recursive-walk problem was found rather than
reasoned about.

**The stack check exists because every other test talks to a uvicorn on the host.** The
m0 gate, the smokes and the e2e scripts would all pass against a deployment whose proxy
dropped the websocket upgrade, cached `index.html` forever, or answered a missing
bundle with the SPA fallback. It drives the published port the way a browser does:
fingerprinted assets immutable, `index.html` not cached, a missing asset a 404 rather
than HTML, `/healthz` reaching the API rather than the fallback, `/readyz` reporting
every dependency reachable, and two yjs clients converging through the proxy.

**Added in 1.27.4: `/readyz` beside `/healthz`.** The two answer different questions and
only one of them was there. `/healthz` touches nothing, which is right for the container
probe and for `--wait`, because a dependency blip marking the API unhealthy would hold up
a deploy that was going to recover. The cost is that it answered `ok` on a stack where
Redis was unreachable, and Redis being unreachable means no glade opens and nobody signs
in, so every gate the deployment had agreed the site was fine. `/readyz` touches Postgres
and Redis and answers 503 when either is gone; the deploy workflow and the stack check ask
for it, the container probe still asks `/healthz`. Both are unauthenticated, since they
are called before anybody is signed in, and `/readyz` returns a boolean per dependency and
no detail.

**TLS is not in the compose file.** Certificates are host state with a renewal timer.
The container serves plain HTTP on one published port bound to loopback and reads the
original scheme from X-Forwarded-Proto, so the refresh cookie is still marked Secure
behind a terminator on the host.

**MinIO is not in the compose file either**, which §8 lists. Nothing in v1 talks to it:
thumbnails are rows in `board_thumbnails` and there are no user uploads. It arrives
with images in v2.

**The backup sidecar is built here rather than pulled.** §8 named
`prodrigestivill/postgres-backup-local`; every binary in that image faults with "exec
format error" on the development machine, including when pulled by its amd64 digest,
while `debian` and `postgres:16-alpine` run fine on the same daemon. Deriving from
`postgres:16-alpine` is the better base regardless: pg_dump refuses to dump from a
server newer than itself, so one tag now pins both. Every dump is verified with
`pg_restore --list` before it is renamed into place, the first runs at startup so the
first deploy proves backups work, and the healthcheck watches the newest file rather
than the process, because a backup job's failure mode is running happily and producing
nothing.

### v2 — after v1 is live
Tables · charts · frames/groups · images · export to PDF/PNG · full-text
search · comments · LLM features (board summarisation, text→flowchart generation,
pgvector semantic search)

**Reordered in 1.4.0: agent access came before the deploy.** The glade interchange
file (1.3.0) and the MCP server with personal access tokens (1.4.0) were built while the
M6 deploy was still open. That was a deliberate call by the project owner, not a drift.
It puts an LLM-facing feature ahead of v1 shipping, which the rule above says not to do.
It contains no model inside Meadow: the server exposes glades to assistants people
already use, and summarising or generating inside the app is still v2. OAuth for the
web connectors (plan step 2.6) was **built in 1.9.0**; see "Connecting by signing in"
below.

**Connecting by signing in (1.9.0).** Meadow is its own OAuth authorization server for
`/mcp`, in `app/services/connect.py`. The decision that shaped it: what OAuth issues is an
ordinary fine-grained `api_tokens` row, so nothing downstream of the sign-in changed.
`resolve_access`, the grant guard at the socket, revocation and **Change permissions** all
apply unmodified, and there is no second permission model to drift.
- Registration (RFC 7591) is open and grants nothing; consent is per connection.
- Pending requests (10 minutes) and codes (60 seconds) live in Redis and are taken with
  `GETDEL`, so each is single use. The chosen glades travel inside the code, so a code
  nobody redeems leaves no token behind.
- The access token's secret lasts an hour (`api_tokens.access_expires_at`); the refresh
  token rotates it in place on the same row, so a month of refreshes is one token on the
  profile page, not seven hundred against the 25-token cap. A spent refresh token
  presented again revokes the row.
- Approving takes `CurrentUser`, which refuses access tokens, so a token cannot consent
  on its own behalf.
- **Client ID metadata documents (1.11.0).** A client may use an https URL as its id;
  Meadow fetches the document there (`app/services/client_metadata.py`) and the consent
  screen shows the domain as verified, which a registered client's self-chosen name
  cannot be. The fetch is the SSRF surface, so the address check lives in the network
  backend at connect time, on the IP DNS returned, not on the name beforehand (DNS
  rebinding). https only, no redirects, 5 s, 5 KB, public clients only, cached 15 minutes.
  A URL client is always resolved from its document; the `oauth_clients` row written when
  a token is issued is a label for the profile page and never decides where codes go.
- **Loopback redirects take any port (1.24.7).** Redirects were matched exactly, which
  held for every web assistant and refused every command-line one: Claude Code publishes
  `http://localhost/callback` with no port and listens on whichever port is free, so its
  sign-in failed with "redirect_uri is not registered". RFC 8252 7.3 says the port of a
  loopback redirect is the client's to pick at request time, so
  `connect_urls.redirect_allowed` lets it differ and nothing else: scheme, host, path and
  query still match exactly, `127.0.0.1` does not stand in for `localhost`, and https
  redirects stay exact. The exchange still has to name the address the request did,
  port included.

*(`freedraw` was on this list and was pulled forward into M6. See the note there.)*

---

## 10. Conventions

**Python:** ruff (line 100), mypy strict on `app/`, async everywhere, no sync DB
calls in request path. Pydantic schemas separate from SQLAlchemy models.

**TypeScript:** strict, no `any`, no default exports except route components,
`type` over `interface` for object shapes.

**Document mutations:** every write to the Y.Doc goes through a function in
`@meadow/document-core`, wrapped in `Y.transact` with a consistent origin. Never
mutate a Y.Map from a component.

**React + Yjs:** components subscribe via `useSyncExternalStore` to a Y.Map
observer. Never copy document state into `useState` — it will desync.

**Commits:** conventional commits. Small, working increments.

**Tests to write first:** ws handshake auth (all rejection paths), permission
resolution, refresh token rotation + reuse detection, CRDT convergence under
simulated concurrent edits.

---

## 11. Measure these (for the README and interviews)

- Concurrent editors sustained per board
- Cursor propagation p50 / p95 latency
- Canvas frame time at 1k / 5k / 20k objects
- Time to first render on a 5k-object board
- Update log size before vs after compaction

Numbers are what separate "I built a collaborative app" from a conversation.

### Measured so far, and what is still unverified

Report these honestly. A number taken under software rasterisation is not the number
the target is about.

| | Status |
|---|---|
| Draw calls at 5,000 objects | **1**, measured. See M2 above. |
| CPU frame cost at 5,000 objects | **3.5ms median**, measured by `pnpm bench:canvas`. |
| Overlay drift, zoom 0.33 to 2.5, dpr 1 and 2 | **within 1 CSS pixel**, measured against screenshots by `pnpm smoke:overlay`. |
| Arrow pass, per arrow | **10.9 µs**, measured by `pnpm bench:arrows`. 2.2 ms at 200 arrows. |
| 60fps at 5,000 objects | **not verified.** Every run so far rasterised in software (SwiftShader), where `app.render()` returns before rasterisation finishes, so it measures CPU work only. Needs `/canvas-dev.html?n=5000&stress` on real hardware. |
| 20,000 objects | **never measured.** The dev machine OOM-kills the run at that size, so the benchmark takes one object count per invocation. |
| Concurrent editors sustained per board | **50** at the configured cap (the 51st refused with 4429). With the cap raised: **400 writing editors with zero updates lost**, but only **~100-130 stay current** - fan-out is E(E-1)r frames/s, so past that the room is correct and behind. Measured by `services/api/loadtest`. |
| Fan-out throughput, one room | **~15,000-17,000 frames/s achieved.** A 400-editor room *offers* 158,000/s and gets a tenth of it; offered load is demand, not throughput. |
| Cursor propagation p50 / p95 | **1.9 / 2.5 ms** at 5 peers, **6.3 / 8.1 ms** at 50, 100% delivery. `--suite cursors`. |
| Compaction | **3,300-15,700 updates/s**, N rows -> 1 snapshot, idempotent. Bytes shrink only 1.15x-1.32x: Yjs keeps tombstones, so the win is row count and read amplification, not disk. |
| Concurrent websockets, one process | **15,000**, zero failures, ~89 KB server RSS each. The sweep hit its own limit, not the server's. |

Taken on a 4-core / 4.9 GB WSL2 machine with the load generator sharing those cores, so
these are floors rather than ceilings. `docs/DECISIONS.md` carries the scaling law and
what a larger machine would and would not change.

---

## 12. Concurrency and extreme conditions

In scope for v1, and owned by M5 rather than left to "later". Everything below is a
class of bug that unit tests cannot reach, because each one needs either two peers, a
hostile input, or a resource limit to reproduce. They are listed as scenarios with an
expected outcome so each can become a test rather than a worry.

The rule for this whole section: **a failure must be one of correct, degraded, or
refused. Never silently wrong.** A dropped update, a resurrected object, or a board
that renders differently for two people who are looking at the same thing is worse
than an error, because nobody finds out.

### Convergence under concurrency

The property to assert is that every peer ends at byte-identical state once traffic
stops, regardless of ordering. Drive real `yjs` clients, as the M0 gate does.

- N peers editing **distinct** objects. Trivial, and the control case.
- N peers editing the **same field** of the same object. Last-writer-wins per field is
  correct; losing an unrelated field on the same object is not.
- Concurrent **reparent** of one object into two different frames. The flat map makes
  this a single `parentId` write, so one wins cleanly. This is the case a nested tree
  would corrupt, and the reason §4 is locked.
- Concurrent **delete plus edit**: A deletes an object while B drags it. Yjs resolves
  to deleted. B's drag must not resurrect a tombstoned object.
- Concurrent **z-order** changes. `order` is a `Y.Array` rewritten wholesale by
  `applyOrder`, so two simultaneous restacks can interleave into duplicate or missing
  ids. `reconcileOrder` repairs it; the test is that it converges and that no object
  ends up absent from `order`, which would make it invisible and unclickable while
  still occupying the map.
- **Undo across peers.** Local undo can resurrect an object a remote user deleted. This
  is inherent to `Y.UndoManager`. Assert the documented
  behaviour so a future change to undo scoping cannot alter it unnoticed.
- **Offline divergence.** Two peers both go offline, both edit, both return. Neither
  set of edits may be lost.

### Adversarial and malformed input

The websocket handshake is the security boundary (§7), so the tests that matter are
the ones where the client is not cooperating.

- A **viewer** sending updates over a valid socket. Dropped server-side, with the
  client-side refusal in `mutations.ts` as the second line rather than the only one.
- A tampered client that skips the client-side check entirely. The server drop must
  hold on its own.
- A **role downgrade mid-session**: editor demoted to viewer while connected. The open
  room must stop accepting that peer's writes without waiting for a reconnect.
- **Garbage on the wire**: truncated frames, random bytes, a valid update for a
  different document. Reject and close; never crash the room or the process.
- **Update flooding** from one peer. Rate-limit or disconnect. One client must not be
  able to starve the others or fill the disk.
- **Oversized payloads**: a single object with a megabyte of props, or a paste of
  50,000 objects in one transaction.

### Resource limits and failure injection

- **Room capacity**: connections past `max_clients_per_room` are refused with 4429, and
  the refusal does not disturb the peers already in the room.
- **Compaction racing live edits.** The §3 transaction is the load-bearing part: an
  update committing *while* compaction runs must survive. Sequences are
  non-transactional, so this is the scenario that motivated deleting exactly the folded
  ids rather than filtering on a watermark. Test it with a concurrent writer, not by
  inspection.
- **Two compaction workers on one board.** The advisory lock serialises them. Assert
  the second is a no-op rather than a double-fold.
- **Postgres or Redis dropping mid-session.** Degrade to in-memory relay if that is the
  chosen behaviour, or refuse new joins. Decide which, then test it.
- **Server killed mid-write.** No partially-applied update may survive; this is what
  the M0 gate's cold-restart phase already checks, extended to a kill during traffic.
- **Clock skew** between the API and the token issuer, which decides whether a valid
  ws-token is rejected as expired.

### Scale and endurance

- Frame time at 1k / 5k / 20k objects, on real hardware. The headless harness measures
  CPU-side cost only and cannot answer this; see `scripts/canvas-perf.mjs`.
- Time to first render on a 5k-object board, cold, including document load.
- A **soak test**: one board edited continuously for hours. Watch for growth in the
  update log, the room's memory, and the awareness map, which leaks if disconnected
  peers are never reaped.
- Many rooms at once, to find the per-room memory cost that sets the VPS ceiling.

---

## 13. Explicitly out of scope for v1

Voice/video · mobile native apps · real-time cursors in text (only object-level
awareness) · version history UI · multi-region · SSO/SAML · offline conflict UI
(CRDT handles it silently) · WAL archiving / PITR