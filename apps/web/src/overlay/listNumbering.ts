/**
 * Numbered lists that keep counting when their middle changes.
 *
 * ProseMirror numbers a list by position, so a change inside one list renumbers itself.
 * What it does not do is carry the count across a gap: taking an item out of the middle
 * splits the list in two, and the lower half is a new list that starts again at 1.
 *
 * Two things fix that. Backspace on an emptied middle item removes the item, so there is
 * no split at all. And where a split is what was asked for, the lower half carries on
 * from the upper one, keeps doing so as items come and go above it, and becomes one list
 * with it again when the gap closes.
 *
 * Only a list that was already carrying on is kept in step. One deliberately started at
 * 10 is somebody's own number and is left alone.
 */

import { Extension } from '@tiptap/core'
import { isChangeOrigin } from '@tiptap/extension-collaboration'
import type { Node as PMNode } from '@tiptap/pm/model'
import { type EditorState, Plugin, Selection, type Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'

const ORDERED = 'orderedList'
const ITEM = 'listItem'

type NumberedList = {
  pos: number
  node: PMNode
  start: number
  /** The numbered list before this one among the same siblings, if any. */
  previous: NumberedList | null
  /** Nothing stands between this list and `previous`. */
  adjacent: boolean
}

const startOf = (node: PMNode): number => {
  const start = Number(node.attrs.start ?? 1)
  return Number.isInteger(start) ? start : 1
}

/** Every numbered list in the document, in order, each knowing the one before it. */
function numberedLists(doc: PMNode): NumberedList[] {
  const found: NumberedList[] = []
  const walk = (parent: PMNode, base: number): void => {
    let previous: NumberedList | null = null
    parent.forEach((node, offset) => {
      const pos = base + offset
      if (node.type.name === ORDERED) {
        const adjacent = previous !== null && previous.pos + previous.node.nodeSize === pos
        previous = { pos, node, start: startOf(node), previous, adjacent }
        found.push(previous)
      }
      if (!node.isTextblock) walk(node, pos + 1)
    })
  }
  walk(doc, 0)
  return found
}

const carriesOn = (list: NumberedList): boolean =>
  list.previous !== null && list.start === list.previous.start + list.previous.node.childCount

/**
 * The transaction that puts the numbering back in step after an edit, or null when it
 * already is.
 */
export function renumberLists(
  transactions: readonly Transaction[],
  before: EditorState,
  after: EditorState,
): Transaction | null {
  const lists = numberedLists(after.doc)
  if (lists.length === 0) return null

  const mapping = new Mapping()
  for (const transaction of transactions) mapping.appendMapping(transaction.mapping)
  const back = mapping.invert()
  const old = new Map(numberedLists(before.doc).map((list) => [list.pos, list]))

  /** The list this one's first line was in before the edit. */
  const originOf = (list: NumberedList): NumberedList | null => {
    // Into the list, its first item and that item's first paragraph.
    const $pos = before.doc.resolve(back.map(list.pos + 3))
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      if ($pos.node(depth).type.name === ORDERED) return old.get($pos.before(depth)) ?? null
    }
    return null
  }

  const tr = after.tr
  const joins: number[] = []
  // What each list counts from and up to once the ones before it have been settled.
  const settled = new Map<NumberedList, { start: number; next: number }>()

  for (const list of lists) {
    let start = list.start
    const origin = originOf(list)
    if (origin !== null) {
      const { previous } = list
      if (previous === null) {
        // The list it was carrying on from is gone, so it takes over that count.
        if (origin.previous !== null && carriesOn(origin)) start = origin.previous.start
      } else if (previous.node.attrs.type === list.node.attrs.type) {
        const above = originOf(previous)
        const split = above === origin
        const follows = above !== null && origin.previous === above
        const closed = follows && list.adjacent && !origin.adjacent
        if (split || closed || (follows && carriesOn(origin))) {
          start = settled.get(previous)?.next ?? start
          if (list.adjacent) joins.push(list.pos)
        }
      }
    }
    settled.set(list, { start, next: start + list.node.childCount })
    if (start !== list.start) tr.setNodeAttribute(list.pos, 'start', start)
  }

  // From the bottom up: a join moves everything after it.
  for (const pos of joins.reverse()) tr.join(pos)
  return tr.docChanged ? tr : null
}

/**
 * Take out the empty list item the caret is in, when there are items either side of it.
 *
 * The first and last items are left to the default, which turns them into a plain line.
 * That is how a list is ended, and it splits nothing.
 */
export function removeEmptyItem(state: EditorState): Transaction | null {
  const { $from, empty } = state.selection
  if (!empty || $from.depth < 2 || $from.parent.content.size > 0) return null
  const depth = $from.depth - 1
  const item = $from.node(depth)
  if (item.type.name !== ITEM || item.childCount !== 1) return null

  const list = $from.node(depth - 1)
  const index = $from.index(depth - 1)
  if (list.type.name !== ORDERED || index === 0 || index === list.childCount - 1) return null

  const pos = $from.before(depth)
  const tr = state.tr.delete(pos, pos + item.nodeSize)
  return tr.setSelection(Selection.near(tr.doc.resolve(pos), -1))
}

export const ListNumbering = Extension.create({
  name: 'listNumbering',
  // Ahead of the list keymap, which would lift the item out and split the list.
  priority: 200,

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const tr = removeEmptyItem(this.editor.state)
        if (tr === null) return false
        this.editor.view.dispatch(tr)
        return true
      },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, before, after) => {
          if (!transactions.some((transaction) => transaction.docChanged)) return null
          // A peer's edit or an undo is already whole. Answering it with one of our own
          // would have every open editor write the same correction, and would clear redo.
          if (transactions.some((transaction) => isChangeOrigin(transaction))) return null
          return renumberLists(transactions, before, after)
        },
      }),
    ]
  },
})
