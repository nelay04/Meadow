/**
 * What the audit trail is told about a write.
 *
 * The activity panel turns the tool's name into a sentence, "Added 1 object". For a while
 * the name it was sent was the glade's id, so every row read as a bare id, and nothing
 * failed: the API takes any string and the panel shows one it does not know. The room is
 * stood in for here because everything up to the socket is what these tests are about.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { applyEdits, createDocSession } from '@meadow/document-core'

import type { McpEvent, MeadowApi, TokenInfo } from '../src/api'
import { planCreate } from '../src/plan'
import { Rooms, type Room } from '../src/room'
import { createServer } from '../src/server'

const GLADE = '5c57ada7-f5be-411d-b633-931de786a9ff'

afterEach(() => vi.restoreAllMocks())

async function connected(mayDelete: boolean) {
  const session = createDocSession(new Y.Doc(), 'owner')
  const { ids } = applyEdits(session, await planCreate(session, [{ ref: 'a', label: 'Alpha' }], []))
  const room = {
    board: { id: GLADE, title: 'Checkout flow', kind: 'glade' },
    access: { role: 'owner', can_edit: true, can_delete: mayDelete, is_locked: false },
    session,
  } as unknown as Room
  vi.spyOn(Rooms.prototype, 'get').mockResolvedValue(room)
  vi.spyOn(Rooms.prototype, 'flush').mockResolvedValue(undefined)
  vi.spyOn(Rooms.prototype, 'show').mockReturnValue(undefined)

  const events: McpEvent[] = []
  const api = {
    me: async () => ({ id: 'user', default_workspace_id: null }),
    recordEvent: async (_glade: string, event: McpEvent) => void events.push(event),
  } as unknown as MeadowApi
  const access: TokenInfo = {
    id: 't',
    name: 'test',
    kind: 'classic',
    expires_at: null,
    can_create_glades: true,
    grants: null,
  }
  const { server, close } = createServer({ api, idleMs: 1_000, access, snapshots: false })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'audit-test', version: '0' })
  await Promise.all([client.connect(clientSide), server.connect(serverSide)])
  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: { glade_id: GLADE, ...args } })
  return { call, events, alpha: ids.a!, done: async () => (await client.close(), close()) }
}

it('files each write under the tool that made it', async () => {
  const { call, events, alpha, done } = await connected(true)
  await call('create_nodes', { nodes: [{ ref: 'b', label: 'Beta' }] })
  await call('update_objects', { updates: [{ id: alpha, label: 'First' }] })
  await call('set_text', { id: alpha, text: 'Start' })
  await call('delete_objects', { ids: [alpha] })
  await done()

  expect(events.map((event) => [event.tool, event.outcome])).toEqual([
    ['create_nodes', 'applied'],
    ['update_objects', 'applied'],
    ['set_text', 'applied'],
    ['delete_objects', 'applied'],
  ])
})

it('files a refusal under the tool that was refused', async () => {
  const { call, events, alpha, done } = await connected(false)
  const answer = await call('delete_objects', { ids: [alpha] })
  await done()

  expect(answer.isError).toBe(true)
  expect(events).toMatchObject([{ tool: 'delete_objects', outcome: 'refused', accepted: 0 }])
})
