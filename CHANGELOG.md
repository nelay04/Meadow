# Changelog

Meadow was developed in milestones, M0 through M6, each dated by the commit that
completed it. Deploying it shipped v1 as `1.0.0`, and every release from there is a
semantic version, headed `## [x.y.z] - [dd-mmm-yyyy]` with the date in Indian Standard
Time.

`docs/core/ARCHITECTURE.md` section 9 is the design record and holds the reasoning.
This is the delivery record: what each phase actually produced, and what was thrown
away getting there.

---

## [1.33.2] - [30-Dec-2026]

### Fixed
- **Joining a line onto a list no longer deletes the list.** On a lea, Backspace at the
  start of a line under a list wiped the whole list, and undo could not bring it back. The
  line now joins the last item.
- **A numbered list keeps counting when its middle changes.** Backspace on an emptied
  middle item takes the item out and the ones below move up by one. A list split by a gap
  carries on below it instead of starting again at 1, and is one list again when the gap
  closes. A number somebody chose is left alone.
- **A joined or copied list keeps the number it starts from.** One that started at 4 went
  back to 1.

## [1.33.1] - [30-Dec-2026]

### Fixed
- **An empty lea opens with the caret on its first line again.** The caret was asked for
  once, often before the canvas had started, and the refusal was taken as done. It now
  waits for the canvas, and for the server's copy of the page, so on a slow connection it
  cannot open a line over writing that is still arriving.

## [1.33.0] - [30-Dec-2026]

### Added
- **A share link pasted into a chat has a preview of its own.** It is titled
  "Shared with you on Meadow" instead of advertising the site. The card is the
  same for every link and gives away nothing about the glade, not even its title.

### Known limitations
- **Only public links get it.** A restricted glade's link looks the same as the home page
  to a chat app, so it still previews as the home page.

## [1.32.1] - [28-Dec-2026]

### Fixed
- **An unlocked glade opens once and keeps its zoom.** After a password, or after being
  let in, a glade could open about five times over sixteen seconds, going back to its
  first zoom each time. The page being reloaded sometimes renewed the session on its way
  out, which left the new page with a cookie that was already spent. It now waits a
  second before asking, and a page that is going away never gets that far. An ordinary
  reload could hit the same fault.
- **A session check no longer rebuilds an open glade.** Fetching the same account again
  closed the glade and opened it from the start. A changed name or picture now reaches
  the room on the connection that is already open.
- **Clicking the word "Password" no longer presses the button beside it.** On a locked
  glade that sent its owner a code.
- **Leaving a glade while it is still connecting no longer leaves a connection behind**
  that retried without end.
- **Assistant activity says what an assistant did.** Each edit was filed under the glade's
  id instead of the tool that made it, so the list showed a bare id. New edits read as
  "Tidied the layout" or "Drew a diagram"; entries already saved keep the old label.
- **Importing a glade and moving a lea page through an assistant are now in that list**,
  and so is a page move that was refused. Neither was logged before.

## [1.32.0] - [28-Dec-2026]

### Changed
- **Meadow is now open source, under AGPL-3.0-or-later.** Anyone may use, modify, share
  and host it, including commercially. Distributed copies carry the source under the same
  licence, and anyone running a modified version over a network offers its users that
  version's source.

### Reversed
- **PolyForm Internal Use 1.0.0 is no longer the licence.** It allowed internal business
  use only and did not allow distribution.

## [1.31.4] - [27-Dec-2026]

### Fixed
- **An edit made just before leaving a glade is always saved.** Closing a glade's room
  cancelled the queue that carries edits to the database, so one still in the queue when
  the last person left was lost. The room now closes only once its edits are saved, or
  after ten seconds if the database has stopped answering.
- **A glade reopened straight away shows the last edit.** Reopening did not wait for a save
  still under way, so the glade could open without it until the next load.
- **One failed save no longer stops live editing for everybody.** A save that failed after
  its glade had closed took the whole realtime server down with it, and no glade could
  connect until the API was restarted. It is now logged against that glade and goes no
  further.

### Tests
- Each of the three has a test in `test_persistence.py` that failed before the fix.
- **CI can run its browser and stack jobs again.** The browser suites looked for the dev
  server on `127.0.0.1` while it could be listening on `::1` alone, and the backup
  container could not write to a directory docker had made as root.
- `pnpm check:stack` looks for the app at `/app`, where it has been since the landing page
  took `/`, and expects a 404 for an unknown address.

### Reversed
- Nothing.

## [1.31.3] - [27-Dec-2026]

### Changed
- **The login page and the glade list load about a third of the script they did.** The
  first download went from 492 KB to 175 KB compressed. The glade view, with the renderer
  and the text editor, is now a file of its own: fetched in the background once somebody is
  signed in, and straight away when the address is a glade's.

### Fixed
- **A tab left open across a deploy can open a glade again.** The renderer already loaded
  parts of itself on demand, and a deploy removes the old files, so such a tab opened a
  glade with nothing in it until somebody thought to reload. It now reloads itself, once,
  and lands on the same glade. If the files still cannot be had it says so and offers to
  try again, rather than reloading for ever.
- **Meadow works offline again as an installed app.** The service worker's list of files to
  keep named six that the build never writes, and one missing file cancels the whole
  install without a word. No browser had installed it since the static pages were split
  into several on 12-Sep-2026.

### Tests
- `pnpm e2e:loading` builds the app twice and swaps one build for the other under an open
  tab. It also covers a file that never arrives, opening a glade with no network, and how
  much the first screen downloads. It runs in CI.

### Reversed
- Nothing.

## [1.31.2] - [26-Dec-2026]

### Security
- **Links that are credentials no longer reach the logs.** Share, invitation, activation
  and password reset links carry their secret in the address, and so does the websocket's
  token. The addresses were written whole in the web container's access log, in its error
  log (once per websocket handshake, as a warning about a duplicate header) and in the API
  server's own log, so anyone who could read a log could use a link that was still valid.
  Secret path segments are now logged as `[redacted]` and query strings are dropped, in
  both servers. nginx cannot redact its error log, so for requests it now writes only
  `crit` and above; an API that is down still shows in the access log as a 502 or 504.
  `pnpm check:stack` sends a marked secret down each of these paths and reads the logs back.
- **On an existing deployment there are two things to do by hand.** The nginx that
  terminates TLS on the host keeps logs of its own: add the two lines now in
  `docs/DEPLOY.md`. And logs written before this release still hold old links.

### Changed
- **The glade list, the trash and search ask for roles once, not once per glade.** 40
  glades took 43 queries and about 49 ms, and now take 4 and about 9 ms; 200 took 239 ms
  and now take 15. `resolve_roles` in `permissions.py` answers for many boards using the
  same rule as `resolve_role`, and tests hold the two to the same answers. Who can see what
  has not changed, nothing is cached, and opening a glade still resolves its role by itself.
- **The commit hook's permission rule names two functions instead of one.** It allows
  `resolve_role` and `resolve_roles`, once each and only in `permissions.py`. A third, or a
  copy of either anywhere else, still fails the commit.

### Reversed
- Nothing.

## [1.31.1] - [26-Dec-2026]

### Changed
- **FastAPI 0.168.5, from 0.168.3, for its faster routing.** No application code changed.
  Measured on this API with 16 connections against one worker: `/healthz` went from
  about 3,400 to 8,100 requests a second, `/api/v1/config` from 4,700 to 7,100, and a
  404 from 2,700 to 6,900. The first request after a start spends about 1 ms in the
  framework instead of 9 ms. Endpoints that read the database (the board list, a board,
  its members, search, ws-token) showed no reliable change, because routing was never
  more than a fraction of a millisecond of the 5 to 55 ms they take.

### Reversed
- Nothing.

## [1.31.0] - [20-Dec-2026]

### Changed
- **A signed-in visitor who opens the site's root goes straight to the app.** Typing the
  bare address used to show the landing page to everyone, so somebody with an account
  had to find the way into `/app` every time. The landing page is static HTML and the
  refresh cookie is httpOnly, so the app now keeps a `meadow.signedIn` note in
  localStorage while this browser holds a session, written when a session is confirmed
  and cleared on logout, on termination, and when the server says there is no session.
  The script at the top of `index.html` reads it and replaces the location with `/app`.
  It does not redirect a visitor who followed a link to `/` from another page of this
  site, so the Home link on `/features/` and the rest still shows the landing page.
  Crawlers have no localStorage and see the page as before.

### Reversed
- Nothing.

## [1.30.4] - [19-Dec-2026]

### Security
- **Node.js 26.15.1, pinned exactly, in both images and in CI.** The web build and the MCP
  server ran on the floating `node:22` tag, which was only as current as the last pull.
  26.15.1 carries the 9 December release's seventeen fixes, among them a TLS 1.2
  renegotiation that let a socket report an untrusted certificate as authorized, and
  the 17 December fix for CVE-2026-143945, a memory corruption in `JSON.parse()` that a
  remote client sending JSON could use to crash the process or run code. The MCP server
  parses JSON from every request, so this one reached it directly. Root `package.json`
  now declares `engines.node >=26.15.1`, matching what the images run.
- **Every npm advisory cleared: `pnpm audit` went from 57 findings (3 critical, 23
  high) to none.** The ones that reached running code: the MCP SDK (1.30.0 to 1.32.3)
  and the server stack under it (`proxy-addr` trusting a spoofed IPv4-mapped forwarded
  address, `body-parser` and `ws` denial of service, `hono` path handling), and on
  the canvas `prosemirror-view` (an XSS in paste handling) and `@tiptap/core` (a
  ReDoS and a prototype key in `mergeAttributes`). The rest were in the dev and build
  toolchain: `vite` 6.4.6 (a dev server exposed on the network allowed code execution),
  `vitest`, `cross-spawn`, `postcss`'s `nanoid` and `source-map-js`.
- **zod 3 to zod 4.6.7.** Zod before 4.6.6 builds one issue object for every failing
  element of an array and never stops, so one oversized array in an MCP tool call or
  an imported glade could run the process out of memory. There is no fixed 3.x.
  The migration was the explicit key schema `z.record` now takes; no validation result
  changed, and the unit and end-to-end suites pass unmodified.
- **PyJWT 2.13.0 to 2.15.1**, which signs and checks every session and access token,
  with fifteen advisories against the old version, and the floor in `pyproject.toml`
  raised to match so a re-lock cannot fall back. `certifi` and `dnspython` (email
  validation) updated for theirs; `pip-audit` over `uv.lock` reports nothing.

### Changed
- **Base images pinned to patch versions**: `nginx:1.30.9-alpine` (the 1.27 line it was
  on is no longer maintained), `python:3.13.18-slim-bookworm`, `postgres:16.16-alpine`
  and `redis:7.4.12-alpine`, in compose, the Dockerfiles and the CI service containers
  alike. A patch tag is still rebuilt by its publisher for OS fixes; what it stops is a
  stale cached `16-alpine` on the server quietly differing from CI.
- **pnpm 11.29.1.** Node 25 stopped bundling corepack, so the images install it from npm
  at a pinned version and it then runs the pnpm that `packageManager` names. The
  pre-commit hook and `docs/DEVELOPMENT.md` say the same for a fresh machine.
- **`glade.schema.json` is generated by zod's own `z.toJSONSchema`** in place of the
  `zod-to-json-schema` package, which does not understand zod 4. The recursive types
  are named definitions now (`GladeRichNode`, `GladeMetaValue`, `GladeJson`) instead of
  JSON pointers into the middle of the file, and `gladeJson` is exported for it. Objects
  stay closed to unknown keys as before. Checked by validating an export of every object
  type, a minimal file and nine broken ones against the old and new schema: every
  verdict is the same.

- **Weekly automated dependency update pull requests** (`.github/dependabot.yml`) for the
  pnpm workspace, the API's `uv.lock`, the Dockerfiles, both compose files and the CI
  actions, every Monday morning IST. Security fixes and minor or patch updates arrive
  grouped, one pull request per ecosystem. Base images never get a major from it:
  postgres cannot open another major's data directory without a dump and restore, so
  that stays a decision someone makes. CI is still manual, so each pull request is run
  by hand before it merges.

### Reversed
- The floating `node:22`, `nginx:1.27`, `postgres:16` and `redis:7` tags. They looked
  like they kept the stack current; in practice each server ran whatever it had pulled
  last, and nothing recorded which.

---

## [1.30.3] - [08-Nov-2026]

### Changed
- **The pre-commit hook runs its checks concurrently.** The repo rules, tsc, vitest,
  ruff and mypy are independent, so they all start at once and report in a fixed order
  when the last one finishes, with one wanderer and a count of what is done while they
  run. Skipped checks report in their place among them rather than ahead of everything.
  On a commit touching both the web app and the API it went from 28 s to 25 s on a
  6-core WSL machine. The floor is tsc at about 15 s alone; it stretches when vitest's
  workers compete with it for the same cores and memory.
- **Its badges are bold coloured text, `[PASS]`, `[FAIL]` and `[SKIP]`,** in place of
  filled blocks, which read heavily on a dark terminal. Both closing lines now give the
  total time.

### Reversed
- One check at a time, each with its own wanderer. It made the order easy to follow and
  cost the sum of every check's time.

---

## [1.30.2] - [08-Nov-2026]

### Fixed
- **Gemini shows as Gemini, verified, on the consent page.** Gemini's custom connector
  now registers more than one redirect address, so the registration as a whole named
  no single assistant and the page said "Google wants to use Meadow as you" with the
  unverified warning, even though the answer went to `oauth-redirect.googleusercontent.com`.
  A code only ever reaches the redirect address of its own request, so the client is
  now judged by that: `for_redirect` names a request answered on a known assistant's
  host as that assistant and verifies it by that host, and the token it mints is
  labelled the same way on the profile page. A request from the same client answered
  anywhere else is still unverified, and a client verified by its metadata document is
  left as it was.

### Changed
- **The Gemini steps on the connect page follow Gemini's new settings.** Connectors are
  under Skills and connectors now, added with + Custom, Next and Authorize. The old
  Spark and Custom apps route is gone.

### Reversed
- The 1.17.1 rule that a registration mixing Gemini's redirect host with any other address
  keeps its own name, judged once for the whole registration. It still holds for the
  stored name; what the consent page and the token show is now decided per request.

---

## [1.30.1] - [08-Nov-2026]

### Fixed
- **Writing on a glade or lea now counts as editing it.** The board list's "Edited N
  ago", the Recent view and the modified sort all read `boards.updated_at`, and that
  column only moved through the ORM's `onupdate`, which fires when the boards row itself
  changes: a rename, a lock, a settings change. A document edit never touches that row.
  It goes over the websocket into `board_updates`, so a lea written in that same evening
  still read "Edited 58 days ago" and never showed under Recent.

  `PostgresYStore.write` now moves the column in the same transaction as the update it
  appends. It does so at most once a minute: every keystroke is a store write, and the
  list shows minutes at its finest. Opening a board without writing leaves it alone.
  Edits made through the MCP server go through the same socket, so they count too.

### Reversed
- Nothing.

---

## [1.30.0] - [04-Nov-2026]

### Added
- **Export a glade as an image.** "Export as an image…" in a glade's menu saves what is
  on screen, or the selection, as SVG or PNG. Never the whole board: a glade is
  unbounded, and the camera is already how somebody says which part they mean. The
  dialog shows the file itself as its preview, and the background can be left out for
  dropping the picture onto another page. A lea does not offer it, because its writing
  sits on ruled paper the export does not draw.

  SVG is the default and the point of the feature. It is vector all the way through, so
  it stays sharp at any zoom however big the diagram is, which no pixel capture can
  promise. Shapes, arrows and ink are written from the renderers' own geometry: the
  outline each SDF branch evaluates, with the stroke centred on the edge and laid over
  the fill as the shader lays it; `arrowGeometry`, now the function the arrow pass
  itself draws with; and the ink pass's outlines through `placeInkOutline`. Layers stack
  as the canvas stacks them, shapes then arrows then ink, with text over all of it.

  Text is real `<text>`, not outlines. A second `TextLayer`, hidden inside the engine's
  element so it inherits the same cascade, lays out exactly the exported objects at
  scale 1, and each line is read back off it with its measured position and width, so
  the file breaks lines where the canvas breaks them. Headings, lists and their markers,
  quotes, code and every inline mark come across. The faces the text uses are embedded,
  chosen by family and by `unicode-range`, so an English glade carries two small Comic
  Neue files and a Bengali label brings the Bengali face and nothing else.

  PNG is made from that SVG at 2x up to 64x, rendered at that resolution rather than
  scaled up. Up to sixteen thousand pixels a side the browser encodes it; past that it
  is drawn in tiles and its rows streamed through `CompressionStream` into a PNG
  written in script, in bands capped at 64 MB, so the full picture never sits in memory.
  The ceiling is half a billion pixels and 65,535 a side, and the dialog says when it
  applied and that SVG is the way past it. Before drawing, the image is drawn small
  until it stops changing: a browser resolves `decode()` on an SVG image before the
  image's own `@font-face` rules load, and the first PNG came out with its headings and
  bold and none of its regular text.

  The dialog gives the size of the file before it is made: exact for SVG, and for PNG
  an estimate from two sample encodes through the same encoder, fitted to a model where
  flat colour grows with the area and edges grow with the density.

  Measured in Chromium against the canvas harness: 2,302 objects exported to a 440 KB
  SVG in 0.74 s. A full-screen view at 16x was 19,200 by 10,480 pixels, 2.3 MB, in 5.2 s,
  and at 32x it reached the ceiling at 30,265 by 16,520, 4.8 MB, in 11.8 s.

### Known limitations
- The embedded faces are `@font-face` rules, which browsers honour and some design
  tools ignore. There the text falls back to a local face; `textLength` holds each line
  to its measured width, so it stays inside its shape rather than running out of it.
- The PNG size estimate errs high, by 1.2 to 1.4 times in the runs above, since the
  samples carry more edge for their area than the full file does.
- A PNG near the ceiling is a valid file that some image viewers refuse to open.
- The `smoke:canvas` check that the PNG waited for its fonts passed even with the wait
  removed, because the fonts won the race in that run. It guards the case without
  proving the fix.

---

## [1.29.1] - [17-Oct-2026]

### Reversed
- **The app's light ground is back on `#f4f1ec`.** 1.28.1 moved it to the warm `#f5e7d3`
  the icon plate is drawn on, so the standalone splash and the app would share one
  colour. Across the whole app that ground reads as an off, yellowed tone rather than a
  page, and the cards on it looked cooler than the room around them, which 1.28.1 had
  already flagged as the thing to check on a real screen. Restored: `--bg` and
  `--lea-desk` in `styles.css`, the light `theme-color` meta on the app shell, and
  `background_color` and `theme_color` in `site.webmanifest`. The app and the marketing
  pages are on the same ground again.

  `--muted` goes back to `#6a6b73`. It was darkened only to clear 4.5:1 on the warm
  ground, and on `#f4f1ec` the original value clears it as it did before.

  The icon plate stays `#f5e7d3`, so on the PWA splash it can read as a square again.
  The service worker fix from 1.28.1 is kept: hashing the bytes of the manifest and the
  icons is what lets this colour change reach an installed app at all.

---

## [1.29.0] - [14-Oct-2026]

### Added
- **Pinning glades and leas to the top of your list.** Every card on the board list has
  a pin beside rename and delete. A pinned card moves to the front of whatever page it
  is on, under a small "Pinned" heading, with the rest below it under "Other glades",
  "Other leas" or "Everything else". The headings only appear when the list has
  something on both sides of the line. A list that is all pins, or has none, is just a
  list. Inside each half the chosen sort still applies, and search and the owner filter
  narrow the pinned run too, because pinning is a tie-break in the sort rather than a
  second list.

  A pinned card keeps its pin showing, filled and in the accent, so the list says which
  ones are pinned without anybody having to hover. The toggle is optimistic: the card
  moves on the click, and a failed request puts it back and says so.

- **`board_pins`, and `PUT`/`DELETE /boards/{id}/pin`.** One row per person per pinned
  board, keyed on `(user_id, board_id)` with both keys cascading, and `pinned` on every
  `BoardOut`. The pins are kept on the server rather than in the browser, so they follow
  the person to every device they sign in on. Any role may pin, because a pin is the
  pinner's alone and changes nothing anybody else sees. Both routes are idempotent, so a
  double click or a second tab is the state already wanted rather than an error, and
  both refuse with the same 403 as any other route on a board the caller cannot open or
  one in the trash, so a pin is no way to learn that a board id exists.

  A pin is never read as access. The list still asks `resolve_role` for every board and
  only then looks the id up in the caller's pins, so a pin left behind on a board
  somebody was removed from matches nothing. It survives the trash, so restoring a board
  puts it back where it sat. It is not an edit either: it lives off the board row, so
  "Last modified" does not move when you tidy your list.

### Reversed
- **The pin was first the leftmost of the card's actions.** Rename and delete are
  invisible until hover but still take their space, so on a pinned card the one button
  left showing floated two widths in from the corner. It is the last of the row now, and
  sits in the corner whether or not the others are showing.

---

## [1.28.1] - [05-Oct-2026]

### Changed
- **The app's light ground is now the warm `#f5e7d3` the icon is drawn on.** The icons
  carry a rounded `#f5e7d3` plate baked into the art while the PWA around them was
  `#f4f1ec`, and on the standalone splash, where the manifest background paints the whole
  screen and the icon sits in the middle of it, the two tones met and the plate read as a
  square. Matching the ground to the plate retires the square and puts the launcher art,
  the splash and the app on one colour. Moved: `background_color` and `theme_color` in
  `site.webmanifest`, the light `theme-color` meta on the app shell, and `--bg` in
  `styles.css`.

  `--lea-desk` moves with it. Its light value is the app's own `--bg` by design rather
  than a colour of its own, as the comment above it says, and leaving it behind would
  have made the lea the one screen still on the old tone. The icon art itself is
  untouched, and dark is unchanged at `#0f1318`.

  The marketing pages are deliberately not part of this and keep `#f4f1ec`: `site.css`,
  the meta in `site/head.html` and the `TINT` map in `site/footer.html`. The landing
  pages and the app now sit on different grounds, which is the one thing to undo if that
  reads as a seam rather than a change of room.

  The warm ground is darker than the one the ink was drawn against, so `--muted` went
  with it: at `#6a6b73` it came to 4.35:1 on the new `--bg`, under the 4.5 it needs as the
  body text it is in 86 places, and it is now `#66676e` for 4.63:1. Four levels, same hue,
  and the dark value is untouched. `--fg` keeps 14:1. `--faint` is unchanged: it was
  already under the text threshold on the old ground at 2.68:1, it is placeholder and
  disabled ink rather than copy, and moving it is a separate decision from this one.

  `--surface` and `--surface-2` are also unchanged, so the cards now read cooler against
  the page than they did. Nothing is illegible, but the card-on-page relationship is the
  thing to look at on a real screen before this ships.

### Fixed
- **A change to a precached file could never reach an app that was already installed.**
  The service worker serves the shell's assets cache-first out of a cache it drops only
  when `VERSION` changes, and `VERSION` hashed the template and the precache *names*. The
  bundles rename themselves whenever their contents do, but `/site.webmanifest` and the
  three precached icons carry no content hash, so editing one left the version unmoved and
  the old cache went on answering with the old copy for ever. This change is exactly that
  case: without the fix the new splash colour would have reached new installs only. The
  version now also hashes the bytes of those four files. A deploy that changes none of
  them still leaves the worker byte-identical and the browser still does not reinstall it,
  which was the point of the original design.

---

## [1.28.0] - [05-Oct-2026]

### Added
- **An operation id on every write an assistant makes, and an audit trail of what it
  did.** Tier 3 of the October review, and the last feature in that plan. One id is
  minted per tool call in the MCP server's `edit` closure, the same chokepoint that
  holds the `preview` guarantee, and it does two jobs: it tags the Y.Doc transaction
  that write produces, and it is what the row recording the call is filed under. A
  transaction in the document and a line in the API's log can therefore be matched up
  afterwards, which was the whole point of the item.

  `mcp_events` is a new table, read newest-first per glade. Each row holds the operation
  id, the glade, the actor, the token the call came through, the tool, what the batch
  asked to touch against what the write actually took, how long it ran, and what became
  of it. Metadata about an edit and never the edit: what changed stays in the CRDT log,
  as ARCHITECTURE 3 requires, and nothing is reconstructed from this table.

  The gap between `requested` and `accepted` is deliberate. They differ when a plan names
  objects that are no longer there, which is the most useful thing a row can say about a
  model working from a stale reading of a glade.

  A refused write is recorded as `refused` with the reason, and a write that began and
  did not finish as `failed`. Those are the rows worth having: a trail of successes only
  would be a trail that goes quiet exactly when something is wrong.

- **`McpOrigin` in `@meadow/document-core`.** An origin class rather than a string,
  because `Y.UndoManager` matches a non-primitive origin by its constructor, which is
  what lets an origin carry a per-operation id and still be recognised by the undo
  filter. It is tracked by constructor in `createDocSession`, so an assistant's writes
  stay on that peer's undo stack exactly as before. `applyEdits` takes it as an optional
  third argument and defaults to `LOCAL_ORIGIN`, so every existing caller writes
  unchanged. Nothing in the browser passes one: a person's own edits are not what this
  trail is for.

- **Assistant activity, a panel on the glade.** The trail with somewhere to read it, from
  the glade's More menu. One row per operation, newest first, each the tool as a sentence
  a person would say rather than its name, with how long it took and when. A refusal
  carries its reason and is marked, because those are the rows worth reading. The pair of
  counts is shown only where they disagree: "3 of 4 asked for" is worth a line, and "3 of
  3" on every row would bury it.

  Read-only on purpose. This is the one place a person sees what a machine did on their
  behalf, and a panel that could also undo things would be a different feature with its
  own question about who may press it. Everyone who can open the glade can read it, not
  the owner alone: an editor who shares a glade with an assistant has the same reason to
  know what it did.

  It is not in the global search, for the same reason Share and the glade password are
  not: it is a dialog on an open glade and not a place you go to.

### Changed
- **The public pages say that an assistant's changes are recorded, and where to read
  them.** A card on `features/`, one FAQ entry with its JSON-LD kept word for word, and a
  clause in `llms.txt`. The first version of that FAQ answer ended "there is no screen for
  this yet", which is a bad thing to publish: it advertises a gap. That sentence is what
  prompted the panel above, and the answer now points at it instead.

### Security
- **Only a caller who could have made an edit may record having made it.** The route
  takes access tokens only, refuses a browser session, requires the editor role, and
  requires a fine-grained token's grant to carry `edit`. The actor on the row is the
  server's own answer, taken from the credential presenting the event; nothing in the
  request body names an actor, so a token cannot write a row in somebody else's name.
  The trail is readable from a browser session with access to the glade and not by a
  token, so it stays something a person reads rather than something a machine can
  inspect and work around. The tests were written before the route, as the working
  agreement requires for anything auth-shaped.

### Reversed
- **The plan said the id would be "carried through the websocket". It cannot be.** A
  Yjs update is a binary diff and carries no origin; the origin is local metadata on the
  transaction that produced the update and is never encoded into it, so no amount of
  reading the socket would recover it. Carrying it there would mean inventing a protocol
  message type, with the read-only guard in `app/realtime/guard.py` taught to understand
  it, which is a change to the security boundary in exchange for information that an
  explicit event carries more honestly. The event is posted to the API instead, and it is
  also the only way the server learns the parts only the caller knows: which tool ran and
  how long it took. This is the third item in this review whose wording did not survive
  being built, and like the other two the wording was mine.

---

## [1.27.5] - [04-Oct-2026]

### Added
- **Every browser-driven suite now runs in CI, and a suite that is not wired in fails
  the commit.** Four suites had sat broken for about three weeks, which the review
  noticed as finding 22. The plan's remedy was to run the fast suites on a push, and
  checking that claim showed it to be wrong: `pnpm -r test` and `pytest` contain none of
  these scripts, so a push trigger would have caught none of the four. Two of them,
  `e2e:sessions` and `e2e:connect`, were in no workflow at all, so no trigger however
  frequent would ever have reached them.

  So the trigger was not the defect, coverage was. `e2e:sessions`, `e2e:lea`,
  `e2e:bengali`, `e2e:connect` and `smoke:grid` join the `e2e` job, which already had
  the Postgres, Redis, venv and Chromium those five need, so they cost setup nothing.
  Each was run locally first, because wiring in a suite without checking that it passes
  is how a red CI becomes a CI nobody reads.

  `readme-shots.mjs` had no `package.json` script at all, which is part of why it rotted
  unseen. It is now `pnpm readme:shots` and runs in the same job, with its images kept
  as a build artifact: a screenshot can come out green and still be wrong, and the only
  way to catch that is for somebody to look at it.

- **`scripts/check-staged.mjs` fails a commit that adds a suite without wiring it in.**
  The only part of this that stops the problem recurring. Every `e2e:`, `smoke:` and
  `readme:` script in `package.json` must be named in `ci.yml`, as either `pnpm <name>` or the
  file it runs, since the workflow legitimately uses both forms. `readme:shots` is held
  to the same rule, having rotted in exactly this way. Benchmarks are out of scope
  because they report numbers rather than a verdict.

### Changed
- Every suite step in the `e2e` job carries `if: !cancelled()`, so one red suite no
  longer hides the rest. A run that stops at the first failure costs the same twelve
  minutes as one that reports everything, and suites going stale unnoticed is the whole
  reason this job grew.

### Fixed
- **`pnpm readme:shots` draws the whole set again.** It had been getting `sign-in.png`,
  `glade.png` and `lea.png` out and then timing out waiting for a sticky's editor. The
  cause was not the script going stale on its own: giving the sticky tool its six
  colours (`87955ad`, 30-Sep) gave it a flyout, and the rail opens a tool's flyout
  whenever that tool becomes the active one, by the keyboard exactly as by the button.
  The flyout is anchored beside the rail, over the left of the canvas, which is where
  the first note is placed, so the click that should have made a sticky dismissed the
  flyout instead and nothing was drawn. The committed images are dated 06-Sep, before
  that change, which is why they still look right.

  The app is not wrong here and was not touched. The script now puts the flyout away
  before placing anything, by pressing the rail button of the tool already in hand,
  which is the app's own way of dismissing a flyout without answering it, so the default
  colour these shots want is kept. `shape()` and `arrow()` got the same treatment: they
  drive from the keyboard too and begin their drags near the rail, and they survive
  today only because their start points happen to fall outside the flyout.

### Reversed
- **The plan's version of this item, which was mine and was wrong.** `docs/REVIEW-2026-10.md`
  said running the fast suites on push "would have caught all four dead scripts within a
  day". It would have caught zero. The item is rewritten to say so, and the trigger
  question - what, if anything, should run on a push - is still open and is now a
  separate decision rather than a fix dressed up as one.

---

## [1.27.4] - [04-Oct-2026]

### Added
- **`/readyz`, a health endpoint that actually checks its dependencies.** Writing the
  Redis section for 1.27.3 turned up that `/healthz` answers `{"status":"ok"}` without
  touching Postgres or Redis, and that it was the only health endpoint. Since Redis is a
  hard dependency rather than a nice-to-have, that meant every gate the deployment has -
  the container `HEALTHCHECK`, `compose up -d --wait`, the post-deploy curl against the
  public URL and any external uptime monitor - would call a Redis-less stack healthy
  while nobody could sign in or open a glade.

  `/healthz` is unchanged, and deliberately so. It is the liveness probe, and if it
  failed when a dependency did, a Redis blip would mark the API container unhealthy and
  `--wait` would hold up a deploy that was going to recover on its own. The new endpoint
  takes the other half of the job: it reads Postgres and pings Redis, each inside a two
  second budget so a hung dependency cannot hang the probe, and answers 503 when either
  is gone. A status code rather than a 200 carrying bad news, so `curl -f`, a load
  balancer and a person all agree without parsing the body.

  Unauthenticated, like `/healthz`, because the deploy and a monitor both call it before
  anybody is signed in. The body is therefore a boolean per dependency and nothing else:
  which dependency is down is operationally necessary and worth little to a stranger,
  while the exception behind it, with its host and driver detail, goes to the log.

### Changed
- The deploy workflow's final check asks `/readyz` instead of `/healthz`. That step
  exists to disagree with the containers when nginx cannot reach the API, so it may as
  well ask the one endpoint that can also disagree about Redis.
- `pnpm check:stack` asserts both, separately. `/healthz` reaching the API rather than
  the SPA fallback is still its own fact, and now so is every dependency being up.
- The nginx site template serves `/readyz` from the API. Without its own location it
  would fall through to the SPA and hand a monitor `index.html` with a 200, which is the
  trap the `/healthz` block already carries a comment about.
- `docs/DEPLOY.md` has a table of which endpoint answers which question, because asking
  the wrong one is how a broken stack passes a check.

### Reversed
- Nothing. `/healthz` keeps its contract, its callers and its deliberate blindness.

---

## [1.27.3] - [04-Oct-2026]

### Added
- **What happens when Redis is gone, written down in one place.** `docs/DECISIONS.md`
  mentioned Redis once, about compaction taking a Postgres advisory lock instead of a
  Redis one. Meanwhile eight places in the API had each decided for itself what an
  outage means, every one of them reasonable where it was written and none of them
  readable as a set. Collecting them was supposed to be an hour of tidying and turned
  up three things worth knowing.

  The first is that Meadow does not degrade without Redis, it stops. The single-use
  ws-token claim, the rate limiter, and the whole assistant OAuth flow all raise, so no
  glade opens, nobody signs in, and no assistant connects. Only search indexing and the
  session-list notification genuinely degrade.

  The second is that the one check which fails open is buying availability that does not
  exist. `session_events.is_revoked` answers `False` on a Redis failure, so a terminated
  session keeps working until its access token expires, and it is justified in place by
  not wanting an unreachable Redis to log everybody out. That argument describes a
  situation that cannot arise: by then the rate limiter is already refusing every sign-in
  and the handshake every glade, so the sessions it keeps alive cannot open anything. The
  behaviour is left as it stands, because changing a security default is not a
  documentation change and the refresh token is checked against Postgres regardless, but
  it is now a decision on the record rather than one inherited from a comment.

  The third is that `/healthz` cannot see any of it. It answers `ok` without touching
  Redis or the database, so the deploy's `--wait`, the post-deploy public check and the
  container healthcheck would all call a Redis-less stack healthy while the site is
  unusable.

### Changed
- One claim in `realtime/search_queue.py` is narrower than it reads, and the new section
  says so. "Search still works without it, a minute behind" is true of losing the nudge,
  since indexing also runs from a cron every minute. That cron runs inside arq, which is
  Redis-backed, so a real outage stops the fallback as well.

### Reversed
- Nothing. No behaviour changed; this is the account of behaviour that already existed.

---

## [1.27.2] - [04-Oct-2026]

### Added
- **The pre-commit hook holds ARCHITECTURE section 2 to the workspace that exists.**
  Documentation drift was the review's finding 5, and `06833ec` corrected it by hand:
  four frontend picks named as current that had never been installed. That was a
  one-time cleanup, and the same thing had already happened again in a smaller way,
  with `packages/document-core` shipping in 1.26.0 while section 2 still said three JS
  packages. Both were caught by a person noticing, which is not a mechanism.

  `scripts/check-staged.mjs` now compares the backticked `apps/*` and `packages/*`
  paths in section 2 against the package manifests in the index, in both directions,
  and checks the count sentence that spells the number out in words. A package on disk
  and absent from the section fails the commit; a package named there and gone from the
  workspace fails it too. It runs only when a commit touches a manifest,
  `pnpm-workspace.yaml` or the document itself, so an unrelated change is never asked
  about a package it did not look at, and it reads the index rather than the disk for
  the same reason every other rule in that file does.

### Changed
- Section 1 is deliberately not checked, and the reason is worth recording because the
  plan in `docs/REVIEW-2026-10.md` originally proposed it. That table's Choice column is
  prose, not package names, so matching "PixiJS 8", "TipTap 3 (ProseMirror)" or
  "PostgreSQL 16" to manifest keys needs an alias map that goes stale exactly as fast as
  the document it checks. Worse, the paragraphs around those tables name the dropped
  picks in sentences explaining that they were dropped, so a prose scan would fail on
  the text recording the reversal. A workspace directory is an exact string and needs no
  map, which is the whole reason the rule is about section 2.

  Scoping to section 2 is also what makes it work rather than merely appear to.
  `packages/document-core` is named nine times in section 4, so a document-wide scan
  called the 1.26.0 layout current while section 2 still said three. Section 2 is the
  layout, so section 2 is what must match, and a package named in a milestone section
  stays there as history.

### Reversed
- Nothing.

---

## [1.27.1] - [04-Oct-2026]

### Added
- **The `preview` guarantee has a test.** Every write tool in the MCP server takes
  `preview: true`, and the server's instructions promise every assistant that it shows
  what would change without changing the glade. Nothing held that promise, and its
  failure is the quiet kind: a model asks for the safe option, gets back a plan that
  reads exactly like a preview, and the glade has already been written to, with nobody
  told. `packages/mcp/test/preview.test.ts` now holds it from both directions a break
  could come from.

  The write path reduces to one seam. Each tool plans a batch and, on a preview, hands it
  to `previewCopy` instead of `applyEdits`, so the guarantee for all of them is one
  property of that function, asserted over every shape of batch the tools produce:
  `create_nodes`, `connect`, `update_objects`, `delete_objects`, `set_text`,
  `apply_diagram` and `tidy_layout`. Each case also asserts the planned batch was not
  empty, because byte-identity after doing nothing proves nothing, and that the copy did
  change, so the two halves cannot pass by both being inert.

  The second direction is the argument never arriving. A write tool that forgets to
  declare `preview` strips it as an unknown key and applies the write, which is the same
  silent failure by a route no test of the write path can see. So the tool list is read
  back off a server connected over an in-memory transport, and every tool taking a
  `glade_id` must offer `preview`. The exemption list names the readers rather than the
  writers, deliberately: a new write tool is caught without anyone remembering to add it,
  and a new reader has to be exempted on purpose. Both checks were confirmed by breaking
  the code they guard, which is the only way to know a test is load-bearing: pointing
  `previewCopy` at the live session fails eight of them, and dropping `preview` from
  `set_text` fails the ninth by name.

### Reversed
- Nothing. No source file changed; this is a test and a version.

---

## [1.27.0] - [04-Oct-2026]

### Added
- **Every verified dump is copied off the host, encrypted.** The backup sidecar sealed
  its dumps nowhere: they sat in `BACKUP_DIR` on the same disk as the database they
  recover, which is a complete backup against a bad migration and no backup at all
  against losing the machine. `docker/backup/offsite.sh` now seals each dump and puts it
  in an S3 bucket, run from `backup.sh` the moment a dump passes its `pg_restore --list`
  check, which is the only moment worth uploading one.

  Two decisions in it are the substance, and both are about what somebody who reaches
  the host can do. The dump is encrypted to an **age public key**, so the server can seal
  a backup and cannot open one, and no key that could open one needs to exist there to be
  stolen. And retention belongs to the bucket's own lifecycle rule rather than to this
  script, so the token it runs with can be write-only: ransomware on the host can encrypt
  the local dumps and still not touch the copies. A token that could prune could also
  wipe, which would spend the whole exercise.

  Unconfigured is a supported state. With no bucket set the job dumps locally and says so
  in its log, which is what a box without credentials yet and every dev stack need. With
  a bucket set and no key it refuses to upload rather than sending every address and
  password hash in the clear. An upload failure is logged and does not fail the run,
  because the local dump is still good and is what most restores will use.
- **The healthcheck watches the copy as well as the dump.** It already checked the
  artefact rather than the process, on the grounds that a backup job's failure mode is
  running happily and producing nothing. A dump written locally every night while every
  upload quietly fails is that same failure one layer out, so `offsite.sh` records each
  success and the check fails when the newest copy is older than two intervals. Only
  when a bucket is configured.
- **An RPO and an RTO, written down** in `docs/DEPLOY.md`: about 24 hours and about 30
  minutes. Both were always true and neither was stated, which left a reader to assume
  better. With them, a restore procedure for a dump fetched from the bucket, a way to
  push a pre-deploy dump off the host, and a rehearsal procedure with a line to record
  when it was last run, because a backup that has never been restored is not a verified
  backup strategy.

### Changed
- The backup image carries `age` and `rclone`, two static binaries from Alpine's own
  repositories. `BACKUP_R2_*` and `BACKUP_AGE_RECIPIENT` are new in `.env.prod.example`,
  with the one-time setup for the keypair, the scoped token and the lifecycle rule
  written out beside them.

### Reversed
- Nothing. The local dump path, its verification, its atomic rename and its
  prune-after-success are untouched; this is a copy added after all of that, not a
  change to any of it.

---

## [1.26.2] - [04-Oct-2026]

### Fixed
- **A locked glade no longer shows itself before asking for the password.** Opening one
  drew the whole document for a second or two and then put the password screen over it.
  Two things arrived in the wrong order: this browser's own offline copy hydrates in a
  frame or two, and the handshake that decides whether this browser may have the glade
  takes a round trip. The glade was what rendered while that question was out, and the
  gates were branches off the front of it, so the default was to draw. It is now the
  other way round. One function (`features/board/boardScreen.ts`) answers what may be
  on screen, nothing is drawn until the server has minted a token for this browser -
  the same question the websocket handshake asks - and the offline copy is not read
  into the document either, so the contents are not merely covered up but never
  loaded. The wait is the app's own loading screen, for as long as one round trip.
- **An offline tab cannot open a locked glade out of its cache at all.** The same hole
  by a longer road: with no connection the mint never answers, so the password screen
  never came up and the cached copy opened with nothing asked. Whether a password is
  right is the server's to say, so "cannot ask" now reads as no, and the glade says
  that in a sentence rather than spinning. It keeps retrying and opens by itself when
  the connection is back. An ordinary glade still opens from its offline copy, which
  is what the copy is for - the two cases are told apart by a note this browser keeps
  of which boards have asked it for a password, which is a hint and never an authority:
  a glade is still only ever opened on the server's answer, and the note is dropped the
  first time one opens without a password, so taking a password off cannot leave a
  screen in front of a glade that no longer has one.
- **A refused glade's offline copy is erased whether or not it was ever opened.** The
  erase ran against the store this page had attached, and now there usually is none,
  which is the point. It deletes the copy by name instead.

---

## [1.26.1] - [04-Oct-2026]

### Fixed
- **An unreachable API no longer signs every open tab out.** Deploying restarts the API,
  nginx answers 502 for the second or two in between, and the sessions feed in every open
  tab failed. That failure asked the one question it should: is this browser still signed
  in? But the answer came back as a boolean, so a proxy's error page and the server
  saying "this cookie buys nothing" were the same value, and the tab emptied itself to a
  login screen and said the session had ended. It had not: reloading signed the person
  straight back in, which is the tell. A session check now answers one of three things,
  and only the server's own 401 - the status every genuine refusal from `/auth/refresh`
  uses - ends a session. A 5xx, a dropped connection or an offline tab means not having
  heard back, the session and its access token stay exactly as they were, and the feed
  reopens with a backoff instead of staying deaf until somebody reloads.
- **Back after signing in with a provider no longer returns to the login screen.** The
  sign-in buttons left the site with a plain navigation, so the login screen stayed in
  the browser's history and Back went to it - or to the provider's own screen, which
  sent the browser round the whole round trip again. They now replace that entry, so
  Back goes where the person came from. The same for Connect on the profile page, which
  returns to the page it was pressed on.
- **A page restored from the back/forward cache asks whether it is still right.** A
  restore runs no code: no render, no effect, no request, which is why a login form
  frozen before a sign-in came back still showing a login form for an account that was
  by then signed in, and why a tab left open through a sign-out elsewhere could show
  glades it no longer had. Both now check on `pageshow`, and the check corrects the page
  in either direction - silently, because Back is the reader's own doing and needs no
  announcement.

---

## [1.26.0] - [03-Oct-2026]

### Changed
- **The Y.Doc write path is its own package, `@meadow/document-core`.** `mutations`,
  `interchange` and `richText` moved out of `apps/web/src/doc`, and the web app and the
  MCP server now both depend on the package through `workspace:*`. Nothing about the
  sharing changed, which was always the point of one write path: an edit from an
  assistant and an edit from a person take the same code, so z-order, bindings and arrow
  solving cannot drift apart. What changed is the direction of the dependency. The MCP
  server used to reach into the app with five imports spelled
  `'../../../apps/web/src/doc/mutations'`, a package climbing out of itself into an
  application, and **no manifest said so**: it worked only because the server is bundled
  before it ships, so nothing that reads a manifest could see the coupling, and a
  `pnpm --filter` build of the package alone would have been wrong without failing.
- **`BoardRole` has one definition again.** The same four-name union had been written out
  in both the web app's REST client and the MCP server's, which is the first duplicate a
  single write path is supposed to make impossible. It lives in the package that gates on
  it and both clients re-export it, so call sites did not move.
- **The write-path rule in `scripts/check-staged.mjs` follows the code.** A `Y.transact`
  outside the package fails a commit, and the rule now covers `packages/mcp/src` as well,
  which it never could while the write path was a directory inside the web app. The
  pre-commit hook runs the new package's tests, and its web bucket includes it, because a
  change there can break both callers without a file under either being touched.
- **The image builds and CI follow it too, which is where a move like this actually
  breaks.** Both the web and MCP images copy workspace manifests one at a time to cache
  the install layer, so a new member that nothing copies fails `--frozen-lockfile` on a
  lockfile naming a package that is not there. The MCP image also stops copying
  `apps/web/src/doc` and `apps/web/src/lib/api.ts`, which it only ever needed to reach the
  write path, and no longer installs the web app's dependency tree to build a server that
  does not use it.
- **CI checks every package instead of a list of them.** `pnpm -r lint` and `pnpm -r test`
  replace per-package `--filter` flags. The list had stopped covering the write path the
  moment it moved, which would have left 126 tests passing locally, never running in CI,
  and the job still reporting green. A list of packages is a thing to forget; `-r` is not.
  The workflow is `CI` rather than `ci`, matching `Deploy`.

### Fixed
- **The local dev stack mounts the new package**, so an edit to the write path hot-reloads
  as one to `packages/schema` does. Without the mount the container fell back to the copy
  baked into its image, and on a stale image it could not resolve the workspace member at
  all.
- **Four test scripts that had stopped working, none of them related to the extraction.**
  Found by running the whole suite rather than the unit tests, which is the only reason
  they turned up:
  - `m0-gate.sh`, `sessions-e2e.mjs` and `readme-shots.mjs` blanked `MEADOW_SMTP_HOST` to
    turn activation mail off, but not `MEADOW_MAIL_PROVIDER`. A `.env` selecting `resend`
    sends over an API that never reads the SMTP settings, so mail went out, accounts
    stayed unactivated and every login answered 403. Six other scripts already pinned the
    provider; these three were missed when that fix went round, and `readme-shots.mjs` was
    sending real mail.
  - `sessions-e2e.mjs` and `presence-e2e.mjs` opened app routes off the site root, which
    has been the landing page since the split, so they waited for sign-in fields on a page
    that has none. `sessions-e2e.mjs` also asked for `#/profile`, where the sessions card
    has not been since the profile page grew sections: it is under `#/profile/security`.
  - `connect-e2e.mjs` picked a glade with an exact text match on its title, which has not
    matched since the kind mark joined the row and put its own label in the same span. It
    now locates the row and then the toggle.

### Reversed
- **"Not moved into a package" (§4) is reversed.** ARCHITECTURE recorded the opposite
  decision deliberately: extracting it "would be cleaner, but it moves the only write
  path, so it is left as a decision to raise, not one taken in passing". That was the
  right call at the time and the note did its job, because it is why this was raised
  rather than discovered. An external review in Oct-2026 raised it, and the cost that
  settled it was not tidiness: the dependency was undeclared, so no tool could see it.
  The reasoning for both directions is in `docs/core/ARCHITECTURE.md` §4 and the review
  itself in `docs/REVIEW-2026-10.md`.
- **Nothing else in that review is acted on yet.** Of its nineteen findings this is the
  one that was valid, structural and unanswered elsewhere. Roughly half were already
  recorded in `docs/DECISIONS.md` or the milestone sections, one pointed at the wrong
  channel, and the proposed eight-file documentation split was declined. The scorecard
  and what remains are in `docs/REVIEW-2026-10.md`.

---

## [1.25.0] - [02-Oct-2026]

### Changed
- **A sticky note is drawn with its bottom-right corner turned over.** A note was a
  rectangle with a two-unit corner radius, which is a card rather than a piece of paper.
  It is now its own shape in the batch renderer: the box is cut along the crease, so the
  corner is really gone from the silhouette, and the triangle the corner lands on is
  shaded in the note's own edge colour and a tenth darker again, a shade duller at the
  crease than at its free corner, with a narrow band of shadow on the note just past the
  flap's two free edges. The edge colour on its own was too close to the paper to see at
  a dog-ear's size, which is right for a rim one pixel wide and not for a turned corner.
  Paper does not come to a point either, so the two places the crease runs out into the
  note's edges are filleted as the note's own corners are, and the flap's free corner -
  the note's corner, turned over - is rounded a little more than that.
  Nothing else: no second hue, no curl, no drop shadow, which is what separates a fold
  from a cartoon. The fold is the note's geometry rather than a style, eleven percent of
  the shorter side, so it is the same turn of a corner at any size, and one definition
  (`stickyFold`) is read by the shader, the hit test, the lasso outline, the arrow's
  stopping point and the snapshot renderer. Clicking the missing corner no longer selects
  the note and an arrow aimed into it now stops on the crease, which is how every other
  shape already behaved.
- **A note's signature keeps clear of the fold.** The byline sits in the same corner the
  fold is in, and at the note's own padding it ran across it. It is now held off the
  right edge by the fold's reach instead.
- **A note colour is shown with the fold too**, in the sticky tool's flyout: the chip is
  fifteen pixels, so the corner is cut away and the edge colour fills the triangle rather
  than the canvas's shaded flap.
- **An MCP snapshot draws the fold.** `meadow_snapshot` renders the same silhouette and a
  flat flap in place of the canvas's gradient, since a still has nothing to gain from it.

### Fixed
- **A note's edge follows its own paper.** A note coloured anywhere other than the
  sticky tool's flyout stores a fill and no edge, and kept the theme's blue outline: a
  pink note with a blue rim, and, once the corner folded, a blue triangle in the middle
  of it. A note that names a fill and no edge now takes its edge from that fill - a
  little over half the saturation, a fifth of the way down in lightness, which is the
  rule the six hand-picked note colours already follow and lands within about ten of
  each channel of them. One definition (`noteEdge`), so the canvas, the fold and an MCP
  snapshot agree. A shape is untouched: an outline on a shape is an ink somebody chose,
  and a fill does not get to overrule it.

### Reversed
- **`cornerRadius` on a sticky no longer does anything.** The instance slot that carried
  it now carries the fold's size, and a note's corners are a constant in the shader. The
  property was never offered in the UI and a note is a cut square of paper, not a button,
  so nothing was lost; a note that stored one keeps it in the document and is drawn
  without it.

---

## [1.24.7] - [01-Oct-2026]

### Fixed
- **Claude Code can sign in to Meadow.** Signing in from `/mcp` stopped at "redirect_uri
  is not registered for this client". Claude Code publishes its callback as
  `http://localhost/callback` with no port and listens on whichever port is free, and
  Meadow matched callbacks exactly, so no real request could ever match. Meadow now
  lets the port of a loopback callback differ, as RFC 8252 requires, and nothing else:
  the scheme, host, path and query must still match exactly, a web address still has
  to match in full, and the code still has to be exchanged at the same address the
  request named. Tests written first: a published document shaped like Claude Code's
  connects on two ports, seven near-misses are refused, a code cannot move to another
  port, and an https callback gets no free port. Checked against Claude Code's real
  document on a local API.
- **The Claude Code steps say what a 401 means.** With a token header set, Claude Code
  sends the token and never offers to sign in, so a revoked or mistyped token ends
  there. `/connect/` and `docs/mcp.md` now say to remove the server and add it again
  with Headers empty to sign in instead.

### Reversed
- **1.24.3 said Meadow accepted Claude Code's sign-in, and it did not.** That was
  checked by registering a client with a localhost callback, which passes the exact
  match. Claude Code does not register; it names its published document, whose
  callbacks carry no port. The fix above makes the claim true.

---

## [1.24.6] - [01-Oct-2026]

### Fixed
- **No hollow cards in the setup steps on `/connect/`.** The Claude Code card grew to
  four ways in, and beside it in the two-column grid the Gemini card stretched to the
  same height, leaving most of it an empty panel. Claude Code now takes the full row,
  with its editor steps and sign-in on the left and its terminal command and
  `.mcp.json` on the right, and the other cards are paired by length: Gemini with
  Codex, VS Code with Cursor and the other JSON configs. The jump buttons follow the
  new order. No step or config changed.

---

## [1.24.5] - [01-Oct-2026]

### Changed
- **A new access token is laid out as one row.** The token sat as loose text in the
  panel, the way to the setup steps was between it and the dismiss button, and "I have
  saved it" was a bare line of text on its own. The token is now in a bordered,
  read-only field that selects all of it on a click, with Copy and a matching
  "I have saved it" button beside it at the same height. The link to the steps for each
  assistant is the last line. On a narrow screen the buttons wrap under the field.

---

## [1.24.4] - [30-Sep-2026]

### Fixed
- **A self-hosted Meadow's public pages name its own address.** The landing pages,
  sitemap, robots.txt and llms.txt had this deployment's address written into them, so
  every other copy told search engines its pages were really this site's, shared
  previews pointed here, and the setup steps on `/connect/` sent assistants to this
  server. The pages now carry a placeholder, `https://meadow.invalid`, and the web
  container fills in `MEADOW_WEB_BASE_URL` when it starts, the same origin the API
  already builds its links from. One image serves any host. The dev server fills in
  its own address the same way.
- **Nothing changes for this deployment.** The built pages, filled in with this site's
  address in the real nginx image, are byte for byte the ones served before: the same
  canonical links, share tags, structured data, sitemap and robots.txt. Every other
  built file is unchanged.

### Changed
- **`MEADOW_WEB_BASE_URL` now reaches the web container.** Left empty, the pages fall
  back to relative addresses, which keeps canonical links and in-page links right but
  loses share previews and the sitemap, and the container log says so. A value that is
  not a plain origin stops the container rather than being written into HTML. The
  pre-commit check refuses the live address in `apps/web/` and `packages/`, so it
  cannot creep back in.

---

## [1.24.3] - [30-Sep-2026]

### Fixed
- **Connecting Claude Code from its editor chat is written down.** The connect page
  gave Claude Code only as a terminal command, and the add-server form that `/mcp`
  opens in VS Code takes headers as `Header-Name: value` lines, so a pasted token on
  its own was refused with no hint of what it wanted. The page and `docs/mcp.md` now
  walk through that form field by field: HTTP (remote), the whole
  `Authorization: Bearer mdw_...` line, and Local or User scope rather than Project,
  which would write the token into a shared `.mcp.json`. They also cover signing in
  from `/mcp` with no header, the terminal command with a user scope, and a
  `.mcp.json` a team can commit that reads the token from each person's environment.
  The VS Code card points Claude Code users to these steps.

---

## [1.24.2] - [30-Sep-2026]

### Fixed
- **The guide to connecting an assistant can be reached from the app.** Nothing in the
  app pointed at `/connect/`, so someone holding a new token had no way to find out
  where to paste it. The Assistants and tokens section now links to it under its
  heading, a newly created token says what to do next and links to the steps for each
  assistant, and "Connect an AI assistant" is in the sidebar's Ctrl+K search. All three
  open the guide in a new tab, so a token shown once is still on screen afterwards.

---

## [1.24.1] - [30-Sep-2026]

### Fixed
- **A new access token comes into view when it is made.** The token is shown at the
  top of the Create a token card, but Create token sits at the bottom of a long form,
  and the form folds away as the token appears. With several glades ticked, the page
  was left scrolled past the token, and it was easy to think nothing had happened. The
  token now scrolls to the middle of the screen, rings once the way a card reached
  from the search does, and takes focus on Copy, so Enter copies it.

---

## [1.24.0] - [30-Sep-2026]

### Added
- **A lea's pages can be put in another order.** Drag a page in the Pages list by the
  grip over its number, or press Alt+Up or Alt+Down on the focused page. A line shows
  where it will land. The grip works with a mouse, a pen or a finger, and on a touch
  screen it is always shown. Only the order changes: each page keeps its writing, and a
  page that is torn out and put back returns near the pages it was between.
- **The open page stays open when pages move.** A lea used to remember which page was
  open by its number, so someone else reordering pages switched the page under your
  caret. It now follows the page itself, and tearing out a page above it leaves you on
  it too.
- **The MCP server can list and reorder a lea's pages.** `list_lea_pages` returns the
  pages in order with their ids, subjects and dates, and needs only view access.
  `move_lea_page` puts one page at another position, needs edit access to that lea, and
  accepts `preview: true`. A token without edit access on the lea is refused with the
  reason and nothing changes; a token with no edit access anywhere is not offered the
  tool. Covered by `pnpm e2e:mcp`, with a browser watching the moved page stay open.

### Changed
- **A page's place in a lea is a number on the page, not its place in the stored
  list.** Each entry in `meta.pages` can now carry `order`, and pages sort by it,
  falling back to their stored position, so every existing lea reads exactly as before.
  A move writes one number on one page. That lets two people moving the same page at
  once settle on one place for it rather than listing it twice, and a subject typed into
  a page while it moves is kept. Covered in `mutations.test.ts`, including a
  two-client concurrent move and 120 moves into the same gap.

---

## [1.23.2] - [30-Sep-2026]

### Fixed
- **A grown sticky note gives the space back.** Once a long note had grown taller to
  hold its text, it kept that height for good, so widening it left a tall card with
  its words bunched at the top. The note now remembers the height it had before its
  words grew it, and widening it, or cutting its text, settles it back down to
  whichever is larger of that height and what the text still needs. It still never
  goes below the height it was given, so a note drawn big on purpose stays big.
  Dragging its height by hand makes that the new height to come back to; a side
  handle that only widens it leaves the height to the note.
- **The MCP server sizes a sticky the same way.** `set_text` now shrinks a grown note
  back when its new text needs less room, as well as growing it, and `tidy_layout`
  settles a grown note the same way. A height set with `update_objects` becomes the
  note's chosen one.

---

## [1.23.1] - [30-Sep-2026]

### Fixed
- **A long sticky note gets taller instead of spilling out of its card.** A note was a
  fixed card and its words ran past the bottom edge onto whatever sat below it, whether
  they were typed, pasted or written by the MCP server. It now keeps the size it was
  given until the text needs more, then grows downward with room left for the byline.
  It never shrinks on its own, so a note drawn big on purpose stays big. Notes already
  overflowing on a board are repaired the next time someone who can edit it opens it.
- **The MCP server sizes a sticky to its text.** `create_nodes` and `apply_diagram`
  make a long note tall enough for it at its width, `set_text` makes an existing note
  taller when the new text needs it, `check_layout` reports a note its text has
  outgrown, and `tidy_layout` fixes one by growing its height, never its width.

---

## [1.23.0] - [30-Sep-2026]

### Added
- **Sticky notes in colours.** The sticky tool has a flyout now, like the pen's, with
  six note colours: the board's own blue, first and the default, and yellow, orange,
  pink, green and violet. The blue is still the one that follows the theme, pale on a
  light glade and deep on a dark one; the others are paper colours stored on the note
  and kept in both themes, each with its own edge a shade down so a yellow note does
  not wear a blue outline. Until now only the MCP server could make a note in any
  colour but blue.
- **The flyout recolours the notes you have selected**, as well as setting the next
  one, the way the polygon's side count reshapes selected polygons: a note's colour is
  which pile it is in. Only notes change; a shape in the same selection keeps its fill.
  Picking the blue again hands a note back to the theme rather than pinning it pale.
  The colour you last picked is remembered per browser, like the pen.

### Changed
- **A props patch can remove a property.** A key patched to `undefined` is deleted from
  the object rather than stored, and a new object drops one. That is how a note goes
  back to the theme's blue: it stops storing a fill instead of storing a copy of one.

---

## [1.22.1] - [30-Sep-2026]

### Fixed
- **Text on a coloured card stays readable in dark mode.** Text that never chose a
  colour followed the theme's ink, which is light on a dark board, while a sticky or
  shape given its own fill keeps that fill in both themes. A pale yellow note, which is
  what the MCP server makes when asked for one, came out as light type on a light card
  on a dark glade. Text now reads against the fill it sits on when the object carries
  an opaque one: dark ink on a light card, light ink on a dark one, in either theme. An
  object with no fill of its own, a plain text object and an arrow's caption still
  follow the theme, and text given an explicit colour keeps it. The idle text, the
  editor and the MCP server's snapshots all apply the same rule, so the text does not
  change colour on double-click and a preview shows what the canvas will.

---

## [1.22.0] - [24-Sep-2026]

### Added
- **Lasso selection on a glade.** Press Q, or open the select button's flyout and pick
  *Lasso select*, then drag a loop round what you want. What it takes in is lit while
  the loop is still being drawn, Shift adds to the selection as it does for the box,
  and the line from the pointer back to where the loop began is drawn fainter because
  it is part of the region but nobody drew it. A lea keeps the plain select tool.
- **The loop tests each object's drawn outline, not its box.** A loop drawn close round
  a circle cuts across the corners of the circle's box, and one drawn along a diagonal
  arrow never goes near two of them, so testing boxes the way the marquee does would
  refuse exactly what the loop went round. An object is taken when one point of its
  outline is inside and no edge of the loop crosses it, which is exact rather than
  sampled, and it only walks the loop edges near each object. A loop that crosses
  itself is read by the even-odd rule, the same region it shades on screen.
- **The lasso is the select tool with a different drag, not a second tool.** A press on
  an object still moves it and a press on a handle still resizes, so what you lassoed
  can be moved straight away. The select button wears the lasso while it is armed, and
  pressing the button when it is already in hand opens its flyout. The flyout does not
  open by itself, because every drawing tool hands back to select and a menu that
  opened each time would stand over what was just drawn.
- **`pnpm smoke:canvas` checks the lasso**: Q picks it up, a loop takes a circle by its
  outline, Shift adds, and a lassoed selection moves. The canvas harness has a Lasso
  button for it.

---

## [1.21.0] - [22-Sep-2026]

### Added
- **A zoom you can ask for by name.** The readout in the board bar is a field now: click
  it, type 45, and the board is at 45%. A wheel zoom is a gesture and lands where your
  fingers stopped, which is right for moving around and no use at all for arriving at a
  number, or for two people trying to look at the same thing at the same size.
- **`+` and `-` step the zoom in tens**, as do the two new buttons either side of the
  readout. The step is onto the ladder rather than along it: from the 129% a wheel left
  behind, the first press gives 130%, not 139%. A ladder in tens rather than a
  percentage of the current zoom, because multiplying is right for a continuous gesture
  and wrong for a step you asked for by hand - it lands on 92%, 137%, 165%, which are
  numbers nobody would choose. `=` and `_` are bound alongside `+` and `-` so the shift
  key is optional, and the keys stay bare: Ctrl and plus belongs to the browser.
- Both are on a lea as well as a glade, clamped to the band a page allows, so a zoom
  typed past it settles at the edge of the band instead of being refused.

### Changed
- **The zoom readout is no longer a button that resets to 100%.** It is the field you
  type into, and typing 100 is the reset. The `0` key still resets, as it always has.

---

## [1.20.3] - [22-Sep-2026]

### Reversed
- **The paper now finishes the zoom when the board does.** 1.20.1 snapped the dot
  lattice to the pixel grid only once the zoom had been still for a moment, to spare it
  the stepping that a fractionally scaled display forces on a repeated tile. That was
  the wrong thing to protect. The stepping was never what anyone noticed; what they
  noticed was the board arriving at the new zoom and the dots arriving a fifth of a
  second later, which reads as the paper being animated separately from the thing
  printed on it. The snap is taken on every frame now, so the lattice re-spaces in step
  with the zoom, in visible steps on a 125% or 150% display and invisibly small ones at
  100% and 200%. One picture that steps beats two pictures that agree eventually.
  `pnpm smoke:grid` gained the check that holds it there: the tile the paper is drawn
  with immediately after a zoom has to be the tile it is still drawn with once
  everything has settled. The evenness it was all for is unchanged - all twenty-eight
  display scale and zoom combinations still show one dot, repeated.

---

## [1.20.2] - [22-Sep-2026]

### Fixed
- **A wheel notch is a zoom step you can aim with.** Ctrl and the wheel multiplied the
  zoom by e on every notch, so the only sizes a mouse could reach were 14%, 37%, 100%,
  272%, 739%, with nothing in between and no way to stop on the one you wanted. A notch
  is now 15%, which doubles in five of them. The zoom is still exponential in the wheel
  delta, because zoom is multiplicative and a trackpad has to be able to ask for a
  fraction of a notch; the coefficient was simply seven times too large.
  A single event is also capped at one notch. A fast flick can arrive as several
  notches coalesced into one event, and a browser that counts the wheel in lines
  reports a notch as something else again, so the cap is what makes a mouse, a
  trackpad and Firefox ask for the same thing.

---

## [1.20.1] - [22-Sep-2026]

### Fixed
- **An even dot lattice at every zoom.** The dot paper is one tile repeated, and a tile
  that is not a whole number of pixels is rounded differently in each repetition: the
  same dot came out two pixels wide in one place, three in another and lighter where it
  straddled a boundary, so the field read as dots of several sizes rather than as one
  lattice. It was worst at exactly the zooms people sit at - 125%, 129%, 137% - and
  worse again on a display scaled to 125% or 150%, where a browser needs the tile to be
  a whole number of CSS pixels as well as of device pixels. The paper is now held to
  that grid, so every cell of it is drawn identically to every other. The graph ruling
  was repeated the same way and is fixed with it.
  Snapped when the zoom stops rather than on every frame. On a fractionally scaled
  display the grid it has to land on is coarse - every fourth CSS pixel at 125% - and
  taking it mid-gesture would make the lattice visibly breathe through a pinch, which
  is a worse fault than the one being fixed. Measured in pixels rather than argued
  about: `pnpm smoke:grid` screenshots the paper at four display scales and seven zooms
  and fails unless every dot in the shot is the same shape, and `scripts/tile-probe.mjs`
  is the measurement the rule itself came from. Thirteen of those twenty-eight
  combinations failed before this change.

---

## [1.20.0] - [22-Sep-2026]

### Changed
- **A text object is the size of its text.** Click with the text tool and the box now
  starts at the width of the caret and grows with the words, wrapping once the line
  reaches a readable measure instead of running on across the board. It used to open at
  a fixed 220 units whatever was typed into it, which was not only a wide empty box
  around a short caption: an object's box is its hit area and what an arrow binds to, so
  two letters sat in a target that swallowed clicks and connected arrows from empty
  canvas a long way to the right of the word.
  Only where nobody chose a width. Dragging out a box with the text tool is a statement
  about how wide the writing should be, and so is pulling a resize handle, so both turn
  the behaviour off and the box keeps the width it was given. Text already on a board is
  untouched: the flag is stored per object and set by the tool, rather than assumed for
  every text object, so no existing layout shrinks when this lands. Rows on a lea are
  unaffected too - a row is exactly its page's measure, and the page wins.

---

## [1.19.0] - [22-Sep-2026]

### Added
- **A laser, on K.** Hold the pointer down and it draws one bright line that follows
  it and goes out a moment after you stop, so you can ring a shape while you are
  talking about it and leave nothing on the board afterwards. One crisp line at one
  width: no taper, no glow and no fade along its length. The whole mark dims together
  when you lift, so the shape you drew stays readable until it is gone. The beam chases
  the pointer rather than sitting on it and is sampled by distance rather than by
  event, so the tremor of a hand on a mouse never reaches it, and it is drawn as a
  curve through its samples rather than as a line between them.
  Five colours and three widths behind the rail button, the way the pen's nibs sit
  behind its own, remembered per browser and never written to the board. It opens on
  blue at the middle width: red on a board already means the pen people correct and
  cross out in, and a mark that cannot be erased because it was never written is the
  worst thing to confuse with one that can. Red is one click away for anyone who wants
  the laser-pointer red. The setting travels with the mark, so a peer sees the beam its
  author chose rather than the one this client is set to. The flyout is not gated on
  being able to edit: a viewer may point, so a viewer may choose what their pointing
  looks like.
  It rides awareness beside the cursors, so everybody in the room watches the mark
  being drawn. Nothing reaches the document, the undo stack or a board's thumbnail, and
  for the same reason it is the one drawing tool a viewer or a commenter is given -
  there is no write for a role check to refuse. A mark held still over one word stays
  lit rather than expiring under the pointer. Glades only: a lea's rail is still
  getting around and nothing else.

## [1.18.0] - [17-Sep-2026]

### Added
- **Phonetic input in a lea page's subject.** Type `amar` in the subject and the same
  list of suggestions opens under it as on the page: Space, Enter, Tab, a digit or a
  click picks a word, and Escape keeps the roman. The page's name in the page list is
  the subject, so a Bengali diary now gets Bengali page names too. The input method was
  split into a core and two front ends, one for the rich-text editor and one for plain
  text fields, and the field version only acts while the field has focus.
- **`pnpm e2e:bengali` checks the subject.** The script also signs in at `/app` and
  turns mail off, as the other browser checks do. Before this it could not sign in.

## [1.17.3] - [17-Sep-2026]

### Changed
- **A lea's writing is a step lighter.** The page body and its subject and date are set
  at weight 350. The Indian script faces are variable and draw at 350. Poppins gets a
  Light file (`poppins-300-*.woff2`) for any weight under 400. Faces with nothing
  lighter than regular, Comic Neue among them, look the same as before. This is for
  display only: nothing is written to the document, and text on a glade keeps its
  weight.

### Fixed
- **A Bengali subject on a lea is no longer cut off at the top.** The subject is an
  input, which clips its text to its own box, and the box was barely one line tall, so
  vowel signs written above a letter were cut. The box now extends upward by as much as
  its top padding grows, so the text stays exactly where it was and nothing above it is
  clipped.
- **The light face for the Indian scripts is used at last.** Each script declared one
  face at exactly 260 and one at exactly 400, so that regular text would draw at 260.
  Font matching sent a request for 400 to the 400 face, so the 260 face was never used
  for regular text. The light face now covers 100 to 399 and draws at whatever weight is
  asked for, which is what the lighter lea writing uses.

## [1.17.2] - [17-Sep-2026]

### Fixed
- **The arrow keys on a lea behave the same on every line.** Some lines share one text
  object and others do not, and the keys used to follow the objects rather than the
  page. Left at the start of a line now moves to the end of the line above, and Right
  at the end moves to the start of the line below, where before they did nothing
  between separate lines. Up and Down keep the caret's column when they cross to
  another line, instead of dropping it at the end of that line.
- **A click on a lea puts the caret where you clicked.** A click on another line used to
  put the caret at the end of that line, and a click on the line being written did not
  move it at all.
- **One Ctrl+A on a lea selects the whole page.** Before, the first press selected only
  the lines that shared the caret's object (one line in one place, several in another),
  and a second press took the page.

## [1.17.1] - [17-Sep-2026]

### Added
- **`pnpm e2e:lea`.** A browser check of Enter, Backspace, paste and undo on a lea page,
  in `scripts/lea-editing-e2e.mjs`.

### Fixed
- **Enter on a lea opens one line, not two.** A row's measured height is rounded up to
  a whole pixel, and the rule pitch is fractional, so a two-line row measured a hair over
  two rules. Pushing the rows under it rounded that up again, one rule too far. Heights
  are now rounded to the nearest rule.
- **Lines under an edit follow it, as in a notepad.** Adding a line to a row pushes
  every row under it down by one, and removing a line pulls them all back up by one, so
  blank lines further down the page stay as they were. Before this, rows were pushed
  down only when they were overlapped and never pulled back up. That covers Backspace on
  a blank line, Backspace joining a row onto the one above, and a row moving up into an
  empty rule. The page asks for more lines when the lowest row would be pushed off it.
  Undo and redo bring the rows back along with the text, and the rows are not moved a
  second time.
- **Pasting one line onto a lea takes one line.** Clipboards wrap a copied line in extra
  blocks (a trailing newline, an empty paragraph, a `<div>` and `<br>` from a web page),
  and each block took a rule, so a one-line paste opened two or three lines. A paste
  onto ruled paper is now flattened to one paragraph per line, formatting kept, with
  blank lines at the start and end dropped. Headings, list items, quotes and code blocks
  are pasted as plain lines.

## [1.17.0] - [15-Sep-2026]

### Added
- **Gemini connects, and says so.** The static connect page has Gemini steps: Spark,
  Connected apps, Custom apps, Add a custom app with the MCP Server URL, then Next, Connect
  and Continue, and Meadow's consent screen opens.

### Fixed
- **Gemini no longer shows as an unverified "Google".** Gemini registers under the name
  Google, so the consent screen read "Google wants to use Meadow as you" with an
  Unverified badge. A client whose every redirect address is on
  `oauth-redirect.googleusercontent.com` is now named Gemini and shown as verified by that
  host, since an authorization code can only reach its redirect address. Clients
  registered before this are renamed when they are read, without changing the stored row.

## [1.16.0] - [15-Sep-2026]

### Added
- **Nine fonts, for the interface and for the canvas.** Comic Neue, Poppins, Inter,
  Nunito, Quicksand, JetBrains Mono, Patrick Hand, Caveat and Kalam. Patrick Hand, Caveat,
  Kalam, Quicksand and Nunito are new, self-hosted from `scripts/fetch-fonts.mjs` like the
  rest.
- **Preferences has two font settings.** *Interface font* sets the app's chrome, as the
  Font card did. *Canvas font* is the font new text on a glade and a new lea start in,
  saved per browser. It is a default, never an override: text already on a board keeps its
  font, so a board looks the same to everyone.
- **A font menu in the text bar.** On a glade it sets the selected or edited text's font,
  and shows Mixed when a selection disagrees. On a lea it sets the font of the whole lea.
- **Fonts are new values in the document schema.** `FONT_FAMILIES` gains `poppins`,
  `patrick`, `caveat`, `kalam`, `quicksand` and `nunito`, appended so no stored slug
  changes. A client older than this release draws those as Comic Neue rather than failing.
- **A lea has one font, stored in the document** as `pageFont` in the lea's meta. Every
  row on the lea is set in it and the rules are lined up with its baseline. A lea with no
  stored font, which is every lea written before this, is Comic Neue and stays that way. An
  empty lea takes the writer's canvas font when its first row is written; a lea that
  already has writing is never given one automatically.

### Changed
- **Heights are measured only after a text box's font has loaded.** A text box's height is
  measured from its font and saved into the board for everyone, so a height measured
  against a fallback font would be saved wrong and then corrected, resizing the text twice
  for every collaborator. The new fonts are not loaded when a board opens; the first time a
  board shows one, its regular and bold faces are loaded, that box's height is left alone
  until they arrive, and the next frame measures it. A lea set in a font that is still
  loading keeps its rules where they were until the font arrives, then lines them up with
  the real baseline. Comic Neue, Inter and JetBrains Mono still load before the first frame,
  as before.
- **No extra downloads on a board.** Only the fonts a board actually uses are fetched, each
  about 20 to 75 KB, and the interface fetches only the font chosen for it. The text bar's
  font menu names each font in the interface font rather than in itself, so opening it
  loads nothing. The Preferences page shows every font as a preview and loads all of them
  there, once.
- Preferences says **Lea paper** instead of Diary paper, and tearing out a page says it
  leaves the lea rather than the diary.

### Known limitations
- The MCP snapshot draws text in the new fonts as Comic Neue, since only the original
  three fonts are bundled with its renderer. Layout reads are unaffected.
- Patrick Hand has only a regular weight, so bold text and headings set in it are not
  bolder. Caveat is small for its size, and JetBrains Mono is wide, so some menus look
  cramped as the interface font.

## [1.15.0] - [15-Sep-2026]

### Added
- **Poppins as a choice of app font.** Profile, Preferences has a new Font card offering
  Comic Neue, still the default, or Poppins. The choice is per browser like the theme,
  applies as soon as it is picked, reaches other open tabs, and is restored before the
  first paint. It changes the whole app's chrome through a `--ui-font` variable switched
  by `data-font` on the root; text objects on a board keep their own font, since that is
  part of the document. Poppins is self-hosted like the other faces, added to
  `scripts/fetch-fonts.mjs`, and served one step lighter than the CSS asks for: up to 550
  renders Regular, 600 and 650 Medium, 700 SemiBold. The app's weights were set against
  Comic Neue, which only has 400 and 700, and Poppins taken literally made every heading,
  label and button a notch heavier. The split matches where Comic Neue's own split falls,
  so both faces keep the same hierarchy. No 700 file ships.

## [1.14.0] - [15-Sep-2026]

### Added
- **A connection made by signing in can be given an end date.** The consent screen's How
  long step offers the same choices as a token made by hand: 7, 30 or 90 days with the
  date each lands on, a custom date, or never, defaulting to 90 days. The assistant still
  renews its access by itself, but no renewal reaches past the date picked. Never keeps
  the previous behaviour, a connection that lasts while it is used. Stored as a new
  nullable `api_tokens.ends_at` (migration `0018_api_token_ends_at`), taken as
  `expires_in_days` on approval and returned as `ends_at` in the token list.

### Changed
- A connection on the profile's token list shows **Ends** with its end date, or "Renews
  while used", instead of the next renewal deadline, which moved every time the assistant
  refreshed. `docs/mcp.md` and `/connect/` describe the end date.

## [1.13.2] - [15-Sep-2026]

### Fixed
- **ChatGPT could not sign in: "invalid_client, unknown client".** Its client metadata
  document prefers `private_key_jwt` and lists `none` among the methods it supports, and
  Meadow refused any document whose preferred method was not `none`. A document that
  supports `none` is now accepted as a public client, which is how ChatGPT signs in since
  Meadow advertises no JWT method. A client offering only secret-based methods is still
  refused, and a test covers ChatGPT's document shape end to end.

## [1.13.1] - [15-Sep-2026]

### Fixed
- **The 1.13.0 deploy failed to build the API image.** The version bump left
  `services/api/uv.lock` recording 1.12.0, and the Dockerfile's `uv sync --locked`
  refuses a stale lockfile. The lockfile now carries the release version.
- **The ChatGPT steps on `/connect/` and in `docs/mcp.md` were wrong.** ChatGPT adds a
  custom server as a plugin, not a connector: turn on Developer mode under Security and
  login, then Plugins, Browse plugins and the + beside the search bar, name it Meadow,
  enter the server URL, keep OAuth, tick the notice and choose Connect.
- The token steps on `/connect/` and in `docs/mcp.md` said to press New token; the
  button is Create new access token.

## [1.13.0] - [15-Sep-2026]

### Added
- **The profile page is split into sections, shown one at a time.** A menu of Account,
  Sign-in and security, Assistants and tokens, and Preferences sits down the left on a
  wide screen and as a row of tabs on a narrow one, and choosing one shows only that
  section. Each has its own address, `#/profile/account`, `#/profile/security`,
  `#/profile/tokens` and `#/profile/preferences`, so a reload, the back button or a
  shared link opens the same one. A bare `#/profile` still works and opens Account.

### Changed
- **The profile page uses the width it has.** The single 42rem column is now a 72rem
  layout with the menu beside the open section. Each section has a heading and a line on
  what it covers, Log out sits in Sign-in and security, and small cards (display name
  and picture, appearance and diary paper) sit side by side where there is room.
- **Access tokens are two cards.** Your tokens come first, split into personal tokens
  and tokens handed out by signing in, each a tile with its prefix, reach, last use and
  expiry as labelled facts, and what it reaches as chips. A second card creates a token:
  its steps stay folded until Create new access token is pressed, then ask one numbered
  question at a time, name, kind, access and expiry, with Cancel folding them away again.
- **Token expiry offers 7, 30 or 90 days, a custom date, or never.** Each preset shows
  the date it lands on, a custom date is picked on a calendar between tomorrow and 366
  days out, and choosing never says what that means. The one-year preset is gone, since
  a custom date covers it. The connect page lists the new choices. A custom date is counted in days again when the
  token is created, so a form left open past midnight does not expire a day late, and
  tests pin that 7, 30, 90, a custom count, 1 and 366 days set the expiry that many days
  out while 0 and 367 are refused.
- **Glades and leas are told apart in token access.** The picker, a token's chips and
  its reach say Glade or Lea with the kind's mark, and counts read "1 glade, 2 leas"
  where every board used to be called a glade.
- **The create permission is a clear switch.** The small "Create glades" pill, with a
  line saying the token "can only work on the glades listed above", is now a full-width
  switch, "Allow making new glades and leas", that says what it allows when on and what
  the token is limited to when off. The same switch is on the assistant consent screen.

- **The assistant consent screen matches the new-token form.** The assistant's initial
  and name lead, with a verified or unverified badge; a panel says which account you are
  signed in as, where the answer goes and where to revoke it; then numbered steps for
  access, new glades and leas, and how long it lasts, over Deny and Allow access. The
  connect page and the FAQ now say Allow access.

### Fixed
- The sign-in list on the profile page sat indented from the rest of its card.
- The connect page, the FAQ, `docs/mcp.md` and the consent screen now point to
  Profile, Assistants and tokens, the section's new name. Connecting GitHub or Google
  returns to `#/profile/security`, where the new link shows.

## [1.12.0] - [15-Sep-2026]

### Added
- **A public page for connecting an AI assistant, at `/connect/`.** It explains the MCP
  server and the two ways in, signing in with OAuth or pasting an access token; what
  classic and fine-grained tokens can do, as a table of view, edit, delete and create
  glades; and the connection steps for each assistant, with configs to copy. It ends
  with what an assistant can do once connected and what stays in your control: the
  verified or unverified line on the consent screen, live and visible edits, and
  immediate revocation. Linked from the footer's Resources, the sitemap and `llms.txt`.
- **Assistants on the features page and in the FAQ.** A features section on letting an
  assistant work on a glade, and an FAQ group answering whether an assistant can read and
  edit boards, the difference between classic and fine-grained tokens, and connecting
  without copying a token.

### Fixed
- **The public pages still said editor links work without an account.** Since 1.8.0 a
  visitor who is not signed in can only view through a link, and signs in to edit. The
  landing page, the collaboration page and the FAQ answer, with its structured data, now
  say so.

### Changed
- The rule against naming other products now allows an assistant's name in its own
  connection steps on `/connect/`, as it already did in `docs/mcp.md`, since a reader
  cannot follow setup steps that do not say which assistant they are for.

### Reversed
- Nothing.

---

## [1.11.1] - [15-Sep-2026]

### Fixed
- **Elbow arrowheads pointed the wrong way.** An elbow was always one Z along whichever
  axis its ends were further apart on, whatever side it was attached to. An arrow on a
  shape's top or bottom connector, with the shapes further apart sideways, ran along the
  edge and drew its head pointing sideways instead of into the shape. Elbows now leave
  and enter square to the side each end is attached to, so the head always points into
  the shape. A centre-attached end uses the side facing the other shape, judged on the gap
  between the two shapes rather than their centres.
- **Elbows no longer double back or run through the shapes they connect.** Attached to
  sides that face away from each other, an elbow goes around the shapes instead of
  cutting through them or backing over itself.
- **Dragging an elbow's end no longer jumps on release.** The preview during the drag is
  solved exactly as the glade solves it afterwards. The dogleg handle sits on the segment
  it slides, and a route that is a single corner has no handle, since there is nothing
  to slide.
- **Diagrams with a loop put nodes in the wrong place.** Laying out a diagram with a
  return edge, such as "live updates" back to the client, could reverse an edge in the
  middle of the flow and move everything after it to the start, sending long arrows back
  across the diagram. Loops are now cut by the order the nodes were listed, so the return
  edge is the one that runs backwards.

### Changed
- The MCP server tells assistants to keep diagram edges on elbows, never curved, not to
  steer arrows with coordinates or extra boxes, and to use `tidy_layout` to clean up a
  messy glade.

### Reversed
- **The single-Z elbow.** Routing along the longer axis was simple and predictable to
  code, and it cost arrowheads pointing the wrong way and routes that changed shape
  under a drag. The MCP router had been working around it by guessing sides; it now
  scores against routes that honour them.

---

## [1.11.0] - [15-Sep-2026]

### Added
- **Assistants can connect with a published identity.** An assistant may identify itself
  with an https URL instead of registering, and Meadow reads the small document it serves
  there for its name and redirect addresses. This is claude.ai's default choice when
  adding a connector, which until now failed and had to be switched to automatic
  registration.
- **The consent screen says who is really asking.** For a published assistant it shows
  "Verified as" the domain its document came from, which TLS proves. For a registered one
  it says Meadow cannot confirm who it is, since a registration can call itself anything.

### Security
- The document fetch refuses private, loopback, link-local and shared addresses, checked
  at connect time on the address DNS returned rather than on the name beforehand, so a
  record that changes in between cannot reach an internal service. https only with the
  certificate verified, no redirects, a 5 second limit, a 5 KB body, and public clients
  only. Documents are cached for fifteen minutes.

### Reversed
- **Client ID metadata documents left for later.** 1.9.0 deferred them to avoid fetching
  URLs a client supplies. The guards above are that cost paid, and the default claude.ai
  option no longer fails.

---

## [1.10.0] - [15-Sep-2026]

### Added
- **Meadow's icon beside its name in assistants.** The MCP server now introduces itself
  with a title, the site's address and the Meadow icon, so a client that lists its
  connectors can show the icon instead of a letter. Over HTTP the address comes from the
  public host the request arrived on; over stdio it is the configured Meadow address.
- **`/favicon.ico`.** The site had icons linked from its pages but nothing at the one
  address tools ask for when they have only a domain, which answered 404. It now serves
  the Meadow icon at sizes from 16 to 256 pixels.

### Reversed
- Nothing.

---

## [1.9.0] - [15-Sep-2026]

### Added
- **Assistants can connect by signing in.** Adding `https://<host>/mcp` to a web
  assistant's connectors now sends you to Meadow to sign in and choose what it may reach,
  with no token to copy. This is what lets ChatGPT connect, since its connector has no
  place for a pasted token, and it gives claude.ai a sign-in as well.
  - **What you approve is a fine-grained token.** The consent screen starts with nothing
    picked: tick glades, edit and delete on each, and whether it may create glades. It
    names the assistant and the address the answer goes to. The connection appears under
    **Profile > Access tokens** as "Connected by signing in" and is changed or revoked
    there like any token.
  - **Short secrets, rotating refresh.** The access token lasts an hour and is renewed
    with a refresh token good for thirty days from its last use. Renewing replaces the
    secret on the same token, so the profile page shows one connection however often it
    renews. A refresh token presented after it was used revokes the connection.
  - **Standard discovery.** The MCP server's 401 points at
    `/.well-known/oauth-protected-resource/mcp`, which names the authorization server at
    `/.well-known/oauth-authorization-server`. Registration is automatic (RFC 7591) and
    the code flow requires PKCE with S256.
  - **A token cannot consent.** Approving takes a signed-in session and refuses an access
    token, so no token can mint itself a sibling.
- `pnpm e2e:connect` runs the whole flow: discovery, registration, a browser signing in
  and picking a glade, the code exchange, the token over MCP seeing only that glade, and a
  refresh.

### Changed
- nginx routes `/.well-known/oauth-*` to the API. Migration `0017_oauth_connect` adds
  `oauth_clients`, `oauth_refresh_tokens`, and two columns on `api_tokens`.

### Reversed
- **Web assistants only through a pasted header.** 1.8.1 documented a pasted token as the
  only way in for claude.ai and none for ChatGPT. Both now sign in; the header still works.

---

## [1.8.1] - [15-Sep-2026]

### Fixed
- **The MCP guide said claude.ai could not connect.** It can: its custom connector now
  sends request headers, so a Meadow token goes in an `authorization` header with
  "No sign-in" chosen. `docs/mcp.md` gives the steps, and it and the design record now
  name ChatGPT as the one web client still waiting on OAuth.

### Reversed
- Nothing.

---

## [1.8.0] - [15-Sep-2026]

### Changed
- **Editing through a share link needs an account.** A board or lea shared as "Anyone
  with the link can edit" still opens for anyone holding the link, but somebody who is
  not signed in gets it as a viewer. Signed in, the same link edits as before.
  - **Enforced on the server, not only in the view.** `link_role` in `permissions.py`
    is the one rule, and `resolve_access`, the public board route and the guest
    ws-token mint all go through it, so a scripted guest's writes are dropped at the
    socket like any viewer's.
  - **Sign in to edit.** A signed-out visitor on an editor link sees a button beside
    the viewer badge. It opens sign-in on the same address, with a way back to keep
    viewing, and lands back on the board able to edit. A sign-in through a provider
    keeps the link across the round trip too.
  - **The owner is told.** The share dialog adds "Editing asks them to sign in." when
    the link grants editing.
- `GET /share/{token}` answers `role` for the signed-out caller and adds `link_role`,
  what the link grants once signed in.

### Reversed
- **Anonymous editing through a link.** Editor links used to let anyone edit with no
  account. Edits with no account behind them cannot be attributed, rate-limited per
  person or answered for, so the link now needs a sign-in for that.

---

## [1.7.1] - [15-Sep-2026]

### Changed
- **No other product's name in Meadow.** Code comments, the design record and earlier
  changelog entries described behaviour by comparing it to other whiteboard and notes
  apps; they now describe the behaviour itself. The access-token name placeholder
  suggests "AI assistant on my laptop" instead of naming one. Names that do something
  stay: share targets, sign-in providers, standard meta tags, and each client's own
  setup steps in `docs/mcp.md`.

### Reversed
- Nothing.

---

## [1.7.0] - [14-Sep-2026]

### Added
- **A fine-grained token can be allowed to make glades.** Until now only a classic token
  could, so an assistant that needed a new glade had to be handed the whole account to
  get one. **Create glades** is now a permission of its own, below the glade list on the
  token, and off unless it is turned on.
  - **What it makes is its own.** A glade created through a fine-grained token is added
    to that token's list straight away with view, edit and delete, so the assistant can
    fill in what it just asked for. Nothing else it can reach changes, and it is the one
    way a token's list grows without its owner editing it.
  - **A token with create and no glades at all.** The narrowest useful shape for an
    assistant: it starts able to reach nothing, and can only ever touch what it made
    itself. The create form and **Change permissions** both accept it.
  - **Bounded and reversible.** Creating is refused once the token names as many glades
    as one may hold, so the list cannot grow without limit. Turning the permission off
    stops it making more; the glades it already made stay on its list until they are
    removed from it.
- **The assistant is told about it.** `get_my_access` and the MCP server's instructions
  say whether the token may create, and the editing tools are offered to a token that
  may create even before it has a glade, since the glade it makes will be its to edit.

### Changed
- **Change glades** on a token is now **Change permissions**, since it changes creating
  as well as the glade list.

## [1.6.0] - [14-Sep-2026]

### Added
- **Assistants can look at a glade, not only read it.** `get_glade_snapshot` returns a
  PNG of the glade as the canvas draws it: shapes, arrows with their heads and routes,
  labels, stickies and ink. Pass `include_graph` to get the nodes and edges drawn in the
  same result, with the ids to edit them by, so the picture and the raw data can be
  checked side by side. A region or a set of ids shows part of a large glade, and a
  light or dark theme can be chosen.
  - **Drawn from the document, in the MCP server.** The picture is SVG built with the
    same geometry functions the canvas uses, turned into PNG by resvg (WebAssembly)
    with the canvas's own fonts. No browser is involved. Fonts and word wrapping can
    differ slightly from the browser; positions, shapes and routes do not.
  - **The same access as reading.** Anyone who can view a glade can take a snapshot,
    fine-grained view-only tokens included, and nobody else can. It goes through the
    same socket handshake as every read, so there is no new API route or permission.
    A revoked token, a glade the token does not name, and a password-protected glade
    are refused as they are for reads.
  - **Nothing leaves except the picture.** Labels are escaped and the SVG carries no
    links, styles or external references, so a label cannot become markup and nothing
    is ever fetched. The image is returned inline and never stored, cached or given a
    URL. Other people's cursors and selections are not in it.
  - **Bounded.** 4096 pixels on each side at most, 5000 objects per picture, 2000
    characters per label, and one render at a time. Text too small to read is left
    out, which also keeps a 5000-object glade under a second.
- **Writes come back with a picture.** Looking at the result is now the default rather
  than a step an assistant has to remember.
  - `create_nodes`, `connect`, `update_objects`, `set_text`, `apply_diagram` and
    `tidy_layout` return a 1000-pixel picture of the area they touched, after the JSON.
  - A preview returns a picture too. It is drawn from a private copy of the glade with
    the plan applied, never sent anywhere, so the result can be seen before it is written.
  - The server instructions ask the assistant to check the picture (text fits, lines
    clear of shapes, labels readable) before calling a diagram done.
  - `snapshot: false` leaves the picture out of one call. `get_glade_graph` takes
    `include_snapshot: true`. `--no-snapshots` or `MEADOW_MCP_SNAPSHOTS=off` turns
    pictures off for a client that cannot show images.
  - A picture that fails to render never fails the write; the result says why it is
    missing instead.
- **Tests.** Written before the tool: `pnpm e2e:mcp` checks that a view-only token gets
  a snapshot, and that a glade the token does not name and a revoked token get an error
  and no image, that a diagram write and a preview both carry a picture while the preview
  leaves the glade unchanged, and that `snapshot: false` leaves it out.
  `packages/mcp/test/look.test.ts` checks that a preview copy never touches the glade,
  even for a viewer. `packages/mcp/test/snapshot.test.ts` covers escaping hostile labels, no
  external references in the markup, cropping, the object and size caps, text culling
  and both themes. `MCP_E2E_SNAPSHOT` saves the e2e snapshot to a file.

### Fixed
- **A diagram read out as Mermaid and sent back could duplicate nodes (1.4.0).** Mermaid
  ids cannot start with a digit or contain a dash, so `export_mermaid` rewrites those
  ids (`0b-c` becomes `n_0b_c`), and `apply_diagram` did not map them back. About one
  glade id in six starts with a digit. Those nodes matched by label when the label was
  unique, and were drawn a second time when it was not. `apply_diagram` now maps an
  exported id back to the object it came from. The Mermaid round-trip test used random
  ids and failed only when one started with a digit; it now uses fixed ones, and a
  regression test covers the match.

### Changed
- **The MCP image ships the snapshot assets.** The build decompresses the web app's
  woff2 fonts to TrueType (resvg does not read woff2) and copies them, with resvg's
  WebAssembly, to `dist/assets` beside the bundle. `pnpm --filter @meadow/mcp test` does
  the same for the tests.

---

## [1.5.0] - [14-Sep-2026]

### Added
- **Diagrams an assistant draws come out clean.** Before, a diagram drawn through the MCP
  server often had text spilling out of its boxes, arrows sharing one line, labels on top
  of each other, and lines running straight through shapes. Now:
  - **Shapes fit their labels.** A node created without a size is sized to its text,
    including headings and bullet lines. A diamond, ellipse or cylinder gets the extra
    room its shape needs, because the overlay only uses the rectangle inside it.
  - **Room for labels and bends.** The layout reserves space between columns for edge
    labels. It widens a gap when an edge across it drops further than the gap is wide,
    because the canvas only bends an arrow the way it flows when the gap is wider than
    the drop.
  - **Arrows attach and bend where they read best.** The server picks the side of each
    shape an edge uses and spreads edges out along that side, ordered so neighbours do
    not cross. It also picks where each elbow turns. Candidates are scored on the path
    the canvas will actually draw, penalising a line through a shape, a line on a line,
    and a label on a label or a shape. When no bend is clear, a straight line is used.
  - This applies to `create_nodes`, `connect` and `apply_diagram`. Edges now default to
    elbows.
- **`check_layout`.** Reports what would look wrong on the canvas: text overflowing its
  shape, overlapping shapes, a line through a shape it does not connect, lines drawn on
  top of each other, labels on labels or shapes, and loose arrow ends. Every write also
  reports the problems it left, so an assistant finds out without looking.
- **`tidy_layout`.** Lays out an existing diagram again with the same layout and routing.
  It grows shapes whose text does not fit (never shrinks them) and re-attaches their
  arrows. It works on the given ids or on every connected shape. It can keep positions
  and only resize and re-route, and it can be previewed like any write.
- **Tests.** `packages/mcp/test/layout.test.ts` covers sizing, ports spread on a shared
  side, an edge that skips a column staying off the shape between, and a messy board
  that `check_layout` flags and `tidy_layout` clears. `pnpm e2e:mcp` draws a diagram,
  expects it to report clean, and checks and tidies it against a real API. Set
  `MCP_E2E_SHOT` to a path to save a screenshot of the result on the canvas.

### Changed
- **The MCP server's instructions** now tell an assistant to leave out coordinates and
  sizes, keep node labels short, and use `check_layout` and `tidy_layout` when a write
  reports problems.

### Reversed
- **Curving a return edge (1.4.0).** An arrow back between two already-connected shapes
  used to be drawn as a bow, so it did not lie on top of the first. It fixed only that
  one case, and a curve among elbows reads as a different kind of connection. Spreading
  ports along each side now keeps both edges apart as parallel elbows, so the special
  case is gone. A caller can still ask for `routing: 'curved'`.

### Known limitations
- **One bend per arrow.** The canvas draws an elbow arrow with a single bend and does
  not route around shapes. A long edge that skips several columns can still cross a
  shape when no single bend is clear, and `check_layout` reports it. Routes with more
  bends need a canvas change and are not in this release.

---

## [1.4.0] - [13-Sep-2026]

### Added
- **AI assistants and coding agents can read and edit glades, through an MCP server.**
  `packages/mcp` is a Model Context Protocol server that works with Claude Code, Codex,
  VS Code, Antigravity and other MCP clients. Setup for each is in `docs/mcp.md`.
  - **Reading.** An assistant reads a glade as nodes and edges: which shape is which,
    what each arrow connects and which way it points, and what its label says. It can
    also read the lossless file or a Mermaid flowchart, search by label, type or region,
    and page through large boards.
  - **Writing.** It can create glades and nodes, connect them, relabel, restyle, move and
    delete by id, set rich text from light Markdown, import a `.meadow.json` file, and
    draw or extend a diagram from nodes and edges or from Mermaid.
    - `apply_diagram` matches existing nodes by id or unique label, adds only what is
      missing, and never deletes.
    - Nodes given without coordinates are laid out beside the existing content, and an
      arrow back between two connected shapes is curved clear of the first.
    - Every write can be previewed first, and each call lands in one transaction or not
      at all.
  - **A live peer.** The server joins the glade over the same websocket and handshake as
    a browser. People with the glade open watch the edits arrive, and the assistant
    appears among the wanderers while it works.
  - **Two transports.** stdio for local clients, and Streamable HTTP served at `/mcp`
    behind nginx by a new `mcp` service in `docker-compose.yml`.
- **Personal access tokens, under Profile > Access tokens, in two kinds.**
  - **Classic.** Everything the account can do, on every glade.
  - **Fine-grained.** Only the glades you choose, each with its own View, Edit and Delete.
    Turning Edit or Delete on turns View on; a glade not chosen does not exist for the
    token. Its glades can be changed later, and anything using it picks the change up
    immediately.
  - **Narrowing only.** Either kind can only narrow its owner: a viewer's edit grant edits
    nothing, a locked glade stays locked, and password-protected glades cannot be opened.
    The secret is shown once and only its digest is stored.
  - **Enforced by the server.** A token that may edit but not delete cannot remove objects
    even by writing to the websocket directly. Every change it sends is replayed on a copy
    of the glade first and dropped whole if the grant does not allow it.
  - **Where a token is accepted.** Only on reading the account, listing, reading and
    creating glades (classic only), minting a ws-token, and describing itself. Every other
    route refuses it. A token cannot manage tokens or sessions.
  - **Revoking.** Revoking takes effect immediately, including on glades the token has
    open, and leaves the same person's browser connected.
- **Assistants are told their boundaries.**
  - The MCP server reads the token's permissions at startup and puts them in its
    instructions.
  - `list_glades` shows `can_edit` and `can_delete` for each glade, and `get_my_access`
    describes the token.
  - Tools a token cannot use anywhere are not offered, and a refused call names the
    missing permission.
- **Tests.** `services/api/tests/test_api_tokens.py` (42 tests) was written before the
  implementation. It includes raw websocket updates that bypass every client check.
  `pnpm e2e:mcp` checks the whole path with a real API, the built server over stdio and
  HTTP, and a browser watching live edits:
  - classic, view-only and split edit/delete tokens;
  - a glade the token does not name;
  - revocation, and persistence across a reload.

### Changed
- **The build order in ARCHITECTURE section 9 changed.** Agent access (1.3.0 and this
  release) was built before the M6 deploy closed, ahead of the "LLM features after v1"
  rule. The reason is recorded there. Nothing inside Meadow calls a model.

### Known limitations
- **Web connectors.** The claude.ai and ChatGPT custom connectors sign in with OAuth,
  which is not built yet, so those two cannot connect. Clients that accept a bearer
  header or a local command can.
- **Undo.** A person's Ctrl+Z does not undo an assistant's edits, because undo only
  tracks your own changes. This is intended.

## [1.3.0] - [13-Sep-2026]

### Added
- **A glade can be saved as a file and opened again with nothing lost.** "Export as a
  file..." in a board's More menu downloads `<title>.meadow.json`, and Import on the
  board list makes a new board of the file's kind with everything in it. The file holds
  every object with its fields, props and rich text, every arrow binding with its anchor
  and gap, the z-order, and the board's `meta` (a lea's pages, torn-out ones included,
  and its paper). Ids are kept. Exporting, importing and exporting again gives a
  byte-identical file, which `apps/web/src/doc/interchange.test.ts` checks against a
  board holding every object type, all three arrow routings, a free arrow end, rotation,
  a negative width and every text mark. `pnpm e2e:board` checks the same through a real
  browser, socket and Postgres, across a reload.
- **The format is documented for tools outside Meadow.** `packages/schema/glade.schema.json`
  is a JSON Schema generated from the zod schema, and a test fails if the two drift. A
  file written by hand or by another program is validated entry by entry: a malformed
  object, binding or setting is skipped and counted, a binding to a missing object
  becomes a free end, and the import says what it skipped. A file that is not a glade,
  has an unknown format version, has more than 50,000 objects or is over 64 MiB is
  refused with the reason.
- **Pasting a glade file as text into a board adds its contents** as an ordinary paste,
  with fresh ids, so a file copied out of an editor or a chat lands on a board that
  already has things on it.
- **The site shows it working.** `/features/` has a section, "Take any board away as a
  file", with a small glade beside its `.meadow.json` file: each shape, the arrow and
  their entries in the file light up together in turn, and hovering either half picks
  one, with no script. The home page gets the same demo as a full-width highlight tile.
  The FAQ gains "Can I get my boards out of Meadow?" (sixteen questions, structured data
  matching), and `llms.txt` links the file schema.

### Known limitations
- Images and frames are in the object type list but not built yet, so the file's
  `assets` section is reserved and empty.
- A reload between choosing a file on the board list and the new board opening loses the
  import and leaves the new board empty.

## [1.2.0] - [12-Sep-2026]

### Added
- **Four pages under the landing page: `/features/`, `/collaboration/`, `/faq/` and
  `/source/`.** The detail that used to crowd the home page has room of its own.
  `/features/` covers glades, leas, the thirteen input languages, what holds across both
  kinds of board, and every keyboard shortcut, with a sticky index that marks the section
  being read. `/collaboration/` covers presence, merging, sharing, invitations, access
  requests, the three roles, board passwords, locks and sessions. The FAQ moves off the
  landing page onto its own, grows from seven questions to fifteen in four groups, gains
  a search box and an expand-all, and carries FAQPage and breadcrumb structured data that
  match the visible text word for word. The source page says what PolyForm Internal Use
  1.0.0 allows and forbids, how to start Meadow with Docker Compose on a laptop or for a
  team, what it is built with, what its own benchmarks have measured, and where the
  README, architecture record and changelog are. All four are in the sitemap and in
  `llms.txt`.
- **A light and dark switch on the site, shared with the app.** One button flips
  between the two, with the app's sun and moon icons and labels, and writes the app's
  `meadow.theme` key, so a choice made on the site holds in the app and the other way
  round, including in tabs already open. With nothing chosen the site follows the OS,
  which is what the app calls `system`. The stored theme is applied before first paint,
  so it never flashes the other one.
- `llms.txt` at the site root, linking the pages, the app, the source, the licence and
  the changelog. Lighthouse's agentic browsing audit failed on it, because the path fell
  through to HTML with no H1 and no links.
- **Small working demos instead of descriptions.** The home page and `/features/` show
  phonetic input typing `nomoskar` into `নমস্কার` and walking the thirteen languages,
  the pen's assist turning hand-drawn ink into real shapes, a lea's paper in each stock,
  two people's edits merging in one sentence, and a glade with three cursors crossing it.
  Only the typing needs script; the rest switch on `:has()` and CSS alone, and every one
  of them still says what it means with no script at all.
- **A menu on phones**, built on the browser's own popover, so opening, closing on Escape
  and closing on a tap outside all come from the browser. Under 820px the four navigation
  links simply were not there before.
- The thirteen languages are printed in their own scripts, from nine Noto faces cut down
  to the words these pages show: 2 to 10 KB each, and a script is fetched only when a
  page lays out a letter of it.

### Changed
- **The landing page is rewritten twice over.** It is 1160px wide instead of 940px, with
  one 16 to 32px gutter, and buttons are 38px (32px in the header) instead of 52px, each
  saying what it does instead of "Open Meadow" on every one. It now reads as a summary
  rather than a manual: the hero stands on the canvas's own dot grid with the screenshot
  in a window frame and two wanderers crossing it, then four figures, then seven
  highlight tiles that each demonstrate one thing and link to the page that explains it,
  then a panel showing a live glade beside what control an owner has. The long feature
  lists and the checklist move to `/features/` and `/collaboration/`. The footer carries
  the tagline under the logo and product, resource and account columns instead of a name
  and a licence line, and a back-to-top button floats in once the page is scrolled.
- The five static pages share one head, header, footer, icon sprite and stylesheet from
  `apps/web/site/`, inlined by `sitePartials()` in `apps/web/vite.config.ts`. Each page
  is still one static document with its CSS inline and nothing to fetch. The colours are
  the app's own tokens, value for value.
- **A build strips what only the author needs.** `sitePartials()` now minifies the inline
  CSS and script, drops the HTML comments, and gives each page only the icons it actually
  names instead of the whole sheet. `pnpm dev` still serves the readable copy. The home
  page went from 100 KB to 69 KB (26 KB to 18 KB over the wire) and the features page,
  the longest, from 109 KB to 81 KB (27 KB to 20 KB).
- nginx caches `/brand/` for 30 days, as it already did for `/fonts/`, and compresses at
  level 5 rather than the default 1. These pages are hand-written HTML with their CSS
  inline, so the document is the whole payload.
- They are set in Comic Neue, the app's interface face, instead of the system stack,
  with both weights preloaded. A fallback resized to Comic Neue's measured widths
  (`size-adjust` 97.4% regular, 97.6% bold) keeps the swap from moving the layout: CLS
  on a throttled phone load was 0.14 with the OS fallback and is 0.005 with this one,
  measured with a layout-shift observer under Chrome network emulation.
- **The hero screenshot matches the theme**: a light board on the light theme and a
  dark one on the dark, switching with the theme button as well as with the OS. Both
  are responsive WebP, 29 KB at desktop width instead of a 207 KB PNG, with
  `fetchpriority="high"` as the LCP element. The header wordmark is 3 to 13 KB by pixel
  density instead of 122 KB. `og-cover.png` stays for Open Graph and the README.
- Links to GitHub, the licence and the docs open in a new tab and say so to screen
  readers. The tab title uses a pipe instead of an em dash, and the copy drops em dashes.
- **The highlights on the home page are quieter.** Every tile now opens the same way, a
  badge beside its heading, where the languages tile alone used to stack them. The
  thirteen language chips are set in each language's own script rather than in thirteen
  identical English pills, and the demo names the one it is playing; the twelve "and
  everything else" pills become three columns of plain text, because none of them was
  ever a button. Chips across the whole site drop to weight 600 and a hairline border,
  and the demos that carry a long rail drop the filled background as well.
- **Presence names are set lighter.** They are captions on somebody else's cursor, and
  at 12.5px/700 with a 6px shadow they read as headings and pulled the eye off the demo
  they were standing on. Now 11.5px/600 with a 3px one.
- **The theme button has a rule between it and the account buttons.** It is a page
  control and `Sign in` and `Get started` are not, and a row of four read as one set.
  Below 820px it leaves the header entirely and lives in the phone menu, so the phone
  header is the wordmark, one button and the menu.
- **The demo cast is named for the meadow, not for people**: Cherry, Snowy, Lilac and
  Crayon, with a guest on a share link called Otter, which is a name
  `src/features/auth/guest.ts` actually generates. The invented people they replace
  carried a plausibility they had not earned, and one of them had a pronoun.
- The glades and leas are peers, so the footer lists both. It linked only to leas.
  Keyboard shortcuts moved from Product to Resources, where a reference belongs.
- **`Home` joins the top bar.** Every other page was reachable from it and the home page
  was not, unless a visitor guessed that the wordmark was a link.
- **The crowd in the renderer tile is Meadow's own eight shapes.** It was five coloured
  outlines that are nothing this app draws. It is now a mask over one flat colour, so it
  themes with the page, it grows into whatever height the row leaves it, and it fades out
  on both open edges rather than being sliced through the middle of a row.
- An inserted word in the merge demo is marked the way a selection is marked on the
  canvas, a tint and a ring in the other person's colour. The 2px underline it replaces
  was cut square by the corner radius it sat inside.
- The landing page's lea demo has no "Match theme" stock of its own: it opens on the
  paper the page is already wearing and follows the theme button until a visitor picks a
  stock, at which point the choice is theirs. The demo on `/features/`, which does offer
  the stock, now opens on it rather than on kraft.
- **Three things on the page move when they are first seen**: the figure in the renderer
  tile counts up to 5,000, the two edits in the merge demo wipe in one after the other
  and can be replayed, and a tile lifts under the pointer. All three are off under
  reduced motion, and the markup carries the finished state, so a crawler and a visitor
  with no script get the answer and not the animation.

### Fixed
- **The landing page called Meadow open source.** It is not: `LICENSE.md` is PolyForm
  Internal Use 1.0.0, which forbids distribution. Every page, its meta and Open Graph
  descriptions and its structured data now say source-available, and the FAQ answers
  "Is Meadow open source?" with what the licence actually permits.
- **Primary buttons failed contrast in dark mode.** White on `#4f9bee` is 2.9:1. The
  site's buttons use `#1f6fc8` in dark mode (5.0:1); light mode is unchanged at 5.4:1.
  The current page's nav link uses the accent's hover weight, 5.6:1 on its tint where
  the plain accent was 4.25:1.
- **Three of the thirteen sample words were not greetings.** Bengali was `amar`, "my";
  Punjabi was `sat`, the first word of a greeting and on its own "truth"; Gujarati was
  `kem`, the first word of one and on its own "how". The other ten all say hello. They
  are now `nomoskar` for `নমস্কার`, `namaskar` for `ਨਮਸਕਾਰ` and `namaste` for `નમસ્તે`.
  The Bengali spelling is also what the Avro scheme in `src/text/bengaliPhonetic.ts`
  actually transliterates: `namaskar` there gives `নামাস্কার`. The app's own
  input-language announcement reads the same list, so it changed with them.
- `scripts/subset-landing-fonts.py`, which cuts those nine Noto faces down to the words
  the pages print. The subsets existed with no way to remake them, so a changed sample
  word rendered as empty boxes on any machine without that script installed, which is
  exactly what the Gurmukhi and Gujarati words above did until they were recut.
- **The benchmarks on `/source/` say what they were taken on**: four cores and 4.9 GB
  under WSL2, with the load generator sharing them. They are floors, not ceilings, and
  the page said neither.
- Dark lea paper and the landing page's tile are both `#171c23`, so the sheet vanished
  into the card it was lying on. It has an edge of its own now.
- The Bengali example rendered as empty boxes on machines with no Bengali font. It now
  uses a subset of Noto Sans Bengali holding only the glyphs on the page, set at the
  surrounding text size and weight 300 so it does not read as bold beside Comic Neue.
- **The hero's buttons moved the page when the font arrived.** Side by side they fit one
  row in Comic Neue and wrapped onto two in the metric-matched fallback, and the row
  collapsing from 98px to 44px pushed the screenshot and everything under it up: 0.105 of
  layout shift on a throttled phone, against a 0.1 budget. Below 480px a pair of buttons
  now stacks, which is the same height in either face. The worst case across phone widths
  is 0.048.
- **Two things these pages claimed that the code does not do.** A lea offers select and
  pan, not a glade's drawing tools, and its pages can be added and torn out but not
  reordered; and shapes alone go to the GPU as one instanced draw call, with arrows and
  ink on passes of their own. The pages, the FAQ's structured data and `llms.txt` now say
  what `src/features/boards/kinds.ts` and `docs/core/ARCHITECTURE.md` say.

### Known limitations
- The fallback's `size-adjust` was measured against Roboto, the only Arial-class face on
  the development machine. Arial on Windows and macOS is close but was not measured.
- The app's own `button.primary` uses the same white-on-`#4f9bee` pair in dark mode and
  still has the 2.9:1 contrast. Only the static pages changed.
- A headline or a paragraph can still re-wrap when Comic Neue replaces the fallback, and
  at 360px that is 0.048 of layout shift on a throttled cold load. It is inside the 0.1
  budget and Lighthouse measures 0, but only a font that never swaps would make it zero
  on a real phone.
- The static half of `scripts/stack-check.mjs` is stale: it expects `/` to reference a JS
  bundle and unknown paths to fall back to the app. Neither has been true since the
  landing page was split out.

---

## [1.1.0] - [11-Sep-2026]

### Added
- **Installable app (PWA).** A service worker at `/sw.js`, scoped to `/app`, makes
  Meadow installable to a home screen or desktop and lets the installed app open with
  no network. The build generates it (`serviceWorker()` in `apps/web/vite.config.ts`,
  template in `apps/web/pwa/sw.js`) with the exact fingerprinted bundles to precache,
  and its version is a hash of that list, so a deploy that changes no bundle does not
  reinstall it. The `/app` shell is network-first, so online launches still get the
  current deploy straight away. Bundles and fonts are cache-first, and brand PNGs are
  cached when first used. `/api` and `/ws` are never intercepted. No worker is
  registered in dev.
- A real maskable icon, `brand/icon-maskable-512.png`, full-bleed with the mark inside
  the safe zone. The manifest used to give the rounded tile as maskable, and a
  platform mask cut its corners. The manifest also gains `"id": "/app"`.
- iOS home-screen meta tags on `app/index.html`, so an installed app opens without
  Safari's chrome.

### Known limitations
- Offline, the installed app opens but cannot sign in or fetch a board it has not
  already synced: session refresh and board loads need the API. Boards already in the
  browser's y-indexeddb store are unaffected.
- The landing page at `/` is not cached and still needs a network.

---

## [1.0.1] - [11-Sep-2026]

### Fixed
- **Signed out after a few minutes of normal use.** A refresh rotates the token on the
  server whether or not the response reaches the browser. When it did not (a tab closed
  or reloaded with the request in flight, including the board's thumbnail upload when
  a tab is hidden, or a dropped connection), the browser kept the spent token, and its
  next refresh, up to fifteen minutes later, was treated as theft and ended the
  session. A spent token is now accepted, with a full rotation and a new cookie, when
  it is the direct parent of the family's live token, that live token has never been
  used, and it was rotated away within the last hour
  (`MEADOW_REFRESH_ROTATION_RECOVERY_SECONDS`, 0 turns this off). Theft detection still
  holds: the new token names the presented one as its parent, so the other copy of the
  lineage is refused as reuse, and the family is revoked, the next time it is used.
  Migration `0014` adds `refresh_tokens.parent_id`. Existing sessions keep working and
  can recover a lost rotation from their next refresh onwards.
- **Deploy failed to build the API image.** The `1.0.0` and `1.0.1` version bumps
  changed `services/api/pyproject.toml` without regenerating `uv.lock`, which still
  recorded `meadow-api` as `0.0.0`, so `uv sync --locked` refused to build. The lock
  now matches, and a version bump in `pyproject.toml` needs `uv lock` in the same
  change.

---

## [1.0.0] - [11-Sep-2026]

The first release: Meadow deployed and live at `meadow.creara.in`, built from
everything M0 through M6 delivered.

### Added
- **Deployed.** The production stack from M6 runs at `meadow.creara.in`, behind the
  host's edge proxy.
- **Licensed under PolyForm Internal Use 1.0.0.** `LICENSE.md` carries the official
  text unchanged. Use and modification are permitted for internal business operations;
  distribution is not. The npm manifests point at it with `SEE LICENSE IN LICENSE.md`,
  since PolyForm Internal Use has no SPDX identifier.
- **Versioned.** Every package is `1.0.0`, and releases from here on follow semantic
  versioning.

---

## M6 - Ship v1 - 11-Sep-2026

The development phase for v1: ink, sharing, accounts, and the infrastructure to run
the thing in production.

### Added
- **Sessions are live, and terminating one actually terminates it.** The list was a
  snapshot: a sign-in on another device showed up only if you reloaded, which on a
  security screen is worse than useless - you check it, see nothing new, and cannot
  tell whether that was true a second ago or an hour ago. And the button under it
  revoked a refresh token, which meant no *new* access token could be minted while the
  one already in the terminated browser kept opening every endpoint for up to fifteen
  minutes. The tab looked signed in for as long as nobody touched it.

  Both halves are fixed by the same mechanism. A change to an account's sessions is
  published on a Redis channel for that user, and every open browser holds a
  server-sent-events connection to `GET /auth/sessions/stream`. A login, a logout, a
  termination or a token rotation anywhere lands on every open copy of the profile page
  without anything asking for it, and a browser that has been terminated is told so
  directly and drops to the login screen while sitting idle - which is the case that
  matters, because a browser doing nothing is a browser that would never otherwise ask
  the server a question.

  The stream is authenticated by the refresh cookie, because an `EventSource` cannot
  set an Authorization header. That is not a workaround: the cookie also says which
  session is reading, which is exactly what the stream needs in order to tell that
  session it is over. Server-sent events rather than a websocket because there is
  nothing to send upstream, and the app's own socket is board-scoped - a signed-in user
  with no board open has no connection at all.

  A terminated browser says why. Dropping to a login form with no explanation reads as
  the app having crashed and lost the session, so it raises a red toast - "You were
  signed out. This session was terminated from another device." - and holds it longer
  than an ordinary error, because it arrives at a tab nobody was looking at and is the
  only account of what happened that anyone will get.

  Access tokens now stop working too, which is what makes the claim true rather than
  cooperative. A terminated family goes on a Redis denylist for one access-token
  lifetime and `current_user` refuses a token minted for it, so a client that ignores
  the stream - a stolen token, a script, a tab with no feed - is refused anyway.

- **The sidebar collapses to a rail.** It was a fixed 15rem column with no way to get
  it back, which on a small laptop is a fifth of the width spent on five filters that
  do not change. A button beside the wordmark narrows it to its icon column and widens
  it again, and the choice is remembered per browser.

  It is the same sidebar narrowed, not a second one: every row keeps its place, its
  order and its active state, and only the words go, so expanding it lands you exactly
  where you were. Search is the one control that cannot survive as an icon, so in the
  rail the magnifier becomes a button that expands the column and gives back the field.

  A drawer is never a rail. Below the tablet breakpoint the sidebar is already a narrow
  overlay that is dismissed rather than narrowed, so a remembered desktop collapse is
  overridden there instead of leaving a phone with a strip of unlabelled icons over its
  board list.

- **A sessions log, so "where am I signed in?" has an answer.** The account could be
  signed in on any number of browsers and there was nowhere to see them. Logging out
  ended the one in front of you; a laptop left signed in at a library stayed signed in
  for thirty days and nobody could say so.

  The profile page now lists every browser holding a live session: what it is
  ("Firefox on Windows"), on what kind of device, from what address, when it signed in
  and when it was last active. The browser reading the list is marked, and each of the
  others has a button that terminates it immediately, plus one that terminates all of
  them at once. Every row is two lines: the rows are compared at a glance rather than
  read one at a time, so the four facts sit on one line under the name.

  **No new notion of a session was invented for it.** A session here is a refresh-token
  family, which is already what decides access: one browser signs in once, gets a
  family, and rotates within it until it logs out or the family is revoked. So the list
  is the live sessions themselves rather than a log written beside them, and revoking a
  row really does lock that browser out on its next call - the same mechanism reuse
  detection and the password reset have always used. What it needed was one column:
  `refresh_tokens.family_started_at`, carried forward by every rotation, so a live row
  is a self-contained account of one session and the login time survives both rotation
  and any future pruning of spent rows.

  The current session is identified from the refresh cookie, which is already scoped to
  `/api/v1/auth` and so arrives at these routes on its own. The access token stays
  deliberately blind to which session issued it: putting a session identifier into the
  credential handed to every endpoint would be the wrong trade for saving one lookup.
  It cannot terminate itself either - that would revoke the cookie without clearing it,
  leaving the client holding credentials it thinks are good - so it answers 409 and
  points at the log out button one card below.

  "Last active" is when that browser last renewed its access token, which is the closest
  thing to activity the server actually witnesses, and an idle tab is honestly reported
  as idle. There is no geolocation: the address is shown as an address, because a
  guessed city on a security screen is worse than no city.

- **A trash, so deleting is not the one irreversible click.** Deleting a glade or a lea
  removed the row and cascaded its update log, its snapshots, its grants and its share
  link away with it, immediately and for good. That was the single most destructive
  action in the app, on the one thing the app exists to hold, and it was one click and a
  confirm away from the board list.

  Deleting now moves a board to the trash and nothing else happens: the row keeps its
  place and everything hanging off it is untouched, so restoring is one column going
  back to null rather than a rebuild. A board waits there for
  `MEADOW_TRASH_RETENTION_HOURS` - 720, thirty days, by default, and in hours so a
  deployment can set a window short enough to watch work - and then the worker's hourly
  sweep does the hard delete that `DELETE /boards/{id}` used to do inline. The owner can
  bring it back at any point before that, or empty it early from the trash view.

  **A board in the trash is unreachable, not hidden.** `resolve_role` refuses a row with
  a `deleted_at`, which is what makes that true everywhere at once: every router and the
  websocket handshake already resolve through it, per ARCHITECTURE 7, so none of them
  needed a filter of its own and none of them can forget one. The one way in that does
  not resolve a role - a public share link, which answers callers with no account - says
  it once more in `resolve_link`. Sockets are evicted on the delete exactly as they were
  before, because people typing into a board nobody can open afterwards is the same
  failure whether the row is gone or merely suspended. The link is suspended rather than
  revoked, so a restore gives back the same address rather than breaking every copy of
  one that was only ever going to be away for a week.

  Lea pages got the same treatment, and they had to get it a different way. A page torn
  out took its writing with it and could not be undone - deliberately outside the undo
  stack, because an undo scoped to `objects` would have brought the writing back onto a
  page that stayed gone. A torn-out page now keeps its entry and its rows exactly where
  both were, marked with a `deletedAt` in `meta.pages`, and comes back to its own place
  in the diary rather than to the end of it. Nothing can reach it meanwhile: the camera
  is fenced to the open page's slot, and slots are still never reused. These pages live
  inside the CRDT document, which the server stores as opaque updates and never reads,
  so the sweep for them runs on the client when somebody who can write opens the lea -
  against the window the server serves at `GET /config`, and never against a guess, so a
  failed read leaves the trash alone rather than emptying it early.

  The board trash is owner-only, both the list and the two actions on it: restoring and
  purging are owner powers, so a row anybody else could see would be somebody else's
  discards with nothing on it they could do. It sits at the foot of the sidebar, and a
  lea's torn-out pages fold away at the foot of its page panel, absent entirely until
  there is something in one.
- **A password on a glade or a lea, and it outranks everything else.** Sharing could
  answer "who may open this" three ways - a workspace seat, a board grant, the public
  link - and every one of them is about who somebody *is*. None of them was any use for
  the thing an owner actually does when they read an address out to a room: let these
  people in, and nobody else, whatever else happens to be true.

  So a board can have a password, set by its owner, and it sits in front of all three.
  It is asked of a stranger on a public link, of a member with an editor grant, and of
  the owner who set it - and that last one is the feature rather than an oversight. An
  exemption for the person who set it would make the control weaker than its own label,
  and it is exactly the sort of convenience that gets added later without anybody
  noticing it is a hole. There is a test named after it.

  **Nobody is ever locked out of their own board by it.** Setting, changing and removing
  are owner-only routes and none of them asks for the current password: the owner has
  already proved who they are with their session, and making them produce a string they
  may have lost would turn the only way out of a forgotten password into another thing
  it locks. Forgetting one costs a click, not a board.

  **Typed once, not on every reconnect.** A correct answer mints a short-lived signed
  pass naming one board and the password version it was minted against. It carries no
  identity and grants no role - a receipt, not a credential - and the browser keeps it in
  `sessionStorage`, so closing the tab is what locks the board again. That is the right
  scope for a meeting-room display or a borrowed laptop, which `localStorage` would
  quietly turn into a copy of the password.

  **Changing it takes effect on the people already inside.** Every set, change and
  removal bumps `boards.password_version`, which is baked into the pass and into the
  ws-token minted from it and compared at every handshake and every fifteen-minute
  revalidation - so there is no table of issued passes to sweep and nothing waits for an
  expiry. The change also evicts the board's sockets, the owner's own included, which is
  what makes "the old one has gone round too far" a thing you can actually fix.

  The check lives in `resolve_access` beside the role and the lock, because a rule that
  outranks the role has to be resolved wherever the role is or there is a route that
  forgets it. Nothing of the document is rendered behind the prompt, and the local
  IndexedDB copy is erased on the way to it - a password on a board whose contents were
  still sitting in the browser would be a lock with the window left open.

  It is set from the glade's own three-dot menu, under Share and owned by the same
  person, because it is the other half of the same question: sharing decides who is told
  about this glade, and the password decides whether being told is enough. Cards in the
  list carry a key when a board will ask for one - it is the card you should not click
  while screen-sharing - and a padlock when the owner has frozen edits.
- **A glade or lea password can be four characters now, down from six.** It is read out
  to a room or typed off another screen, and every character over the minimum is one more
  chance to fumble it in front of people.

  Worth being plain about what that costs, because the earlier six was chosen so the rate
  limit would be doing arithmetic rather than a formality. Four digits is ten thousand
  possibilities: nothing to a machine, and a great deal to a machine allowed ten tries
  every five minutes. So the throttles are now the whole defence rather than a backstop -
  `rate_limit_board_password` for a signed-in caller, and `rate_limit_share` for a
  visitor on a link, which is keyed on a client address and is the looser of the two.
  There is a note on `MIN_LENGTH` saying so, aimed at whoever next thinks about raising
  either limit. The boundary is pinned from both sides in the tests, since a minimum is
  exactly the sort of number that moves without anybody noticing.
- **A way back in when the owner forgets a board's password.** The entry above says
  forgetting one costs a click and not a board, and that was true of the routes and
  false of the app. Changing and removing a password never ask for the current one, on
  purpose - but both controls live in the glade's own three-dot menu, and the forgotten
  password is what is holding the glade shut. The escape hatch was on the far side of
  the door it opens.

  So the password screen now has "Forgot it?" on it. The owner presses it, a six-digit
  code goes to the address on their account, and typing that code back into the same
  screen replaces the password with a freshly generated one that lasts two hours. Not
  the old password: nobody has that, it is argon2id like an account's, and a mail that
  could quote it back would mean somebody had kept a second copy somewhere.

  The code is set large and centred in the mail, under the same wordmark every other
  message here carries, because it is the one thing the reader opened the mail for and
  they are usually holding a phone while they read it. It lands in six boxes rather than
  a text field: a code read off another screen is read a character at a time, and six
  boxes hold the reader's place and say how many characters to expect before the first
  one is typed. Pasting works from any box and fills all six, which is what people
  actually do - and the sixth character submits, so there is no Confirm underneath that
  exists only because forms have one. A refusal empties all six and starts again, since
  a wrong code is wrong as a whole and there is no character to go back and fix.

  **When the two hours are up the glade is shut, not open.** This is the part worth
  arguing about, and it is the only sane answer: the hash stays where it is, the gate
  keeps asking, and a temporary password that ran out leaves the owner needing another
  code. An expiry that took the lock off would turn a two-hour convenience into a
  two-hour delay before a board unlocked itself, which is precisely the failure a lock
  must not have. The temporary password is for getting back to the control that sets a
  real one, and the menu says so - the item reads "Set a proper password…" and carries a
  Temporary badge with the deadline in its tooltip - and setting one clears the deadline
  in the same call.

  Six digits is only safe because guessing stops: five wrong attempts kill the code, and
  the last refusal says to ask for another rather than inviting a sixth that cannot
  work. Asking again overwrites the previous code rather than issuing a second, so an
  inbox never holds two that both look valid. Three asks an hour per owner, because each
  one puts a message in a real mailbox. A pass minted from a temporary password is
  capped at the password's own deadline, which is the small piece that keeps the two
  hours honest - without it everybody who had already opened the board would keep it for
  the rest of the day and the limit would only apply to people who had not.

  The route is owner-only and there is nothing in the request that names a recipient:
  the code goes to the account that asked, so it cannot be pointed at anybody's inbox by
  anybody. Only the owner is shown the button, too - a member, a stranger on a link and a
  visitor with no account see exactly the screen they saw before this existed, because a
  control that answers "you are not the owner" is a dead end with a wrong turn in front
  of it. That needs nothing new to be known: `GET /boards/{id}` already answers with the
  role from behind the password, since what a password holds back is the document and
  not the board's existence.
- **The stack: seeing and setting what is in front of what.** Depth has been a document
  fact since M2 - `order` is a `Y.Array` of ids and index is depth - with no face on it
  beyond four keyboard chords. A chord is not a feature to anybody who has not been told
  it exists, and the four relative moves cannot answer the question people actually
  have: not "one step forward" but "put this one behind that one", which you cannot say
  with `]` without counting against a stack you cannot see.

  So the list is the feature and the buttons are the shortcut. A panel down the side of
  a glade shows every object front first, with its depth, its kind and its own first
  line of writing where it has one. Pointing at a row rings that object on the canvas in
  amber, which is the whole reason a list of objects is worth having; double-clicking one
  brings it into view without throwing the reader's scale away - the frame is fitted and
  then pulled back to at most 1:1, because zooming to 800% to show one small rectangle
  answers "where is it" with a picture of nothing else.

  Three ways to restack, because they are three different thoughts. Drag a row and drop
  it between two others. Type a number into its depth badge, which reads the way
  `z-index` does - bigger is nearer the front - and clamps rather than refusing, since
  somebody typing 900 to mean "the top" has said something perfectly clear. Or use the
  four moves, on the panel and on `]`, `[`, `Ctrl+]` and `Ctrl+[` as before, with the
  two absolute ones now on the tool rail as well. `Alt+Up` and `Alt+Down` nudge the row
  the keyboard is on. `Ctrl+L` opens and closes the panel, and whether it is open is
  remembered per browser, not written into the document.

  Two mutations are new underneath, both taking a whole selection as one block that
  keeps its relative order: an absolute `moveToDepth`, and `moveBehind`, which names a
  neighbour rather than an index because the caller does not know what that neighbour's
  index will be after the dragged rows have been lifted out. Getting that wrong is how
  every downward drag lands short by exactly the size of the selection, so the
  arithmetic is in the document layer with tests on it rather than in the panel.

  Dragging is off while the list is filtered, and that is a correctness rule rather than
  a shortcut: a drop between two visible rows says nothing about where the block goes
  relative to the rows the filter is hiding between them, and any answer would be a
  guess that silently reorders somebody's work. On a lea there is no panel at all -
  nothing on a ruled page is in front of anything.
- **Asking to be let in.** A restricted glade answered somebody holding its address
  with a flat refusal and no next step, so the link was either useless or the board had
  to be made public - which is a decision about strangers being forced by a missing
  screen. A signed-in person now gets a way forward: ask to view, or ask to edit, and
  the owner decides in the share dialog. The two are asked separately because they are
  not the same favour, and reading something is the smaller one to grant.

  **A request is a record, never a key.** It grants nothing at all. The only thing that
  ever grants access is the `board_members` row the owner's decision writes, resolved
  afterwards through `resolve_role` like every other grant - and approving one closes
  the sockets on the board, so somebody who was already here as a viewer stops holding
  a read-only channel the moment they stop being one.

  **A board that does not exist answers exactly like one that does.** This is the only
  board route reachable with no access to the board, which makes "no such board" an
  oracle for which ids are real; so a stranger gets the same "none" either way, and the
  request they send is recorded only if there is something to record it against. What
  they are told about a board they cannot open is the state of their own request and
  nothing else: no title, no owner, no member list.

  One row per person per board, rewritten rather than appended to. Asking twice is the
  same request made again, not a second case, and a table with a row per attempt would
  let one anxious person fill an owner's dialog. Re-asking while a request is already
  pending mails nobody, and the endpoint is rate limited per account, because this is
  the one place an ordinary signed-in user can point at somebody else's inbox. A
  decline is not a dead end - the usual reason is "I do not know who this is", and that
  gets answered somewhere this app cannot see - so it can be asked again.

  Anonymously, it cannot. The whole value of a request to the person deciding it is a
  name and an address they can recognise, and a form that let an anonymous visitor send
  one would be an unauthenticated endpoint that mails a stranger on a stranger's
  say-so, which is the thing the invitation flow already refuses to do.
- **Renaming from the glade list.** The name field inside a board was the only place
  to do it, which is fine once you are already there and wrong when you are looking at a
  wall of cards and one of them is called "Untitled meadow": renaming it meant loading a
  canvas, a document and a websocket to change one string. A pencil on the card, beside
  the delete button, and it is offered to editors rather than only to owners - which is
  what `PATCH /boards/{id}` has always allowed and what the field inside the board has
  always let an editor do. A list that refused it would be a third opinion about a
  permission.
- **Losing access closes the glade, rather than labelling it.** Being removed used to
  leave a status pill reading "No access" over a canvas still showing the document: it
  said you were locked out while displaying the thing you were locked out of, and a
  reload served the whole board back out of the browser's own copy. The view is
  replaced now, the local copy is erased on the way, and the screen that replaces it is
  the one with the way back in on it. Deleting a glade closes its sockets too, instead
  of leaving people typing into a board whose rows had already been cascaded away.

- **Sharing: a public link, invitations by address, and an owner's lock.** A glade or a
  lea is `restricted` until somebody says otherwise - reachable through a workspace seat
  or an explicit grant, exactly as before - and `public` makes its link a capability that
  opens the board for anyone holding it, at view or at edit. Nothing is shared by
  default. A board that became world-readable because somebody left a default alone is
  the failure this was designed against.

  **A public link needs no account.** Not "sign in and then you are welcome": a link that
  asks for an account first is a link to a sign-up form, and nobody posts one of those.
  An anonymous visitor gets a websocket credential from a route with no auth on it, and a
  per-tab identity made on their own machine - a name out of sixteen meadow creatures, a
  colour, and a key for their cursor - so they show up in the face row and as a wanderer
  like everybody else. Three guests called Hare, Wren and Otter can be talked about out
  loud, which is the entire job of a name in a shared room; "Guest 4f2a" cannot.

  The link is stored raw, alone among the tokens in this schema, and that is a decision
  rather than an oversight. A digest works for an activation link because it is spent
  once and never shown again - recognising it is all the server has to do - but a share
  link is copied out of the dialog every time the owner reaches for it, so the server has
  to be able to *produce* it. What stands in for secrecy at rest is narrowness: 192 bits,
  one live link per board, one button to replace it, and it grants nothing at all while
  the board is restricted. The mode is the switch, not the token, so switching sharing
  off and on again does not quietly issue a second address for a board somebody already
  has a link to.

  **Inviting an address with no account sends no mail, and says so.** Every product in
  this category mails it anyway. Sending to an arbitrary unverified address that a
  stranger typed into a form is an open relay wearing this deployment's from-address, and
  the first thing it costs is delivery of the activation mail people are actually waiting
  on - so the restraint protects the thing it looks like it is getting in the way of.
  The owner is handed a registration link to pass on themselves, through a channel where
  they already know they are reaching the right person, and activation applies the grant:
  there is no second link to keep and no code to paste. An address that *does* have an
  account is granted outright and told by mail, because there is nothing to accept - the
  owner had the authority, and the address was proved when the account opened.

  Inviting and demoting are separate controls because they are separate intentions.
  Typing an address is an offer and never lowers anybody; the dropdown beside a name
  already on the list sets the role to exactly what it says. A change either way sends a
  notice, and the demotion is the one that earns it: finding out you can no longer type
  into something by trying to, halfway through a thought, is the version of this that
  costs somebody an hour.

  **The lock stops the owner too.** It locks the document rather than holding other
  people off it, so an owner who wants to write unlocks first - one click, and the same
  gesture everybody else can see the reason for. It sits under the same button as the
  per-tab lock that was already there, and which one you get follows from what you are:
  there is nothing to choose and no second control to find.

  Everything is resolved through one function. `resolve_role` answered "what role does
  this person hold", which was the whole question while a board was reachable one way and
  always writable at that role; a link and a lock are two more reasons that is not
  enough, and the moment they become two more checks each caller remembers to make, one
  of them forgets. `resolve_access` folds all three together and is what the handshake,
  the ws-token mint and the REST routes all read.

  And anything an owner presses and then watches - the lock, the mode, the link, a role
  change, a removal - **closes the board's sockets immediately**. The read-only filter is
  chosen once at join time, so there is no way to change a live connection's mind except
  to end it, and the watchdog that would eventually notice runs on a fifteen-minute
  clock. Fifteen minutes is right for a grant quietly revoked and much too slow for a
  button somebody just pressed in front of other people. Clients reconnect on their own
  and the handshake decides again; eviction never adjusts anybody's permissions, it only
  makes the one place access is decided get asked a second time.

  The share buttons are plain intent URLs - WhatsApp, X, Telegram, Facebook, LinkedIn,
  and a `mailto:` - opened in a new tab. No SDK, no script tag, no pixel: an embedded
  share widget is a third party watching everyone who opens the dialog, on a page that is
  otherwise entirely first-party.

- **The board bar keeps four controls and puts the rest behind one button.** It had
  grown to nine, and at that length nobody reads a row - it becomes a texture you scan
  past on the way to the thing you wanted. What stayed out is what you reach for with a
  hand already on the canvas: the zoom readout and its reset, Fit, the input language,
  and the lock. Everything else is a *setting* - the grid, the stationery, the page list
  - chosen once and then not thought about again, and a bar still advertising those
  choices is eight things to read past every time you look for the zoom.

  Sharing lives in the menu too, which is the one entry that is not there for being
  minor. It is the most consequential control on the bar and among the rarest, and those
  two facts point the same way: a decision about who else can be in here should cost a
  deliberate click rather than sitting one stray press away from the canvas. A badge on
  the menu item says when a board is public, because that is the one state with
  consequences while nobody is looking at it.

- **Ctrl+Y redoes, alongside Ctrl+Shift+Z.** Both, rather than a choice between them:
  Ctrl+Y is what Windows has meant by redo for thirty years and Ctrl+Shift+Z is what
  every canvas and every Mac uses, and somebody who reaches for the one this app did not
  have got no response at all and concluded there was nothing to redo.

- **Copy, cut, paste and duplicate.** Ctrl+C, Ctrl+X, Ctrl+V and Ctrl+D on a selection,
  and a duplicate button on the rail beside delete. A copy carries everything the object
  is: its geometry, its style, and its text with the bold and the italics still on it,
  because a label that arrives as plain prose is a label somebody has to format again.

  It goes on the system clipboard rather than into a variable, so a shape copied in one
  glade pastes into another, into a second tab, or after a reload. The objects travel
  under a clipboard type of our own with the copied words in `text/plain` beside them -
  paste a sticky into a mail and you get the note, not a page of coordinates. A browser
  that drops unknown clipboard types falls back to the last copy this tab made, which
  covers the case nearly all copying actually is. Everything read back is validated
  through the same schemas the document is written with: the string on a clipboard was
  last written by another build of this app, or by another program entirely.

  **A paste is a new object, not the old one again.** Ids are regenerated, since a
  paste into the glade it came from would otherwise overwrite the original rather than
  duplicate it. An arrow copied together with the shape it points at arrives bound to
  the copy; an arrow copied away from its target arrives with a free end rather than
  quietly following a shape somewhere else on the board. It lands under the pointer,
  selected, as one undo step.

  Ctrl+C, Ctrl+X and Ctrl+V ride the browser's own clipboard events rather than being
  read off the keyboard. That is the only way to reach the system clipboard without
  asking for a permission, it is the only way to read one at all in some browsers, and
  it means a paste from the edit menu or from a trackpad gesture works too. Ctrl+D is
  the exception and deliberately never touches the clipboard: duplicating a shape is
  something you do in the middle of arranging something, and having it discard what you
  copied five minutes ago is a loss you notice two steps later.

- **Four more shapes: a triangle, a trapezoid, a polygon and a cylinder.** `J`, `Z`,
  `N` and `Y` draw them, or pick one out of the shape button on the rail, which is now a
  grid of eight rather than a row of four. All four are real primitives on the same
  terms the first four are: another branch in the instanced SDF shader each, so a board
  of five thousand of them still costs the one draw call, and every one of them carries
  a label, binds arrows and hit-tests against its own outline rather than its box.

  Neither the polygon nor the cylinder is the exception it looks like. A polygon with a
  variable number of sides is one distance function with the plane folded into one
  sector, so nine sides costs exactly what six does. A cylinder is a body between two
  cap ellipses, chosen by band rather than unioned - a union of distance fields strokes
  its own hidden internal edges, which would have drawn a line across the middle of the
  cap - and the front of the top cap is stroked separately, because that arc is what
  says cylinder and it is inside the silhouette rather than on it.

  **How many sides is the polygon, not a mode it was drawn in.** The count lives in the
  document, so two people looking at the same octagon see the same octagon, and the
  stepper in the shape flyout both arms the next one and reshapes the ones currently
  selected. A hexagon that could only become an octagon by being deleted and drawn again
  would be a shape with a typo in it. Three to twelve: below three is not a shape, and
  above twelve every polygon is the ellipse tool with extra steps.

  The trapezoid's taper is geometry rather than styling and is defined in exactly one
  place, the way the parallelogram's slant is, and read by the shader, the hit test, the
  arrow's stopping point and the label's box. The cylinder's cap is the same. The pen's
  shape recogniser gained the triangle and the trapezoid as candidates and deliberately
  did not gain the other two: a freehand hexagon and a freehand ellipse are the same
  stroke, and nobody draws a cylinder in one pass.

- **A parallelogram, the fourth primitive.** `G` draws one, or pick it out of the shape
  button on the rail. It is a real primitive rather than a sheared rectangle: another
  branch in the instanced SDF shader, so five thousand of them still cost the one draw
  call every other shape costs, and it carries a label like every other shape.

  The slant is geometry, not styling, and it is defined in exactly one place. Four
  things have to agree about where the edges of this shape are - the shader that paints
  it, the click that selects it, the arrow that stops on it, and the caption laid out
  inside it - and four copies of the same number is four bugs: a click that misses the
  shape it landed on, an arrow that stops in mid-air beside it, a caption that runs out
  over the slanted edge. So `parallelogramSlant` is the one definition and all four read
  it. The lean is a proportion of the shorter side rather than of the width, so a wide
  flowchart box and a narrow one lean at the same angle instead of one of them being a
  sheared ribbon.

  A label keeps the full height and loses only the slant off each end of every line.
  The fit inside a shape used to be a single ratio applied to both axes, which is right
  for a diamond and an ellipse and wrong here, because a parallelogram's top and bottom
  edges are horizontal and there is nothing to lose vertically.

- **A pen, with five nibs and a nib is a shape rather than a setting.** Pick it up with
  `P` and draw. What comes out is one object on the canvas like everything else: it
  drags, it selects, it deletes, it undoes, and it is one undo step per stroke rather
  than per twitch of the hand.

  The five are a ballpoint, a fineliner, a calligraphy nib, a brush and a highlighter,
  and they are not five presets on one line. Each is the region swept by a shape pulled
  along the path: a disc whose radius answers to pressure, or a blade held at a fixed
  angle. That is why the calligraphy nib is broad on a downstroke and a hairline on a
  cross-stroke without anything measuring the direction, and why the highlighter is
  simply that blade turned a quarter and made translucent. Width, colour and the angle
  a cut nib is held at are chosen in a flyout beside the pen, before the stroke rather
  than after it, and the pen you left it set to is the pen you get back next time.

  **Width comes from speed when it cannot come from pressure.** A stylus reports how
  hard it is being leant on; a mouse reports a constant, and a constant is a line of
  uniform width, which is the flattest a stroke can look. So on a mouse or a finger the
  nib takes its width from how fast the hand is moving, which is what a real nib does,
  because a hand moving fast has less time to press. It is the difference between
  mouse-drawn ink that reads as handwriting and mouse-drawn ink that reads as a graph.

  **The pen stays in your hand.** Every other creation tool hands back to select once it
  has made something, because you usually want to adjust what you just drew. Nobody
  draws one stroke, so this one does not. `V` or `Escape` puts it down.

  A stroke lands in the document when the pointer lifts, not while it is moving, so
  somebody else on the board sees a finished stroke rather than a growing one. Their
  cursor still moves, so the board is not frozen; what this buys is one object and one
  undo step per stroke instead of a document write per sample.

- **The pen can be asked to correct what it just drew, in two degrees.** A third row in
  the pen's flyout, and *Freehand* stays the default: a pen that silently rewrote the
  first thing you drew is a pen you stop trusting.

  Both of the other two replace the stroke with the object it actually was, at the size
  it was drawn. They differ in what that object looks like. *Tidy up* keeps your pen:
  the shape comes out as an outline in the nib's own colour and weight, so a sketch
  stops being crooked and stays a sketch, and nothing gets a fill it would hide things
  under. *Snap to shapes* hands back the board's own shape instead, styled exactly as
  one drawn with the shape tool, which means it answers to the theme in both directions
  and is not distinguishable from the shapes already on the board.

  A rectangle, ellipse, diamond or parallelogram comes out as that primitive, which
  means it resizes, carries a label and lines up with the others. Something drawn within
  a tenth of square comes out square, since nobody draws a square square. A stroke that
  was a connector comes out as one, with the kind read off the drawing rather than off a
  setting: a straight line stays straight and snaps onto the axis if it was within a few
  degrees of one, a right-angled route comes out as an elbow with its dogleg where it was
  drawn, and a bowed one comes out as a curve passing through the bow. Barbs on the end
  make it an arrow rather than a line, at whichever end they were drawn, and the arrow
  ends where it was aimed rather than where the pen stopped. It attaches to whatever the
  two ends landed on, on exactly the terms the arrow tool attaches: an arrow drawn
  between two boxes with the pen has to behave like one drawn with the arrow tool, or
  the recognition is a trick rather than a feature.

  **Only on the ballpoint and the fineliner.** The other three nibs are what they are
  because of what they do to a line, and nobody picks up a calligraphy nib or a brush to
  draw a rectangle with. A highlighter sweep turned into a rectangle has thrown away the
  only reason it was drawn with a highlighter. The row is simply absent on those nibs,
  the way the angle row is absent on a nib that is not cut.

  What it refuses matters more than what it accepts. Handwriting is not a connector, a
  scribble is not a rectangle, and a stroke under 36 screen pixels is not anything at
  all, which is what keeps the dot over an i from being promoted into a line. A refused
  stroke is kept exactly as drawn.

  The shape half is a fit rather than a feature count: every primitive is built at the
  size the stroke has and the closest one wins. Counting corners was the alternative and
  it is the version that fails on real strokes, because a rounded rectangle has four
  soft corners and a hurried circle has two sharp ones.

- **The rail's flyouts put themselves away.** Both of them used to be tied to which
  tool was in your hand, which meant neither could ever close: the pen stays in your
  hand across strokes on purpose, so its nibs sat over the board for the rest of the
  session. Touching the canvas now dismisses whichever one is open, because starting to
  draw is the clearest possible sign that you are done choosing what to draw with. The
  arrow's goes one better and closes on the choice itself, since picking a shape is the
  whole errand there. Pressing the button of the tool already in your hand is how you
  get a flyout back, or put it away without drawing.

- **A lea has pages now, and the diary lists them beside the paper.** A notebook that
  could only ever be one page is a diary to look at rather than one to keep: the only
  answer to a full page was another ten rules on the end of the same one. *New page*
  starts a fresh sheet with the caret already on its first line, and every page in the
  book is a row down the right hand side, titled by its own subject. Click one and the
  diary turns to it. There is no second name to keep in step - the title in the list is
  the line you write at the top of the page - and a page nobody has titled says so
  rather than inventing one.

  One line per page, set the way a book's contents are: number, title, length, and the
  way to tear it out. It was two lines with a little ruled sheet standing in for the
  number, which gave every row three left edges and a column of identical thumbnails of
  the one thing every row in the list already is. Tearing a page out asks in the same
  modal the board list asks with, in the middle of the screen, rather than in a strip
  inside the row being deleted: one way of putting a destructive question in this app,
  and it is the one that cannot be mistaken for part of the thing it is about.

  A page is a strip of the world, not a document. A row is still one ordinary `text`
  object and the CRDT schema has not moved; the row sits at `(slot * stride, band *
  spacing)` now, and which page it is on is *where it is*, exactly as which rule it is
  on is where it is. Nothing is stamped onto a row, so a client that has never heard of
  pages still renders one correctly.

  Pages are side by side rather than stacked down one column, and the slot a page sits
  in is handed out once and never reused. Both of those are about what happens later:
  sharing a column would mean lengthening page one moves every line of every page after
  it, and a reused slot would hand a torn out page's writing to whatever page took its
  place.

  Which page you are on is yours. It is not written to the document, because two people
  reading one diary are rarely on the same page. Turning a page re-fences the camera and
  lands at the top of the new one; the caret, the selection and any scrolling still owed
  to the wheel stay behind with the page they belonged to.

  Tearing a page out takes the writing on it, asks first, and cannot be undone. Undo is
  scoped to the objects, so an undo of the delete on its own would put the writing back
  without the page: rows in a strip of the world nothing can scroll to, which is worse
  than the delete being final. Being final is why it asks, and why the last page in a
  diary cannot be torn out at all.

- **The page list is a column of the view, not a panel over it.** So the paper
  re-centres into what is left rather than sitting underneath the list, with nothing
  having to tell the engine that a sidebar opened: a lea is centred in the canvas host,
  and the host is what narrows. It closes from its own header as well as from the board
  bar, and stays closed across visits, which is a preference of this browser rather than
  of the diary. Under 900px wide it floats over the desk after all, because by then what
  is left of the window is narrower than the measure the whole surface exists to hold.

  A closed list leaves a handle on the edge it came off, carrying the number of pages
  behind it. The board bar has the same toggle, but a button in a row of eight icons is
  not what somebody looks at when they wonder where their pages went - the first person
  to close the list could not find it again, which is the whole argument.

- **Wheel scrolling is eased rather than applied on arrival.** A mouse wheel does not
  send a stream: one notch is a single 100px event, and moving the camera the moment it
  lands is a jump. On a lea that read as a stutter, because a page of ruling is a
  repeating pattern and the eye tracks it. A wheel event now adds to a target and the
  render loop walks toward it exponentially, against elapsed time so it takes the same
  wall clock at 60Hz and at 144. No gain on the delta: smoothing is about when the
  movement happens, not how much of it there is. `deltaMode` is honoured, so the
  browsers that measure the wheel in lines or pages scroll the same distance as the
  ones that measure it in pixels. Zoom stays immediate, because easing a move anchored
  to the pointer slides the thing you are pointing at out from under it.

- **A lea can be printed on other paper, and you can say what your default is.** Four
  stocks: vintage kraft, light, dark, and one that matches the theme. The page's own
  choice lives in the document beside its date and subject, so stationery travels with
  the diary and everyone opening it sees the same page; the profile setting is the
  other question - what a page that never chose should look like *to you* - and lives
  in this browser beside the theme. A page set to Default takes the reader's.

  A stock is five variables and nothing else: pulp, mottling, ruling, ink, desk. Every
  layer above is written against those, so adding one is a `[data-paper]` block and a
  name in one list, with no change to the engine and none to the header furniture. The
  engine still learns its ink the way it always has, by reading the host's `color` back
  off the cascade, so the writing follows the paper without a second copy of the
  colours to keep in step.

- **Glades have kinds, and the first new one is a lea: a diary.** Kraft paper, ruled for
  writing, on a fixed column you scroll down rather than a plane you fly over.
  `boards.kind` is a string with a check constraint, backfilled to `glade`, and "glade"
  stays the word for a board of any kind rather than becoming the name of one of them.

  **Every rule is its own writing slot**, the way a spreadsheet's rows are. Click the
  tenth or the hundredth and the caret is there; the ones between stay empty rather than
  having to be typed past. A row is an ordinary `text` object at `(0, row * spacing)`
  carrying the page's type, created on the click that needs it and discarded again if
  the caret leaves without anything typed, so clicking around a page does not litter it.
  This replaced a single flowing column, which was the same idea in text-box form: it
  could only be appended to, and where line fifty fell depended on how much had been
  written above it rather than on where you pointed.

  Nothing in the CRDT moved. A lea is the same Y.Doc and the same flat `objects` map,
  and its page is one ordinary `text` object; a client that has never heard of leas
  renders it correctly. The kind decides three client-side things: the surface, which
  tools the rail and the keyboard offer, and whether the camera is fenced. The fence
  lives in `Camera` rather than at the call sites, because a camera can be moved from
  six places and a rule enforced at each of them is a rule missing from the seventh.

  The ruling is spaced at exactly one line of the column's type and phased to its
  baseline, so the writing rests on the lines instead of walking off them down the page.

  The page is not an object you select. One click anywhere on it starts writing on the
  rule you clicked, and there is no selection box, no resize handles
  and no formatting bar until the caret is actually in the page. Select-then-double-
  click-to-edit is how you handle an object lying on a canvas and not how anybody
  handles paper. The page also cannot be deleted, and leaving it clears the selection,
  so the toolbar's delete button never quietly arms itself against the paper while the
  chrome that would have shown it is hidden. Anything else added to a lea with the text
  tool selects, moves and deletes normally.
  That needed a new `paragraphSpacing` text prop: the 0.4em between blocks is right for
  a note and puts every paragraph on a ruled page a little lower than the last. The size
  control is gone from a lea's formatting bar for the same reason - the ruling is spaced
  at one line of the page's type, so a size chosen per paragraph is a paragraph that no
  longer sits on the lines. Weight and slant stay; the measure belongs to the paper.

  The type is 21/1.45 rather than 16/1.75 - the same rule pitch with bigger letters in
  it. Size and leading move together on purpose, because the ruling is spaced at
  `fontSize * lineHeight`: growing the type alone would push the lines apart rather
  than fill them, and at the smaller size the writing floated in the middle of each
  band with air above and below. Type that does not fill its line does not read as
  written *on* anything.

  Phasing the ruling to the type is now a measurement rather than a fitted constant.
  It was a fraction of the font size, calibrated by driving a real page, and the
  trouble with that is that it is only right for the size it was fitted at - the first
  step up in type walked the writing six pixels off the rules. The engine now lays out
  one line in the offscreen measurer, reads where the browser put its baseline, and
  phases the rules to that. Measured over a driven page: **the baseline lands on the
  rule within 0.03px, at device scale 1, 1.25 and 1.5.**

- **Fixed: you could not click into an empty rule between two written ones.** The
  writing went to the end of the line above instead. A row's box was one line plus its
  padding top and bottom, on a page whose rules are one line apart, so every row
  overlapped the band below it; the click then hit-tested the objects before falling
  back to the rule, and a hit test carries a tolerance on top of that. Rows are now
  exactly one band tall - the margin beside the writing is the paper's, not the row's -
  and on a fenced page the rule you clicked is the only thing that decides. A row that
  has wrapped over several rules still takes a click on any of them, so long writing is
  continued rather than written over.

- **Fixed: a lea written before the type changed had its writing walking off the
  rules.** A row's position is a band index times the rule pitch, and the pitch is the
  page's own `fontSize * lineHeight`. Change the type and every row already in the
  document is anchored to a pitch that no longer exists: measured on a page written at
  16/1.75 and reopened at 21/1.45, the first line was still right and each one after it
  was a further 2.45 units out, so by the tenth the writing sat half a band above its
  rule. It read as the page coming apart rather than as a setting that changed.

  Opening a ruled page now puts its rows back on the ruling, in the order they already
  sit in and never merging two onto one rule. Same page after the repair: rows at 0,
  30.45, 60.9, 91.35, 121.8 and every baseline within 0.02 of where it belongs. A
  no-op once a page is on its bands, so it costs a scan and no write from then on.

- **A lea is a page now, not an endless roll.** Twenty-five rules and then paper stops,
  with an *Add 10 lines* button past the last one when you need more. Writing into something
  with no bottom is a different feeling from writing into something with an end, and a
  diary is the second one: the point of a page is that you can fill it. The length
  lives in the document's `meta` root, so lengthening a page sticks and reaches
  everyone on it.

- **The page has a printed header: a subject, and a date.** Two short lines above the
  writing, the way stationery prints them, set in the page's own type so they scale
  with it. Both are page values in `meta` rather than objects on the canvas - a note on
  a page could sensibly exist twice, a page's date could not.

  The date is a picker, and the calendar is ours. `<input type="date">` was the first
  answer and is the better one on paper - it knows about locales, keyboards and screen
  readers, and costs nothing - but two things ruled it out. Its face cannot be told to
  print `28th May, 2026`, which is how a diary writes a date and no locale does; and
  the popup it opens is the browser's, which on a page of kraft arrives looking like a
  different application. What was kept is what mattered: a real button, real keys, and
  a labelled dialog.

  Both fields fought the app's own form styling, which is worth writing down because
  the same trap is one line away anywhere else on this surface: turning a border off
  does not turn off `input:focus`'s ring, which is a `box-shadow`, and resetting a
  button's resting state leaves `button:hover` free to paint a full-width bar of
  app-coloured surface across the page. On this surface every state has to be stated.

  Where the writing sits on its line was measured rather than eyeballed: an `<input>`
  centres its text in its content box and a `<button>` bottom-aligns its span, which
  put the date 13.3px above its line while the subject sat 1.3px above its. The
  correction is the difference between those two numbers.

- **The first line clears the toolbar.** A page whose writing opens under the chrome
  reads as clipped. The air above the first rule is now two numbers rather than one -
  the header is stationery, the margin over it is about the app - so changing the
  toolbar moves one of them and not the other.

- **Ctrl and the wheel zoom a lea**, between half and twice its set size. The zoom used
  to be pinned at 1, on the reasoning that a zoom control over a column of text is a
  font-size control wearing a magnifying glass. True, and beside the point: a page you
  cannot zoom is a page somebody with tired eyes cannot read. The band is narrow so the
  measure the surface is built around still means something.

- **The writing sits a unit clear of its rule** rather than resting exactly on it.
  A baseline on the line is the typographically correct answer and it reads a shade
  high: a letter's optical weight sits above its baseline, and the eye puts the word
  where the weight is. Three was enough for the rule to visibly cross the feet of the
  letters, and it walked back from there through zero - a baseline exactly on the line -
  to a hair of daylight underneath. One constant, `WRITING_DROP`, negative for lift.

- **Up and Down move between the rules of a lea.** Every rule is its own object, so
  Down at the end of a line was a key that did nothing; now it steps to the next rule,
  making it if nobody has written there yet, and Up steps back. Up from the first rule
  stays put, because the page has a top. Writing that has wrapped over several rules is
  stepped through line by line first, so the keys behave like a caret inside a
  paragraph and like a cursor between cells at its edges. The neighbour is worked out
  from the band rather than from any ordering in the document, so a row a peer wrote
  between two of yours is stepped through like any other.

- **No text tool on a lea.** On a ruled page you click a rule and write on it; a button
  that places a text box is a second way to do the same thing, and it puts the writing
  somewhere the rules are not.

- **No connector dots on a lea.** Four blue dots followed the pointer around the page,
  offering to start an arrow from whatever it was over. There is no arrow tool on a
  diary, so nothing was behind the offer. They are gated on the surface offering arrows
  at all rather than on the kind, so a surface that adds them back gets them back.

- **The page's side margins are narrower**, 36 world units either side of the writing
  rather than 56.

- **A lea's rows are set in the page's type, not the type they were written in.** The
  metrics are still written onto each row, so a client that has never heard of this
  kind still renders one sensibly, but the surface overrides them when it draws. Two
  copies of a number that has to agree, and the rules are drawn from one of them, so
  it cannot be the copy frozen into a row somebody typed a year ago. Without this,
  changing the page's type left every existing lea with its old writing stranded
  between the new lines.

- **Fixed: text changed colour the moment you stopped typing.** The idle text layer
  falls back to the surface's ink for an object whose document names no colour; the
  editor did not, and took the schema's default instead. On a lea that is navy ink on
  brown paper and impossible to miss. It was there on a dark glade all along and simply
  looked like the caret being a different shade. `EngineHost.beginEdit` now takes the
  ink, so both paths apply the same rule with the same limit: an object that names a
  colour keeps it.
- Board list rebuilt around the kind registry in `features/boards/kinds.ts`. The
  sidebar's Kinds group, the create composer, the card badges, the card previews, the
  tool rail and the page geometry all read off that one array, so a third kind of glade
  is one entry there plus one value in `board_kinds.py`.

  Every control now appears only where it has an answer. Ownership left the sidebar for
  a header dropdown, because "owned by me" is a question about the list you are looking
  at rather than a place to go, and it was taking the same weight as a whole kind of
  board. Creating happens on a kind's own page and nowhere else: the composer there
  already knows what it is making, and any control on the mixed views would be the one
  place that has to ask an extra question first. Kind badges appear only on the mixed
  views, since under a heading that says Leas a Lea badge per row is the heading
  repeated once per card. Coming back from a board returns you to the view you left
  rather than to Everything.
- The two header filters are real dropdowns rather than native `<select>`s. The closed
  control was never the problem; the options list is drawn by the operating system with
  square corners and its own typography, and no CSS reaches inside it, so on a page made
  of soft-edged cards the one control with a list behind it looked imported. Rebuilding
  it also freed the chevron, which a browser jams against the right border.
- Boards are renamed on their own header rather than named before they exist. Creating
  from the New menu does not ask for a name at all: a form standing between you and the
  thing you came to do is a toll, and the title is one click away in the place you are
  looking when you decide what the board is.
- Theme moved out of the chrome and into Profile, under Appearance, as three visible
  options rather than one button cycling through three states. Cycling is right in a
  toolbar with room for one control and wrong on a settings page, where the question is
  what the options are and a button that answers only by being pressed twice is a
  puzzle. `boards.kind` previews follow the same principle: a lea shows its mark rather
  than a capture, because a page of body text at card size is a grey smudge and every
  page's smudge is identical.
- `Camera.setFence`, `CanvasEngine.setColumn` and `CanvasEngine.setAvailableTools`. The
  last of those exists because hiding a tool button does not unbind its shortcut: a lea
  with no rectangle in the rail still drew rectangles on R until the engine, rather than
  the toolbar, was the thing that knew.
- Production stack in `docker-compose.yml`, with development moved to
  `docker-compose.local.yml`. The file that runs unattended on a server is the one that
  should not need a flag to select. The two pin different compose project names so a
  development machine can run both.
- One API image with three entrypoints: the web process, the arq worker, and a one-shot
  migrator the API gates on. A failed migration stops the deploy instead of producing a
  running API that fails on its first query.
- Web image with the SPA baked into nginx, which proxies `/api` and `/ws`.
- Backup sidecar. Nightly `pg_dump`, verified with `pg_restore --list` before it counts,
  seven days retained, and a first dump at startup so the first deploy proves backups
  work rather than finding out a day later. The healthcheck watches the newest file
  rather than the process, because a backup job's failure mode is running happily and
  producing nothing.
- `scripts/stack-check.mjs` and `pnpm check:stack`. Fifteen assertions against the
  running stack through its published port: fingerprinted assets immutable, `index.html`
  uncached, a missing asset a 404 rather than the SPA fallback, `/healthz` reaching the
  API, and two yjs clients converging through the proxy.
- CI on every push: lint, both test suites, the e2e scripts, and a job that builds the
  images and runs the stack check against them. `release.yml` publishes three images to
  GHCR and deploys over ssh, gated on CI passing.
- **The app works on a phone.** It had a viewport meta tag and not one width media
  query, so a 15rem sidebar took 60 percent of a 390px screen and the page scrolled
  sideways. Everything added is additive: one `pointer: coarse` block and two width
  breakpoints, chosen from what actually breaks rather than from a device list. At
  860px the sidebar stops leaving room for a useful grid and becomes a drawer with a
  scrim; at 560px the vertical tool rail is taller than the canvas beside it and turns
  into a scrolling bar along the bottom, where a thumb already is. Nothing is removed
  on the way down: every tool, the lock, the grid, the theme control and the sign-out
  are all still reachable, and the keyboard hints in the status bar are hidden by input
  device rather than by width, because a small window on a laptop still has a keyboard.
- **Pinch to zoom and two-finger pan on the canvas.** One finger already worked, since
  the tools run on pointer events and a drag is a drag. Two fingers have no pointer
  event at all: the browser reports two independent streams and leaves the arithmetic
  to the page. Both readings come off the same pair every move, because nobody pinches
  without also moving their hand and a canvas that zooms but refuses to follow the
  drift feels like it is fighting you. The finger that started drawing has its gesture
  cancelled when the second one lands, so a pinch never leaves a stray rectangle
  behind it.
- **A confirmation dialog and toasts**, replacing the last two things in the app that
  spoke through the browser instead of through Meadow. Deleting a glade asked with
  `window.confirm`, which names the origin rather than the app, blocks the main thread,
  cannot be styled, and puts OK where the eye lands first on an irreversible action.
  The replacement is a native `<dialog>` opened with `showModal`, so the browser still
  supplies the top layer, the inert background, the focus trap and Escape, and the app
  supplies the appearance and a destructive-action default of Cancel.
- Toasts in the bottom right, for things that happened rather than things that are
  true: a glade deleted, a create that failed, a write the role refused. A standing
  condition like "you have viewer access" stays a banner on the page, because a toast
  takes itself away and a durable fact should not. Repeats of the same message collapse
  into one with a count, which is what makes them usable for canvas refusals: those
  fire from a pointer handler, so a two second drag on a locked glade used to be a
  hundred identical events. The clock is the progress bar's own CSS animation and
  dismissal happens when it ends, so there is no second timer to drift out of step with
  it, hovering the stack pauses both at once, and a background tab does not burn
  through its notifications unseen.
- **A pre-commit hook**, in `.githooks/` rather than in `.git/hooks/`, so the rules are
  versioned with the repo instead of being whatever each clone happened to copy in.
  `pnpm install` points `core.hooksPath` at it through `scripts/install-hooks.mjs`, and
  every failure mode there is a no-op: the web image runs `pnpm install` in a context
  with no `.git` and no `scripts/`, and a hook installer that can fail is one that can
  stop a deploy over something with no bearing on the running app.
  The hook picks its checks from what is staged. Repo rules always, tsc and vitest when
  `apps/web` or `packages/schema` is involved, ruff and mypy when `services/api` is, and
  a skipped check says so rather than looking like a pass. Nothing in it needs Postgres,
  Redis or a browser, so pytest, the gate, the smokes and the e2e scripts stay in CI: a
  check you cannot run because a container is down is a check people learn to skip.
- `scripts/check-staged.mjs`, which enforces the non-negotiables in `.claude/CLAUDE.md`
  that no linter knows about. `src/canvas/` importing from `src/features/`, a
  `Y.transact` outside `src/doc/`, a second `resolve_role`, an `any`, a default export
  outside a route component, an emoji, a staged `.env` or private key, a conflict
  marker, a file over a megabyte. Added lines only: a rule that fires on everything it
  can see turns a one-line fix into a repo-wide cleanup, and the commit that trips it is
  usually not the one that should pay for that. Style preferences print as notes and
  never block, because a hook that blocks on a judgement call teaches people to pass
  `--no-verify`, after which the real checks stop running too.
- `/fix-precommit.prompt`, the third shared agent command, for diagnosing a blocked
  commit. It maps each finding to its actual fix and rules out the workarounds,
  `--no-verify` included.
- The whole app runs in Docker with hot reload, from
  `docker compose -f docker-compose.local.yml up -d`. uvicorn reloads on a Python edit,
  vite hot-reloads on a TypeScript one, and watchfiles restarts the arq worker.
- README architecture diagram and the CRDT-versus-OT rationale.
- A design system in `apps/web/src/styles.css`: one token layer for surfaces, ink,
  lines, accent, radii and shadows, with light and dark expressed through CSS
  `light-dark()` rather than a duplicated palette. The palette is warm
  cream in light, deep desaturated navy in dark, one flat blue accent.
- A theme control in the header. System, light or dark, remembered across sessions, and
  applied to the root's `color-scheme` before React mounts so a dark-theme user never
  sees a frame of cream. The canvas is told separately, because WebGL cannot read CSS.
- An icon set, `apps/web/src/ui/icons.tsx`. Twenty inline SVGs on one grid at one
  stroke weight, inheriting `currentColor`, so a button's colour states drive its icon.
  No icon font and no dependency.
- The real brand art, under `apps/web/public/brand`: the wordmark on the login card,
  the loading splash and the sidebar, and the sprout-m mark as the favicon and touch
  icon at 32, 180, 192 and 512. Both are trimmed from the source PNGs to the pixels
  above an alpha threshold, so the faint glow halo does not leave the mark floating in
  its own box. The drawn placeholder leaf and its accent plate are gone.
- **A lock for a glade.** Flip it and the board stops accepting edits: no drags, no
  new objects, no delete, no undo, no typing. It is a guard against your own hands
  while presenting or reading, not a permission, and it is implemented as one term in
  the `canWrite` boolean every mutation already passes through, so every tool and
  shortcut obeys it without knowing it exists. Per-tab, never written to the document,
  never sent to the server, and unlocking grants a viewer nothing.
- Graph paper on the glade surface, in two weights, tracking the camera and stepping
  its cell through powers of four so the spacing stays legible at any zoom. Each line
  is a short alpha ramp rather than a hard stop: a `colour 1px, transparent 1px` edge
  either lands exactly on a device pixel and reads as a wire or straddles two and
  shimmers while you pan. It is a
  CSS background rather than geometry: no draw calls, no fill rate, it follows the
  theme through the same tokens as everything else, and it stays out of thumbnails.
  Toggle in the header, remembered across sessions.
- A workspace shell for the board list: a fixed sidebar with search, four views and the
  account, beside a scrolling grid. Every view is derived from what the list endpoint
  already returns — `recent` from `updated_at`, `owned` and `shared` from the resolved
  role — so none of them is a label over an empty room. Sorting by modified, created or
  name, and cards now carry an "Edited N ago" line.
- **Arrows you can actually steer.** A selected arrow gets three or four handles and
  nothing else: drag either end to re-aim it, drop it on a shape to attach it or on
  empty canvas to detach it, and drag its middle to bend it. Dropping an end writes a
  binding either way, because leaving the old one in place made a detached arrow spring
  back the next time anything reflowed it.
- **Curved arrows, including S curves.** A cubic with a signed bow at each end rather
  than a quadratic with one, and that is the difference between a curve and a bow: one
  number can only lean the whole arrow one way. Opposite signs inflect, which is the
  shape a connector between two boxes on the same row wants to be. A straight arrow has
  one middle handle that bends it symmetrically; once it is a curve each half gets its
  own, solved exactly so the handle stays under the pointer rather than drifting over a
  long drag. The bow is derived from the two endpoints and a fraction, never stored as a
  flattened path, so it is tessellated for the zoom it is drawn at and keeps its shape
  when either end moves.
- A routing picker floating over the selected arrow: straight, curved, elbow. Three,
  because nothing is missing from it. The elbow routing
  existed in the schema and had never been reachable.
- **Labels on arrows.** Double-click a connector and type. Half of what an arrow means
  on a diagram is written on the arrow, and a floating text object parked near one is
  not that, because it does not move when the arrow is re-routed. The label rides the
  middle of the drawn path rather than sitting in the object's box, because a horizontal
  arrow's box is one unit tall. No plate behind it: the arrow's own line is
  broken around the caption instead, which is what a person drawing this by hand does.
  A plate works and puts one more opaque rectangle on a surface whose whole character is
  that it has none, and on any board that is not the default colour it reads as a
  sticker.
- **Text formatting: size, bold, italic, underline, strikethrough.** A bar at the top of
  the canvas, live while a text object, sticky, shape label or arrow caption is being
  edited. The split between the two mechanisms is the document's, not an implementation
  detail: the marks are marks on a range inside the fragment and go through the editor,
  while size is a property of the whole object and is an ordinary patch, so it works on
  a multi-selection with no editor open at all. The mark list is defined by the
  serialiser rather than by the editor, so nothing can be typed that would vanish when
  the editor closed.
- Distribution guides. Dragging an object into a row now equalises the gap either side
  of it, or repeats a gap that already exists further along, and draws each one as a
  measuring bar with end ticks rather than as another alignment line. Resizing snaps
  too, so a column of boxes can be made the same width without typing a number.

- **Sign in with GitHub, and a profile page to go with it.** The button on the login
  card is real now: it starts an OAuth round trip and comes back as an ordinary Meadow
  session, an httpOnly refresh cookie set on the callback's redirect, with nothing in
  the URL. A token in a redirect lands in browser history, the referrer and every proxy
  log on the way, and the whole point of the cookie is that page scripts cannot read it.
  The provider is off unless `MEADOW_GITHUB_CLIENT_ID` and `MEADOW_GITHUB_CLIENT_SECRET`
  are set, and off means the endpoints answer 404 and the client hides the button rather
  than offering one that leads to an error.
  **An account is its email address**, and that is the rule the whole flow is built
  around: a GitHub sign-in whose verified email matches an existing account signs in to
  that account rather than making a second one, whether the first was created with a
  password or not. Matching is on GitHub's numeric user id once linked, so a rename over
  there is a refreshed row here and not a new person. An unverified GitHub email is
  refused outright, because matching on an address nobody has proved is account takeover
  by anyone who can type it into their GitHub settings.
  GitHub's copy of the user lives in `user_identities` and is never written by the
  profile editor: username, name, email, avatar and profile URL are refreshed on every
  sign-in and are what GitHub says, while `display_name` and the avatar choice on
  `users` are what the person chose here. That separation is what makes the profile page
  offering "use my GitHub name" possible at all, and it means no profile edit can
  corrupt the fields an account match is made on. **No GitHub access token is stored**:
  it is exchanged, used once server-side to read the profile, and dropped, so the table
  is not worth stealing.
  `users.password_hash` is nullable now, since an OAuth account has no password. A
  placeholder hash would have avoided the migration and would have been a credential
  nobody holds the input to. (Both halves of that were later revised: see Reversed
  below. No new account can be passwordless, and the refusal for one that already is
  now says so rather than imitating a wrong password.)
- **A profile page**, at `#/profile` from the account chip in the sidebar. Display name,
  the picture (the GitHub one or initials, both shown as previews rather than described
  by a switch), and a read-only record of how this account signs in. The email is shown
  and not editable, with the reason in a sentence rather than as a greyed-out box:
  changing it is an account-merge question, not a profile field. Avatars became one
  component, `ui/Avatar.tsx`, replacing three copies of the same `initials()`: a remote
  avatar URL can 404 after a rename or be blocked, so a failed load falls back to
  initials instead of leaving the broken-image glyph. Remote wanderers on the canvas
  still draw as initials in WebGL, which is untouched.
- **Sign in with Google, next to GitHub**, and one implementation behind both. Adding
  the second provider was mostly the work of making the first one stop being about
  GitHub: a provider module now answers exactly one question - who is behind this
  authorization code, and is their email verified - and everything carrying a security
  decision is shared. State, its single use, the provider it was minted for, the order
  of the checks, the open-redirect reduction, and how a profile resolves to an account
  are one copy each, and `app/api/v1/oauth.py` builds the same pair of routes for every
  entry in the provider registry. A check that held for GitHub and quietly did not hold
  for Google is the failure this shape is meant to make unwritable.
  **Both providers on one verified email are one account**, which is the same rule as
  before and now has something to prove itself against: sign in with Google, then with
  GitHub on the same address, and there is one account with two linked identities, one
  workspace, and the name the person already had. Matching is on Google's `sub` rather
  than the email, so a Workspace address change over there is a refreshed row here.
  Google's profile is read from the OpenID `userinfo` endpoint rather than by decoding
  the `id_token`: both are authoritative, but a JWT is worth what its signature check is
  worth, and a TLS call carrying a token Google just issued needs no JWKS handling at
  all. `email_verified` is checked against the boolean and the string form, because
  `"false"` is truthy if read carelessly. The authorize request asks for
  `access_type=online`, so Google issues no refresh token to not-store.
  The profile page grew with it rather than gaining a second column of the same thing:
  the picture is chosen from every linked account that has one plus initials, and
  `avatar_source` names a provider, so a Google picture is not replaced by linking
  GitHub later. Each unconnected provider carries its own Connect button in its own row,
  because a stack of buttons under a list has to repeat the provider's name to say what
  it acts on. Each provider is independent in configuration too - either, both or
  neither, with an unconfigured one hidden rather than offered as a button that 404s.
  One fix worth naming: a Google avatar loaded as a broken image while GitHub's was
  fine. `lh3.googleusercontent.com` answers 403 to a cross-origin request carrying a
  Referer, and the site sends one by default, so the `<img>` now sets
  `referrerpolicy="no-referrer"`. Nothing needs a referrer sent to a third-party CDN.
- **The splash video greets a new account only.** It played on every login, which makes
  a welcome into a toll. Now it plays once, when the activation link opens the account,
  which is the moment a registration actually finishes.
- **Registering now confirms the address.** Every door - the password form, GitHub,
  Google - writes the account and stops there. The row holds the email so nobody else
  can claim it, and no method signs in to it until the link in the activation mail is
  followed. `POST /auth/register` answers 202 with no session, because a session for an
  account every other endpoint refuses is a lie the client would have to unpick;
  `/auth/activate` spends the link and issues the session there, since the click is what
  proves the address is theirs. The link is 256 bits, stored as a sha256 digest, single
  use, and expires in a day, exactly like a refresh token and for the same reasons.
  Asking for a new one retires the old, so two working keys never sit in one inbox.
  The mail is `multipart/alternative` and its own design: the app's light palette as hex,
  Inter with real fallbacks, table layout and inline styles because Gmail strips a
  `<style>` block and Outlook renders with Word, and the destination printed as text
  under the button - a button whose target cannot be read is what a phishing mail looks
  like. Sending is stdlib `smtplib` on a worker thread rather than another dependency.
  A relay that refuses does not lose the registration: the account stays, unactivated,
  and the screen offers to send the link again. With `MEADOW_SMTP_HOST` blank the
  account is opened immediately and the API warns about it on every registration, which
  keeps a development machine working and is a misconfiguration anywhere else.
- **Forgotten passwords, and first passwords.** "Forgot password?" sits at the end of the
  password field's own label on the login form, because that is where the thought occurs,
  and the profile page has the same thing as "Set a password" for an account opened
  through GitHub or Google that has none. They are one request: adding a first password
  and replacing a lost one both mean "prove you read mail at this address, then choose
  one", and only the wording of the mail differs. The link runs on the activation
  machinery - `email_verifications` grew a `purpose` rather than a near-identical sibling
  table - and neither kind can be spent at the other's endpoint. It lasts an hour rather
  than a day, and spending it revokes every refresh family on the account including the
  browser doing the resetting: somebody resetting a password they did not lose thinks
  another person has it, and leaving that person's session alive would make the reset
  decorative. The reset form is its own screen at `#/reset/<token>`, with the token in
  the fragment so it never lands in a server or proxy log, and it renders before the
  session check because whoever holds the link is proving the account is theirs.
- **Registering, signing in, and connecting are told apart, through every door.** The
  OAuth flow now carries an intent: `?intent=register` from the Register tab, `login`
  from the other one, `link` from the profile page, stored in the state rather than in
  the callback URL, because everything in that URL is attacker-supplied by the time it
  returns. Registering an address that already has an account is refused and points at
  Log in; signing in with an address that has none is refused and points at Register.
  Both messages name what to do next, which the old generic refusals could not.
- **Fixed: Connect could sign you in as somebody else.** Signed in as `a@example.com`,
  pressing Connect and authorising a provider account whose verified address is
  `b@example.com` swapped the session to whichever account held `b@` - the flow had no
  idea it was a connect attempt, so it fell through to the ordinary "same email, same
  person" match. It is now its own intent: the account being connected is fixed from the
  session before leaving the site and travels in the state, the callback attaches the
  provider to that account or refuses with `email_mismatch`, and no session is issued on
  that path at all. Connecting also returns to the profile page rather than the login
  screen, since the person was never logged out.

### Reversed
- **The access token now names its session.** `app/auth/tokens.py` argued that the
  access token carries an identity and nothing else: no memberships, no roles, nothing
  a client could assert instead of the server resolving it live. It now carries `sid`,
  the refresh-token family it was minted for.

  What that reasoning was actually protecting against is a token carrying an *answer* -
  authorisation data that goes stale the moment it is signed. `sid` is not that. It
  asserts nothing about what the caller may do; it names which session asked, so the
  answer can be looked up live on every request. Without it, terminating a session was
  a statement about the future - no new access tokens - while the one already in the
  terminated browser kept working, and a screen whose entire purpose is ending a
  session you do not recognise cannot afford fifteen minutes of continued access.
- **A tidy mode that kept the ink and only smoothed it.** *Tidy up* first meant a
  low-pass over the stroke: straight runs pulled onto their chords, curved ones
  smoothed, a nearly-closed loop closed, and the result still freehand ink. It worked,
  and it was not worth a mode. What it gave back was a slightly neater wobbly line, and
  nobody turning on an assist wants a slightly neater wobbly line: they want the box
  they were trying to draw. The recognition is the feature, so tidying now means that
  same recognition with the pen's own colour and weight kept, and the smoother is gone
  rather than kept as a third setting nobody would pick.
- **The stock a lea is printed on is the diary's, not the page's.** It was a page value,
  decided in the same M6 block above: stationery travels with the page, so
  everyone who opens it sees the same paper. That was right while a lea was one page.
  With several, turning from kraft to dark halfway through a notebook reads as a bug
  rather than as a choice, because a real notebook is bound with one stock. The control
  is in the same place, does the same thing, and now does it to the whole lea. The key
  in `meta` is unchanged, so no page written before this loses its paper. Ruling,
  length, subject and date stay per page, which is the line that matters: the paper is
  the book, the writing is the page.
- **The lea's spiral binding is gone.** A fixed strip down the left of the viewport with
  tiled CSS coils and punched holes, and the tool rail pushed clear of it. It read as
  hatching rather than as a binding at the size it actually appeared, and the version
  that read correctly at a crop read as decoration at full size. The page is better
  without it and the rail is back where it was on every other board.
- **The lea's first paper was cream with pale blue rules**, two shades off the app's own
  surface. That is an exercise book. It went to kraft stock with thin dark rules, and in
  the process the whole lea palette moved outside `light-dark()`: a sheet of paper does
  not invert at night. The desk it lies on is themed instead, which is the part of the
  picture that is a room rather than a thing.
- **The create composer's kind picker is gone**, one commit after it was added. A row of
  pills choosing what to make, sitting under a sidebar heading that had already chosen,
  is two controls disagreeing in front of the user. The sidebar's Kinds group is the
  switch; the composer states what it will make and does not offer to change it.
- **A provider sign-in no longer creates an account by accident.** The first GitHub or
  Google sign-in used to register one silently. What that cost was an account nobody
  meant to open: pick the wrong account at a consent screen, or sign in with a work
  address when the real account is on a personal one, and Meadow made a second empty
  account and put you in it. Signing up with a provider is still possible and is now
  something you ask for - the Register tab sends `intent=register` - while pressing Log
  in with an unknown address is refused with `no_account`. (This landed in two steps: it
  was first removed outright, making registration password-only, and then brought back
  behind the intent. The intermediate state is not in any release; the reasoning is kept
  because the second version only makes sense as an answer to the first.)
- **Login and registration name their refusals.** Both used to answer every failure with
  one message so that neither could be used to enumerate accounts. The protected fact
  was worth little; the cost was that the two cases a real person hits - an address that
  never registered, and one that registered through another door - were told only "no",
  which reads as the app being broken rather than as an instruction. Now `/login`
  distinguishes an unregistered email, an account with no password, and a wrong
  password, and `/register` says an email is already registered. The trade is accepted
  deliberately: account existence is probeable, with only the rate limits (5/min login,
  3/hour register, per IP) holding it down, and nothing past existence is revealed. The
  test that pinned the old behaviour is rewritten to pin the new one, including why.
  One exception stayed quiet: `/auth/activation/resend` says nothing either way, because
  it posts mail to an address the caller chose and a caller who can tell hits from
  misses can use it to find live addresses.

### Changed
- **The four shapes share one button on the rail.** The rail had ten buttons and four
  of them were the same decision asked four times, which is what made a column of tools
  read as a list of things to consider. They collapse the way the connector's three
  routings already do: one button, and the family behind it, with a folded corner
  saying there is more in there.

  The button says which shape it is holding. While a shape is armed it wears that
  shape's own icon and the rail's active colour, so what the next drag will draw is
  readable without opening anything; once the shape has been used the tool hands back
  to select and the button goes back to the family's mark, because a button still lit
  for a tool that is no longer in your hand is a button that is lying. The keyboard
  moves it too - `R`, `O`, `D` and `G` still arm a shape directly, and the rail follows.

- **The arrow says which arrow.** Same rule, for the same reason: a routing is chosen
  before the arrow exists and is never applied to one already drawn, so between picking
  the elbow and using it the rail was the only place that fact lived and it was not
  showing it. The arrow button now wears the routing it is holding while it is in hand,
  and goes back to the plain mark when the tool hands back to select. Every button with
  a flyout also carries the folded corner now, the pen included: what that mark says is
  that there is something behind this button.

- **The board list stopped wearing the diary's paper.** A lea's card preview and its
  kind badge were printed in kraft, and the composer's pill with them, so that the grid
  said what a thing was before you had read a word of it. Wrong surface for it: the
  boards page is the app talking about a diary rather than the diary itself, and a
  swatch of kraft was the one thing on a dark screen that did not follow the theme. The
  preview keeps its ruling, drawn in the theme's own line colour on the theme's own
  surface; the mark and the word Lea carry the kind, which is what they were for.
- **Light, dark and match-theme are plain sheets now.** Colour and ruling, and nothing
  else: no fibre, no pulp, no mottling, no aged edges. Those layers are what make kraft
  read as paper rather than as a brown rectangle, and on a white or a near-black sheet
  the same noise has nothing to be the grain of - it reads as a wash of damp across the
  page. Vintage keeps every layer it had, which is what the texture was built for.
- **The dark stock is the app's own dark surface, `#171c23`.** It was a warm near-black
  of its own, which is what a kraft page looks like with the lights turned off. This is
  a dark page rather than a dimmed one, so it takes the colour every other dark surface
  in the app is drawn from, and the desk under it takes a step further down. The ink
  stays warm: white on near-black is a terminal, not a diary, and cream on navy is a
  combination paper has actually been printed in. Match-theme's dark half is the same
  values, because it is the two stocks and never a palette of its own.

  The desk also had to move for a second reason. It was a step *lighter* than the sheet
  in the light theme, which makes the page read as a hole cut in the desk rather than
  something lying on it - invisible while a texture painted over the difference, and
  obvious the moment the sheet went flat.
- **Running the app locally no longer takes a flag.** `api`, `worker`, `web` and
  `migrate` sat behind `--profile app`, so that they did not hold `API_PORT` and
  `WEB_PORT` for anyone running those two servers on the host. The protection was worth
  less than it cost: it put the flag on the ordinary case, which is to run the app, and
  the ports it defended are wanted only when you have deliberately chosen the other
  arrangement. A plain `up -d` is the whole stack now, and the host flow asks for
  `postgres redis pgadmin` by name. `pnpm local`, `pnpm local:data` and `pnpm local:down`
  are the three commands without a file path to remember.

  The M0 gate was the one thing that genuinely needed the port, because it starts an API
  and restarts it mid-run to prove persistence against a cold process. It has a port of
  its own now, 8013, the same way `board-e2e` and `presence-e2e` already had 8014 and
  8016. Nothing in the repo has to be stopped before running any of the three.
- Every page redrawn. Login is a centred card with a segmented control instead of an
  underlined sentence that behaved like a button; the board list is a grid of preview
  cards with a create composer, a skeleton state and a real empty state instead of a
  bare `<ul>`; the board's tool rail floats over the canvas as a rounded panel with
  icons and tooltips rather than taking a column out of the drawing surface.
- **No underlined buttons anywhere.** `button.link` was a link that had failed to
  become a link. Quiet controls now read as controls by shape and hover.
- **No gradients anywhere.** The accent is one flat blue at three weights.
- **A board is a glade, not a field.** "Field" is one of the most overloaded words in
  software and collides with its own technical sense in this codebase: a CRDT field, a
  form field, a signed distance field. A glade is a clearing in a wood, which is what
  an infinite canvas is, and it sits beside **wanderers** without explanation. UI copy,
  the route and the agent instructions moved; `board_id` in the DB and the API did not,
  and `#/field/<id>` still resolves so a tab left open on it is not stranded.
- Comic Neue is the app's face, chrome and content both, and is the default for new
  text objects. Inter stays as a `props.fontFamily` slug so a document that asks for it
  keeps it. Note the metrics consequence in `docs/core/ARCHITECTURE.md`: a pre-M6 text
  object that never chose a family now measures against a different face.
- Default object fills and the canvas chrome retuned to the app palette, and unstyled
  shapes get a small corner radius instead of a hard 90-degree corner.
- **Rotation moved from a dot above the box to the corners.** The
  gesture lives in the empty space just outside each corner and is advertised by the
  cursor. One less piece of chrome to draw, four places to start it instead of one, and
  it stops occupying the spot a user reaching for the top edge expects to be empty.
- **A selected arrow no longer gets a bounding box, resize handles or a rotation.**
  None of them mean anything for a two-point path: there is no visible sense in which a
  diagonal line is "resized", and rotating about the box centre moves both ends at once.
  Its own handles replace them.
- **Arrow heads are open, not filled.** Two strokes meeting at the tip in the shaft's
  own weight and with its own round caps, so an arrow is one continuous mark rather than
  a line with a solid shape stuck on the end. `triangle` is still there for a document
  that asks for it, and it kept the notched back so the shaft runs into it rather than
  butting against a flat base. The default stroke went from 2 to 3 units, which is also
  the antialiasing fix below.
- A sticky note is blue (`#a8daff`), portrait at 3:3.25, and its corners are tighter than
  every other shape's. A note is a cut square of paper; the more its corners are rounded
  the more it reads as a button, and a square one is a coaster rather than a note. The
  dark variant is a deep blue rather than a pale one, because sticky text follows the
  theme's ink and a pale card would be light type on a light field.
- The delete control in the rail turns red on hover rather than sitting red. Permanent
  red is an alarm nobody is currently causing; red on hover answers "what happens if I
  press this".
- **A creation tool hands the pointer back to select once it has made something.** The
  gesture after drawing a box is almost always adjusting that box, not drawing a second
  one, and holding the tool is the rarer case that can cost a click. Matches every other
  canvas tool worth copying.
- **A sticky note is written like a note.** Text starts at the top-left and fills
  downwards instead of staying centred on both axes. Centring was borrowed from a
  shape's label and it is the wrong model: a caption in a box is a title, but text that
  re-centres itself as you add a second line is unusable for writing more than three
  words. The author's name sits in the bottom-right corner, stamped at creation because
  `createdBy` is a user id and nothing can turn one into a name for somebody who has
  since disconnected. The byline is chrome, not content, so it cannot be typed into,
  selected or deleted, and it never counts towards the note's measured height.
- **Element outlines are darker and connectors are lighter**, which is the reverse of
  what this had. A diagram drawn the other way inverts its own hierarchy: the arrows
  shout and the boxes they connect recede. A box is the thing being said; an arrow is
  the relation between two of them, and it reads one weight quieter. Both themes.
- Presence avatars carry a role badge: a pencil for an editor, an eye for a viewer.
  Which of the people in a room can change it is the one thing about presence that
  changes how you behave, and a row of identical circles does not say it. The role is
  published over awareness and is presentational only; every write is still checked
  server-side, so a peer lying about it changes what a badge looks like and nothing
  else.

### Fixed
- **Ctrl+Z on a lea reached back about one line and then stopped.** The text editor
  came with its own undo stack, built by the collaboration plugin, scoped to a single
  object and destroyed along with the editor. On a glade, where a sticky is one object
  you type into for a while, that is invisible. On a lea every rule is its own object
  and the caret crosses between them constantly, so the history of a line was thrown
  away the moment you left it: undo reached the last thing typed on the current line
  and no further, and nothing at all once you moved on.

  Undo now belongs to the document. The session's `Y.UndoManager` already covered the
  writing - text lives in a fragment inside the object's own map, so it was always
  within scope - and the only reason typing was not on the stack was the origin filter.
  It tracks the editor's origin as well now, and the editor sends Ctrl+Z, Ctrl+Y and
  Ctrl+Shift+Z there rather than to its own stack. One history, for as long as the
  board is open, whether the caret is in a row or out of it.

  This reverses the deliberate split recorded when text editing landed, which kept two
  stacks so that undoing a move could never revert a sentence. The origin filter is
  what actually answers that: the manager tracks this client's own edits, so Ctrl+Z
  walks back through your own writing and your own moves in the order you made them,
  and never through anybody else's.
- **Redo put the writing back but left the caret behind it.** Restored text appeared to
  the right of the cursor, and the next keystroke landed in the middle of it. The
  editor's old stack had carried a saved selection on each item; the document's does
  not, so the caret is now placed at the end of the row after an undo or a redo.
- **Ctrl+A on a lea selected pages you could not see.** It took every object in the
  document - other pages, and pages sitting in the trash - which the camera is fenced
  away from, so nothing looked selected and the next Delete would have been aimed at
  all of it. It takes the open page and nothing else now.

  It also takes the page's *writing*, which is what Ctrl+A on a diary means. A run of
  rules from the first written one to the last, blank rules in the middle included:
  those gaps are somebody's spacing, and a copy that closed them would come back as a
  different page. Ctrl+C puts it on the clipboard twice over - as plain text with the
  blank rules as blank lines, and as the rows themselves - so pasting into a mail gives
  the writing and pasting into another page puts it back on the rules it came off, with
  the same gaps. Ctrl+X and Delete clear those rules, and pasting plain text from
  outside the app lays it down one line per rule.

  From inside a row it is an escalation: the first Ctrl+A takes the line, the second
  takes the page. It cannot be anything else - a selection inside the editor cannot
  reach past the object holding it, so the page's is a different selection held
  somewhere else, and the caret leaves when it is taken.
- **Backspace at the start of a line on a lea did nothing.** Every rule is its own
  object, so there was no character in front of the caret to delete - what is in front
  of it is the rule - and the key was simply inert. On a page you are writing down, that
  reads as the line being stuck: you cannot close a gap you left and you cannot pull a
  line up to the one above it.

  It joins now, the way a notepad does. If the rule above is empty the row moves up onto
  it, one press per rule, closing the gap and joining nothing. If the rule above is
  written on, the two become one line and the caret lands on the seam rather than at the
  end. On the first line of a page it stays inert, which is what Backspace does at the
  top of any document. The join is a single transaction, so one Ctrl+Z puts both the row
  and its writing back - two steps could have left the writing copied above while the
  row returned empty, which is a page that never existed.
- **Pasting into a lea ran off the bottom of the paper.** A newline on the last rule
  already asked for more; a paste was not asked at all, so a paragraph off a web page
  landed below the ruling where it could be neither read properly nor clicked back
  into. Both now measure how many rules short the page is and lengthen it by that much,
  which for a paste is as many steps as it takes rather than the ten a newline needs.
- **One person closing a laptop lid took realtime down for everybody.** The room relays
  every update and every cursor to every client it holds, and a client leaving between
  the fan-out and the write is a race that happens constantly. It was not treated as
  one. Each write is spawned on the *room's* task group, so the disconnect unwound the
  room; pycrdt re-raised what it had no handler for, which unwound the **server's** task
  group, because a room is started as a child of it. From that moment the process had no
  websocket server at all: every connect on every board answered "The WebsocketServer is
  not running" until somebody restarted the API. Sends to a departed peer are dropped
  now, and the server carries an exception handler so that nothing else can end the
  realtime layer either - a room that fails is logged and stopped, and its board reloads
  from Postgres when somebody next opens it.

  This is also why the connection pill had been reading Offline and staying there. It
  had been reading "Live" through the same outage before, which was worse: the provider
  was dead in a way it could not report.
- **Two people could end up in two different rooms on the same board.** The room for a
  board was created on first join, and between the check for "is there one" and the
  assignment there is an `await` - the store replaying the board's history - which is a
  place another connection runs. Two clients arriving inside that window both found no
  room, both built one, and the second overwrote the first. Nothing raised. The first
  client went on being served by a room that was no longer registered, and two rooms on
  one board are two documents: neither side sees the other's edits or the other's
  cursor, both write into the same store, and the board they reload into afterwards is
  whichever history interleaved last. It read as the app losing sync at random, and it
  happened exactly where clients arrive together - two people opening a board at once,
  and every eviction, because an eviction is everybody reconnecting at the same
  instant. Room creation is now locked per board.
- **A locked glade stayed writable for everybody else until they reloaded, and so did
  every other change to access.** The server was doing its part: it closes the sockets
  so the handshake decides again. The client never came back. Its close handler called
  `provider.disconnect()`, which ends in y-websocket's own teardown - and that emits
  the close event *before* it clears its socket reference, so the call re-entered the
  event it was made from, about twelve hundred times, until the stack overflowed. The
  error escaped through `onclose`, the teardown never finished, and every later attempt
  to connect was a no-op because it only acts on a socket that has been cleared. One
  ordinary network blip did the same thing. That is the whole of "it only works after a
  refresh": the connection was dead for the life of the page.
- **Collaborators' faces vanished after a while and did not come back.** Two clock
  rules meeting. y-protocols accepts an update for a client only when its clock has
  advanced, and a clock advances only when a client sets its state - which a reconnect
  does not do. So peers read a reconnecting client's re-announcement as old news and
  dropped it, while the reconnecting client, which had deleted every remote *state* on
  close but kept the *clock* it last saw for each, dropped everything it was told in
  return. Both sides sat there until the fifteen-second keepalive finally moved a
  number. Reconnecting now forgets the clocks of peers it no longer holds and moves its
  own, and the server sends a joining client the room's current awareness the way the
  reference implementation does, so a face is back in the row in a blink rather than a
  quarter of a minute.
- **Unmounting the board mid-load took the whole page with it.** Pixi's application is
  built one `await` after the object exists, and destroying it inside that window threw
  from its own resize plugin - which unmounted React and left a blank screen. Reachable
  whenever a board is closed within a few hundred milliseconds of opening, which is
  precisely what a refused glade does now.
- **The share dialog was six borrowed parts.** The role control was the one place in
  the app that opened an operating-system menu - grey, square, and ignoring the theme -
  and it is a proper dropdown now, like every other choice here. The faces in the list
  were drawn with the presence row's rule, which overlaps them on purpose, so each one
  sat half under the edge of its own row and had no colour behind its initials at all.
  The fields were three different heights and two different corner radii; they are the
  sign-in form's now. Sections are separated by a muted rule instead of guesswork, and
  the rows have a card's worth of padding rather than touching the walls.
- **A preference changed in one tab never reached the others.** The diary paper and the
  theme are settings of this browser: they live in `localStorage`, which every tab
  shares, and they are announced with a `CustomEvent`, which no other tab hears. So a
  lea open in one window kept the stock it had read at mount while the profile in
  another window had already changed it, and the profile's own radios sat on a stale
  answer for the same reason. `storage` is the browser's answer to exactly this - it
  fires in every tab except the one that wrote, which is the half that was missing,
  because the writer already announced it itself. It is translated into the same event
  a local change fires, so nothing downstream has to know there are two ways a
  preference can move. A page that chose its own stock still ignores the default: that
  was never the reader's question to answer.
- **A stock's own colours never reached its paper.** The ruling and the pulp are
  composite layers built out of the stock's variables, and both were declared on
  `:root`. A custom property is substituted on the element that declares it, so their
  inner `var(--lea-rule)` and `var(--lea-mottle)` resolved against the kraft defaults
  sitting there, and what inherited down to the page was already final. Every stock got
  kraft's rules and kraft's brown mottling however it had been defined: the light sheet
  wore a brown wash, and the dark sheet was ruled in a dark brown that cannot be seen
  against it, which read as the dark paper simply having no lines. The two layers are
  declared on the canvas host now, beside the `[data-paper]` blocks that set the
  colours, so a stock's own values are the ones substituted. Adding a stock works the
  way the comment above it always claimed.
- **The paper picker opened behind the page list.** The board bar carried the same
  `z-index` as the body under it, and `z-index` on a flex item makes a stacking
  context: the menu's own place in the order counted only inside the bar, and equal
  numbers are settled by which came later in the markup. The bar sits above the body
  now, which is what a bar with menus hanging off it has to be.

- **The canvas kept its old size when something beside it changed width.**
  Pixi sizes its drawing buffer from the window, which covered every way the canvas
  could change size until the page list became the first thing in this app to take a
  column out of the board while the window stood still. The buffer stayed the old
  width and a fenced page stayed where it had been, until some later window resize
  corrected both. The render loop now checks the host's own size, which is where the
  camera already learns that its viewport moved. A `ResizeObserver` is wired up as
  well and is not enough on its own: it is delivered on a frame the browser chooses
  to run, and a page whose only change is a sidebar appearing can go several frames
  without one.

- **A NUL byte in `canvas/overlay/textLayer.ts` made the file binary to every tool that
  reads source as text.** It was the sentinel for "nothing has been rendered into this
  node yet", written as the character rather than as `\u0000`. git diffed the file as
  "Binary files differ" instead of by line, grep skipped it without saying so, and the
  new pre-commit rules checker never saw a line of it. Same value, written as an escape.
- The board e2e read the typed sticky caption off the first overlay node's
  `textContent`, and two changes had quietly moved it: shapes became text bearing, so a
  drawn rectangle now mounts a node of its own and sorts first, and a sticky carries its
  author's byline inside the same box. It reads the rich-text nodes now, which is where
  a caption actually is.
- **The canvas rendered with antialiasing off, so every diagonal was a staircase.** The
  reasoning was that the SDF batch antialiases itself with `fwidth` and does not need
  MSAA, which is true of the batch and irrelevant to the rest of the frame: arrows,
  lines, the marquee, the selection box, the handles, the guides and the wanderer
  cursors are all tessellated `Graphics`. MSAA costs fill rate rather than draw calls,
  so the 5k-object budget is untouched.
- Text that never chose a colour was near-invisible in dark mode: the schema's default
  is a dark ink, right on paper and wrong on a dark board, so a caption sitting
  straight on the surface came out barely darker than the surface. It follows the theme
  now, on the same terms as connectors below - only ever a default, and an object whose
  document carries an explicit colour keeps it in both themes.
- Connectors were invisible in dark mode. Their default stroke was a constant dark ink
  drawn straight onto the board; it now follows the theme, while an arrow whose
  document carries an explicit colour keeps it in both themes.
- Board previews were cropped to a solid block of colour by `object-fit: cover`, which
  defeats the point of a preview. They are contained now.
- The board header printed the zoom level twice: a readout beside a button also
  labelled 100%. The readout is the reset button.
- The board list was a centred `max-width` page whose margins were most of the screen,
  on a view whose content is a grid of previews. The sidebar shell replaces it and the
  main column's padding came down with it.
- Board previews touched the frame they sat in, which reads as a cropped screenshot
  pressed against the edge. The well is matted now; the padding is on the well rather
  than the image, so the canvas colour still fills it.
- The login card carried a standing line of help that said one of two things whatever
  the user was doing, so it read as filler rather than as guidance. Removed.
- Board previews were cropped flush against the top and bottom of their frame despite
  the padding on it. Two causes, one after the other: a percentage height resolves
  against an indefinite height inside an `aspect-ratio` box, so `max-height: 100%`
  computed to `none`; and once the well had a real height, a grid item's `min-height`
  defaults to `auto`, which floors it at the picture's intrinsic size and beats
  `max-height`. The well has a definite height and the image has `min-height: 0`.
- A preview is captured once and served to everyone, so a background baked into it is
  one client's theme imposed on every viewer: it arrived in dark mode as a white slab.
  The capture is transparent now (webp carries alpha) and the card's well paints
  `--canvas-bg`, so a preview takes the reader's theme rather than the author's, the
  inset around it is invisible because the colour is the same on both sides, and a row
  of differently shaped previews no longer looks ragged.
- **The whole canvas was slightly soft at fractional display scaling.** Windows at
  125% is dpr 1.25, and an element whose height is a round number of CSS pixels is a
  fractional number of device pixels, so everything below it starts on a half pixel:
  measured on this layout, the canvas's top edge landed at 52.5 device pixels. A
  browser cannot blit a bitmap to half a pixel, so it resampled the entire canvas, and
  the board read as blurry at every zoom while the chrome beside it stayed sharp. DOM
  text escapes this because glyphs are rasterised at their final subpixel position; a
  canvas is one bitmap. The engine now nudges its host onto whole device pixels with a
  sub-pixel translate. Both layers live inside that host, so they move together and
  the overlay alignment is unaffected, which `pnpm smoke:overlay` confirms.
- Dropped `will-change: transform` from the text overlay root. It promoted the layer
  and let Chrome rasterise it once and reuse that bitmap, which is exact for a pan and
  wrong for a zoom: type was GPU-upscaled from whatever scale it was last rasterised
  at. Transforms composite either way; the hint only bought the right to skip the
  re-raster that keeps text crisp.
- The wanderer cursor was a four-point polygon, so its right wing and its tail were
  the same edge and the arrow came out pinched on that side. Seven points now, which
  is what an arrow needs. Its name plate was rasterised at the renderer's resolution,
  which lands the glyphs between pixels at fractional display scaling and read soft;
  it rounds up now, and the text is centred in a fixed-height plate rather than inset
  from the top, so a plate no longer sits high or low with the glyphs in a name. The
  weight came down from 700 to 500.
- Chrome was selectable. A logo, a nav label or a button caption highlighting because
  a drag started on it is the tell of a web page pretending to be an app, and on a
  canvas tool a drag that begins on the toolbar left a trail of selected UI behind it.
  Form fields and canvas text still select; nothing else does, and the logo no longer
  drags as a ghost image.
- The connection pill said "Live" beside a green dot permanently. Connected is the state you
  are in essentially always, and a permanent indicator for it is the app reporting
  that nothing is wrong, forever. It appears only when something is.
- The favicon and touch icons carry a rounded cream plate. The mark is neon on transparency,
  which disappears into a dark tab strip; the in-app mark stays transparent, because
  it sits on a surface that is already chosen for it.
- `services/api/pyproject.toml` had no `[build-system]` and no package configuration, so
  a fresh `uv pip install -e .` failed outright: setuptools' flat-layout discovery finds
  `app` and `alembic`, refuses to guess between them, and stops. It only ever worked
  because the local virtualenv predated `alembic/` and was reused. A fresh clone could
  not follow the README, which is what CI does on every run.
- Forwarded headers could be forged. `--proxy-headers` without a trust list lets any
  caller choose their own rate-limit bucket and audit-log address, because
  X-Forwarded-For is client-supplied and uvicorn's permissive mode reads the leftmost
  entry. `FORWARDED_ALLOW_IPS` is now pinned to the web container's fixed address.
- nginx used `real_ip_recursive on`, which reads as the stricter setting and is the
  opposite: with a single trusted hop, the forged address a client puts at the far left
  is exactly where the right-to-left walk lands. Now `off`, which takes the entry the
  terminator appended and no client can write. Found by the stack check failing, not by
  reading the config.
- **A text object nobody typed into stayed on the board forever.** The text tool creates
  the object and opens an editor in one gesture, so clicking the canvas and changing
  your mind left a zero-content object behind. It paints no box, so it was invisible -
  and still in the document, still in the index, still selectable, still synced to
  everyone. An empty one is discarded when the editor closes. Only standalone text: a
  blank sticky is a deliberate card, and a blank label belongs to the shape that owns it.
- The overlay pools its DOM nodes, and the arrow-label plate set a background and a
  radius that `applyContentStyle` did not reset, so a node that had been a label carried
  a grey band onto whatever plain text object reused it. Both the pool and the style
  function clear them now.
- An elbow arrived past the corner of the shape it pointed at, floating beside it. Its
  endpoint was solved against the straight line to the far end, which is right for a
  line that travels that way and wrong for a route whose last segment is horizontal or
  vertical. A centre-anchored endpoint on an orthogonal route is now aimed along the
  dominant axis, so it lands in the middle of the edge the route approaches from.
- Dragging the middle of an elbow sprang it into a curve. An elbow's shape *is* its
  routing, regenerated from its two ends on every solve, so a handle there could only
  have meant "stop being an elbow" - which is not something anybody asks for by grabbing
  a corner. It has no bend handle at all now.
- **The middle of an elbow is a handle that slides its dogleg**, and getting there took
  two wrong answers. The first turned the elbow into a curve, which is not what grabbing
  a corner means. The second removed the handle entirely, which was worse: the press fell
  through to the arrow itself and started a *move*, and moving an arrow with one end
  pinned to a shape stretches it, so reaching for the dogleg sent the connector across
  the board. Its position is one fraction on the arrow rather than stored waypoints, so
  it survives either end moving and cannot disagree with the route.
- An elbow drew as a straight line for the whole of the drag that created it and snapped
  into shape on release, which made it impossible to aim. It is routed as it is drawn.
- An elbow arrived past the corner of the shape it pointed at, floating beside it. Its
  endpoint was solved against the straight line to the far end, which is right for a line
  that travels that way and wrong for a route whose last segment is horizontal or
  vertical. A centre-anchored endpoint on an orthogonal route is now aimed along the
  dominant axis, so it lands in the middle of the edge the route approaches from.
- **Text on a shape could be clipped away to nothing, and the words were still there.**
  A label is centred on both axes, so a block taller than its box is cut at *both*
  ends: raise the size and the first and last lines go, raise it further and the whole
  caption does. It reads exactly like the text was never written, and there is no way
  from the outside to tell that it was. Labels are not clipped at all now - text that
  does not fit spills, centred and legible. Overflowing is visibly wrong in a way
  somebody can see and fix; clipping is invisibly wrong.
- A label in a diamond or an ellipse is laid out in the largest rectangle that fits
  *inside the shape*, not inside its bounding box. The corners of the box are outside
  the shape, which is why a caption that visibly had room still ran out over a slanted
  edge. Half the box for a diamond and 1/sqrt(2) of it for an ellipse, both centred.
- The overlay's two style functions disagreed about which properties they owned:
  `applyArrowLabelStyle` set `align-items` and `overflow` on top of `applyBoxStyle`,
  which set neither back. Overlay nodes are pooled, so a node that had been an arrow
  caption laid the next object's text out shrink-to-fit and unclipped, and the words
  ran out of the shape instead of wrapping inside it. There is now one function with a
  variant, assigning every property it cares about every time, and `beginEdit` and
  `endEdit` no longer poke at style behind its back - which is separately how a
  caption's `overflow: visible` came back as `hidden` and clipped anything longer than
  the label box's guess.
- Switching an arrow to the elbow routing left it drawn as a straight line. An elbow's
  waypoints are stored rather than derived, and writing the routing was never generating
  them; switching away was never dropping them either. Changing a routing now rebuilds
  the points and re-solves the bindings, since where an end sits depends on the route.
- Double-clicking a curved arrow, or clicking one to select it, tested the straight line
  between its endpoints rather than the drawn path, so the bow itself was unclickable and
  the empty space inside the curve was not. Hit-testing and rendering derive the path from
  one function, and a curved arrow's bounds are measured over that path rather than over
  its two endpoints - otherwise it is culled while the bulge is still on screen.

### Fixed
- **Every check script runs again.** All four read a session off the registration
  response, which was right until activation shipped earlier in this milestone and has
  been `undefined` since: `POST /register` answers 202 and deliberately signs nobody in,
  because until the address answers every other endpoint refuses the account. So
  `e2e:board` died twenty seconds later at a board list with no board in it, pointing
  the finger at the browser rather than at four lines of setup, and `check:stack` ran
  its whole websocket phase unauthenticated.

  They now log in for the token. The three that start their own API also start it with
  blank SMTP, the documented off switch, so their throwaway accounts are opened rather
  than left waiting on a link nobody is going to click; that has to be explicit because
  the repo's own `.env` usually configures a relay.

  `check:stack` is the exception and stays honest about it. It drives a real deployment
  through nginx, where the relay is real, so it takes `STACK_CHECK_EMAIL` and
  `STACK_CHECK_PASSWORD` for an account that is already activated and says so plainly
  when a fresh registration cannot log in. It deliberately has no path into the
  database to activate a row itself: reaching around the stack would make the check
  pass against a deployment whose activation is broken.
- **A scribble is a scribble again, not a solid block.** Ink that crossed itself was
  filling in: a loop came out as a filled disc, a crossing-out covered the thing it was
  meant to cross out, and a fast scribble landed as a grey slab with straight edges
  across the drawing. The mark was being handed to the triangulator as one closed
  outline, and the outline of a stroke that crosses itself crosses itself too, which is
  a shape a triangulator is entitled to make nonsense of. It now goes over as convex
  pieces that meet edge to edge, which is a shape it cannot get wrong. Where a stroke
  really does cross itself the ink overlaps, which for the highlighter means it darkens,
  the way it does on paper.

### Known limitations
- **A stroke is only visible to other people once it is finished.** Ink is committed on
  pointer up rather than streamed, so a peer watching sees the cursor move and then the
  whole stroke appear. Deliberate, and the reasoning is in `docs/core/ARCHITECTURE.md`
  section 5.
- **A drawn stroke cannot be restyled afterwards.** The nib is chosen before the stroke
  and recorded on it. Changing a finished stroke's colour or width means drawing it
  again, and there is no eraser: removing ink is selecting it and pressing Delete.
- **An update can be lost permanently when the last client disconnects.** `YRoom`
  persists with `task_group.start_soon(ystore.write, update)` and `stop()` cancels that
  group without waiting; with `auto_clean_rooms` on, the last client leaving stops the
  room. `PostgresYStore.write` shields its transaction, but the shield is inside the
  function body, so a task cancelled before its body runs never reaches it. The shield
  fixes the case where the write has begun and not the case where it has not. Proven by
  inserting one checkpoint ahead of the shield, which loses every write rather than
  some. Found by CI on a slower machine, where three tests fail on it; a fast local
  machine schedules the task in time and hides it.
- Backups have no offsite copy. They sit on the same disk as the database they protect,
  which covers a bad migration and not a lost VPS.
- TLS is not in the compose file. The stack serves plain HTTP on a loopback-bound port
  and expects the host's edge proxy to terminate.
- The API runs one uvicorn worker, and that is a ceiling rather than a default. Rooms
  are in-process state, so a second worker would hold its own room for the same board.

---

## M5 - Realtime polish - 06-Aug-2026

### Added
- Wanderer cursors and selection highlights over the y-protocols awareness channel,
  throttled to roughly 30Hz. Awareness never touches the Y.Doc: a cursor position
  written into the CRDT would land in the update log, the snapshot, and the undo stack.
- Snapshot compaction scheduled from an arq worker, in its own process. Compaction folds
  a whole document in memory, which would take a request-serving process down with it.
- Board thumbnails, stored in Postgres rather than object storage. A preview is a few
  kilobytes, there is one per board, and it is rewritten in place.
- The concurrency and extreme-conditions suite: convergence under concurrent edits,
  adversarial input on the wire, resource limits, and failure injection.

### Fixed
- A joining client sat in an apparently empty room for about fifteen seconds. The server
  sends a sync message and nothing else, so a new peer learned who was present only when
  somebody next published. Peers now answer an arrival by re-publishing their own state.
  Caught by the two-browser presence test as an asymmetry no single-page test could
  produce: the first peer saw two avatars, the second saw one.

### Reversed
- The server-side version of that presence fix. Encoding the room's awareness and
  writing it to the socket during the handshake worked, and intermittently deadlocked the
  room, because it writes to the channel before the room has taken it over. The backend
  suite hung on one websocket test in three of five full runs, for fifteen minutes each
  time, and passed in isolation every time. Presence is a client concern and there is no
  race to have there.

---

## M4 - Arrows and binding - 05-Aug-2026

### Added
- Arrows as a separate pass above the shape batch, one shared `Graphics` rebuilt each
  frame rather than one per arrow, with arrowheads as part of the path.
- Endpoints bound to objects through normalised anchors plus a gap, resolved against the
  real outline, so arrows follow their targets through a move or a resize. Binding reflow
  happens inside the same transaction as the move that caused it, so a peer never
  observes a shape in its new position with the arrow still on the old one.
- Deleting a target nulls the binding rather than the arrow. The endpoint goes free and
  stays where the shape was.

### Changed
- Arrows render on a dedicated layer above shapes, giving up z-interleaving between the
  two. This was chosen rather than inherited, and it constrains v2: a frame that clips
  its contents will not clip arrows.

### Known limitations
- Routing is not obstacle-aware. A route that reshuffles itself as unrelated objects move
  is worse than one that runs straight through them.
- Arrow-to-arrow binding is expressible in the schema and refused by the tool. The target
  has no interior to aim at and chains of them can cycle.

---

## M3 - Text objects - 04-Aug-2026

### Added
- An absolutely-positioned DOM overlay reading the same camera object as the WebGL
  layer, with the composed transform snapped to device pixels to stop subpixel drift
  between the two. Only viewport-visible objects mount.
- A TipTap editor per text object, bound to a `Y.XmlFragment`, so two people typing in
  one object merge character by character.
- Sticky notes, and self-hosted Inter, Comic Neue and JetBrains Mono. Text metrics feed
  CRDT bounds, so first canvas render waits on `document.fonts.ready`.

### Fixed
- ProseMirror destroyed the pooled overlay element on teardown, leaving the object blank
  for the rest of the session. Editing now mounts a sacrificial child.
- Ending an edit blanked the element for one frame, a 16ms flash that read as text loss.
  The static HTML is now written synchronously.

---

## M2 - Canvas core - 04-Aug-2026

### Added
- Pan and zoom with zoom-to-cursor over a range of 0.1 to 8. A single camera object is
  the only source of transform state; both layers read it and neither keeps a copy.
- Dirty-flag rendering, one pass per animation frame.
- R-tree culling, hit-testing, selection and transforms, and undo.

### Changed
- Primitives render through an instanced signed-distance batch rather than a container
  and graphics per object. Measured: **1 draw call at 5,000 objects**, against roughly
  2,670 for the per-object structure. An SDF evaluated in world units also keeps stroke
  width and corner radius exact at any size, which a texture atlas or scaled geometry
  cannot. Adding a shape type means adding an SDF branch.

### Known limitations
- **60fps at 5,000 objects is not verified.** Every run so far rasterised in software,
  where the render call returns before rasterisation finishes, so it measures CPU work
  only. Measured CPU frame cost at that size is 3.5ms median.
- 20,000 objects has never been measured. The development machine runs out of memory at
  that size.

---

## M1 - Auth, workspaces and boards - 02-Aug-2026

### Added
- Users, workspaces, boards and membership. Argon2id passwords, 15-minute access JWTs,
  and refresh tokens rotated on use with family revocation on reuse.
- Permission resolution in exactly one function, called by every router and by the
  websocket handshake. A second place computing a role is a bug.
- The handshake resolves real board roles and rejects non-members, tokens minted for
  another board, and boards deleted between mint and connect. Its five rejection paths
  were written as failing tests before the implementation.
- Viewer enforcement on both sides. The server drops a viewer's document writes, and the
  client is told its role at mint time so it refuses the write first. Server-side alone
  is not enough: a viewer's own document still applies their edits locally, so they would
  watch them appear, survive a refresh, and then vanish.
- citext emails, Redis rate limits, and Alembic owning the schema.

### Changed
- Tokens carry identity, never authorisation, which departs from the original design.
  Memberships in a bearer token are stale by design: a user removed from a workspace
  would keep access until their token expired. Roles resolve live from the database on
  every request and every connect.

---

## M0 - Realtime spike - 02-Aug-2026

The gate. Its job was to answer one question before any canvas code existed: does a
Python CRDT backend carry this workload, or does the project need Node and Hocuspocus?

### Added
- Monorepo scaffold, docker compose stack, websocket sync with Postgres persistence,
  snapshot compaction, and a reproducible gate harness driving real yjs clients over the
  wire.
- The gate passes bidirectional convergence between real yjs clients, state reload after
  a full server restart, an offline edit reaching a fresh client, and 4401 on replayed,
  invalid and missing ws-tokens.

### Changed
- **Stack decision closed: Python carries the realtime workload.** No fallback to Node
  and Hocuspocus.
