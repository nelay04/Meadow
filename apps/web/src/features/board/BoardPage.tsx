/**
 * The board view: an infinite canvas, per ARCHITECTURE 1.
 *
 * There is no page and no document editor. The canvas fills the view and everything
 * the user makes is an object at an (x, y) on it.
 *
 * React owns the chrome only. Objects are never held in React state: the engine reads
 * the Y.Doc through its own observers, so a drag at 60fps does not re-render this
 * component once.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  type ArrowRouting,
  type FreedrawTip,
  MAX_POLYGON_SIDES,
  MIN_POLYGON_SIDES,
  type PenAssist,
  TIP_PROFILES,
  tipTakesAssist,
} from '@meadow/schema'
import { IndexeddbPersistence } from 'y-indexeddb'
import * as Y from 'yjs'

import { PAGE_LINES_STEP, pageSlotAt } from '../../canvas/engine'

import type { Wanderer } from '../../canvas/overlay/wandererLayer'
import type { ToolId } from '../../canvas/tools/types'
import { STICKY_COLORS, STICKY_COLOR_IDS, type StickyColorId } from '../../canvas/style'
import { TEXT_MARKS, type TextMark } from '@meadow/document-core'
import {
  IconArrow,
  IconAssistNone,
  IconAssistShapes,
  IconAssistTidy,
  IconBack,
  IconBold,
  IconCheck,
  IconChevronDown,
  IconCircle,
  IconCrown,
  IconCursor,
  IconCylinder,
  IconDiamond,
  IconDownload,
  IconImage,
  IconDuplicate,
  IconEye,
  IconGlobe,
  IconKey,
  IconGridLines,
  IconHand,
  IconItalic,
  IconLock,
  IconMarquee,
  IconLine,
  IconMinus,
  IconMore,
  IconNibBrush,
  IconNibChisel,
  IconNibFelt,
  IconNibHighlighter,
  IconNibRound,
  IconPanel,
  IconParallelogram,
  IconLaser,
  IconLasso,
  IconPen,
  IconPencil,
  IconPlus,
  IconPolygon,
  IconRouteCurved,
  IconRouteElbow,
  IconRouteStraight,
  IconShapes,
  IconClock,
  IconShare,
  IconSpellcheck,
  IconSquare,
  IconStack,
  IconStrike,
  IconSticky,
  IconText,
  IconTrapezoid,
  IconTriangle,
  IconUnderline,
  IconToBack,
  IconToFront,
  IconTrash,
  IconUnlock,
} from '../../ui/icons'
import { FONT_LABEL, FONT_ORDER } from '../../ui/font'
import { Avatar } from '../../ui/Avatar'
import { useConfirm } from '../../ui/ConfirmDialog'
import { usePrompt } from '../../ui/PromptDialog'
import { isPhone, usePhone } from '../../ui/viewport'
import { useToast } from '../../ui/Toaster'
import {
  ImportTargetError,
  createDocSession,
  importGlade,
  roleCanWrite,
} from '@meadow/document-core'
import { attachPhoneticInput } from '../../overlay/phoneticIme'
import { EDITOR_ORIGIN } from '../../overlay/textEditor'
import type { BoardKind, BoardRole, ShareMode } from '../../lib/api'
import * as api from '../../lib/api'
import { useTrashRetentionHours } from '../../lib/appConfig'
import { describeReport, downloadGlade, hasPendingImport, takeImport } from '../../lib/gladeFile'
import { hasPendingFocus, peekFocus, takeFocus } from '../../lib/searchFocus'
import { boardWasLocked, forgetBoardLocked, rememberBoardLocked } from '../../lib/boardPass'
import { clearShareToken, holdForSignIn, shareToken } from '../../lib/shareLink'
import { boardKind, boardPath } from '../boards/kinds'
import { type PresenceHandle, colorFor, trackPresence } from '../../sync/awareness'
import { type BoardConnection, type ConnectionState, connectBoard } from '../../sync/provider'
import { useAuth } from '../auth/AuthContext'
import { guestIdentity } from '../auth/guest'
import { AccessGate } from './AccessGate'
import { BoardOpening } from './BoardOpening'
import { boardScreen } from './boardScreen'
import { PasswordGate } from './PasswordGate'
import { AssistantActivity } from './AssistantActivity'
import { ExportImageDialog } from './ExportImageDialog'
import { ShareDialog } from './ShareDialog'
import {
  PAPER_EVENT,
  type Paper,
  readPaperPreference,
  writePaperPreference,
} from '../../ui/paper'
import { LeaDate } from './LeaDate'
import { LeaPages } from './LeaPages'
import { StackPanel } from './StackPanel'
import { ZoomControl } from './ZoomControl'
import {
  inputLanguageId,
  subscribeInputLanguage,
  toggleInputLanguage,
} from '../../text/imeStore'
import { inputLanguage } from '../../text/inputLanguages'
import {
  setSpellcheckEnabled,
  spellcheckEnabled,
  subscribeSpellcheck,
} from '../../text/spellcheckStore'
import { InputLanguage } from './InputLanguage'
import { BoardGrid } from './BoardGrid'
import { LeaPaper } from './LeaPaper'
import { useCanvas } from './useCanvas'

type Props = {
  boardId: string
  /**
   * What the address bar says this board is, for the first paint only.
   *
   * The server is still the authority and still corrects both the surface and the hash
   * one request later - see `settle`. This exists because the wrong answer for that one
   * request is not a neutral one: a lea drawn as a glade is unfenced and uncolumned, so
   * every page's writing is on screen at once, spread across the strips of world the
   * fence normally keeps to one page, and the board visibly rearranges itself when the
   * kind lands. Opening on the kind the link names makes that the rare case of a stale
   * link rather than the common case of every open.
   */
  kindHint?: string
  onBack: () => void
  /** Offered to a signed-out visitor whose link would let an account edit. */
  onSignIn?: () => void
}

type ToolSpec = { id: ToolId; label: string; hint: string; Icon: typeof IconCursor }

const TOOLS: ToolSpec[] = [
  { id: 'select', label: 'Select', hint: 'V', Icon: IconCursor },
  { id: 'hand', label: 'Pan', hint: 'H', Icon: IconHand },
  { id: 'text', label: 'Text', hint: 'T', Icon: IconText },
  { id: 'sticky', label: 'Sticky', hint: 'S', Icon: IconSticky },
  { id: 'arrow', label: 'Arrow', hint: 'A', Icon: IconArrow },
  { id: 'line', label: 'Line', hint: 'L', Icon: IconLine },
  { id: 'pen', label: 'Pen', hint: 'P', Icon: IconPen },
  // Last on the rail, under the things that make marks, because it is the one that
  // does not: everything above leaves an object behind and this leaves nothing.
  { id: 'laser', label: 'Laser', hint: 'K', Icon: IconLaser },
]

/**
 * The two ways a drag on empty canvas selects, behind the select button.
 *
 * Two tools rather than a setting, so each has its own shortcut and the button can
 * wear the one in hand, as the shape button does. They are not two buttons on the
 * rail, though: they do the same job, and everything but the drag - a click, a move, a
 * handle - is the same in both. A kind that offers only `select` gets a plain button
 * with nothing behind it.
 */
const SELECT_MODES: ToolSpec[] = [
  { id: 'select', label: 'Box select', hint: 'V', Icon: IconMarquee },
  { id: 'lasso', label: 'Lasso select', hint: 'Q', Icon: IconLasso },
]

/**
 * The shapes, behind one button on the rail.
 *
 * They are four tools, not four options on a tool - each draws a different object -
 * but they are one decision, and a rail that spends four of its ten slots asking it
 * reads as a longer list of things to consider than it is. So they collapse the way
 * the connectors do: one button, and the family behind it. The difference from the
 * arrow's flyout is only that picking here changes the tool rather than a setting on
 * one, which is why the button wears the chosen shape's face while it is armed.
 *
 * Still `ToolId`s and still filtered by the kind's own list, so a surface that offers
 * no shapes simply has no button here rather than one that opens onto nothing.
 */
const SHAPES: ToolSpec[] = [
  { id: 'rect', label: 'Rectangle', hint: 'R', Icon: IconSquare },
  { id: 'ellipse', label: 'Ellipse', hint: 'O', Icon: IconCircle },
  { id: 'diamond', label: 'Diamond', hint: 'D', Icon: IconDiamond },
  { id: 'parallelogram', label: 'Parallelogram', hint: 'G', Icon: IconParallelogram },
  { id: 'triangle', label: 'Triangle', hint: 'J', Icon: IconTriangle },
  { id: 'trapezoid', label: 'Trapezoid', hint: 'Z', Icon: IconTrapezoid },
  { id: 'polygon', label: 'Polygon', hint: 'N', Icon: IconPolygon },
  { id: 'cylinder', label: 'Cylinder', hint: 'Y', Icon: IconCylinder },
]

const SHAPE_TOOLS: ReadonlySet<ToolId> = new Set(SHAPES.map((shape) => shape.id))

function isShapeTool(id: ToolId): boolean {
  return SHAPE_TOOLS.has(id)
}

/**
 * The arrow shapes the picker offers.
 *
 * Three, not more, and there is nothing missing: a straight
 * line, a bow, and a right-angled route. Everything else in a connector is where its
 * ends are attached, which is a drag rather than a mode.
 */
const ROUTINGS: { id: ArrowRouting; label: string; Icon: typeof IconCursor }[] = [
  { id: 'straight', label: 'Straight', Icon: IconRouteStraight },
  { id: 'curved', label: 'Curved', Icon: IconRouteCurved },
  { id: 'orthogonal', label: 'Elbow', Icon: IconRouteElbow },
]

/**
 * The nibs, in the order they sit in the flyout.
 *
 * Ordered by how much the nib does to the line rather than alphabetically: an even
 * ballpoint, then a fineliner, then a cut nib, then a brush, then the marker that is
 * not for writing with at all. Somebody scanning the row is looking for "more
 * expressive than the last one", and that is the axis.
 */
const TIPS: { id: FreedrawTip; label: string; Icon: typeof IconCursor }[] = [
  { id: 'round', label: 'Ballpoint', Icon: IconNibRound },
  { id: 'felt', label: 'Fineliner', Icon: IconNibFelt },
  { id: 'chisel', label: 'Calligraphy', Icon: IconNibChisel },
  { id: 'brush', label: 'Brush', Icon: IconNibBrush },
  { id: 'highlighter', label: 'Highlighter', Icon: IconNibHighlighter },
]

/**
 * What the pen is allowed to do to a stroke once it is finished.
 *
 * Three settings and not a checkbox, because the two that do something are different
 * promises rather than two strengths of one. Both replace the stroke with the object it
 * was: *Tidy up* leaves that object looking like the mark it replaced, in the pen's own
 * colour and weight, so a sketch stops being crooked and stays a sketch. *Snap to
 * shapes* gives it the styling the rail gives, so what comes out is the board's own
 * rectangle and is not distinguishable from one drawn with the shape tool. A single
 * toggle would have to pick one of those and call it "smart".
 *
 * Offered only on the nibs that take it, which is why this row can be absent. The order
 * is how much is at stake: nothing, then the mark, then the object.
 */
const ASSISTS: { id: PenAssist; label: string; Icon: typeof IconCursor }[] = [
  { id: 'off', label: 'Freehand', Icon: IconAssistNone },
  { id: 'tidy', label: 'Tidy up', Icon: IconAssistTidy },
  { id: 'shapes', label: 'Snap to shapes', Icon: IconAssistShapes },
]

/**
 * Nib widths, in world units before the tip applies its own scale.
 *
 * Four, and named rather than a slider. A slider over a continuous range sounds more
 * capable and is worse here: nobody wants 3.4 rather than 3, everybody wants to get
 * back to the width they were using a minute ago, and four fixed stops make that a
 * click instead of an aim.
 */
const PEN_SIZES: { value: number; label: string }[] = [
  { value: 1.5, label: 'Fine' },
  { value: 3, label: 'Medium' },
  { value: 5.5, label: 'Broad' },
  { value: 9, label: 'Heavy' },
]

/**
 * The ink colours, with the theme's own first.
 *
 * `null` is not a missing colour, it is a real choice and the default one: a stroke
 * with no colour of its own is painted in the surface's ink, so it is dark on a light
 * board and light on a dark one. Every other swatch is a colour the author meant, and
 * it stays that colour in both themes. The six are picked to stay legible against both
 * grounds, which rules out anything very dark or very pale.
 */
const PEN_COLORS: { value: number | null; label: string; css: string }[] = [
  { value: null, label: 'Ink', css: 'var(--canvas-ink)' },
  { value: 0xe0524f, label: 'Red', css: '#e0524f' },
  { value: 0xe0913a, label: 'Amber', css: '#e0913a' },
  { value: 0xf2c94c, label: 'Yellow', css: '#f2c94c' },
  { value: 0x3f9f6a, label: 'Green', css: '#3f9f6a' },
  { value: 0x3f86f0, label: 'Blue', css: '#3f86f0' },
  { value: 0x8b5cf0, label: 'Violet', css: '#8b5cf0' },
]

/**
 * The beam colours.
 *
 * No `null` here, unlike the pen's. A stroke with no colour of its own is drawn in the
 * surface's ink so it answers to the theme; a laser is a light rather than a pigment,
 * and a light does not change colour with the paper it falls on. So every one of these
 * is a colour somebody chose, and it is the same colour to everybody in the room.
 *
 * Red first because that is what a laser is, and the rest are for telling two people
 * pointing at once apart. They are the pen's swatches deliberately shifted brighter:
 * these are lights, and they have to hold against a board's own fills in both themes.
 */
const LASER_COLORS: { value: number; label: string; css: string }[] = [
  { value: 0xff2d55, label: 'Red', css: '#ff2d55' },
  { value: 0xff9f0a, label: 'Amber', css: '#ff9f0a' },
  { value: 0x30d158, label: 'Green', css: '#30d158' },
  { value: 0x0a84ff, label: 'Blue', css: '#0a84ff' },
  { value: 0xbf5af2, label: 'Violet', css: '#bf5af2' },
]

/**
 * The note colours, with the theme's own first.
 *
 * The same bargain as the pen's `Ink`: the first swatch is not blue so much as "the
 * board's note", pale on a light board and deep on a dark one, and it is shown in
 * whichever of the two is on screen. The rest are paper colours that stay put in both
 * themes. The swatch is a small square with the note's own edge and its turned corner,
 * because it is a note being chosen and not an ink.
 */
const STICKY_SWATCHES: { id: StickyColorId; label: string; css: string; edge: string }[] =
  STICKY_COLOR_IDS.map((id) => {
    const color = STICKY_COLORS[id]
    if (color === null) {
      return {
        id,
        label: 'Blue (default)',
        css: 'light-dark(#a8daff, #1f4d73)',
        edge: 'light-dark(#7cb4dd, #3d769f)',
      }
    }
    return {
      id,
      label: id.charAt(0).toUpperCase() + id.slice(1),
      css: cssHex(color.fill),
      edge: cssHex(color.stroke),
    }
  })

function cssHex(value: number): string {
  return `#${value.toString(16).padStart(6, '0')}`
}

/**
 * Beam widths, in screen pixels.
 *
 * Three rather than the pen's four, and named rather than a slider, for the same reason
 * the pen's are: nobody wants 3.4. One fewer because a laser is pointing rather than
 * drawing, and the difference between the pen's Broad and Heavy is a difference in a
 * mark you are going to keep.
 */
const LASER_SIZES: { value: number; label: string }[] = [
  { value: 2.5, label: 'Fine' },
  { value: 3.5, label: 'Medium' },
  { value: 5, label: 'Broad' },
]

/**
 * The tools whose rail button carries a flyout.
 *
 * A set rather than a check per call site, so a tool cannot end up with a menu the
 * open/close logic does not know about.
 */
const TOOLS_WITH_MENU: ReadonlySet<ToolId> = new Set<ToolId>(['arrow', 'pen', 'laser', 'sticky'])

/**
 * Which flyout a tool belongs to, or none.
 *
 * The shapes share one, which is the whole point of collapsing them: switching from
 * the rectangle to the diamond is a move inside the menu rather than out of it, so
 * the menu must not be told it has changed subject.
 */
type RailMenu = ToolId | 'shapes'

function menuFor(tool: ToolId): RailMenu | null {
  if (isShapeTool(tool)) return 'shapes'
  return TOOLS_WITH_MENU.has(tool) ? tool : null
}

/** A quarter of a right angle, the step the nib angle is offered in. */
const ANGLE_STEP = Math.PI / 7

/**
 * How a cut nib is held, offered only when the nib is actually cut.
 *
 * Relative to the tip's own natural angle rather than absolute, because "flat" means
 * something different for a calligraphy pen and a highlighter: one is held for
 * writing and the other for sweeping across a line of it. The stored value is the
 * absolute angle either way, so nothing downstream has to know this row exists.
 */
const NIB_ANGLES: { offset: number; label: string }[] = [
  { offset: -ANGLE_STEP, label: 'Steep' },
  { offset: 0, label: 'Standard' },
  { offset: ANGLE_STEP, label: 'Flat' },
]

/**
 * The hover label on a rail button: what it does, then how to reach it.
 *
 * `aria-hidden`, because the button already carries the same words in its `aria-label`
 * and a screen reader should not hear them twice. It is a real element rather than a
 * `content: attr()` pseudo-element so the shortcut can be set back from the name.
 */
function Tip({ label, hint }: { label: string; hint?: string }) {
  return (
    <span className="tip" aria-hidden="true">
      {label}
      {hint !== undefined && <span className="key">{hint}</span>}
    </span>
  )
}

/** The formatting buttons, in the order the marks are listed by the serialiser. */
const MARK_BUTTONS: Record<TextMark, { label: string; hint: string; Icon: typeof IconCursor }> = {
  bold: { label: 'Bold', hint: 'Ctrl+B', Icon: IconBold },
  italic: { label: 'Italic', hint: 'Ctrl+I', Icon: IconItalic },
  underline: { label: 'Underline', hint: 'Ctrl+U', Icon: IconUnderline },
  strike: { label: 'Strikethrough', hint: 'Ctrl+Shift+S', Icon: IconStrike },
}

/** Sizes offered in the text bar. Enough of a range to be useful, short enough to scan. */
const TEXT_SIZES = [12, 14, 16, 20, 24, 32, 48, 64]

/**
 * How often an owner's client asks whether anybody is waiting to be let in.
 *
 * Fifteen seconds, and only while the tab is visible - see the effect that uses it for
 * why the two numbers go together. It is deliberately close to the eight the person on
 * the other side of the request is polling at (`AccessGate`), because the two waits are
 * one wait: the asker sees an answer within eight seconds of it being given, and the
 * owner sees the question within fifteen of it being asked.
 */
const WAITING_POLL_MS = 15_000

/**
 * What the status bar says, so a raw state name never reaches the user.
 *
 * Only the first three can actually be drawn. `denied` and `password` both replace the
 * whole board with a screen of their own - see the render branches below - rather than
 * captioning a canvas the reader can still see and no longer reach. They are labelled
 * anyway because the map is exhaustive over `ConnectionState` on purpose: a state added
 * later is a type error here rather than a blank space on the bar.
 */
const CONNECTION_LABEL: Record<ConnectionState, string> = {
  connecting: 'Connecting',
  connected: 'Live',
  disconnected: 'Offline',
  denied: 'No access',
  password: 'Locked',
}

/*
 * Whether the page list is open, remembered across visits.
 *
 * A preference of this browser rather than of the diary: it is about how much room you
 * have on this screen, which is not something to write into a document everyone else
 * opens. Same shape as the grid toggle, and the same reason for the try/catch - Safari
 * in private mode throws on `localStorage`, and a sidebar is not worth a blank screen.
 */
const PAGES_KEY = 'meadow.pages'

function readPagesPreference(): boolean {
  /*
   * A phone opens the list closed, and a remembered "on" does not follow the layout
   * down here.
   *
   * The same reasoning the stylesheet already applies to the workspace sidebar: below
   * this width the list is a drawer over the paper rather than a column beside it, and
   * a drawer that is open before you have asked for it is a drawer covering the thing
   * you came to read. Opening it on a phone still writes `on`, so a desktop that opens
   * the same account afterwards gets the column it had - the preference is honoured,
   * it just does not decide this.
   */
  if (isPhone()) return false
  try {
    return localStorage.getItem(PAGES_KEY) !== 'off'
  } catch {
    return true
  }
}

function writePagesPreference(open: boolean): void {
  try {
    localStorage.setItem(PAGES_KEY, open ? 'on' : 'off')
  } catch {
    // It still holds for this session.
  }
}

/*
 * Whether the stack list is open, remembered the same way and for the same reason.
 *
 * Its own key rather than a shared "sidebar" one, because the two lists belong to
 * different kinds of glade and nobody has both on screen: closing the pages on a lea
 * must not also close the stack on the canvas you open next. Closed by default, unlike
 * the pages - the stack is a thing you go and get when depth is the problem, and a
 * panel that opens itself on every glade is a panel most people would close once and
 * then have to keep closing.
 */
const STACK_KEY = 'meadow.stack'

function readStackPreference(): boolean {
  try {
    return localStorage.getItem(STACK_KEY) === 'on'
  } catch {
    return false
  }
}

function writeStackPreference(open: boolean): void {
  try {
    localStorage.setItem(STACK_KEY, open ? 'on' : 'off')
  } catch {
    // It still holds for this session.
  }
}

/** One avatar per person, however many tabs they have open. */
/**
 * One person in the presence row.
 *
 * The self face and a peer's face differ in where their fields come from and in
 * nothing else, so they are flattened to one shape and rendered by one branch. The
 * alternative is the card markup written twice, which is how the two halves of a row
 * drift apart.
 */
type Face = {
  key: string
  name: string
  avatarUrl: string | null
  color: number
  role: BoardRole | null
  canWrite: boolean
  you: boolean
}

/** Sentence case for a card, from the lowercase word the wire carries. */
function roleLabel(face: Face): string {
  if (face.role === null) return face.canWrite ? 'Can edit' : 'View only'
  return face.role[0].toUpperCase() + face.role.slice(1)
}

function dedupe(wanderers: readonly Wanderer[]): Wanderer[] {
  const seen = new Set<string>()
  const out: Wanderer[] = []
  for (const wanderer of wanderers) {
    const key = `${wanderer.name}|${wanderer.color}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(wanderer)
  }
  return out
}

export default function BoardPage({ boardId, kindHint, onBack, onSignIn }: Props) {
  const [title, setTitle] = useState('')
  /*
   * What paper this glade is drawn on.
   *
   * Metadata, so it arrives with the title one request after mount. Waiting for it is
   * still not an option - that would hold the canvas back behind a REST round trip to
   * decide a background - so the URL's own segment is what gets drawn meanwhile, via
   * `kindHint`. An unknown or historical segment reads as the default, which is what
   * `boardKind` already does for every other caller, and a link that disagrees with the
   * board is corrected by `settle` exactly as it always was.
   */
  const [kind, setKind] = useState<BoardKind>(() => boardKind(kindHint).id)
  // Seeded from the ws-token mint and refreshed on every reconnect. The server is
  // always the authority; this is what lets the UI stop a write before it happens.
  const [role, setRole] = useState<BoardRole>('viewer')
  const [linkRole, setLinkRole] = useState<BoardRole | null>(null)
  const [state, setState] = useState<ConnectionState>('connecting')
  /*
   * The local edit lock. Deliberately not persisted and not shared: it guards this
   * tab, this session, against its own stray clicks, and a lock that outlived the
   * visit would read as the glade being broken. See `createDocSession`.
   */
  const [locked, setLocked] = useState(false)
  /*
   * The owner's lock, as the server last reported it.
   *
   * A different feature from `locked` above, sharing only its consequence. This one is
   * on the board, everybody on it sees the same value, and only the owner lifts it. It
   * arrives with the connection and nowhere else - the owner's press evicts every
   * socket, each client reconnects and is told the new answer at the mint - so nothing
   * here polls for it and nothing trusts a peer's word about it.
   */
  const [boardLocked, setBoardLocked] = useState(false)
  /** Who the board is open to, so the bar can say when it is out in the world. */
  const [shareMode, setShareMode] = useState<ShareMode>('restricted')
  /*
   * Whether a password stands in front of this board.
   *
   * Only the fact of one ever reaches the client. It drives two things and nothing
   * else: what the owner's menu offers, and - through the connection being refused -
   * whether this view is the board or the password screen. Never a client-side check
   * of its own: the board opens because the server minted a token, not because this
   * flag was false.
   */
  const [hasPassword, setHasPassword] = useState(false)
  /**
   * When the password stops working, on the temporary one a recovery issued.
   *
   * Null on every password an owner chose. It is here so the menu can say the board is
   * running on a borrowed password with a deadline on it: when that deadline passes the
   * board is shut, not opened, and the only person who can prevent that is the owner
   * looking at this menu.
   */
  const [passwordExpiresAt, setPasswordExpiresAt] = useState<string | null>(null)
  /*
   * How many people are waiting to be let in.
   *
   * Owners only, and it exists because the share dialog is two clicks deep: a request
   * that only appears once you go looking for it is a person waiting on somebody who
   * has no reason to look. The mail is the other half of that and this is the half
   * that works when the mail is filtered.
   */
  const [waiting, setWaiting] = useState(0)
  const [shareOpen, setShareOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [activityOpen, setActivityOpen] = useState(false)
  /*
   * The overflow menu.
   *
   * The bar had grown to nine controls, and at that length nobody reads it - it becomes
   * a texture you scan past. Four things stayed out because they are used mid-thought,
   * with a hand already on the canvas: the zoom readout, Fit, the input language, and
   * the lock. Everything else is a setting you change once and forget, and a setting
   * you change once belongs behind a click.
   */
  const [moreOpen, setMoreOpen] = useState(false)
  const moreRoot = useRef<HTMLDivElement>(null)
  /*
   * The owner's lock menu.
   *
   * Only an owner has two locks to choose between, so only an owner opens anything:
   * everybody else's button is the lock itself. See the bar.
   */
  const [lockMenuOpen, setLockMenuOpen] = useState(false)
  const lockRoot = useRef<HTMLDivElement>(null)
  const [detail, setDetail] = useState('')
  /** Whether the diary's page list is beside the paper. Only a lea has one. */
  /* Whether the page list and the stack are drawers over the board or columns beside
     it. Only the drawer needs a scrim, and only a phone has drawers. */
  const phone = usePhone()
  const [pagesOpen, setPagesOpen] = useState(readPagesPreference)
  const [stackOpen, setStackOpen] = useState(readStackPreference)
  /** The text-size menu, the same `.menu` popup as the paper picker rather than a native `<select>`. */
  const [sizeMenuOpen, setSizeMenuOpen] = useState(false)
  const sizeMenuRoot = useRef<HTMLDivElement>(null)
  /** The font menu beside it, the same popup. */
  const [fontMenuOpen, setFontMenuOpen] = useState(false)
  const fontMenuRoot = useRef<HTMLDivElement>(null)
  /*
   * Whether this client has the document, not merely a socket.
   *
   * Only a writing surface cares, and it cares a great deal: it creates its column
   * when the document turns out to be empty, and "empty" before the first sync means
   * every reload of a lea would add another blank paragraph to it.
   */
  const [docReady, setDocReady] = useState(false)
  /*
   * Whether the server's copy has arrived, not just this browser's. On a first visit the
   * local copy is ready at once and empty, so anything that looks for a particular
   * object has to wait for this before concluding it is gone.
   */
  const [serverSynced, setServerSynced] = useState(false)
  /*
   * The two things the paint gate is made of. See `boardScreen`.
   *
   * `admitted` is the server having minted a ws token for this browser, which is the
   * same question the handshake asks and the only thing that opens a glade.
   * `unreachable` is an attempt having failed without answering it - no network, no
   * API - which is not permission to open anything but is the case the offline copy
   * exists for. Both are sticky for the life of the connection: a glade does not stop
   * being open because a socket blipped.
   */
  const [admitted, setAdmitted] = useState(false)
  const [unreachable, setUnreachable] = useState(false)
  /*
   * Read once, before anything is drawn, which is the whole point of it: the server's
   * answer is a round trip away and the question is being asked now.
   */
  const lockedBefore = useMemo(() => boardWasLocked(boardId), [boardId])
  /*
   * The gate. Everything below reads this and nothing re-derives it: the render
   * branches that stand in for the glade, and the effect that decides whether this
   * browser's offline copy may even be read into memory.
   */
  const screen = boardScreen(state, { admitted, unreachable, lockedBefore })

  const connection = useRef<BoardConnection | null>(null)

  const { user } = useAuth()
  /*
   * Who is signed in, for effects that must not run again because the same person was
   * fetched again. Every session check replaces the `user` object, and the connection
   * effect used to depend on it: each check tore the glade down and rebuilt it, losing
   * the zoom and reopening the socket.
   */
  const userId = user?.id ?? null
  const userRef = useRef(user)
  useEffect(() => {
    userRef.current = user
  }, [user])
  const toast = useToast()
  const prompt = usePrompt()
  const confirm = useConfirm()
  // For the wording in the page panel only: how long a torn-out page is kept. The
  // sweep that acts on it reads the same setting through useCanvas, and waits for the
  // server rather than falling back the way this does.
  const trashRetentionHours = useTrashRetentionHours()
  const [wanderers, setWanderers] = useState<Wanderer[]>([])
  const presence = useRef<PresenceHandle | null>(null)

  // One Y.Doc per board, for the lifetime of this view.
  const doc = useMemo(() => new Y.Doc(), [boardId])
  const session = useMemo(
    () => createDocSession(doc, role, locked, boardLocked, EDITOR_ORIGIN),
    [doc, role, locked, boardLocked],
  )

  // A stable object, so the engine is not rebuilt every render. The handle behind it
  // is swapped when the connection is, and the ref indirection absorbs that.
  const presenceBridge = useMemo(
    () => ({
      onPointer: (point: { x: number; y: number } | null) => presence.current?.setCursor(point),
      onSelection: (ids: readonly string[]) => presence.current?.setSelection(ids),
      onLaser: (
        mark: { points: readonly number[]; alpha: number; color: number; width: number } | null,
      ) => presence.current?.setLaser(mark),
    }),
    [],
  )

  /*
   * The last name the server accepted.
   *
   * Held in a ref rather than a second piece of state because nothing renders it: its
   * only jobs are to tell a blur whether anything actually changed, and to give Escape
   * something to put back.
   */
  const savedTitle = useRef('')

  // Whether the focus that just happened selected the placeholder name, so the mouseup
  // that follows a click-to-focus can be kept from collapsing that selection.
  const justSelected = useRef(false)

  const commitTitle = useCallback(async () => {
    const next = title.trim()
    if (next === savedTitle.current) return
    if (next === '') {
      // A board with no name is a row of blank cards in the list. Refuse quietly and
      // put the old one back rather than saving nothing.
      setTitle(savedTitle.current)
      return
    }

    try {
      const board = await api.renameBoard(boardId, next)
      savedTitle.current = board.title
      setTitle(board.title)
    } catch {
      setTitle(savedTitle.current)
      toast.error('Could not rename this board.')
    }
  }, [boardId, title, toast])

  /*
   * Which tool's flyout is open, or null.
   *
   * It used to be derived from the active tool, which meant it could never close: the
   * pen stays in your hand across strokes by design, so a menu tied to "the pen is
   * active" sat over the canvas for the rest of the session. A flyout is a question
   * being asked, and it should go away once it has been answered or once you have
   * moved on to the thing it was asking about.
   */
  const [railMenu, setRailMenu] = useState<RailMenu | null>(null)

  /*
   * Which shape the rail's shape button is holding.
   *
   * Remembered rather than derived from the active tool, because the shape tools hand
   * back to select the moment they have drawn something: derived, the button would
   * forget you had chosen the diamond every single time you used it. Seeded with the
   * first of the four; `armedShape` below is what corrects that on a kind that does
   * not offer it, so this never has to know which kinds exist.
   */
  const [shape, setShape] = useState<ToolId>(SHAPES[0].id)

  const spec = boardKind(kind)
  const noun = spec.label.toLowerCase()
  // The rail, cut to what this kind offers. `TOOLS` and `SHAPES` between them stay the
  // single ordered list of every tool; a kind never adds one, so a tool can never
  // appear here without a label, a shortcut and an icon.
  const tools = TOOLS.filter((tool) => spec.tools.includes(tool.id))
  const shapes = SHAPES.filter((entry) => spec.tools.includes(entry.id))
  const selectModes = SELECT_MODES.filter((entry) => spec.tools.includes(entry.id))
  // The select button's flyout is asked for rather than opened by the tool becoming
  // active, which is why it is not in `TOOLS_WITH_MENU`: every drawing tool hands back
  // to select, and a menu that opened each time would stand over everything just drawn.
  const selectMenu = selectModes.length > 1
  const hasMenu = (id: ToolId): boolean =>
    TOOLS_WITH_MENU.has(id) || (id === 'select' && selectMenu)
  // What the shape button draws and what it looks like. Falls back to the first shape
  // this kind offers if the remembered one is not among them.
  const armedShape = shapes.find((entry) => entry.id === shape) ?? shapes[0]

  /*
   * What the lock button says.
   *
   * An owner's button opens a menu rather than doing one thing, so theirs reports state
   * and the menu states the actions. Everybody else's is a single lock and says what
   * pressing it will do - except the last case, which is the one that matters: a
   * non-owner on a locked board sees a lock they cannot lift, and the sentence has to
   * say who can, otherwise the button reads as broken rather than as held.
   */
  const lockHint =
    role === 'owner'
      ? boardLocked
        ? locked
          ? `Locked for everyone, and in this tab`
          : `Locked for everyone`
        : locked
          ? `Locked in this tab`
          : `Lock this ${noun}`
      : boardLocked
        ? `The owner has locked this ${noun}`
        : locked
          ? `Unlock this ${noun} in this tab`
          : `Lock this ${noun} against edits, in this tab`

  const canvas = useCanvas(session, presenceBridge, {
    authorName: user?.display_name ?? '',
    // So a lea reopens on the page it was left on. See `readOpenPage`.
    boardId,
    surface: spec.surface,
    tools: spec.tools,
    column: spec.column,
    // A refusal is an event, so it toasts rather than parking a banner over the board.
    // The stack dedupes, which matters here more than anywhere else in the app: this
    // fires from a pointer handler and a two second drag on a read-only glade would
    // otherwise produce a hundred identical cards.
    onRefused: toast.error,
    // Paper the writing asked for rather than the reader did, so it says so in the same
    // words the button uses. Not an error and not a refusal: the line was typed and the
    // page is longer, which is a success with a side effect worth naming.
    onLinesAdded: (added) =>
      toast.success(`Added ${added} more line${added === 1 ? '' : 's'}.`),
  })

  /*
   * The beam's colour as CSS, for the swatch on the width buttons.
   *
   * Resolved from the chosen value rather than kept beside it, so the two can never
   * disagree; falls back to the first swatch for a colour remembered from a build that
   * offered a different set.
   */
  const laserCss =
    LASER_COLORS.find((swatch) => swatch.value === canvas.laser.color)?.css ?? LASER_COLORS[0].css

  // What the arrow button draws with, for the same reason the shape button knows its
  // shape: the choice is made in the flyout and shows nowhere else until an arrow
  // exists.
  const armedRouting =
    ROUTINGS.find((routing) => routing.id === canvas.arrowRouting) ?? ROUTINGS[0]

  /*
   * The flyout opens when its tool becomes the active one, however that happened.
   *
   * Keyed on the tool rather than on the click, so the keyboard shortcut and the rail
   * button behave the same: pressing P should put the nibs in front of you exactly as
   * pressing the button does. It does not re-run while the tool stays put, which is
   * what lets the dismissals below stick.
   */
  const activeTool = canvas.tool
  const openMenu = useRef<RailMenu | null>(null)
  useEffect(() => {
    const next = menuFor(activeTool)
    // Only when the flyout being asked for is a different one. Picking the ellipse out
    // of the shape menu is still the shape menu, and reopening it on top of the choice
    // that just closed it would make the menu impossible to answer.
    if (next === openMenu.current) return
    openMenu.current = next
    setRailMenu(next)
  }, [activeTool])

  // The rail's shape button follows the keyboard too: pressing D is choosing the
  // diamond, and a button still showing a rectangle after it would be lying.
  useEffect(() => {
    if (isShapeTool(activeTool)) setShape(activeTool)
  }, [activeTool])

  useEffect(() => {
    if (!moreOpen) return
    const onDown = (event: PointerEvent) => {
      if (!moreRoot.current?.contains(event.target as Node)) setMoreOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [moreOpen])

  useEffect(() => {
    if (!lockMenuOpen) return
    const onDown = (event: PointerEvent) => {
      if (!lockRoot.current?.contains(event.target as Node)) setLockMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLockMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [lockMenuOpen])

  /**
   * The per-tab lock: this tab, this session, nobody else told.
   *
   * A guard against your own hands. It is state and nothing else, so it takes effect
   * on the press with nothing to wait for.
   */
  const toggleTabLock = useCallback(() => setLocked((on) => !on), [])

  /**
   * The owner's lock: a fact about the board that everybody on it sees and obeys.
   *
   * Applied from the server's own answer rather than from the click. The PATCH returns
   * the row it just wrote, so `board.is_locked` is the committed truth and setting it
   * here cannot invent a state the server disagrees with - while a rejected request
   * leaves the flag exactly where it was.
   *
   * That answer used to be waited for on the reconnect instead: the server evicts every
   * socket on the board, each client re-mints, and the mint reports the lock. Everybody
   * else still learns it that way, and it is the only way they could. But it left the
   * person who pressed the button watching an unchanged bar for a whole eviction and
   * reconnect - and if the eviction did not reach them at all, until they reloaded.
   * The one client that already has the server's answer in its hand should use it.
   */
  const setBoardLockTo = useCallback(
    (next: boolean) => {
      setLockMenuOpen(false)
      void api
        .setBoardLock(boardId, next)
        .then((board) => setBoardLocked(board.is_locked))
        .catch((error: unknown) => {
          toast.error(
            error instanceof Error ? error.message : `Could not lock this ${noun}.`,
          )
        })
    },
    [boardId, noun, toast],
  )

  /*
   * Setting, changing and removing the board's password.
   *
   * Owner only, and the server says so too - these three are the client half of an
   * owner-only route, not the enforcement.
   *
   * Nothing here asks for the current password, including the change. That is the
   * escape hatch, and it is the reason a forgotten board password costs a click rather
   * than a board: the owner has already proved who they are with their session, and
   * making them produce a string they may have lost would turn the only way out of a
   * forgotten password into another thing it locks.
   *
   * All three end with the server evicting every socket on the board, this tab's
   * included - so the next thing the owner sees after setting one is the password
   * screen asking for what they just typed. That is not a bug to paper over: a password
   * that let the person who set it carry on without it would be a password with an
   * exemption baked in, and this is the one place that exemption would be invisible.
   */
  const editPassword = useCallback(async () => {
    setMoreOpen(false)
    const chosen = await prompt({
      title: hasPassword ? 'Change the password' : `Put a password on this ${noun}`,
      body: hasPassword
        ? `Everybody currently in this ${noun}, including you, is asked for the new one.`
        : `Everybody who opens this ${noun} is asked for it - anyone you have shared it
           with, anyone with the link, and you. Only you can change or remove it.`,
      label: 'Password',
      type: 'password',
      minLength: api.MIN_BOARD_PASSWORD,
      confirmLabel: hasPassword ? 'Change it' : 'Set it',
    })
    if (chosen === null) return
    try {
      const board = await api.setBoardPassword(boardId, chosen)
      setHasPassword(board.has_password)
      // Choosing one ends the temporary state, which the server does in the same call.
      setPasswordExpiresAt(board.password_expires_at)
      toast.success(hasPassword ? 'Password changed.' : 'Password set.')
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'That password could not be set.',
      )
    }
  }, [boardId, hasPassword, noun, prompt, toast])

  const removePassword = useCallback(async () => {
    setMoreOpen(false)
    const sure = await confirm({
      title: 'Remove the password?',
      body: `This ${noun} goes back to being decided by who you have shared it with -
             which, while it is public, is anyone holding the link.`,
      confirmLabel: 'Remove it',
      tone: 'danger',
    })
    if (!sure) return
    try {
      const board = await api.clearBoardPassword(boardId)
      setHasPassword(board.has_password)
      setPasswordExpiresAt(board.password_expires_at)
      toast.success('Password removed.')
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'That password could not be removed.',
      )
    }
  }, [boardId, confirm, noun, toast])

  /**
   * What the lock button does when there is nothing to choose.
   *
   * Everybody but the owner has exactly one lock, so their press is that lock. An owner
   * has two and gets the menu instead - see the bar.
   */
  const toggleLock = useCallback(() => {
    if (role !== 'owner') {
      toggleTabLock()
      return
    }
    setLockMenuOpen((open) => !open)
  }, [role, toggleTabLock])

  useEffect(() => {
    if (!sizeMenuOpen) return
    const onDown = (event: PointerEvent) => {
      if (!sizeMenuRoot.current?.contains(event.target as Node)) setSizeMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSizeMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [sizeMenuOpen])

  useEffect(() => {
    if (!fontMenuOpen) return
    const onDown = (event: PointerEvent) => {
      if (!fontMenuRoot.current?.contains(event.target as Node)) setFontMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFontMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [fontMenuOpen])

  /**
   * Put the flyout away.
   *
   * Called from the canvas, because starting to draw is the clearest possible signal
   * that you are done choosing what to draw with.
   */
  const dismissRailMenu = useCallback(() => setRailMenu(null), [])

  // Depends on the callback, not on `canvas`. `useCanvas` returns a fresh object every
  // render, so closing over the whole handle would give this a new identity each time,
  // and the connection effect below would tear down and rebuild the websocket on every
  // React render. `setWanderers` is a stable useCallback; the handle around it is not.
  const push = canvas.setWanderers
  const applyWanderers = useCallback(
    (next: Wanderer[]) => {
      // Both the header avatars and the canvas read the same list, so a name in the
      // header and a cursor on the board can never disagree.
      setWanderers(next)
      push(next)
    },
    [push],
  )

  useEffect(() => {
    let cancelled = false

    /*
     * Correct the address bar if the link disagreed with the board.
     *
     * The kind is in the path so a URL says what it opens, but the path cannot be the
     * authority on it: an old `#/glade/...` link, or one typed by hand, has to open the
     * right board anyway. `replaceState` rather than assigning to `location.hash`, so
     * this does not add a history entry the back button then has to be pressed twice to
     * get past - and it preserves the query string, which is where a share token lives.
     */
    const settle = (board: { title: string; kind: BoardKind; role: BoardRole; is_locked: boolean }) => {
      if (cancelled) return
      setTitle(board.title)
      savedTitle.current = board.title
      setKind(board.kind)
      setRole(board.role)
      setBoardLocked(board.is_locked)
      const path = boardPath(board.kind, boardId)
      if (location.hash !== path) {
        history.replaceState(null, '', `${location.pathname}${location.search}${path}`)
      }
    }

    /*
     * Two ways to learn about a board, tried in that order.
     *
     * The members-only route first, because a member should see their own role rather
     * than the link's - an owner who opens their own share link is still the owner. Its
     * 403 is not an error here: it is how a signed-in stranger and an anonymous visitor
     * both find out they should be asking the public route instead. Only when *that*
     * fails too is there nothing to show.
     */
    void api
      .getBoard(boardId)
      .then((board) => {
        settle(board)
        setShareMode(board.share_mode)
        setHasPassword(board.has_password)
        setPasswordExpiresAt(board.password_expires_at)
      })
      .catch(() => {
        const token = shareToken()
        if (token === null) {
          if (!cancelled) setTitle('(unavailable)')
          return
        }
        return api
          .getSharedBoard(token)
          .then((board) => {
            settle({ ...board, role: board.role })
            setLinkRole(board.link_role)
            setShareMode('public')
            setHasPassword(board.has_password)
          })
          .catch(() => {
            // The link was rotated, or the board is no longer public. Forget it, so
            // every later request stops presenting a credential the server keeps
            // refusing.
            clearShareToken()
            if (!cancelled) setTitle('(unavailable)')
          })
      })

    return () => {
      cancelled = true
    }
  }, [boardId])

  /*
   * Poll for people asking to be let in.
   *
   * A minute was the first answer here, on the reasoning that nobody watches this
   * number and the mail is the real notification. Both halves turned out to be wrong.
   * The mail is the half that gets filtered, which is the case the badge exists for;
   * and somebody who has just been asked for access on a call - which is when this
   * actually happens - is watching, and a minute of nothing reads as the feature being
   * broken rather than slow.
   *
   * So: often, but only while somebody can see the result. A hidden tab asks nothing at
   * all, and the check on the way back to visible is what makes the number right the
   * moment it can be read. That trade pays for the faster interval outright - a tab
   * left open all afternoon now costs no requests instead of one a minute.
   *
   * Owners only - for everyone else the endpoint answers 403, and asking would be a
   * request per reader for an answer they may not have.
   */
  useEffect(() => {
    if (role !== 'owner') {
      setWaiting(0)
      return
    }
    let cancelled = false

    const count = (): void => {
      if (document.hidden) return
      api
        .listAccessRequests(boardId)
        .then((requests) => {
          if (!cancelled) setWaiting(requests.length)
        })
        .catch(() => {
          // Says nothing. The badge is an extra, and a failed poll is not news.
        })
    }

    count()
    const timer = window.setInterval(count, WAITING_POLL_MS)
    // Both events, not one. `visibilitychange` covers a backgrounded tab coming
    // forward; `focus` covers the window itself being switched back to, which on a
    // desktop with the tab already frontmost is the only one of the two that fires.
    document.addEventListener('visibilitychange', count)
    window.addEventListener('focus', count)
    return () => {
      cancelled = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', count)
      window.removeEventListener('focus', count)
    }
  }, [boardId, role])

  /*
   * The offline copy, read into the document only once the glade may be shown.
   *
   * Offline persistence is why it exists: edits made with no connection survive a
   * reload and replay on the next one. But it is also the fastest route to the whole
   * document - it is in this browser already, and it hydrates in a frame or two,
   * where the handshake that decides whether this browser may have it takes a round
   * trip. Attaching it unconditionally, which is what this used to do, meant a locked
   * glade was fully drawn from cache a second before its password screen arrived.
   *
   * So it waits for the same answer the canvas waits for. On a glade nobody is locked
   * out of that costs nothing: the server's copy arrives on the socket either way,
   * and the local store catches up a moment later.
   */
  useEffect(() => {
    if (screen !== 'glade') return
    const idb = new IndexeddbPersistence(`meadow-${boardId}`, doc)
    void idb.whenSynced.then(() => setDocReady(true))
    return () => {
      // Closing it, not emptying it. Erasing is a different decision with its own
      // effect below, and this also runs on an ordinary unmount.
      void idb.destroy().catch(() => {})
    }
  }, [screen, boardId, doc])

  useEffect(() => {
    // Read, not depended on: a new name or picture is published by the effect after
    // this one, on the connection that is already open.
    const user = userRef.current
    const link = connectBoard({
      boardId,
      doc,
      linkToken: shareToken(),
      authenticated: user !== null,
      onState: (next, message) => {
        setState(next)
        setDetail(message ?? '')
        // Remembered for the next visit, which has to decide what to draw before it
        // can be told. See `lib/boardPass.ts`.
        if (next === 'password') rememberBoardLocked(boardId)
        // The question went unanswered rather than answered no. Sticky: it is what
        // lets an ordinary glade open from its offline copy.
        if (next === 'disconnected') setUnreachable(true)
        // A new socket is a new introduction. Without this the faces on both sides of
        // a reconnect sit out the fifteen-second keepalive before they come back - see
        // `PresenceHandle.resync`.
        if (next === 'connected') presence.current?.resync()
      },
      // The server answers role and lock together at every mint, so a lock taken while
      // this page was open arrives here, on the reconnect the eviction caused.
      onAccess: (access) => {
        // A token was minted for this browser, so the glade is this browser's to see.
        // This is the only line in the app that opens one.
        setAdmitted(true)
        // It opened without a password, so any memory of one is out of date - the
        // owner has taken it off, and a hint that outlived it would put a screen in
        // front of a glade with no password to type.
        forgetBoardLocked(boardId)
        setRole(access.role)
        setBoardLocked(access.locked)
      },
    })
    connection.current = link
    // Either source of truth will do: the local copy is the same document, and a lea
    // opened offline should still open into writing. The local half of this is in the
    // effect above, which only runs once the glade may be shown.
    const onSync = (isSynced: boolean) => {
      if (!isSynced) return
      setDocReady(true)
      setServerSynced(true)
    }
    link.provider.on('sync', onSync)

    /*
     * Presence is bound to the provider's awareness, not to the doc, so it comes and
     * goes with the connection.
     *
     * A visitor on a public link has no account and still gets a face. Leaving them out
     * would make a shared board feel empty to the people who own it while somebody was
     * plainly moving things around on it, and would leave the visitor's own cursor
     * unexplained to everyone else. The identity is made on this side and claims
     * nothing - see `features/auth/guest.ts`.
     */
    const guest = guestIdentity()
    const me =
      user === null
        ? { id: guest.id, name: guest.name, avatarUrl: null, role }
        : { id: user.id, name: user.display_name, avatarUrl: user.avatar_url, role }
    const handle = trackPresence(link.provider.awareness, me, applyWanderers)
    presence.current = handle

    return () => {
      link.provider.off('sync', onSync)
      setDocReady(false)
      setServerSynced(false)
      setAdmitted(false)
      setUnreachable(false)
      connection.current = null
      presence.current = null
      handle?.destroy()
      applyWanderers([])
      link.destroy()
      doc.destroy()
    }
  }, [boardId, doc, userId, applyWanderers])

  // A name or picture changed while the glade is open still has to reach the room.
  useEffect(() => {
    if (user === null) return
    presence.current?.setProfile({ name: user.display_name, avatarUrl: user.avatar_url })
  }, [user])

  /*
   * Losing access erases the local copy.
   *
   * `denied` is the mint refusing this client outright - the grant withdrawn, the
   * board deleted, the link rotated - which is a different thing from being offline
   * and has to be treated as one. Offline keeps its cache on purpose, because the work
   * is coming back. This one is not: leaving the store behind would mean a removed
   * collaborator reloads the page and reads the whole glade out of their own browser,
   * from a canvas the server has already stopped answering for.
   */
  useEffect(() => {
    if (state !== 'denied' && state !== 'password') return
    /*
     * By name, rather than through the store this page was using, because in the
     * ordinary case there is no such store: the refusal arrives before the glade may
     * be drawn, so the copy was never attached and never read. It is still sitting in
     * the browser, though, and it is exactly what must not survive. Where a store was
     * attached - access withdrawn from under somebody mid-session - the effect above
     * has already closed it, and a delete that arrives first simply waits for the
     * close. Either order ends with the copy gone.
     */
    try {
      indexedDB.deleteDatabase(`meadow-${boardId}`)
    } catch {
      // A browser with storage blocked has nothing there to delete.
    }
  }, [state, boardId])

  // The role and the owner's lock are the server's answers; the third is this tab's
  // own. All three have to hold, and the same expression drives the session, so the
  // toolbar can never offer something the mutation layer would refuse.
  const canWrite = roleCanWrite(role) && !locked && !boardLocked

  /*
   * The presence row, as one list.
   *
   * Deduplicated by name and colour: one person with two tabs open is two wanderers on
   * the canvas but one face here.
   */
  const guest = guestIdentity()
  // A link visitor is in this row too, under the name their own tab gave them. The
  // alternative was a board that shows one face while two cursors move on it.
  const me = user ?? { id: guest.id, display_name: guest.name, avatar_url: null }
  const faces: Face[] = [
    {
      key: 'you',
      name: me.display_name,
      avatarUrl: me.avatar_url ?? null,
      color: colorFor(me.id),
      role,
      canWrite: roleCanWrite(role),
      you: true,
    },
    ...dedupe(wanderers).map((wanderer) => ({
      key: `peer-${wanderer.clientId}`,
      name: wanderer.name,
      avatarUrl: wanderer.avatarUrl,
      color: wanderer.color,
      role: wanderer.role,
      canWrite: wanderer.canWrite,
      you: false,
    })),
  ]

  /*
   * Which face has its card open, by key.
   *
   * A click rather than a hover, because the row is small, the circles overlap, and a
   * card that appears as the pointer crosses the row on its way to the zoom control is
   * a card nobody asked for. One at a time: two open cards would overlap each other.
   */
  const [openFace, setOpenFace] = useState<string | null>(null)
  const facesRow = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (openFace === null) return

    // `pointerdown` rather than `click`, so the card is gone before whatever was
    // clicked underneath it happens. Clicks inside the row are left alone: that is the
    // same-face toggle and the switch to another face, both handled by the button.
    const onDown = (event: PointerEvent) => {
      if (facesRow.current?.contains(event.target as Node) === true) return
      setOpenFace(null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenFace(null)
    }

    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [openFace])

  /*
   * The reader's spellcheck switch, shared with the live editor.
   *
   * `useSyncExternalStore` over the same store the editor subscribes to, rather than
   * React state with the store written alongside it. The editor is not a React
   * component and it is the other reader of this, so a second copy here is a second
   * thing that can disagree - and it would, the moment another tab changed it.
   */
  const spellcheck = useSyncExternalStore(subscribeSpellcheck, spellcheckEnabled)
  /*
   * The script the phonetic keyboard is writing in, or null.
   *
   * Named here for the same reason `spellcheckLanguage` in the editor names it: when
   * the writer has said which language they are in, say so, and when they have not,
   * say nothing and let the browser check against every dictionary it has.
   */
  const writingLanguage = useSyncExternalStore(subscribeInputLanguage, inputLanguageId)

  /*
   * The stock this page is on: the reader's own default, and nothing else.
   *
   * It is this browser's setting rather than the document's, so it is read here and
   * re-read whenever anything moves it - the profile, this lea's own menu, or another
   * tab - the same shape the theme uses.
   *
   * The document's own `pagePaper` is deliberately not consulted. Leas written before
   * the two controls were merged may still carry a stock in `meta`, and reading it here
   * is what made the menu and the profile disagree: the profile moved the preference
   * while the page kept rendering the document's older opinion, which no reader could
   * see or clear. Nothing reads it now, and a writer picking a paper drains it.
   */
  const [paperPreference, setPaperPreference] = useState<Paper>(readPaperPreference)
  useEffect(() => {
    const onPaper = () => setPaperPreference(readPaperPreference())
    window.addEventListener(PAPER_EVENT, onPaper)
    return () => window.removeEventListener(PAPER_EVENT, onPaper)
  }, [])
  const paper = paperPreference

  // One choice, written to the preference every surface reads, and the document's old
  // opinion dropped so it cannot outvote it. The clear is a no-op for a viewer, whose
  // own paper still changes.
  const setPaper = useCallback(
    (next: Paper) => {
      writePaperPreference(next)
      canvas.setPaper('')
    },
    [canvas.setPaper],
  )

  // The stock carries the ink, and WebGL cannot read the cascade. Same call the theme
  // toggle makes, after React has put the attribute on the host.
  useEffect(() => {
    canvas.syncTheme()
  }, [paper, canvas.syncTheme])

  // The role arrives on the handshake, after presence is bound, so it is republished
  // rather than captured. The lock is deliberately not part of it: it is a guard on
  // your own hands, per-tab and never sent to anyone, so a locked tab still shows the
  // editor badge its permissions actually grant.
  useEffect(() => {
    presence.current?.setRole(role)
  }, [role])

  /*
   * Ctrl+G switches the keyboard, from anywhere on the board.
   *
   * The same chord Google's input tools use, because somebody who types Bengali on the
   * web already presses it without thinking. It takes the browser's find-again binding,
   * which is the lesser loss on a canvas that has no find. Captured on the window rather
   * than on the editor: the switch is worth making before you start typing, not only
   * once a caret is already in a line.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      if (event.altKey || event.shiftKey || event.key.toLowerCase() !== 'g') return
      event.preventDefault()
      const on = inputLanguage(toggleInputLanguage())
      toast.info(
        on === null
          ? 'Phonetic typing off.'
          : `Phonetic ${on.label} on. Type ${on.sample[0]}, choose ${on.sample[1]}.`,
      )
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toast])

  /*
   * Ctrl+L opens and closes the stack.
   *
   * On the window rather than on the canvas, deliberately: the panel is chrome around
   * the surface and not a canvas tool, and binding it inside the engine would mean it
   * stopped working the moment focus was in the stack's own search box - which is
   * exactly where somebody is when they want to put the panel away again.
   *
   * Left alone while a caret is in a text object, because on a canvas the editor is a
   * real editor and Ctrl+L belongs to it there. Also left alone on a lea, which has no
   * stack to show.
   */
  const stackable = spec.column === null
  useEffect(() => {
    if (!stackable) return
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      if (event.altKey || event.shiftKey || event.key.toLowerCase() !== 'l') return
      if (canvas.editingId !== null) return
      event.preventDefault()
      setStackOpen((open) => {
        writeStackPreference(!open)
        return !open
      })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canvas.editingId, stackable])

  /*
   * A new lea opens with the caret on its first line.
   *
   * Only when the page is genuinely empty. Once there is writing on it, forcing a
   * caret somewhere would be the app choosing where you carry on, and on a page where
   * every rule is its own slot that choice is always wrong: you click the line you
   * mean. An empty page has only one line you could mean.
   *
   * Never for a reader. Someone with viewer access opens a lea and reads it; a caret
   * in a page they cannot change is an editor that refuses every keystroke.
   */
  const openIntoWriting = canvas.beginWritingRow
  const empty = canvas.objectCount === 0
  // Read inside the capture timer, which must not restart every time an object is
  // added or removed.
  const emptyRef = useRef(empty)
  emptyRef.current = empty
  const docReadyRef = useRef(docReady)
  docReadyRef.current = docReady
  /*
   * Once per board, not once per empty document.
   *
   * `empty` is derived from the object count, and the writing row is created when the
   * caret goes into it and thrown away again when it is left with nothing on it. So
   * without this latch the effect is a loop: opening the row makes the board non-empty,
   * clicking the title bar blurs the editor, the empty row is discarded, the board is
   * empty again and the caret is pulled straight back onto the page. That is the blink,
   * and it is why it only happened on a lea you had not typed into yet.
   */
  const openedInto = useRef('')

  /*
   * A glade file chosen on the board list, written into the board made for it.
   *
   * Declared before the writing row below and latching the same ref, because a lea
   * imported from a file is empty for exactly one render: without the latch the row
   * would open onto the first line of the imported page as though nobody had written on
   * it. Waits for the document, as that effect does, and for the role to say this client
   * may write, which on a board just created arrives with the connection.
   */
  useEffect(() => {
    if (!docReady || !session.canWrite || !hasPendingImport(boardId)) return
    const entry = takeImport(boardId)
    if (entry === null) return
    openedInto.current = boardId

    try {
      const { objects } = importGlade(session, entry.file)
      const skipped = describeReport(entry.report)
      if (skipped === null) {
        toast.success(`Imported ${objects} object${objects === 1 ? '' : 's'}.`)
      } else {
        toast.info(skipped)
      }
    } catch (error) {
      toast.error(error instanceof ImportTargetError ? error.message : `Could not import into this ${noun}.`)
    }
  }, [boardId, docReady, session, toast, noun])

  /*
   * Arriving from a search result: open on the object the words were found in.
   *
   * Two steps, because a lea has to turn to the right page before the object is on the
   * paper at all. The first finds the page and turns to it; the second waits for that
   * page to be the open one, then reveals and selects the object. On a glade there is
   * no page and the second step runs straight away.
   *
   * Two frames before revealing, because the engine learns about the document through
   * its own observer and a page turn moves its fence: asking for the object's bounds any
   * sooner can find nothing to frame.
   */
  const focusTarget = useRef<{ id: string; page: number | null } | null>(null)
  const [focusVersion, setFocusVersion] = useState(0)
  const { pages, pageIndex, turnToPage } = canvas
  // Fresh closures every render, so held in a ref rather than listed as dependencies:
  // listed, they would restart the reveal's frames on every render until one got through.
  const focusActions = useRef({ reveal: canvas.reveal, select: canvas.select })
  focusActions.current = { reveal: canvas.reveal, select: canvas.select }
  useEffect(() => {
    if (!docReady || !hasPendingFocus(boardId)) return
    // A first visit is ready from an empty local copy; the object comes with the server's.
    const wanted = peekFocus(boardId)
    if (wanted !== null && !wanted.startsWith('page:') && !session.objects.has(wanted) && !serverSynced) return
    const target = takeFocus(boardId)
    if (target === null) return

    if (target.startsWith('page:')) {
      const pageId = target.slice('page:'.length)
      const index = pages.findIndex((page) => page.id === pageId)
      turnToPage(index >= 0 ? index : 0)
      return
    }

    const object = session.objects.get(target)
    if (object === undefined) {
      toast.info(`That is no longer on this ${noun}.`)
      return
    }
    let page: number | null = null
    if (spec.column !== null) {
      const slot = pageSlotAt(Number(object.get('x') ?? 0))
      const index = pages.findIndex((entry) => entry.slot === slot)
      if (index >= 0) {
        page = index
        turnToPage(index)
      }
    }
    focusTarget.current = { id: target, page }
    setFocusVersion((version) => version + 1)
  }, [boardId, docReady, serverSynced, session, pages, turnToPage, spec.column, toast, noun])

  useEffect(() => {
    const target = focusTarget.current
    if (target === null || !docReady) return
    if (target.page !== null && target.page !== pageIndex) return
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        focusTarget.current = null
        focusActions.current.reveal([target.id])
        focusActions.current.select([target.id])
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [focusVersion, pageIndex, docReady])

  /*
   * Waits for the engine, which refuses a caret until it has started and usually starts
   * after the document is here. And for the server's copy rather than this browser's: on
   * a first visit the local one is empty whatever is written on the page, and a row
   * opened then would land on top of writing still on its way. Offline there is only the
   * local copy, so that is the one to go by.
   */
  const canvasReady = canvas.ready
  const contentKnown = docReady && (serverSynced || unreachable)
  useEffect(() => {
    if (spec.column === null || !canvasReady || !contentKnown || !canWrite) return
    if (openedInto.current === boardId) return
    // Written on already, or a line clicked before this got here. Either way the caret
    // is the reader's to place from now on.
    if (!empty) {
      openedInto.current = boardId
      return
    }

    // The engine learns about the document through its own observer, which may not
    // have run yet. Latched only once the caret is in, so a frame that was cancelled or
    // refused leaves the next run to try again.
    const frame = requestAnimationFrame(() => {
      if (openIntoWriting(0)) openedInto.current = boardId
    })
    return () => cancelAnimationFrame(frame)
  }, [boardId, spec.column, canvasReady, contentKnown, canWrite, empty, openIntoWriting])

  /*
   * Ctrl+S, which has to be answered even though there is nothing to save.
   *
   * Left alone the browser offers to write the page to disk as HTML, which on a canvas
   * whose document lives on a server is not a save in any sense: the file it produces
   * has none of the work in it. That alone is reason enough to take the key.
   *
   * What it does instead is tell the truth. Meadow writes every edit to the socket as
   * it is made, so the question the key really asks - "is my work safe?" - already has
   * an answer, and `flush` in sync/provider.ts is the one place that can give it. The
   * three answers are all real outcomes, and the offline one is the reason this is
   * worth a keypress at all: it both says the work is held in this browser and stops
   * waiting out the reconnect backoff.
   *
   * On the window in the capture phase, so it answers while somebody is mid-sentence
   * in a row or in the subject field. The key means the same thing wherever it is
   * pressed, and the text being typed is already in the document.
   */
  const saving = useRef(false)
  useEffect(() => {
    const onSaveKey = (event: KeyboardEvent): void => {
      if (event.key !== 's' && event.key !== 'S') return
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      // Before the guard below: the dialog is refused even while a flush is running, or
      // holding the key would open one the second time round.
      event.preventDefault()
      if (saving.current) return

      const link = connection.current
      if (link === null) {
        toast.info('Still opening. Nothing is lost.')
        return
      }

      saving.current = true
      void link
        .flush()
        .then((result) => {
          if (result === 'saved') toast.success('Saved.')
          else if (result === 'offline') {
            toast.info('Offline. Your work is kept in this browser and goes up when you are back.')
          } else toast.info('Still saving. Nothing is lost, the connection is just slow.')
        })
        .finally(() => {
          saving.current = false
        })
    }

    window.addEventListener('keydown', onSaveKey, { capture: true })
    return () => window.removeEventListener('keydown', onSaveKey, { capture: true })
  }, [toast])

  /*
   * Capture a preview for the board list.
   *
   * Not on every edit: rendering the whole board uncilled and encoding a webp is far
   * too expensive to do per keystroke, and the list only needs to be roughly current.
   *
   * Not on unmount either, which is the version that looks obvious and does not work.
   * `useCanvas` registers its effect first, so its cleanup destroys the engine before
   * this one runs and the capture would always find it gone. So: once after the board
   * has settled, on a slow timer, and whenever the tab is hidden, all of which happen
   * while the engine is alive.
   */
  useEffect(() => {
    // A link visitor is skipped even when they may write. The preview exists for the
    // board list, they have no board list, and every attempt would be an unauthenticated
    // PUT that 401s and drags a refresh attempt along behind it - twice a minute, for a
    // picture nobody would ever be shown.
    if (!canWrite || userId === null) return

    let disposed = false

    const capture = async (): Promise<void> => {
      const engine = canvas.engine
      if (engine === null || disposed) return
      try {
        // An emptied board has nothing to render, and leaving the last capture in
        // place would keep the list advertising objects the board no longer has. Only
        // once the document has actually synced: "empty" before that is just unloaded.
        if (emptyRef.current && docReadyRef.current) {
          await api.deleteThumbnail(boardId)
          return
        }
        const image = await engine.captureThumbnail()
        if (image !== null && !disposed) await api.putThumbnail(boardId, image)
      } catch {
        // Cosmetic. A board that will not render a preview must not become a board
        // that will not open.
      }
    }

    const settle = window.setTimeout(() => void capture(), 4_000)
    const timer = window.setInterval(() => void capture(), 120_000)
    const onHidden = (): void => {
      if (document.visibilityState === 'hidden') void capture()
    }
    document.addEventListener('visibilitychange', onHidden)

    return () => {
      disposed = true
      window.clearTimeout(settle)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [boardId, canWrite, canvas.engine, userId])

  /*
   * Clearing the board clears its preview, straight away.
   *
   * The capture timer below would get there eventually, but "eventually" is up to two
   * minutes, and going back to the list right after deleting everything is exactly
   * when a stale picture is most obviously wrong.
   */
  useEffect(() => {
    if (!canWrite || userId === null || !docReady || !empty) return
    void api.deleteThumbnail(boardId).catch(() => {
      // Cosmetic, like the capture itself.
    })
  }, [boardId, canWrite, docReady, empty, userId])

  /*
   * Refused, so nothing of the glade is drawn.
   *
   * After every hook, because this is a render branch and not a mount condition - the
   * connection has to keep running to notice access coming back, and hooks cannot be
   * skipped on the way to a screen. What it replaces is the old behaviour, which was a
   * status pill reading "No access" over a canvas still showing the document.
   */
  if (screen === 'denied') {
    return <AccessGate boardId={boardId} noun={noun} reason={detail} onBack={onBack} />
  }

  /*
   * The password, before anything else is drawn.
   *
   * Beside `denied` rather than folded into it because they are two different dead ends
   * with two different ways out - see `ConnectionState` in `sync/provider.ts`.
   *
   * There is genuinely nothing behind this screen. The glade is never drawn before the
   * handshake answers, so nothing was painted; the offline copy is not read into the
   * document until the same answer arrives, so nothing was loaded; and the effect above
   * erases that copy, so nothing is left for a reload to find. A password on a board
   * whose contents were still sitting in IndexedDB would be a lock with the window
   * left open, and one that drew the document first and asked afterwards - which is
   * what this did until 1.26.2 - is a lock with the door already open.
   */
  if (screen === 'password') {
    return (
      <PasswordGate
        boardId={boardId}
        noun={noun}
        linkToken={shareToken()}
        // Known before this screen is drawn: the board fetch above answers with the
        // role from behind the password, and defaults to `viewer` until it lands - so
        // the owner's control appears when it is certain and never on a guess.
        isOwner={role === 'owner'}
        // Reloading rather than reconnecting in place, for the reason `AccessGate`
        // gives: getting in changes the answer to every question this view already
        // asked, and one path back through mount is simpler than a second, rarer one
        // that has to put the document, the local store and the presence handle back.
        onUnlocked={() => location.reload()}
        onBack={onBack}
      />
    )
  }

  /*
   * Nothing has said this browser may see the glade, so nothing of it is on screen.
   *
   * The default branch, which it was not before: the glade used to be what rendered
   * while the handshake was still out, and the gates arrived on top of it. Usually
   * this is the app's own loading screen for the length of one round trip. `blocked`
   * is the one case with no end in sight - a glade known to ask for a password, with
   * no way to reach the server that checks it - and it says so instead of spinning.
   */
  if (screen !== 'glade') {
    return (
      <BoardOpening
        noun={noun}
        blocked={screen === 'blocked'}
        onBack={onBack}
        backLabel={user === null ? 'Go to Meadow' : `Back to your ${noun}s`}
      />
    )
  }

  return (
    <main className={`board board-${spec.id}`}>
      <header className="board-bar">
        {/* A link visitor has no glades to go back to, so the button offers them the
            app itself. Same destination either way; the sentence is the only thing that
            would be wrong - including the noun, since backing out of a lea lands on
            Leas. */}
        <button
          type="button"
          className="icon ghost"
          onClick={onBack}
          title={user === null ? 'Go to Meadow' : `Back to your ${noun}s`}
          aria-label={user === null ? 'Go to Meadow' : `Back to your ${noun}s`}
        >
          <IconBack />
        </button>
        {/*
          The name, edited in place.
          There is nowhere else to name a board any more: creating one no longer asks,
          because a form you fill in before you are allowed to start is a toll on the
          thing you actually came to do. This is where you are looking when you decide
          what it is. Editors and above only; a viewer sees the same text and cannot
          type into it.
        */}
        <input
          className="board-name"
          value={title}
          readOnly={!roleCanWrite(role)}
          aria-label="Name"
          size={Math.max(6, title.length)}
          onChange={(event) => setTitle(event.target.value)}
          onFocus={(event) => {
            // An untitled board is named by typing, not by deleting the placeholder
            // word first. Anything the user chose themselves is left alone.
            if (event.target.value.startsWith('Untitled ') || event.target.value === 'Untitled') {
              event.target.select()
              justSelected.current = true
            }
          }}
          onMouseUp={(event) => {
            /*
             * A click that lands on an unfocused input fires focus on mousedown and
             * then collapses the selection on mouseup, so the select() above only
             * survived while the default name was one short word you were unlikely to
             * click twice. The generated names are a whole phrase now, and the caret
             * landed wherever the pointer was: swallowing this one mouseup keeps the
             * select-all. A second click, once the flag is down, places the caret.
             */
            if (justSelected.current) {
              justSelected.current = false
              event.preventDefault()
            }
          }}
          onBlur={() => {
            justSelected.current = false
            void commitTitle()
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') {
              setTitle(savedTitle.current)
              event.currentTarget.blur()
            }
          }}
        />
        <span className={`role role-${role}`}>{role}</span>
        {user === null && linkRole === 'editor' && !boardLocked && onSignIn !== undefined && (
          <button
            type="button"
            className="primary sign-in-to-edit"
            onClick={() => {
              holdForSignIn()
              onSignIn()
            }}
          >
            Sign in to edit
          </button>
        )}

        <div className="spacer" />

        {/* Presence. A face each, the badge saying who may write, a crown on whoever
            owns the glade, and the name behind it one click away. */}
        <div className="wanderers" aria-label="People here" ref={facesRow}>
          {faces.map((face) => (
            <span className="face" key={face.key}>
              <Avatar
                className={face.you ? 'avatar avatar-self' : 'avatar'}
                name={face.name}
                url={face.avatarUrl}
                style={{ background: `#${face.color.toString(16).padStart(6, '0')}` }}
                title={face.name}
                onClick={() => setOpenFace((open) => (open === face.key ? null : face.key))}
              >
                {/* Tilted, and sitting on the rim rather than beside the circle: a
                    crown worn at an angle reads as one at a glance, and a level one at
                    this size reads as a smudge. */}
                {face.role === 'owner' && (
                  <span className="crown" aria-hidden="true">
                    <IconCrown size={11} />
                  </span>
                )}
                {/* Which of the people in a room can actually change it is the one
                    thing about presence that changes how you behave, and a list of
                    identical circles does not say it. */}
                <span
                  className={`badge ${face.canWrite ? 'editor' : 'viewer'}`}
                  aria-hidden="true"
                >
                  {face.canWrite ? <IconPencil size={10} /> : <IconEye size={10} />}
                </span>
              </Avatar>

              {openFace === face.key && (
                <span className="face-card" role="status">
                  <span className="who">
                    {face.name}
                    {face.you && <span className="you"> (you)</span>}
                  </span>
                  <span className={`role role-${face.role ?? (face.canWrite ? 'editor' : 'viewer')}`}>
                    {roleLabel(face)}
                  </span>
                </span>
              )}
            </span>
          ))}
        </div>

        <span className="divider" />

        {/* A fenced page zooms too, within a narrow band, so the readout and its steps
            belong on both. Fit does not: see `ZoomControl`. */}
        <ZoomControl
          zoom={canvas.zoom}
          step={canvas.stepZoom}
          setPercent={canvas.setZoomPercent}
          onFit={spec.column === null ? canvas.zoomToFit : null}
        />

        {/*
          The keyboard, not the document.

          Offered on every kind rather than only on a diary: a glade's stickies and text
          objects take the same editor, and somebody who writes in another script does
          not stop at the edge of the paper. It is the person's own setting - see
          `text/imeStore.ts` - so it follows them from board to board and nobody else on
          this lea sees it change.

          One of the four that stayed out of the menu, because it is switched
          mid-sentence: a control you reach for while already typing cannot cost a click
          to find.
        */}
        <InputLanguage />

        {/*
          The lock. Also out of the menu, for the opposite reason to the language
          picker: it is not used often, but when it is used it is used *now* - you are
          about to present, or somebody is about to nudge a shape you spent an hour on
          - and a safety control behind a menu is a safety control nobody reaches in
          time.

          Two locks, and they are not two strengths of one thing. The tab lock guards
          your own hands and is told to nobody; the board lock stops everybody on the
          board, including the owner who pressed it. Everybody but the owner holds only
          the first, so their button *is* that lock and stays one press. An owner holds
          both, and a button that silently picked the heavier one for them was the wrong
          answer: locking the board in front of four other people is not the same act as
          stopping your own cursor, and the control has to let them say which. So an
          owner gets the two named, and nothing happens until one is chosen.

          Both are offered to whoever could otherwise write, and to nobody else:
          offering a lock to a viewer is offering to turn off something they never had.
        */}
        {(roleCanWrite(role) || boardLocked) && (
          <div className="dropdown board-lock" ref={lockRoot}>
            <button
              type="button"
              className={locked || boardLocked ? 'icon ghost active' : 'icon ghost'}
              // A menu button reports whether the menu is open; a lock button reports
              // whether it is locked. Two different questions, so only the one that
              // applies to this button is answered.
              {...(role === 'owner'
                ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': lockMenuOpen }
                : { 'aria-pressed': locked || boardLocked })}
              disabled={boardLocked && role !== 'owner'}
              onClick={toggleLock}
              title={lockHint}
              aria-label={lockHint}
            >
              {locked || boardLocked ? <IconLock /> : <IconUnlock />}
            </button>

            {role === 'owner' && lockMenuOpen && (
              <div className="menu menu-compact" role="menu" aria-label="Lock">
                {/* This tab first. It is the smaller of the two and the one you can
                    take back on your own, so it is the safer thing to land on. */}
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={locked}
                  className={locked ? 'menu-item checked' : 'menu-item'}
                  onClick={() => {
                    setLockMenuOpen(false)
                    toggleTabLock()
                  }}
                >
                  <span className="menu-label">
                    {locked ? 'Unlock for me' : 'Lock for me'}
                  </span>
                  {locked && <IconCheck size={15} />}
                </button>

                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={boardLocked}
                  className={boardLocked ? 'menu-item checked' : 'menu-item'}
                  onClick={() => setBoardLockTo(!boardLocked)}
                >
                  <span className="menu-label">
                    {boardLocked ? 'Unlock for everyone' : 'Lock for everyone'}
                  </span>
                  {boardLocked && <IconCheck size={15} />}
                </button>

                {/* Said once, under both, because the difference between them is the
                    only thing anybody needs to know here and neither label can carry
                    it alone. */}
                <p className="menu-note">
                  Locking for everyone stops all edits on this {noun} until you unlock
                  it.
                </p>
              </div>
            )}
          </div>
        )}

        {/*
          Everything else, behind one button.

          What is in here is not a leftovers drawer: it is every control that is a
          *setting*. You choose your grid, or your stationery, or whether the page list
          is open, once - and then you are working, and a bar still advertising those
          choices is nine things to read past every time you look for the zoom. Sharing
          lives here too. It is the most consequential thing on this bar and among the
          rarest, and those two facts point the same way: a decision about who else can
          be here should cost a deliberate click rather than sitting one stray press
          away from the canvas.
        */}
        <div className="dropdown board-more" ref={moreRoot}>
          <button
            type="button"
            className={moreOpen ? 'icon ghost active' : 'icon ghost'}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((open) => !open)}
            title={waiting > 0 ? `More (${waiting} waiting to join)` : 'More'}
            aria-label={waiting > 0 ? `More, ${waiting} waiting to join` : 'More'}
          >
            <IconMore />
            {/* A dot rather than a number: the count is in the menu, and what this has
                to carry from across the bar is only that there is something to look
                at. */}
            {waiting > 0 && <span className="dot-badge" aria-hidden="true" />}
          </button>

          {moreOpen && (
            <div className="menu" role="menu" aria-label="More">
              {/* Owner only, because every control behind it decides who else may be
                  here. An editor is not entitled to widen their own grant. */}
              {role === 'owner' && (
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    setMoreOpen(false)
                    setShareOpen(true)
                  }}
                >
                  <IconShare size={16} />
                  <span>Share…</span>
                  {waiting > 0 && (
                    <span className="menu-badge waiting" title="Waiting for your answer">
                      {waiting} asking
                    </span>
                  )}
                  {shareMode === 'public' && (
                    <span className="menu-badge" title="Anyone with the link can open this">
                      <IconGlobe size={12} />
                      Public
                    </span>
                  )}
                </button>
              )}

              {/* Not owner-only, unlike everything above it. What a machine changed is
                  not a permissions question: an editor who shares a glade with an
                  assistant has the same reason to know what it did. */}
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMoreOpen(false)
                  setActivityOpen(true)
                }}
              >
                <IconClock size={16} />
                <span>Assistant activity…</span>
              </button>

              {/*
                The password, under Share and owned by the same person, because it is
                the other half of the same question. Sharing decides who is told about
                this {noun}; the password decides whether being told is enough.

                Two items rather than one toggle once there is a password, because
                changing one and taking it off are not two strengths of the same action:
                one keeps the door shut and rekeys it, the other opens it to everybody
                the sharing settings already let in.
              */}
              {role === 'owner' && (
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => void editPassword()}
                >
                  <IconKey size={16} />
                  <span>
                    {/* The temporary password's label is an instruction, not a
                        description. It is the one state where doing nothing has a
                        consequence: the board shuts when the two hours are up. */}
                    {!hasPassword
                      ? 'Set a password…'
                      : passwordExpiresAt !== null
                        ? 'Set a proper password…'
                        : 'Change the password…'}
                  </span>
                  {hasPassword &&
                    (passwordExpiresAt !== null ? (
                      <span
                        className="menu-badge"
                        title={`This is a temporary password. It stops working at ${new Date(
                          passwordExpiresAt,
                        ).toLocaleTimeString([], {
                          hour: 'numeric',
                          minute: '2-digit',
                        })}, and this ${noun} stays closed when it does.`}
                      >
                        Temporary
                      </span>
                    ) : (
                      <span className="menu-badge" title="Everybody is asked for it">
                        On
                      </span>
                    ))}
                </button>
              )}

              {role === 'owner' && hasPassword && (
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => void removePassword()}
                >
                  <IconUnlock size={16} />
                  <span>Remove the password</span>
                </button>
              )}

              {/* Anybody who can see the board, because a file holds nothing the
                  canvas is not already showing them. A link visitor included: they
                  could copy every object off the page by hand. */}
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMoreOpen(false)
                  downloadGlade(session, { title: title.trim() || savedTitle.current, kind })
                }}
              >
                <IconDownload size={16} />
                <span>Export as a file…</span>
              </button>

              {/* A glade only. A lea's writing sits on ruled paper the export does not
                  draw, and a page of handwriting without its rules is not the page. */}
              {spec.column === null && (
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  disabled={canvas.engine === null}
                  onClick={() => {
                    setMoreOpen(false)
                    setExportOpen(true)
                  }}
                >
                  <IconImage size={16} />
                  <span>Export as an image…</span>
                </button>
              )}

              {/* Both of these belong to a diary and to nothing else: a glade has no
                  pages to list and no stationery to choose. */}
              {spec.column !== null && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={pagesOpen}
                  className={pagesOpen ? 'menu-item checked' : 'menu-item'}
                  onClick={() =>
                    setPagesOpen((open) => {
                      writePagesPreference(!open)
                      return !open
                    })
                  }
                >
                  <IconPanel size={16} />
                  <span>{pagesOpen ? 'Hide the pages' : 'Show the pages'}</span>
                </button>
              )}

              {spec.column !== null && (
                <LeaPaper value={paperPreference} onChange={setPaper} />
              )}

              {/*
                Only on a writing page, which is the only surface that asks the browser
                to check anything - see `spellcheckSurface` in the engine. Offering the
                switch on a glade would be a control that does nothing.

                A checkbox rather than a pair of radios: there is one thing it can be,
                on or off, and the row says which by being checked. The label names the
                mark rather than the feature, because "spelling" is a word for a
                setting and "the red underlines" is what the reader is actually looking
                at when they come here to turn it off.
              */}
              {spec.column !== null && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={spellcheck}
                  className={spellcheck ? 'menu-item checked' : 'menu-item'}
                  onClick={() => setSpellcheckEnabled(!spellcheck)}
                >
                  <IconSpellcheck size={16} />
                  <span>{spellcheck ? 'Hide the red underlines' : 'Check my spelling'}</span>
                </button>
              )}

              {/*
                A glade picks its paper out of three; a lea only says whether its rules
                show.

                The difference is not a shortcut. A diary's ruling is the leading its
                writing sits on, so there is no dot lattice to offer there - a writing
                line with its middle rubbed out is not a writing line - and a picker of
                one real choice is worse than the toggle it replaced.
              */}
              {/*
                The stack list, on a glade and nowhere else.

                A lea has an order too - it is the same document - but nothing on a
                ruled page is in front of anything, so a panel about depth there would
                be a panel about a problem the surface cannot have. It would also want
                the side of the body the pages already stand on.
              */}
              {spec.column === null && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={stackOpen}
                  className={stackOpen ? 'menu-item checked' : 'menu-item'}
                  onClick={() =>
                    setStackOpen((open) => {
                      writeStackPreference(!open)
                      return !open
                    })
                  }
                >
                  <IconStack size={16} />
                  <span>{stackOpen ? 'Hide the stack' : 'Show the stack'}</span>
                  <span className="menu-hint">Ctrl+L</span>
                </button>
              )}

              {spec.column === null ? (
                <BoardGrid
                  value={canvas.gridVisible ? canvas.gridPattern : 'none'}
                  onChange={(choice) => {
                    if (choice === 'none') {
                      if (canvas.gridVisible) canvas.toggleGrid()
                      return
                    }
                    canvas.setGridPattern(choice)
                    if (!canvas.gridVisible) canvas.toggleGrid()
                  }}
                />
              ) : (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={canvas.gridVisible}
                  className={canvas.gridVisible ? 'menu-item checked' : 'menu-item'}
                  onClick={canvas.toggleGrid}
                >
                  <IconGridLines size={16} />
                  <span>{canvas.gridVisible ? 'Hide the rules' : 'Show the rules'}</span>
                </button>
              )}

              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={canvas.keepTool}
                className={canvas.keepTool ? 'menu-item checked' : 'menu-item'}
                onClick={canvas.toggleKeepTool}
              >
                <IconLock size={16} />
                <span>Keep tool after drawing</span>
                {canvas.keepTool && <IconCheck size={15} />}
              </button>
            </div>
          )}
        </div>
      </header>

      {/* `with-pages` only while the list is actually standing beside the canvas: it is
          what everything centred on the paper subtracts to stay centred on it. */}
      <div
        className={[
          'board-body',
          spec.column !== null && pagesOpen ? 'with-pages' : '',
          spec.column === null && stackOpen ? 'with-stack' : '',
        ]
          .filter((name) => name !== '')
          .join(' ')}
      >
        {/* The rail floats over the canvas rather than taking a column out of it.
            ARCHITECTURE 1: the drawing surface is the product. */}
        <nav className="toolbar" aria-label="Tools" data-canvas-chrome>
          {tools.map((tool) => {
            const lassoing = tool.id === 'select' && canvas.tool === 'lasso'
            const active = canvas.tool === tool.id || lassoing
            /*
             * The arrow wears the shape it will draw, on the same terms as the shape
             * button below.
             *
             * A routing is chosen before the arrow exists and never applied to one
             * already drawn, so between choosing it and using it the rail is the only
             * place it is written down - and a button showing a plain diagonal while
             * the elbow is armed is the rail declining to say what it is about to do.
             * It reverts when the tool does: the arrow hands back to select once it
             * has drawn something, and nothing is armed then.
             */
            const armed = tool.id === 'arrow' && active
            // The select button wears the lasso on the same terms, while it is in hand.
            const Icon = armed ? armedRouting.Icon : lassoing ? IconLasso : tool.Icon
            const label = armed
              ? `${tool.label}: ${armedRouting.label}`
              : lassoing
                ? `${tool.label}: Lasso`
                : tool.label
            const hint = lassoing ? 'Q' : tool.hint

            return (
            <div key={tool.id} className="tool-slot">
              <button
                type="button"
                aria-label={`${label} (${hint})`}
                aria-pressed={active}
                // `has-more` is the folded corner, and it belongs to every button with
                // a flyout rather than only to the shapes': what it says is that there
                // is something behind this button, which is as true of the nibs as it
                // is of the four shapes.
                className={`tool${hasMenu(tool.id) ? ' has-more' : ''}${
                  active ? ' active' : ''
                }`}
                /*
                 * Pan stays available to a viewer. So does the laser, which is the
                 * only tool on the rail that draws something and still belongs to
                 * somebody who cannot edit: it writes nothing, it is gone in a second,
                 * and pointing at what you are talking about is most of what a person
                 * with a read-only link is on the board to do. Only the creation tools
                 * are gated.
                 */
                disabled={
                  !canWrite &&
                  tool.id !== 'select' &&
                  tool.id !== 'hand' &&
                  tool.id !== 'laser'
                }
                onClick={() => {
                  // Pressing the button of the tool already in your hand is how you get
                  // its flyout back after it has been dismissed, and how you put it
                  // away without drawing. Anything else is an ordinary tool switch, and
                  // the effect above opens the new tool's menu if it has one.
                  if (active) {
                    setRailMenu((open) =>
                      open === tool.id || !hasMenu(tool.id) ? null : tool.id,
                    )
                    return
                  }
                  canvas.setTool(tool.id)
                }}
              >
                <Icon size={19} />
                <Tip label={label} hint={hint} />
              </button>

              {/*
                Box or lasso. Open to a viewer as well, since selecting writes nothing.
                Closed on the choice, like the connector shapes: picking one is the
                whole errand.
              */}
              {tool.id === 'select' && railMenu === 'select' && selectMenu && (
                <div className="tool-submenu" role="group" aria-label="Selection">
                  {selectModes.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      aria-label={`${entry.label} (${entry.hint})`}
                      aria-pressed={canvas.tool === entry.id}
                      className={canvas.tool === entry.id ? 'tool active' : 'tool'}
                      onClick={() => {
                        canvas.setTool(entry.id)
                        setRailMenu(null)
                      }}
                    >
                      <entry.Icon size={18} />
                      <Tip label={entry.label} hint={entry.hint} />
                    </button>
                  ))}
                </div>
              )}

              {/*
                The connector shapes, as a flyout beside the tool that draws them.
                Only while that tool is the active one, because it is an option on the
                tool rather than a second row of tools: it says what the next arrow
                will look like, and it never touches an arrow that already exists.
              */}
              {tool.id === 'arrow' && railMenu === 'arrow' && canWrite && (
                <div className="tool-submenu" role="group" aria-label="Arrow shape">
                  {ROUTINGS.map((routing) => (
                    <button
                      key={routing.id}
                      type="button"
                      aria-label={routing.label}
                      aria-pressed={canvas.arrowRouting === routing.id}
                      className={canvas.arrowRouting === routing.id ? 'tool active' : 'tool'}
                      // Closed on the choice, not on the next click elsewhere. There
                      // is exactly one thing to pick here and picking it is the whole
                      // errand, so leaving the menu up afterwards is just something
                      // else standing over the canvas.
                      onClick={() => {
                        canvas.setArrowRouting(routing.id)
                        setRailMenu(null)
                      }}
                    >
                      <routing.Icon size={18} />
                      <Tip label={routing.label} />
                    </button>
                  ))}
                </div>
              )}

              {/*
                The nib, on the same terms as the connector shapes above: an option on
                the tool, chosen before the stroke and never applied to one already
                drawn. It is a column rather than a row because there are four things
                to choose and a row of nineteen buttons beside the rail is not a
                flyout, it is a second toolbar.
              */}
              {tool.id === 'pen' && railMenu === 'pen' && canWrite && (
                <div className="tool-submenu pen-menu" role="group" aria-label="Pen">
                  <div className="pen-row" role="group" aria-label="Nib">
                    {TIPS.map((nib) => (
                      <button
                        key={nib.id}
                        type="button"
                        aria-label={nib.label}
                        aria-pressed={canvas.pen.tip === nib.id}
                        className={canvas.pen.tip === nib.id ? 'tool active' : 'tool'}
                        // The angle goes with the nib. A highlighter held at a
                        // calligraphy pen's angle lays its blade along the sweep and
                        // leaves nothing behind it, which reads as a broken tool
                        // rather than as a setting.
                        onClick={() =>
                          canvas.setPen({ tip: nib.id, angle: TIP_PROFILES[nib.id].angle })
                        }
                      >
                        <nib.Icon size={18} />
                        <Tip label={nib.label} />
                      </button>
                    ))}
                  </div>

                  <div className="pen-row" role="group" aria-label="Nib width">
                    {PEN_SIZES.map((size) => (
                      <button
                        key={size.label}
                        type="button"
                        aria-label={size.label}
                        aria-pressed={canvas.pen.size === size.value}
                        className={canvas.pen.size === size.value ? 'tool active' : 'tool'}
                        onClick={() => canvas.setPen({ size: size.value })}
                      >
                        {/* The button shows the width rather than naming it. A row of
                            growing dots is read without being read. */}
                        <span
                          className="pen-dot"
                          style={{
                            width: `${Math.round(4 + size.value)}px`,
                            height: `${Math.round(4 + size.value)}px`,
                          }}
                        />
                        <Tip label={size.label} />
                      </button>
                    ))}
                  </div>

                  {TIP_PROFILES[canvas.pen.tip].bladed && (
                    <div className="pen-row" role="group" aria-label="Nib angle">
                      {NIB_ANGLES.map((choice) => {
                        const value = TIP_PROFILES[canvas.pen.tip].angle + choice.offset
                        const held = Math.abs(canvas.pen.angle - value) < 0.01
                        return (
                          <button
                            key={choice.label}
                            type="button"
                            aria-label={`${choice.label} nib angle`}
                            aria-pressed={held}
                            className={held ? 'tool active' : 'tool'}
                            onClick={() => canvas.setPen({ angle: value })}
                          >
                            <span
                              className="pen-nib"
                              style={{ transform: `rotate(${value}rad)` }}
                            />
                            <Tip label={choice.label} />
                          </button>
                        )
                      })}
                    </div>
                  )}

                  <div className="pen-row" role="group" aria-label="Ink colour">
                    {PEN_COLORS.map((swatch) => (
                      <button
                        key={swatch.label}
                        type="button"
                        aria-label={swatch.label}
                        aria-pressed={canvas.pen.color === swatch.value}
                        className={canvas.pen.color === swatch.value ? 'tool active' : 'tool'}
                        onClick={() => canvas.setPen({ color: swatch.value })}
                      >
                        <span className="pen-swatch" style={{ background: swatch.css }} />
                        <Tip label={swatch.label} />
                      </button>
                    ))}
                  </div>

                  {/*
                    Last in the flyout, under a rule, because it is the only row here
                    that is not about the mark. The four above choose what the ink looks
                    like; this one chooses whether the stroke survives as ink at all,
                    and grouping it with the nibs would hide that.

                    Absent on the three nibs that do not take it, the way the angle row
                    is absent on a nib that is not cut. A row of controls that are
                    present and inert is a row of questions about why they are inert.
                  */}
                  {tipTakesAssist(canvas.pen.tip) && (
                    <div className="pen-row" role="group" aria-label="Pen assist">
                      {ASSISTS.map((assist) => (
                        <button
                          key={assist.id}
                          type="button"
                          aria-label={assist.label}
                          aria-pressed={canvas.pen.assist === assist.id}
                          className={canvas.pen.assist === assist.id ? 'tool active' : 'tool'}
                          onClick={() => canvas.setPen({ assist: assist.id })}
                        >
                          <assist.Icon size={18} />
                          <Tip label={assist.label} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/*
                The beam, on the same terms as the nibs: an option on the tool, chosen
                before the mark rather than after. Unlike the nibs it applies to the
                mark already under the pointer too, because a beam is a light that is
                currently on rather than a record of the thing that made it.

                Not gated on `canWrite`, and that is the point of the tool: a viewer
                may point, so a viewer may choose what their pointing looks like. Every
                other flyout on this rail configures something that writes.
              */}
              {tool.id === 'laser' && railMenu === 'laser' && (
                <div className="tool-submenu pen-menu" role="group" aria-label="Laser">
                  <div className="pen-row" role="group" aria-label="Beam width">
                    {LASER_SIZES.map((size) => (
                      <button
                        key={size.label}
                        type="button"
                        aria-label={size.label}
                        aria-pressed={canvas.laser.size === size.value}
                        className={canvas.laser.size === size.value ? 'tool active' : 'tool'}
                        onClick={() => canvas.setLaser({ size: size.value })}
                      >
                        {/* Shown at the colour it will draw in, so the two rows are
                            read as one setting rather than as two questions. */}
                        <span
                          className="pen-dot"
                          style={{
                            width: `${Math.round(4 + size.value)}px`,
                            height: `${Math.round(4 + size.value)}px`,
                            background: laserCss,
                          }}
                        />
                        <Tip label={size.label} />
                      </button>
                    ))}
                  </div>

                  <div className="pen-row" role="group" aria-label="Beam colour">
                    {LASER_COLORS.map((swatch) => (
                      <button
                        key={swatch.label}
                        type="button"
                        aria-label={swatch.label}
                        aria-pressed={canvas.laser.color === swatch.value}
                        className={canvas.laser.color === swatch.value ? 'tool active' : 'tool'}
                        onClick={() => canvas.setLaser({ color: swatch.value })}
                      >
                        <span className="pen-swatch" style={{ background: swatch.css }} />
                        <Tip label={swatch.label} />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/*
                The note colour. Unlike the nibs it also recolours the notes that are
                selected, the way the polygon's side count reshapes selected polygons:
                a note's colour is which pile it is in, and moving one to another pile
                should not mean writing it out again.
              */}
              {tool.id === 'sticky' && railMenu === 'sticky' && canWrite && (
                <div className="tool-submenu" role="group" aria-label="Note colour">
                  {STICKY_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.id}
                      type="button"
                      aria-label={swatch.label}
                      aria-pressed={canvas.stickyColor === swatch.id}
                      className={canvas.stickyColor === swatch.id ? 'tool active' : 'tool'}
                      onClick={() => canvas.setStickyColor(swatch.id)}
                    >
                      <span
                        className="note-swatch"
                        style={{ background: swatch.css, color: swatch.edge }}
                      />
                      <Tip label={swatch.label} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            )
          })}

          {/*
            The shape family, as one slot.

            The button is the shape it is holding: while a shape tool is armed it wears
            that shape's icon and the rail's active colour, so what the next drag will
            draw is readable without opening anything. Once the shape has been used the
            tool hands back to select and the button goes back to the family mark,
            which is the honest state - nothing is armed, and a button still lit would
            be pointing at a tool that is no longer in your hand.
          */}
          {shapes.length > 0 && (
            <div className="tool-slot">
              <button
                type="button"
                // Named for the family first and the armed shape second, so the name
                // a screen reader reads out is the same button every time and the
                // flyout's own "Rectangle" is the only thing called that.
                aria-label={isShapeTool(canvas.tool) ? `Shapes: ${armedShape.label}` : 'Shapes'}
                aria-pressed={isShapeTool(canvas.tool)}
                aria-expanded={railMenu === 'shapes'}
                className={isShapeTool(canvas.tool) ? 'tool has-more active' : 'tool has-more'}
                disabled={!canWrite}
                onClick={() => {
                  // Same bargain as the tools above: pressing the button of the thing
                  // already in your hand opens or puts away its menu, and pressing it
                  // otherwise arms the shape you last chose.
                  if (isShapeTool(canvas.tool)) {
                    setRailMenu((open) => (open === 'shapes' ? null : 'shapes'))
                    return
                  }
                  canvas.setTool(armedShape.id)
                }}
              >
                {isShapeTool(canvas.tool) ? <armedShape.Icon size={19} /> : <IconShapes size={19} />}
                <Tip
                  label={isShapeTool(canvas.tool) ? armedShape.label : 'Shapes'}
                  hint={isShapeTool(canvas.tool) ? armedShape.hint : undefined}
                />
              </button>

              {railMenu === 'shapes' && canWrite && (
                <div className="tool-submenu shape-menu" role="group" aria-label="Shape">
                  {/*
                    A grid rather than the single row this was while there were four of
                    them. Eight buttons in a line beside the rail is wider than the rail
                    is tall, and a flyout that long stops reading as one decision.
                  */}
                  <div className="shape-grid">
                    {shapes.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        aria-label={`${entry.label} (${entry.hint})`}
                        // The live tool, not the remembered one. A shape stays marked as
                        // chosen for as long as it is actually in your hand, and stops
                        // being marked the moment it has been used and put down.
                        aria-pressed={canvas.tool === entry.id}
                        className={canvas.tool === entry.id ? 'tool active' : 'tool'}
                        onClick={() => {
                          setShape(entry.id)
                          canvas.setTool(entry.id)
                          // The polygon is the one shape with something left to say
                          // after it has been picked, so its own row stays open.
                          if (entry.id !== 'polygon') setRailMenu(null)
                        }}
                      >
                        <entry.Icon size={18} />
                        <Tip label={entry.label} hint={entry.hint} />
                      </button>
                    ))}
                  </div>

                  {/*
                    How many sides, under a rule, and only while the polygon is the shape
                    in hand.

                    A stepper rather than ten buttons: the counts are a range and not a
                    set of alternatives, and nobody picks nine out of a row - they go one
                    up from eight. The number itself is the readout, so the row says what
                    the next polygon will be without a label.

                    It reshapes the selection as well as arming the tool. A count is the
                    polygon rather than a mode it was drawn in, and a hexagon that can
                    only become an octagon by being deleted and drawn again is a shape
                    with a typo in it.
                  */}
                  {canvas.tool === 'polygon' && (
                    <div className="shape-row" role="group" aria-label="Sides">
                      <button
                        type="button"
                        className="tool"
                        aria-label="Fewer sides"
                        disabled={canvas.polygonSides <= MIN_POLYGON_SIDES}
                        onClick={() => canvas.setPolygonSides(canvas.polygonSides - 1)}
                      >
                        <IconMinus size={16} />
                      </button>
                      <output className="shape-sides" aria-live="polite">
                        {canvas.polygonSides}
                      </output>
                      <button
                        type="button"
                        className="tool"
                        aria-label="More sides"
                        disabled={canvas.polygonSides >= MAX_POLYGON_SIDES}
                        onClick={() => canvas.setPolygonSides(canvas.polygonSides + 1)}
                      >
                        <IconPlus size={16} />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/*
            The two ends of the stack, on the rail.

            Two of the four moves rather than all of them, and these two because they
            are the ones with a single obvious meaning: "over everything" and "under
            everything" are what people want most of the time, and one step at a time is
            a thing you do while looking at the stack, where the list shows you what the
            step did. The panel has all four.

            Not on a lea: there is no in front of on a ruled page.
          */}
          {spec.column === null && (
            <>
              <hr />

              <button
                type="button"
                className="tool"
                aria-label="Bring selection to the front"
                disabled={!canWrite || canvas.selection.length === 0}
                onClick={canvas.bringToFront}
              >
                <IconToFront size={19} />
                <Tip label="To front" hint="Ctrl+]" />
              </button>

              <button
                type="button"
                className="tool"
                aria-label="Send selection to the back"
                disabled={!canWrite || canvas.selection.length === 0}
                onClick={canvas.sendToBack}
              >
                <IconToBack size={19} />
                <Tip label="To back" hint="Ctrl+[" />
              </button>
            </>
          )}

          <hr />

          <button
            type="button"
            className="tool"
            aria-label="Duplicate selection"
            disabled={!canWrite || canvas.selection.length === 0}
            onClick={canvas.duplicateSelection}
          >
            <IconDuplicate size={19} />
            <Tip label="Duplicate" hint="Ctrl+D" />
          </button>

          <button
            type="button"
            className="tool danger"
            aria-label="Delete selection"
            disabled={!canWrite || canvas.selection.length === 0}
            onClick={canvas.deleteSelection}
          >
            <IconTrash size={19} />
            <Tip label="Delete" hint="Del" />
          </button>
        </nav>

        {/*
          The engine mounts its own canvas here and sizes to this element.

          The two children are the page's own furniture, and they are here rather than
          in the engine because they are DOM with copy and a click on it. Both are
          placed entirely by the custom properties the engine writes on this element,
          so they ride the camera without React being told the camera moved.
        */}
        {/*
          Touching the canvas puts the rail's flyout away.

          On capture, so it lands before the engine's own pointer handling and works
          whether the press starts a stroke, a shape or a marquee. The pen keeps a menu
          open across a whole session otherwise, since the pen stays in your hand after
          a stroke and nothing else was ever going to close it.
        */}
        <div
          className="canvas-host"
          ref={canvas.containerRef}
          data-paper={paper}
          onPointerDownCapture={dismissRailMenu}
        >
          {spec.column !== null && (
            <div className="lea-header">
              {/* No printed caption: the placeholder already says what the line is
                  for, and a page of stationery that labels every line reads like a
                  form. The date keeps its caption because a bare date needs one. */}
              <div className="lea-field lea-field-subject">
                <span className="lea-field-slot">
                  <input
                    type="text"
                    className="lea-subject"
                    aria-label="Subject of this page"
                    placeholder="What is in your mind today?"
                    // The subject is a sentence on the page like any other, so it
                    // follows the same switch as the rules below it.
                    spellCheck={spellcheck}
                    lang={writingLanguage ?? undefined}
                    maxLength={120}
                    // The same phonetic keyboard as the writing under it, so a Bengali
                    // diary can have a Bengali subject without switching keyboards.
                    ref={attachPhoneticInput}
                    value={canvas.pageSubject}
                    disabled={!canWrite}
                    onChange={(event) => canvas.setSubject(event.target.value)}
                  />
                </span>
              </div>

              <LeaDate
                value={canvas.pageDate}
                editable={canWrite}
                onChange={canvas.setDate}
              />
            </div>
          )}

          {spec.column !== null && (
            <button
              type="button"
              className="lea-add-lines"
              disabled={!canWrite}
              onClick={() => {
                const added = canvas.addLines()
                if (added > 0) toast.success(`Added ${added} more line${added === 1 ? '' : 's'}.`)
              }}
            >
              <span>Add {PAGE_LINES_STEP} lines</span>
            </button>
          )}
        </div>

        {/*
          The diary's pages, beside the one being written.

          A column of the body rather than something floating over the canvas, so the
          paper re-centres in what is left instead of being covered by the list: the
          camera fences a lea to a fixed measure and centres it in the host, and the
          host is what narrows. Below a narrow window it goes back to floating, because
          there is no room left to take.
        */}
        {/*
          The way back to a list you have closed.
          The bar has the same toggle, but a button in a row of eight icons is not what
          somebody looks at when they wonder where their pages went. This is on the edge
          the list came off, it carries the count so it says what is behind it, and it
          exists only while the list is closed.
        */}
        {spec.column !== null && !pagesOpen && (
          <button
            type="button"
            className="lea-pages-tab"
            title="Show the pages"
            aria-label="Show the pages"
            onClick={() => {
              writePagesPreference(true)
              setPagesOpen(true)
            }}
          >
            <IconPanel size={17} />
            <span className="lea-pages-tab-count">{canvas.pages.length}</span>
          </button>
        )}

        {/*
          The drawer's scrim, on a phone only.

          The list is a column beside the paper on a desktop and a drawer over it on a
          phone, and a drawer over what you are writing on needs to say so: without
          this, a press meant for "put the list away" lands on the page underneath and
          starts a line. `--rail-clearance` is only set at phone width, so the media
          query that makes it a drawer is the same one that gives the scrim its size,
          and the two cannot come apart.
        */}
        {spec.column !== null && pagesOpen && phone && (
          <div
            className="lea-pages-scrim"
            aria-hidden="true"
            onClick={() => {
              writePagesPreference(false)
              setPagesOpen(false)
            }}
          />
        )}

        {spec.column !== null && pagesOpen && (
          <LeaPages
            pages={canvas.pages}
            index={canvas.pageIndex}
            editable={canWrite}
            onTurn={canvas.turnToPage}
            onAdd={() => {
              const created = canvas.addPage()
              if (created >= 0) toast.success(`Started page ${created + 1}.`)
            }}
            onRemove={(index) => {
              // Torn out, not achieved: the news is that writing has left the diary,
              // so it reads in the same colour a failure would even though the page is
              // recoverable. Same choice as the boards list.
              if (canvas.removePage(index)) {
                toast.error(`Tore out page ${index + 1}. It is under "Torn out" below.`)
              }
            }}
            onMove={canvas.movePage}
            trashed={canvas.trashedPages}
            onRestore={(pageId) => {
              // The one green message in this panel, and it earns it: something that
              // was gone is back.
              if (canvas.restorePage(pageId)) toast.success('Put the page back.')
            }}
            onPurge={(pageId) => {
              if (canvas.purgePage(pageId)) toast.error('Deleted that page for good.')
            }}
            retentionHours={trashRetentionHours}
            onCollapse={() => {
              writePagesPreference(false)
              setPagesOpen(false)
            }}
          />
        )}

        {/* The way back to a stack you have closed, on the edge it came off. The count
            says what is behind it, which is the one thing a bare icon would not. */}
        {spec.column === null && !stackOpen && (
          <button
            type="button"
            className="lea-pages-tab"
            data-canvas-chrome
            title="Show the stack (Ctrl+L)"
            aria-label="Show the stack"
            onClick={() => {
              writeStackPreference(true)
              setStackOpen(true)
            }}
          >
            <IconStack size={17} />
            <span className="lea-pages-tab-count">{canvas.objectCount}</span>
          </button>
        )}

        {spec.column === null && stackOpen && (
          <StackPanel
            session={session}
            selection={canvas.selection}
            editable={canWrite}
            onSelect={canvas.select}
            onSpotlight={canvas.spotlight}
            onReveal={canvas.reveal}
            onBringToFront={canvas.bringToFront}
            onSendToBack={canvas.sendToBack}
            onBringForward={canvas.bringForward}
            onSendBackward={canvas.sendBackward}
            onCollapse={() => {
              writeStackPreference(false)
              setStackOpen(false)
            }}
          />
        )}

        {/*
          The text formatting bar.

          Fixed at the top of the canvas rather than floating over the object being
          edited: a bar that follows the caret covers the line above whatever is being
          typed, which is the line you are looking at. Every button suppresses
          mousedown, because the editor exits on blur and a button that steals focus
          would close the thing it is meant to format.
        */}
        {/* On a writing surface, only while the caret is actually in the page. A greyed
            formatting bar hanging over the paper the rest of the time is a toolbar
            reminding you that you are in an app. */}
        {canWrite && canvas.canFormatText && (spec.column === null || canvas.editingId !== null) && (
          <div className="text-bar" role="group" aria-label="Text formatting">
            {/*
              The face. On a glade it is the selected text's own; on a lea it is the
              lea's, one face for every page, because the rules are phased to it. The
              names are in the interface's font rather than each in its own: showing
              them in their faces would download all nine the first time the menu
              opened, on a board, to label a list.
            */}
            <div className="dropdown text-size text-font" ref={fontMenuRoot}>
              <button
                type="button"
                className="dropdown-button"
                aria-label={spec.column === null ? 'Font' : 'Font for this lea'}
                aria-haspopup="listbox"
                aria-expanded={fontMenuOpen}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setFontMenuOpen((shown) => !shown)}
              >
                {canvas.textFont === null ? 'Mixed' : FONT_LABEL[canvas.textFont]}
                <IconChevronDown size={14} />
              </button>

              {fontMenuOpen && (
                <div
                  className="menu menu-compact"
                  role="listbox"
                  aria-label={spec.column === null ? 'Font' : 'Font for this lea'}
                >
                  {FONT_ORDER.map((font) => (
                    <button
                      key={font}
                      type="button"
                      role="option"
                      aria-selected={font === canvas.textFont}
                      className={font === canvas.textFont ? 'menu-item selected' : 'menu-item'}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setFontMenuOpen(false)
                        canvas.setTextFont(font)
                      }}
                    >
                      <span className="menu-label">{FONT_LABEL[font]}</span>
                      {font === canvas.textFont && <IconCheck size={15} />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <hr />

            {/*
              No size control on a ruled page.
              The ruling is spaced at exactly one line of the page's own type, so a
              size chosen per paragraph is a paragraph that no longer sits on the
              lines - and the whole look of the surface is that it does. Weight and
              slant are free; the measure is the paper's.
            */}
            {spec.column === null && (
              <>
                <div className="dropdown text-size" ref={sizeMenuRoot}>
                  <button
                    type="button"
                    className="dropdown-button"
                    aria-label="Text size"
                    aria-haspopup="listbox"
                    aria-expanded={sizeMenuOpen}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setSizeMenuOpen((shown) => !shown)}
                  >
                    {canvas.textSize ?? 'Mixed'}
                    <IconChevronDown size={14} />
                  </button>

                  {sizeMenuOpen && (
                    <div className="menu menu-compact" role="listbox" aria-label="Text size">
                      {TEXT_SIZES.map((size) => (
                        <button
                          key={size}
                          type="button"
                          role="option"
                          aria-selected={size === canvas.textSize}
                          className={size === canvas.textSize ? 'menu-item selected' : 'menu-item'}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => {
                            setSizeMenuOpen(false)
                            canvas.setTextSize(size)
                          }}
                        >
                          <span className="menu-label">{size}</span>
                          {size === canvas.textSize && <IconCheck size={15} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <hr />
              </>
            )}

            {TEXT_MARKS.map((mark) => {
              const button = MARK_BUTTONS[mark]
              return (
                <button
                  key={mark}
                  type="button"
                  aria-label={button.label}
                  aria-pressed={canvas.activeMarks.includes(mark)}
                  className={canvas.activeMarks.includes(mark) ? 'tool active' : 'tool'}
                  // Keeps the caret. See the note above.
                  onMouseDown={(event) => event.preventDefault()}
                  disabled={canvas.editingId === null}
                  onClick={() => canvas.toggleMark(mark)}
                >
                  <button.Icon size={17} />
                  <Tip label={button.label} hint={button.hint} />
                </button>
              )
            })}
          </div>
        )}

        {/*
          One banner, and the order is the order of what the reader can do about it.

          Your own tab lock first even when the owner's is also on: it has an Unlock
          button right there, and telling somebody to wait for the owner while their own
          toggle is down would send them off to wait for nothing. The owner's lock names
          the owner, because the reader cannot lift it and needs to know who can - a
          notice that only says "locked" reads as a fault. The role notice is last,
          because it is the one that does not change.
        */}
        <div className="board-notices">
          {locked ? (
            <p className="banner">
              This {noun} is locked in this tab.
              <button type="button" className="link" onClick={() => setLocked(false)}>
                Unlock
              </button>
            </p>
          ) : boardLocked ? (
            <p className="banner">
              {role === 'owner'
                ? `You have locked this ${noun}. Nobody can edit it until you unlock it.`
                : `The owner has locked this ${noun} against edits.`}
              {role === 'owner' && (
                <button type="button" className="link" onClick={toggleLock}>
                  Unlock
                </button>
              )}
            </p>
          ) : (
            !canWrite && (
              <p className="banner">
                You have {role} access to this {noun}. Editing is disabled.
              </p>
            )
          )}
        </div>
      </div>

      {activityOpen && (
        <AssistantActivity
          boardId={boardId}
          noun={noun}
          onClose={() => setActivityOpen(false)}
        />
      )}

      {exportOpen && canvas.engine !== null && (
        <ExportImageDialog
          engine={canvas.engine}
          title={title.trim() || savedTitle.current}
          selected={canvas.selection.length}
          onClose={() => setExportOpen(false)}
        />
      )}

      {shareOpen && (
        <ShareDialog
          boardId={boardId}
          title={title}
          noun={noun}
          onClose={() => setShareOpen(false)}
          // The dialog and this view show the same two facts, so the dialog hands them
          // back rather than each side fetching. The lock still arrives properly through
          // the reconnect the server's eviction causes; this only saves the owner
          // watching their own button lag behind their own click.
          onChanged={(state) => {
            setShareMode(state.mode)
            setBoardLocked(state.is_locked)
            // The dialog has just been answered by the server, so the badge follows it
            // rather than waiting out the next minute of the poll.
            setWaiting(state.requests.length)
          }}
        />
      )}

      <footer className="statusbar">
        {/* A count of objects and a count of selected ones is a canvas talking about
            itself, which is the right readout on a glade and the wrong one on paper:
            the page is not a thing you selected, it is the thing you are writing on. */}
        <span>
          {/*
            The sync state, first on the bar and always drawn - "Live" included.

            It used to be a pill by the title, hidden whenever it said "Live", on the
            reasoning that a permanent green light is the app reporting that nothing is
            wrong forever. That was wrong in the one way that matters on a shared
            surface: a readout you only ever see when it is bad is one you have not
            learned to read by the time it goes bad, and "no pill" and "not looking at
            the pill" are the same picture. Down here it costs a few characters of a bar
            that already exists to say what the app is doing, so it says it all the time.

            The dot carries the state and the word names it, so it survives being
            glanced at and being read aloud. `title` keeps the detail - which close
            code, which refusal - for when the word is not enough.
          */}
          <span
            className="conn"
            data-testid="connection-state"
            title={detail === '' ? CONNECTION_LABEL[state] : `${CONNECTION_LABEL[state]} (${detail})`}
          >
            <span className={`dot ${state}`} />
            {CONNECTION_LABEL[state]}
          </span>
          {' \u00b7 '}
          {spec.column !== null ? (
            <span data-testid="object-count">
              {canvas.editingId !== null ? 'Writing' : 'Ready'}
            </span>
          ) : (
            <>
              <span data-testid="object-count">
                {canvas.objectCount} object{canvas.objectCount === 1 ? '' : 's'}
              </span>
              {' \u00b7 '}
              {canvas.selection.length === 0
                ? 'nothing selected'
                : `${canvas.selection.length} selected`}
            </>
          )}
        </span>
        {/*
          * Keyboard and mouse hints, hidden on a touch device rather than reworded.
          * "Ctrl+Wheel to zoom" is not advice a phone can take, and the touch
          * equivalents - tap, drag, pinch - are the ones nobody needs telling.
          */}
        <span className="hints">
          {canvas.editingId !== null ? (
            <>
              Writing <span className="faint">|</span> <kbd>Esc</kbd> to finish
            </>
          ) : spec.column !== null ? (
            // Nothing about zooming or panning sideways: neither is possible here, and
            // a hint for a gesture the surface refuses is worse than no hint.
            <>
              <kbd>Click</kbd> the page to write <span className="faint">|</span>{' '}
              <kbd>Up</kbd>/<kbd>Down</kbd> to move a line <span className="faint">|</span>{' '}
              <kbd>Wheel</kbd> to scroll the page
            </>
          ) : (
            <>
              <kbd>Double-click</kbd> text to edit <span className="faint">|</span>{' '}
              <kbd>Space</kbd> or middle-drag to pan <span className="faint">|</span>{' '}
              <kbd>Ctrl</kbd>+<kbd>Wheel</kbd> to zoom
            </>
          )}
        </span>
      </footer>
    </main>
  )
}
