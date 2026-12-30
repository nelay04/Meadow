/**
 * Binds the canvas engine to a Y.Doc session.
 *
 * The engine holds no document state of its own, so this is where Y observers turn
 * into targeted cache updates. Note the direction: a tool writes to the Y.Doc, the
 * observer fires, and only then does the engine's cache change. Even a purely local
 * drag round-trips through the document. That is deliberate. It means a local edit and
 * a remote one take exactly the same path, so there is no second code path to keep
 * correct.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  type ArrowRouting,
  DEFAULT_POLYGON_SIDES,
  type FontFamily,
  FREEDRAW_TIPS,
  type FreedrawTip,
  MAX_POLYGON_SIDES,
  MIN_POLYGON_SIDES,
  PEN_ASSIST,
  type PenAssist,
} from '@meadow/schema'
import type { TextMark } from '@meadow/document-core'
import {
  CanvasEngine,
  DEFAULT_PAGE_LINES,
  PAGE_LINES_STEP,
  pageSpan,
  pageStride,
  type WritingColumn,
} from '../../canvas/engine'
import {
  type CanvasSurface,
  DEFAULT_GRID_PATTERN,
  DEFAULT_SURFACE,
  GRID_PATTERNS,
  type GridPattern,
} from '../../canvas/surface'
import { STICKY_COLOR_IDS, type StickyColorId } from '../../canvas/style'
import type { ScreenInsets } from '../../canvas/camera'
import type { Wanderer } from '../../canvas/overlay/wandererLayer'
import { DEFAULT_LASER } from '../../canvas/tools/types'
import type { LaserSettings, PenSettings, ToolId } from '../../canvas/tools/types'
import { DocEngineHost, observeDocument } from '../../doc/engineHost'
import {
  type DocSession,
  type PageMeta,
  type TrashedPage,
  addPage,
  addPageLines,
  movePage,
  observePageMeta,
  purgePage,
  readLeaFont,
  readLeaPaper,
  seedLeaFont,
  setLeaFont,
  readPages,
  readTrashedPages,
  removePage,
  restorePage,
  sweepPageTrash,
  setLeaPaper,
  setPageDate,
  setPageSubject,
  reconcileBindings,
  reconcileOrder,
  reseatWritingRows,
} from '@meadow/document-core'
import {
  readAppConfig,
  subscribeAppConfig,
  trashRetentionMs as readTrashRetentionMs,
} from '../../lib/appConfig'
import { createTextEditor } from '../../overlay/textEditor'
import { readCanvasFont } from '../../ui/font'
import { THEME_EVENT } from '../../ui/theme'

const GRID_KEY = 'meadow.grid'
const GRID_PATTERN_KEY = 'meadow.grid.pattern'
const PEN_KEY = 'meadow.pen'
const LASER_KEY = 'meadow.laser'
const STICKY_KEY = 'meadow.sticky'
const KEEP_TOOL_KEY = 'meadow.keepTool'
/** One key per lea, not a map of them: two tabs on two boards must not clobber. */
const OPEN_PAGE_KEY = 'meadow.lea.page'

/**
 * The laser, as this browser last set it.
 *
 * A preference rather than document state, for the same reason the pen is one: it
 * describes how *you* point, not anything on the board. Validated field by field
 * because this string was last written by some other version of the app.
 */
function readLaserPreference(): LaserSettings {
  try {
    const raw = localStorage.getItem(LASER_KEY)
    if (raw === null) return DEFAULT_LASER
    const stored: unknown = JSON.parse(raw)
    if (typeof stored !== 'object' || stored === null) return DEFAULT_LASER
    const value = stored as Partial<Record<keyof LaserSettings, unknown>>
    return {
      color:
        typeof value.color === 'number' && Number.isInteger(value.color)
          ? value.color
          : DEFAULT_LASER.color,
      // Clamped rather than checked against the offered list, so a width from a build
      // with a different set of stops still draws something sane.
      size:
        typeof value.size === 'number' && value.size > 0
          ? Math.min(12, value.size)
          : DEFAULT_LASER.size,
    }
  } catch {
    return DEFAULT_LASER
  }
}

function writeLaserPreference(laser: LaserSettings): void {
  try {
    localStorage.setItem(LASER_KEY, JSON.stringify(laser))
  } catch {
    // As with the pen: it still applies for this session.
  }
}

/**
 * The note colour, as this browser last chose it.
 *
 * A preference like the pen's: the colour you reach for is yours, and a note already
 * on the board keeps the colour it was made in whatever anybody picks next. Checked
 * against the list because an id from another build must not reach the palette.
 */
function readStickyPreference(): StickyColorId {
  try {
    const stored = localStorage.getItem(STICKY_KEY)
    return STICKY_COLOR_IDS.includes(stored as StickyColorId) ? (stored as StickyColorId) : 'theme'
  } catch {
    return 'theme'
  }
}

function writeStickyPreference(id: StickyColorId): void {
  try {
    localStorage.setItem(STICKY_KEY, id)
  } catch {
    // As with the pen: it still applies for this session.
  }
}

/**
 * Which page of this lea was last open, as this browser left it.
 *
 * The page's id, never its number. A diary is a stack of pages that can be torn out
 * and put back, including by a peer while this client was closed, so "the tenth page"
 * is not a thing that survives being written down - it names whatever has ended up
 * tenth, which after a page above it is removed is not the page that was meant.
 *
 * This browser's rather than the document's, for the reason the open page itself is:
 * two readers are rarely on the same page, and where you left off is yours.
 */
function readOpenPage(boardId: string): string | null {
  try {
    return localStorage.getItem(`${OPEN_PAGE_KEY}.${boardId}`)
  } catch {
    // Private-mode Safari throws. A lea that cannot remember opens at its first page,
    // which is where it opened before any of this.
    return null
  }
}

function writeOpenPage(boardId: string, pageId: string): void {
  try {
    localStorage.setItem(`${OPEN_PAGE_KEY}.${boardId}`, pageId)
  } catch {
    // As above: turning pages still works, it is only the next reload that forgets.
  }
}

function readKeepToolPreference(): boolean {
  try {
    return localStorage.getItem(KEEP_TOOL_KEY) === 'on'
  } catch {
    return false
  }
}

function writeKeepToolPreference(keep: boolean): void {
  try {
    localStorage.setItem(KEEP_TOOL_KEY, keep ? 'on' : 'off')
  } catch {
    // Still applies for this session.
  }
}

/**
 * The nib, as this person last left it.
 *
 * Remembered for the same reason the grid is, and with more reason: a pen is a tool
 * somebody chooses once and then uses for weeks, and handing them a default ballpoint
 * every time they open a board is asking them to set it up again each session. It is
 * a preference, not document state: two people on one board draw with their own pens.
 */
const DEFAULT_PEN: PenSettings = {
  tip: 'round',
  size: 3,
  angle: -Math.PI / 7,
  color: null,
  // Off, and it has to be off. A pen that turned the first thing somebody drew into a
  // rectangle they did not ask for would be a pen they stopped trusting, and the two
  // assisted modes are only worth having if they were chosen.
  assist: 'off',
}

function readPenPreference(): PenSettings {
  try {
    const raw = localStorage.getItem(PEN_KEY)
    if (raw === null) return DEFAULT_PEN
    const stored: unknown = JSON.parse(raw)
    if (typeof stored !== 'object' || stored === null) return DEFAULT_PEN
    // Field by field against the default, because this string was last written by a
    // different version of the app and may be missing anything or carrying nonsense.
    const value = stored as Partial<Record<keyof PenSettings, unknown>>
    return {
      // Checked against the list rather than cast, because an unknown tip indexes
      // `TIP_PROFILES` as undefined and takes the rail down on the next render.
      tip: FREEDRAW_TIPS.includes(value.tip as FreedrawTip)
        ? (value.tip as FreedrawTip)
        : DEFAULT_PEN.tip,
      size: typeof value.size === 'number' ? value.size : DEFAULT_PEN.size,
      angle: typeof value.angle === 'number' ? value.angle : DEFAULT_PEN.angle,
      color: typeof value.color === 'number' ? value.color : null,
      // Checked against the list for the same reason the tip is: an unknown mode read
      // back from an older or newer build must not decide what a stroke becomes.
      assist: PEN_ASSIST.includes(value.assist as PenAssist)
        ? (value.assist as PenAssist)
        : DEFAULT_PEN.assist,
    }
  } catch {
    return DEFAULT_PEN
  }
}

function writePenPreference(pen: PenSettings): void {
  try {
    localStorage.setItem(PEN_KEY, JSON.stringify(pen))
  } catch {
    // As with the grid: it still applies for this session.
  }
}

function readGridPreference(): boolean {
  try {
    return localStorage.getItem(GRID_KEY) === 'on'
  } catch {
    // Private-mode Safari throws on localStorage. Plain until the reader asks otherwise.
    return false
  }
}

function readGridPatternPreference(): GridPattern {
  try {
    const stored = localStorage.getItem(GRID_PATTERN_KEY)
    // Checked against the list rather than cast: a value written by another build
    // must not decide what the paper looks like.
    return GRID_PATTERNS.includes(stored as GridPattern)
      ? (stored as GridPattern)
      : DEFAULT_GRID_PATTERN
  } catch {
    return DEFAULT_GRID_PATTERN
  }
}

function writeGridPatternPreference(pattern: GridPattern): void {
  try {
    localStorage.setItem(GRID_PATTERN_KEY, pattern)
  } catch {
    // As with the grid: it still applies for this session.
  }
}

function writeGridPreference(visible: boolean): void {
  try {
    localStorage.setItem(GRID_KEY, visible ? 'on' : 'off')
  } catch {
    // As above: it still applies for this session.
  }
}

export type CanvasHandle = {
  containerRef: (element: HTMLDivElement | null) => void
  engine: CanvasEngine | null
  /** The engine has finished starting. Before this it refuses everything asked of it. */
  ready: boolean
  tool: ToolId
  setTool(tool: ToolId): void
  selection: string[]
  objectCount: number
  zoom: number
  /** The object currently being text-edited, or null. */
  editingId: string | null
  /** Hand remote presence to the engine for the next frame. */
  setWanderers(wanderers: readonly Wanderer[]): void
  zoomToFit(): void
  resetZoom(): void
  /** One rung up or down the ten-point zoom ladder. */
  stepZoom(direction: 1 | -1): void
  /** Zoom to an exact percentage, clamped by the camera and by a page's own band. */
  setZoomPercent(percent: number): void
  /** Put the caret in a text-bearing object. False if it is not editable yet. */
  beginTextEdit(id: string): boolean
  /** Put the caret on a row of a writing surface, making the row if it is not there. */
  beginWritingRow(row: number): boolean
  /**
   * The pages of a lea, in order, and which one is open.
   *
   * Empty on a free canvas: a glade is not a diary and has no pages. Which page is
   * open is this client's alone and never written to the document - two people reading
   * one diary are usually not on the same page, and a shared cursor through the pages
   * would make that impossible.
   */
  pages: readonly PageMeta[]
  pageIndex: number
  turnToPage(index: number): void
  /**
   * Add a page at the end and turn to it. Returns its position, or -1 when nothing was
   * added - the role cannot write, or the diary is at its limit.
   */
  addPage(): number
  /**
   * Tear a page out. It goes to this lea's trash with its writing still on it, and can
   * be put back until the retention window passes. Refuses the last page you can turn
   * to; false if it did.
   */
  removePage(index: number): boolean
  /**
   * Move a page to another place in the diary; `to` is where it ends up. Order only:
   * its writing stays on it. False when nothing moved.
   */
  movePage(from: number, to: number): boolean
  /**
   * Pages torn out of this lea and not yet gone for good, newest first.
   *
   * Empty on a free canvas, like `pages`, and empty on a lea nobody has torn a page
   * out of. Read from the document rather than held in state, so a page a peer tears
   * out turns up here without a reload.
   */
  trashedPages: readonly TrashedPage[]
  /** Put a torn-out page back where it was, by its id. False if it was not there. */
  restorePage(pageId: string): boolean
  /**
   * Delete a torn-out page and its writing for good. Only works on a page that is
   * already in the trash, and cannot be taken back.
   */
  purgePage(pageId: string): boolean
  /** How many rules the open page has, on a writing surface. Zero on a free canvas. */
  pageLines: number
  /** Lengthen the open page by one step. Returns how many rules were added, 0 if none. */
  addLines(): number
  /** The date printed at the top of the open page, `YYYY-MM-DD` or '' for none. */
  pageDate: string
  setDate(iso: string): void
  /** What the open page is about, written above its first rule. */
  pageSubject: string
  setSubject(subject: string): void
  /** The stock this lea is printed on, or '' to take the reader's own default. */
  paper: string
  setPaper(paper: string): void
  /** Re-read the surface colours. For anything that repaints the page under WebGL. */
  syncTheme(): void
  deleteSelection(): void
  /**
   * Copy the selection and put the copy down beside it.
   *
   * On the rail as well as on Ctrl+D, because it is the one clipboard action with
   * somewhere obvious to live: copy and paste are chords everybody already knows and
   * buttons for them would say nothing a keyboard does not, while duplicate is the
   * thing people reach for and do not think to guess a shortcut for.
   */
  duplicateSelection(): void
  /**
   * The four relative z-order moves, and the two ways to point at an object.
   *
   * They are on the handle rather than reached through `engine` directly so that the
   * stack panel and the rail drive the same code path the keyboard shortcuts do. Each
   * is a no-op before the engine has mounted, which is the one state React can render
   * in and the engine cannot be asked about.
   */
  bringToFront(): void
  sendToBack(): void
  bringForward(): void
  sendBackward(): void
  /** Ring an object on the canvas while the pointer is over its row. Chrome only. */
  spotlight(id: string | null): void
  /** Scroll these objects into view without throwing the reader's scale away. */
  reveal(ids: readonly string[]): void
  /** Replace the selection from outside the canvas. */
  select(ids: readonly string[]): void
  /** Graph paper on the board surface. Cosmetic, remembered across sessions. */
  gridVisible: boolean
  toggleGrid(): void
  /**
   * Whether that paper is ruled in lines or in dots. The reader's own choice, not the
   * board's: it is remembered here and nobody else on the glade sees it change.
   */
  gridPattern: GridPattern
  setGridPattern(pattern: GridPattern): void
  /**
   * The shape newly drawn arrows get. Chosen in the rail beside the arrow tool, the
   * way a stroke width is chosen: before you draw, not after.
   */
  arrowRouting: ArrowRouting
  setArrowRouting(routing: ArrowRouting): void
  /** Whether a shape or arrow tool stays armed after placing one. Off by default. */
  keepTool: boolean
  toggleKeepTool(): void

  /**
   * How many sides the polygon tool draws with.
   *
   * Unlike the arrow's routing this is not only a setting for the next one: applying it
   * also reshapes any selected polygons, because a side count is the shape rather than
   * a mode it was drawn in. The engine does both; this is the number the rail shows.
   */
  polygonSides: number
  setPolygonSides(sides: number): void

  /**
   * The nib the next stroke will be drawn with, and how to change it.
   *
   * Partial, because the flyout changes one thing at a time. Remembered across
   * sessions in this browser, never in the document.
   */
  pen: PenSettings
  setPen(patch: Partial<PenSettings>): void

  /**
   * How the laser is set, and how to change it.
   *
   * Remembered across sessions in this browser like the pen, and never in the
   * document: a laser leaves nothing behind for a setting to belong to.
   */
  laser: LaserSettings
  setLaser(patch: Partial<LaserSettings>): void

  /**
   * The colour the sticky tool makes notes in. Like the polygon's side count it also
   * recolours any selected notes; the engine does both. Remembered in this browser.
   */
  stickyColor: StickyColorId
  setStickyColor(id: StickyColorId): void

  /**
   * Text formatting, for the object being edited or for a text-bearing selection.
   *
   * `marks` is only meaningful while an editor is open, because a mark applies to a
   * range inside a fragment and there is no range without a caret. Size is an object
   * property and works either way.
   */
  canFormatText: boolean
  activeMarks: readonly TextMark[]
  toggleMark(mark: TextMark): void
  textSize: number | null
  setTextSize(size: number): void
  /**
   * The face of the text being formatted, or null when a selection disagrees. On a lea
   * it is the lea's own, and setting it sets the lea's, because every row of a ruled
   * page is set in one face.
   */
  textFont: FontFamily | null
  setTextFont(font: FontFamily): void
}

export type CanvasPresence = {
  /** Publish the local pointer, in world coordinates. */
  onPointer(point: { x: number; y: number } | null): void
  onSelection(ids: readonly string[]): void
  /**
   * Publish the local laser mark, or null once it has gone out.
   *
   * Already trimmed, faded and throttled by the engine, which is the only thing that
   * knows the clock the mark was drawn on.
   */
  onLaser(
    mark: { points: readonly number[]; alpha: number; color: number; width: number } | null,
  ): void
}

/**
 * Everything the hook needs that is not the document or the presence channel.
 *
 * An object rather than more positional arguments: both of these are optional, both
 * arrive from the page rather than from the sync layer, and a third and fourth
 * positional parameter is how a call site ends up reading `useCanvas(s, p, '', fn)`.
 */
export type CanvasOptions = {
  /** The signed-in person's display name, for the byline on a sticky they create. */
  authorName?: string
  /**
   * Which board this is, so a lea can be reopened on the page it was left on.
   *
   * Only used for that. The document arrives through `session`, and the id is not a
   * second way to reach it: it is the name this browser files "where I was" under.
   * Undefined simply means a lea that always opens at its first page.
   */
  boardId?: string
  /**
   * The paper under the canvas, chosen by the glade's kind.
   *
   * It arrives one request after the page mounts, so it is applied by its own effect
   * rather than only at init. Changing it never rebuilds the engine: it is a class on
   * the host and two style writes, and tearing the canvas down for a background would
   * drop the camera and the selection.
   */
  surface?: CanvasSurface
  /**
   * The tools this kind of glade offers, or undefined for all of them.
   *
   * Applied to the engine and not only to the rail, because every tool also has a
   * single-key shortcut and hiding a button does not unbind a key.
   */
  tools?: readonly ToolId[]
  /**
   * Fence the canvas into a writing column of this world width. Undefined leaves it
   * as an unbounded plane.
   */
  column?: WritingColumn | null
  /**
   * A write the role would not allow. Fired from a pointer handler, so it can arrive
   * once a frame for as long as someone keeps dragging on a board they cannot edit.
   * Whatever consumes it has to expect repeats.
   */
  onRefused?(message: string): void
  /**
   * The page lengthened itself because the writing had reached its last rule.
   *
   * Only the ones nobody asked for. The "Add lines" button reports its own, because it
   * knows it was pressed; this is the paper arriving unbidden, and it is worth saying
   * so - a page that silently changes length under you is a page you stop trusting the
   * bottom of.
   */
  onLinesAdded?(added: number): void
}

/** A glade has no pages, and one frozen empty array keeps that a stable identity. */
const EMPTY_PAGES: readonly PageMeta[] = []

/** Field by field, because the snapshot has to be stable while nothing has changed. */
function samePages(a: readonly PageMeta[], b: readonly PageMeta[]): boolean {
  if (a.length !== b.length) return false
  return a.every((page, index) => {
    const other = b[index]
    return (
      other !== undefined &&
      page.id === other.id &&
      page.slot === other.slot &&
      page.subject === other.subject &&
      page.date === other.date &&
      page.lines === other.lines
    )
  })
}

/** As above, for the lea's trash. */
const EMPTY_TRASH: readonly TrashedPage[] = []

function sameTrash(a: readonly TrashedPage[], b: readonly TrashedPage[]): boolean {
  if (a.length !== b.length) return false
  return a.every((page, index) => {
    const other = b[index]
    return other !== undefined && page.id === other.id && page.deletedAt === other.deletedAt
  })
}

export function useCanvas(
  session: DocSession,
  presence?: CanvasPresence,
  options: CanvasOptions = {},
): CanvasHandle {
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const [tool, setToolState] = useState<ToolId>('select')
  const [selection, setSelection] = useState<string[]>([])
  const [zoom, setZoom] = useState(1)
  const [objectCount, setObjectCount] = useState(0)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [gridVisible, setGridVisible] = useState(readGridPreference)
  const [gridPattern, setGridPatternState] = useState<GridPattern>(readGridPatternPreference)
  const [arrowRouting, setArrowRoutingState] = useState<ArrowRouting>('straight')
  const [polygonSides, setPolygonSidesState] = useState(DEFAULT_POLYGON_SIDES)
  const [pen, setPenState] = useState<PenSettings>(readPenPreference)
  const [laser, setLaserState] = useState<LaserSettings>(readLaserPreference)
  const [stickyColor, setStickyColorState] = useState<StickyColorId>(readStickyPreference)
  const [activeMarks, setActiveMarks] = useState<readonly TextMark[]>([])
  // A counter, not the value: the engine is the source of truth for both of these and
  // they change on selection, on editing, and on a peer's edit. Bumping this on the
  // events that can move them re-reads the engine rather than mirroring its state.
  const [formatVersion, setFormatVersion] = useState(0)
  const engineRef = useRef<CanvasEngine | null>(null)

  // The session changes identity when the role changes. Keeping it in a ref lets the
  // host read the current one without tearing down and rebuilding the engine, which
  // would drop the camera and the selection on every reconnect.
  const sessionRef = useRef(session)
  sessionRef.current = session

  // Same reason as the session: presence is rebuilt when the connection changes, and
  // capturing it would pin the engine to a dead awareness instance.
  const presenceRef = useRef(presence)
  presenceRef.current = presence

  // The engine's effect must not re-run when the grid is toggled - that would tear
  // down the canvas and drop the camera - so the initial value is read through a ref.
  const [keepTool, setKeepToolState] = useState(readKeepToolPreference)
  const keepToolRef = useRef(keepTool)
  keepToolRef.current = keepTool
  const gridRef = useRef(gridVisible)
  gridRef.current = gridVisible
  const gridPatternRef = useRef(gridPattern)
  gridPatternRef.current = gridPattern

  // And the same for the nib, so a remembered pen is applied when the engine is built
  // rather than making the engine's effect depend on it and rebuild the canvas every
  // time somebody picked a colour.
  const penRef = useRef(pen)
  penRef.current = pen
  const laserRef = useRef(laser)
  laserRef.current = laser
  const stickyColorRef = useRef(stickyColor)
  stickyColorRef.current = stickyColor

  // Same reason as the session: the name arrives after the engine is built, so the
  // host reads it through a ref rather than capturing whatever it was at mount. The
  // refusal handler goes through one too, so the engine's effect can keep `[element]`
  // as its only dependency and a new callback identity never rebuilds the canvas.
  const optionsRef = useRef(options)
  optionsRef.current = options

  /*
   * The page that is open, for the engine's first frame.
   *
   * The effects below keep the engine in step once it exists, but the engine is built
   * inside an effect of its own and reads its starting state there. A ref rather than a
   * dependency, for the reason every other one here is: naming the open page as a
   * dependency of the effect that builds the canvas would tear the canvas down and
   * rebuild it every time somebody turned a page.
   */
  const openPageRef = useRef<PageMeta | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (element === null) return

    const current = () => sessionRef.current

    const host = new DocEngineHost(current, {
      onRefused: (message) => optionsRef.current.onRefused?.(message),
      onMarks: setActiveMarks,
      // The engine asks for an editor and never learns what it is. This is the only
      // place ProseMirror is named on the board path, which is what keeps src/canvas
      // free of it.
      createEditor: createTextEditor,
      authorName: () => optionsRef.current.authorName ?? '',
      // Read at the moment of creation, so a preference changed in another tab applies
      // to the next object without the canvas having to hear about it.
      defaultFont: readCanvasFont,
      beforeCreate: () => {
        if (optionsRef.current.column != null) seedLeaFont(current(), readCanvasFont())
      },
    })
    const unobserveHost = host.observe()

    const engine = new CanvasEngine(element, host, {
      onSelectionChange: (ids) => {
        setSelection(ids)
        setFormatVersion((version) => version + 1)
        presenceRef.current?.onSelection(ids)
      },
      onObjectCountChange: setObjectCount,
      onToolChange: setToolState,
      onCameraChange: (camera) => setZoom(camera.zoom),
      onEditingChange: (id) => {
        setEditingId(id)
        setFormatVersion((version) => version + 1)
        if (id === null) setActiveMarks([])
      },
      onPointerWorld: (point) => presenceRef.current?.onPointer(point),
      onLaser: (mark) => presenceRef.current?.onLaser(mark),
      /*
       * Writing that has reached the last rule gets more paper rather than a refusal.
       *
       * The same step and the same write as the button, and deliberately not the same
       * caret: the button moves you to the first line it added because you pressed it
       * having run out of room, while here the caret is already in the row that is
       * growing into that line and moving it would take the newline away from the
       * person who just typed it.
       */
      onPageFull: (short) => {
        const added = growPage(short)
        if (added > 0) optionsRef.current.onLinesAdded?.(added)
        return added > 0
      },
      chromeInsets: () => measureChromeInsets(element),
    })
    engineRef.current = engine

    let cancelled = false
    void engine.init().then(() => {
      if (cancelled) return
      engine.setGridVisible(gridRef.current)
      engine.setGridPattern(gridPatternRef.current)
      engine.setKeepTool(keepToolRef.current)
      engine.setPen(penRef.current)
      engine.setLaser(laserRef.current)
      // Before anything is selected, so this sets the next note and recolours nothing.
      engine.setStickyColor(stickyColorRef.current)
      engine.setSurface(optionsRef.current.surface ?? DEFAULT_SURFACE)
      engine.setAvailableTools(optionsRef.current.tools ?? null)
      engine.setColumnFont(readLeaFont(current()))
      engine.setColumn(optionsRef.current.column ?? null)
      engine.setPageSlot(openPageRef.current?.slot ?? 0)
      engine.setPageLines(openPageRef.current?.lines ?? DEFAULT_PAGE_LINES)
      reconcileOrder(current())
      // A target may have moved while this client was offline, or the document may
      // have been written by a client that solved differently.
      reconcileBindings(current())
      host.invalidate()
      engine.resync()
      setReady(true)
    })

    const unobserveDoc = observeDocument(current(), engine)

    // WebGL is the one surface CSS cannot repaint, so the engine is told directly
    // when the theme changes.
    const onTheme = () => engineRef.current?.syncTheme()
    window.addEventListener(THEME_EVENT, onTheme)

    return () => {
      cancelled = true
      setReady(false)
      window.removeEventListener(THEME_EVENT, onTheme)
      unobserveDoc()
      unobserveHost()
      engineRef.current = null
      engine.destroy()
    }
  }, [element])

  // Depends on the value, not on `options`: the hook is called with a fresh options
  // object every render, and depending on that would re-run this on every keystroke.
  const surface = options.surface ?? DEFAULT_SURFACE
  useEffect(() => {
    engineRef.current?.setSurface(surface)
  }, [surface, element])

  // The kind registry's arrays are module-level constants, so this identity is stable
  // and the effect runs when the kind actually changes rather than on every render.
  const tools = options.tools ?? null
  useEffect(() => {
    engineRef.current?.setAvailableTools(tools)
  }, [tools, element])

  /*
   * Split into its own numbers rather than passed as an object, because the page
   * builds a fresh one every render and an object dependency would re-fence the camera
   * on every keystroke.
   */
  const column = options.column ?? null
  const width = column?.width ?? null
  const fontSize = column?.fontSize ?? 0
  const lineHeight = column?.lineHeight ?? 0
  useEffect(() => {
    engineRef.current?.setColumn(width === null ? null : { width, fontSize, lineHeight })
  }, [width, fontSize, lineHeight, element])

  /*
   * The diary itself, read from the document rather than held here.
   *
   * `useSyncExternalStore` over the doc's `meta`, for the same reason every other
   * document value is read that way: a copy in React state is a copy that is wrong the
   * moment a peer lengthens a page or starts a new one.
   *
   * The snapshot has to be the *same array* until something actually changes, or React
   * re-renders forever: `readPages` builds a fresh one on every call, and
   * `useSyncExternalStore` compares snapshots by identity. So the last one is kept and
   * handed back until a field of it differs.
   */
  const subscribeMeta = useCallback(
    (onChange: () => void) => observePageMeta(session, onChange),
    [session],
  )
  const lastPages = useRef<readonly PageMeta[]>([])
  const readPagesStable = useCallback((): readonly PageMeta[] => {
    const next = readPages(session, DEFAULT_PAGE_LINES)
    if (!samePages(next, lastPages.current)) lastPages.current = next
    return lastPages.current
  }, [session])
  const pages = useSyncExternalStore(subscribeMeta, readPagesStable)

  // The same treatment for the trash, off the same subscription: a page a peer tears
  // out is a change to `meta` and lands here without a reload.
  const lastTrash = useRef<readonly TrashedPage[]>(EMPTY_TRASH)
  const readTrashStable = useCallback((): readonly TrashedPage[] => {
    const next = readTrashedPages(session, DEFAULT_PAGE_LINES)
    if (!sameTrash(next, lastTrash.current)) lastTrash.current = next
    return lastTrash.current
  }, [session])
  const trashedPages = useSyncExternalStore(subscribeMeta, readTrashStable)

  // Null until the server has said. The sweep below waits for it rather than assuming
  // a window, because assuming a longer one than the deployment has is a trash that
  // empties itself early. See lib/appConfig.ts.
  useSyncExternalStore(subscribeAppConfig, readAppConfig)
  const trashRetentionMs = readTrashRetentionMs()
  const paper = useSyncExternalStore(subscribeMeta, () => readLeaPaper(session))
  /*
   * The lea's face, handed to the engine from the document observer itself rather than
   * from an effect after React has rendered. A face that arrives with the first sync
   * arrives in the same update as the rows set in it, and an effect would leave the
   * engine one frame to measure those rows in the old face and write that height.
   */
  useEffect(() => {
    const apply = (): void => {
      engineRef.current?.setColumnFont(readLeaFont(session))
      setFormatVersion((version) => version + 1)
    }
    apply()
    return observePageMeta(session, apply)
  }, [session, element])

  /*
   * Which page is open. This client's own, never the document's.
   *
   * Held as the page's id, because pages move: a peer dragging page five above page two
   * must not turn your diary to a different page while you are writing on it. The
   * index is kept beside it for the one case the id cannot answer, a page torn out from
   * under you, where you stay at the same place in the diary rather than jumping away.
   *
   * Resolved on read rather than corrected in an effect, so the render in which a page
   * moves or goes is already the right one rather than a frame of the wrong page
   * followed by a fix.
   */
  const [wanted, setWanted] = useState<{ id: string | null; index: number }>({
    id: null,
    index: 0,
  })
  const wantedAt = wanted.id === null ? -1 : pages.findIndex((page) => page.id === wanted.id)
  const pageIndex =
    wantedAt >= 0 ? wantedAt : Math.min(Math.max(wanted.index, 0), pages.length - 1)
  // Turned to by position from callbacks that must not change identity with the list.
  const pagesRef = useRef(pages)
  pagesRef.current = pages
  const openAt = useCallback((index: number, list: readonly PageMeta[] = pagesRef.current) => {
    setWanted({ id: list[index]?.id ?? null, index })
  }, [])
  const openPage = pages[pageIndex] ?? null
  // Callbacks below write to the page that is open without depending on which one it
  // is, so that none of them changes identity when a page is turned.
  const pageIndexRef = useRef(pageIndex)
  pageIndexRef.current = pageIndex

  openPageRef.current = openPage

  const pageLines = openPage?.lines ?? DEFAULT_PAGE_LINES
  const pageDate = openPage?.date ?? ''
  const pageSubject = openPage?.subject ?? ''

  useEffect(() => {
    engineRef.current?.setPageLines(pageLines)
  }, [pageLines, element])

  // The slot, not the index: which strip of the world this page's writing is in is a
  // property of the page and survives the pages before it being torn out.
  const pageSlot = openPage?.slot ?? 0
  useEffect(() => {
    engineRef.current?.setPageSlot(pageSlot)
  }, [pageSlot, element])

  /*
   * A page you have just started opens with the caret on its first line.
   *
   * Only that one, and never a page you turned to: once there is writing on a page,
   * choosing where you carry on is the app choosing for you, and on a surface where
   * every rule is its own slot that choice is always wrong. A blank page has one line
   * you could mean.
   *
   * One frame, because the engine learns about the new page from the effect above and
   * about the document from its own observer, and neither has necessarily run.
   */
  const caretOnSlot = useRef<number | null>(null)
  useEffect(() => {
    if (caretOnSlot.current !== pageSlot) return
    caretOnSlot.current = null
    const frame = requestAnimationFrame(() => {
      engineRef.current?.beginWritingRow(0)
    })
    return () => cancelAnimationFrame(frame)
  }, [pageSlot])

  /*
   * A lea reopens on the page it was left on.
   *
   * A diary is not read from the front every time it is picked up, and a reload, a
   * reconnect or a duplicated tab is picking it up rather than starting it. Landing on
   * page one after a refresh means scrolling back down a list of forty to find where
   * you were, which on a long lea is most of the cost of losing your place.
   *
   * Three steps rather than one, because the page cannot be found at the moment it is
   * wanted. `pages` is read from the document, and the document is empty until it has
   * synced, so the id read out of storage here is a debt: `restoring` holds it until a
   * page list arrives that it can be looked up in, and the effect below spends it.
   *
   * A different board is a different diary, so this also does what it replaced: the
   * index goes back to the first page rather than staying wherever the last board was.
   */
  const boardDoc = session.doc
  const boardId = options.boardId
  const restoring = useRef<string | null>(null)
  useEffect(() => {
    restoring.current = boardId === undefined ? null : readOpenPage(boardId)
    setWanted({ id: null, index: 0 })
  }, [boardDoc, boardId])

  useEffect(() => {
    const wanted = restoring.current
    if (wanted === null || pages.length === 0) return
    const found = pages.findIndex((page) => page.id === wanted)
    // Not cleared here, and not on a miss either. A page list that does not hold it
    // yet is the ordinary case on the way up - the first sync can land in pieces - and
    // a page torn out while this browser was closed is never coming, which the write
    // below handles by leaving the stored id alone rather than by forgetting it.
    if (found > 0) openAt(found, pages)
  }, [pages, openAt])

  /*
   * And the other half: remember it whenever it changes.
   *
   * The write is held off while a jump is still owed. Between the first sync and the
   * effect above there is at least one render on page one, and recording that would
   * overwrite the very page being restored - a refresh would then work exactly once.
   * Arriving on the page that was wanted is what clears the debt.
   */
  const openPageId = openPage?.id
  useEffect(() => {
    if (boardId === undefined || openPageId === undefined) return
    const wanted = restoring.current
    if (wanted !== null && wanted !== openPageId) return
    restoring.current = null
    writeOpenPage(boardId, openPageId)
  }, [boardId, openPageId])

  /*
   * A page you have just lengthened opens the caret on the first line you asked for.
   *
   * Same shape as the new-page caret above, and for the same reason: you press this
   * button because you have run out of paper mid-thought, and the lines it adds are
   * below the fold on any page long enough to need them. Without this the ruling grew
   * somewhere off screen and the caret stayed where it was, which reads as the button
   * doing nothing. Putting the caret there scrolls the page to it, because the engine
   * reveals the row it is about to write on.
   *
   * Recorded and acted on in an effect rather than straight after the write, because
   * the engine learns the new length from `setPageLines` and would otherwise clamp the
   * row back onto the old last line.
   */
  const caretOnLine = useRef<number | null>(null)
  useEffect(() => {
    const row = caretOnLine.current
    if (row === null || row >= pageLines) return
    caretOnLine.current = null
    const frame = requestAnimationFrame(() => {
      engineRef.current?.beginWritingRow(row)
    })
    return () => cancelAnimationFrame(frame)
  }, [pageLines])

  /**
   * Lengthen the open page by enough steps to cover `short` more rules, and say how
   * much longer it actually got.
   *
   * Counted off the document rather than assumed: the write is refused outright on a
   * read-only session, so a caller that trusted the step would report lines nobody got.
   * Leaves the caret exactly where it is - `addLines` below is the one that moves it.
   */
  const growPage = useCallback((short = 1): number => {
    const before = openPageRef.current?.lines ?? DEFAULT_PAGE_LINES
    // Whole steps, however many it takes. The step is what "more paper" means here, and
    // a paste forty lines long should not leave the page thirty short of holding it.
    const steps = Math.max(1, Math.ceil(short / PAGE_LINES_STEP))
    addPageLines(
      sessionRef.current,
      pageIndexRef.current,
      steps * PAGE_LINES_STEP,
      DEFAULT_PAGE_LINES,
    )
    const after = readPages(sessionRef.current, DEFAULT_PAGE_LINES)[pageIndexRef.current]
    return Math.max(0, (after?.lines ?? before) - before)
  }, [])

  const addLines = useCallback(() => {
    // A caret waiting on a rule that was never added would sit there forever, so this
    // is armed before the write and disarmed again if nothing came of it.
    caretOnLine.current = openPageRef.current?.lines ?? DEFAULT_PAGE_LINES
    const added = growPage()
    if (added === 0) caretOnLine.current = null
    return added
  }, [growPage])

  const setDate = useCallback((iso: string) => {
    setPageDate(sessionRef.current, pageIndexRef.current, iso, DEFAULT_PAGE_LINES)
  }, [])

  const setSubject = useCallback((subject: string) => {
    setPageSubject(sessionRef.current, pageIndexRef.current, subject, DEFAULT_PAGE_LINES)
  }, [])

  const setPaper = useCallback((next: string) => {
    setLeaPaper(sessionRef.current, next)
  }, [])

  const turnToPage = useCallback((index: number) => {
    // Turning a page by hand answers the question the restore was asking, however it
    // was going to answer it. A page that was remembered and then torn out while this
    // browser was closed is never found, and without this the debt would stay owed for
    // the rest of the session and nothing turned to after it would be remembered.
    restoring.current = null
    openAt(index)
  }, [openAt])

  /*
   * A new page, and you are on it.
   *
   * Turning to it is the whole gesture. Adding a page you are then asked to go and
   * find is two steps for something that is one thing: you reached for a new page
   * because you want to write on it.
   */
  const startPage = useCallback(() => {
    const created = addPage(sessionRef.current, DEFAULT_PAGE_LINES)
    if (created < 0) return -1
    // The new page is empty by construction, so there is exactly one line the caret
    // could mean. Recorded as a slot rather than as an index, because it is the engine
    // catching up with the slot that this is waiting for.
    const pagesNow = readPages(sessionRef.current, DEFAULT_PAGE_LINES)
    caretOnSlot.current = pagesNow[created]?.slot ?? null
    // As in `turnToPage`: this is a page chosen now, so nothing is owed to the one
    // this browser was on last time.
    restoring.current = null
    openAt(created, pagesNow)
    return created
  }, [openAt])

  // Nothing to adjust afterwards: the open page is held by id, so tearing out a page
  // above it leaves you on it, and tearing out the page itself leaves you at the same
  // place in the diary, looking at what is now there.
  const tearOutPage = useCallback((index: number) => {
    return removePage(sessionRef.current, index)
  }, [])

  // Likewise: the page you are on stays open wherever it moves to, and moving another
  // page past it does not turn the diary under you.
  const reorderPage = useCallback((from: number, to: number) => {
    return movePage(sessionRef.current, from, to)
  }, [])

  /*
   * The lea's trash, and the two things that empty it.
   *
   * A page's strip of the world depends on the measure this client is laying the
   * column out at, which is why every one of these needs `width` and refuses without
   * it: purging a page means deleting the rows inside its span, and a span computed
   * against a measure the rows were never laid out at would take the wrong writing.
   */
  const spanOf = useCallback(
    (slot: number) => (width === null ? null : pageSpan({ width, fontSize, lineHeight }, slot)),
    [width, fontSize, lineHeight],
  )

  const putPageBack = useCallback((pageId: string) => {
    return restorePage(sessionRef.current, pageId)
  }, [])

  const burnPage = useCallback(
    (pageId: string) => {
      const target = readTrashedPages(sessionRef.current, DEFAULT_PAGE_LINES).find(
        (page) => page.id === pageId,
      )
      if (target === undefined) return false
      const span = spanOf(target.slot)
      if (span === null) return false
      return purgePage(sessionRef.current, pageId, span)
    },
    [spanOf],
  )

  /*
   * Sweep what has outlived the window, once, when the lea opens.
   *
   * On the client because these pages live in the CRDT document, which the server
   * keeps as opaque updates and never reads - so nothing on the server can see them to
   * sweep. Only somebody who can write does it, and only once the measure is known.
   * A page that outlives its window because nobody opened the diary has harmed
   * nothing: it has been invisible the whole time.
   */
  const swept = useRef(false)
  useEffect(() => {
    if (swept.current || width === null || trashRetentionMs === null) return
    if (!sessionRef.current.canWrite) return
    swept.current = true
    sweepPageTrash(sessionRef.current, trashRetentionMs, (slot) =>
      pageSpan({ width, fontSize, lineHeight }, slot),
    )
  }, [width, fontSize, lineHeight, trashRetentionMs])

  // The stock decides the ink, and the ink is the one colour WebGL cannot re-resolve
  // for itself. Same call the theme toggle makes, for the same reason.
  const syncTheme = useCallback(() => {
    engineRef.current?.syncTheme()
  }, [])

  /*
   * Put an older page's rows back on the ruling.
   *
   * Waits for objects, because the kind and the document arrive from two different
   * requests and repairing an empty document repairs nothing. Keyed on the pitch it
   * last repaired for rather than a boolean, so a page opened before its type changed
   * is repaired again afterwards, and typing a new row does not re-run it.
   */
  const reseated = useRef<string | null>(null)
  useEffect(() => {
    const spacing = fontSize * lineHeight
    if (width === null || objectCount === 0) return
    // The pitch and the measure, because the repair now puts rows back on both and a
    // page opened before either changed has to be repaired again afterwards.
    const shape = `${spacing}|${width}`
    if (reseated.current === shape) return
    reseated.current = shape
    reseatWritingRows(sessionRef.current, spacing, pageStride(), width)
  }, [width, fontSize, lineHeight, objectCount])

  const setTool = useCallback((next: ToolId) => {
    engineRef.current?.setTool(next)
  }, [])

  const setGridPattern = useCallback((pattern: GridPattern) => {
    engineRef.current?.setGridPattern(pattern)
    writeGridPatternPreference(pattern)
    setGridPatternState(pattern)
  }, [])

  const toggleKeepTool = useCallback(() => {
    setKeepToolState((keep) => {
      const next = !keep
      engineRef.current?.setKeepTool(next)
      writeKeepToolPreference(next)
      return next
    })
  }, [])

  const toggleGrid = useCallback(() => {
    setGridVisible((shown) => {
      const next = !shown
      engineRef.current?.setGridVisible(next)
      writeGridPreference(next)
      return next
    })
  }, [])

  // Read so the value is not flagged as unused: its only job is to make this hook
  // re-run, which re-reads `canFormatText` and `textSize` off the engine.
  void formatVersion

  const setArrowRouting = useCallback((routing: ArrowRouting) => {
    engineRef.current?.setDefaultArrowRouting(routing)
    setArrowRoutingState(routing)
  }, [])

  const setPolygonSides = useCallback((sides: number) => {
    const clamped = Math.max(MIN_POLYGON_SIDES, Math.min(MAX_POLYGON_SIDES, Math.round(sides)))
    engineRef.current?.setPolygonSides(clamped)
    setPolygonSidesState(clamped)
  }, [])

  const setPen = useCallback((patch: Partial<PenSettings>) => {
    setPenState((current) => {
      const next = { ...current, ...patch }
      engineRef.current?.setPen(next)
      writePenPreference(next)
      return next
    })
  }, [])

  const setLaser = useCallback((patch: Partial<LaserSettings>) => {
    setLaserState((current) => {
      const next = { ...current, ...patch }
      engineRef.current?.setLaser(next)
      writeLaserPreference(next)
      return next
    })
  }, [])

  const setStickyColor = useCallback((id: StickyColorId) => {
    engineRef.current?.setStickyColor(id)
    setStickyColorState(id)
    writeStickyPreference(id)
  }, [])

  const setWanderers = useCallback((wanderers: readonly Wanderer[]) => {
    engineRef.current?.setWanderers(wanderers)
  }, [])

  /*
   * Stable, and that matters more here than for the other handles on this object.
   *
   * The rest of them are only ever called from a click. This one is called from an
   * effect - the board view puts the caret on a writing surface's first line - and a
   * fresh identity every render would make that effect run every render, which put the
   * caret back every time the user clicked away from it.
   */
  const beginTextEdit = useCallback((id: string) => {
    return engineRef.current?.beginTextEdit(id) ?? false
  }, [])

  // Stable for the same reason as `beginTextEdit`: the board view calls it from an
  // effect when a lea is opened empty.
  const beginWritingRow = useCallback((row: number) => {
    return engineRef.current?.beginWritingRow(row) ?? false
  }, [])

  return {
    containerRef: setElement,
    engine: engineRef.current,
    ready,
    tool,
    setTool,
    selection,
    objectCount,
    zoom,
    editingId,
    setWanderers,
    beginTextEdit,
    beginWritingRow,
    pages: options.column === null || options.column === undefined ? EMPTY_PAGES : pages,
    pageIndex,
    turnToPage,
    addPage: startPage,
    removePage: tearOutPage,
    movePage: reorderPage,
    trashedPages:
      options.column === null || options.column === undefined ? EMPTY_TRASH : trashedPages,
    restorePage: putPageBack,
    purgePage: burnPage,
    pageLines: options.column === null || options.column === undefined ? 0 : pageLines,
    addLines,
    pageDate,
    setDate,
    pageSubject,
    setSubject,
    paper,
    setPaper,
    syncTheme,
    zoomToFit: () => engineRef.current?.zoomToFit(),
    resetZoom: () => engineRef.current?.resetZoom(),
    stepZoom: (direction: 1 | -1) => engineRef.current?.stepZoom(direction),
    setZoomPercent: (percent: number) => engineRef.current?.setZoomPercent(percent),
    deleteSelection: () => engineRef.current?.deleteSelection(),
    duplicateSelection: () => engineRef.current?.duplicateSelection(),
    bringToFront: () => engineRef.current?.bringToFront(),
    sendToBack: () => engineRef.current?.sendToBack(),
    bringForward: () => engineRef.current?.bringForward(),
    sendBackward: () => engineRef.current?.sendBackward(),
    spotlight: (id: string | null) => engineRef.current?.setSpotlight(id),
    reveal: (ids: readonly string[]) => engineRef.current?.revealObjects(ids),
    select: (ids: readonly string[]) => engineRef.current?.setSelection(ids),
    gridVisible,
    gridPattern,
    setGridPattern,
    toggleGrid,
    keepTool,
    toggleKeepTool,
    arrowRouting,
    setArrowRouting,
    polygonSides,
    setPolygonSides,
    pen,
    setPen,
    laser,
    setLaser,
    stickyColor,
    setStickyColor,
    canFormatText: engineRef.current?.canFormatText ?? false,
    activeMarks,
    toggleMark: (mark: TextMark) => engineRef.current?.toggleTextMark(mark),
    textSize: engineRef.current?.textSize ?? null,
    setTextSize: (size: number) => {
      engineRef.current?.setTextSize(size)
      setFormatVersion((version) => version + 1)
    },
    textFont: engineRef.current?.textFont ?? null,
    setTextFont: (font: FontFamily) => {
      if (optionsRef.current.column != null) setLeaFont(sessionRef.current, font)
      else engineRef.current?.setTextFont(font)
      setFormatVersion((version) => version + 1)
    },
  }
}

/**
 * How far the chrome floating over the canvas reaches in from each edge.
 *
 * Anything marked `data-canvas-chrome` counts, and each piece is charged to the edge it
 * sits nearest: the rail on a desktop hugs the left, the same rail on a phone hugs the
 * bottom, and the stack panel hugs the right. Measured on demand rather than tracked,
 * because the answer only matters at the moment of a fit.
 */
function measureChromeInsets(canvas: HTMLElement): ScreenInsets {
  const box = canvas.getBoundingClientRect()
  const insets = { top: 0, right: 0, bottom: 0, left: 0 }
  for (const node of document.querySelectorAll<HTMLElement>('[data-canvas-chrome]')) {
    const rect = node.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) continue
    // Only chrome that actually lies over this canvas: a board with columns has more
    // than one, and the rail of one is nothing to the other.
    if (
      rect.right <= box.left ||
      rect.left >= box.right ||
      rect.bottom <= box.top ||
      rect.top >= box.bottom
    ) {
      continue
    }
    // Charged to the side where it costs the least room, not the edge it sits nearest:
    // the phone's toolbar spans the width a few pixels in from the left, and read as a
    // left inset it left fit about one pixel of width, clamping it to the minimum zoom.
    const reaches = {
      left: rect.right - box.left,
      right: box.right - rect.left,
      top: rect.bottom - box.top,
      bottom: box.bottom - rect.top,
    }
    const side = (Object.keys(reaches) as (keyof ScreenInsets)[]).reduce((a, b) =>
      reaches[b] < reaches[a] ? b : a,
    )
    insets[side] = Math.max(insets[side], reaches[side])
  }
  return insets
}
