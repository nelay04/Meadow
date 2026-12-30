import { getSchema } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { liftListItem } from '@tiptap/pm/schema-list'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, it } from 'vitest'

import { removeEmptyItem, renumberLists } from './listNumbering'

const schema = getSchema([StarterKit])
const { doc, paragraph, orderedList, listItem } = schema.nodes
const p = (text = '') => paragraph.create(null, text === '' ? null : schema.text(text))
const ol = (start: number, ...items: string[]) =>
  orderedList.create({ start }, items.map((text) => listItem.create(null, p(text))))

const stateOf = (...nodes: PMNode[]) => EditorState.create({ doc: doc.create(null, nodes) })

/** The page as it reads: list lines with their number, plain lines without. */
const read = (state: EditorState): string[] => {
  const out: string[] = []
  state.doc.forEach((node) => {
    if (node.type !== orderedList) out.push(node.textContent)
    else node.forEach((item, _, i) => out.push(`${Number(node.attrs.start) + i}. ${item.textContent}`))
  })
  return out
}

const edit = (state: EditorState, tr: Transaction): EditorState => {
  const next = state.apply(tr)
  const fix = renumberLists([tr], state, next)
  const settled = fix === null ? next : next.apply(fix)
  settled.doc.check()
  return settled
}

/** The caret at the start of the nth line of the document. */
const at = (state: EditorState, line: number): EditorState => {
  const starts: number[] = []
  state.doc.descendants((node, pos) => {
    if (node.isTextblock) starts.push(pos + 1)
  })
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, starts[line])))
}

const lift = (state: EditorState): EditorState => {
  let result = state
  liftListItem(listItem)(state, (tr) => {
    result = edit(state, tr)
  })
  return result
}

describe('numbered lists', () => {
  it('closes up when an emptied middle item is removed', () => {
    const state = at(stateOf(ol(1, 'a', '', 'c')), 1)
    const tr = removeEmptyItem(state)
    if (tr === null) throw new Error('not removed')
    const next = edit(state, tr)
    expect(read(next)).toEqual(['1. a', '2. c'])
    expect(next.selection.$from.parent.textContent).toBe('a')
  })

  it('leaves the first item, the last item and a written one to the default', () => {
    expect(removeEmptyItem(at(stateOf(ol(1, '', 'b')), 0))).toBeNull()
    expect(removeEmptyItem(at(stateOf(ol(1, 'a', '')), 1))).toBeNull()
    expect(removeEmptyItem(at(stateOf(ol(1, 'a', 'b', 'c')), 1))).toBeNull()
  })

  it('carries on below an item taken out of the list', () => {
    expect(read(lift(at(stateOf(ol(1, 'a', 'b', 'c', 'd')), 2)))).toEqual([
      '1. a',
      '2. b',
      'c',
      '3. d',
    ])
  })

  it('keeps the lower half in step as items are added and removed above it', () => {
    const state = stateOf(ol(1, 'a', 'b'), p(), ol(3, 'c'), p(), ol(4, 'd'))
    const added = edit(state, state.tr.insert(1, listItem.create(null, p('new'))))
    expect(read(added)).toEqual(['1. new', '2. a', '3. b', '', '4. c', '', '5. d'])
    const removed = edit(added, added.tr.delete(1, 1 + added.doc.child(0).child(0).nodeSize))
    expect(read(removed)).toEqual(['1. a', '2. b', '', '3. c', '', '4. d'])
  })

  it('becomes one list again when the gap closes, whatever the lower half said', () => {
    const state = stateOf(ol(1, 'a', 'b'), p(), ol(1, 'c'))
    const gap = state.doc.child(0).nodeSize
    const next = edit(state, state.tr.delete(gap, gap + 2))
    expect(read(next)).toEqual(['1. a', '2. b', '3. c'])
    expect(next.doc.childCount).toBe(1)
  })

  it('leaves a number somebody chose alone', () => {
    const state = stateOf(ol(1, 'a'), p(), ol(10, 'x'))
    expect(read(edit(state, state.tr.insertText('!', 4)))).toEqual(['1. a!', '', '10. x'])
  })
})
