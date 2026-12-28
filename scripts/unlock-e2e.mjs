/**
 * Unlocking a glade opens it once.
 *
 * Unlocking reloads the page, and two faults met there. The page being thrown away could
 * spend the session cookie on its way out, and every session check after that rebuilt the
 * glade, so it opened about five times over sixteen seconds and lost its zoom each time.
 * Three things are checked in a real browser, because each depends on what one does while
 * a page is being replaced:
 *
 *   1. after an unlock the glade opens one socket and keeps its zoom;
 *   2. a reload leaves the browser with a cookie the sessions feed accepts;
 *   3. when a cookie is lost anyway, the checks that follow leave the glade alone, and
 *      still carry a changed name to the room.
 *
 * Requires postgres and redis: docker compose -f docker-compose.local.yml up -d
 */

import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

import { chromium } from 'playwright'

const API_PORT = process.env.E2E_API_PORT ?? '8021'
const WEB_PORT = process.env.E2E_WEB_PORT ?? '3101'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}`)
  else {
    console.log(`FAIL  ${name}${detail === '' ? '' : ` -- ${detail}`}`)
    failures.push(name)
  }
}

const procs = []
const stop = () => {
  for (const proc of procs) proc.kill('SIGTERM')
  procs.length = 0
}
process.on('exit', stop)

const api = spawn(
  'bash',
  [
    '-c',
    `cd services/api && exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port ${API_PORT} --log-level warning`,
  ],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
    // Same reasons as presence-e2e.mjs: this script signs in and refreshes many times in a few
    // seconds, and a configured SMTP relay would leave the account unactivated.
    env: {
      ...process.env,
      MEADOW_RATE_LIMIT_ENABLED: 'false',
      // Pinned, because blanking the host only silences the provider that reads it.
      MEADOW_MAIL_PROVIDER: 'smtp',
      MEADOW_SMTP_HOST: '',
      MEADOW_SMTP_FROM: '',
    },
  },
)
procs.push(api)

const web = spawn('pnpm', ['--filter', 'web', 'exec', 'vite', '--port', WEB_PORT, '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, API_PORT, WEB_PORT },
})
procs.push(web)

async function waitFor(url, label) {
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      /* not up yet */
    }
    await delay(500)
  }
  throw new Error(`${label} did not start at ${url}`)
}

const apiBase = `http://127.0.0.1:${API_PORT}`
const webBase = `http://127.0.0.1:${WEB_PORT}`
await waitFor(`${apiBase}/healthz`, 'api')
await waitFor(webBase, 'web')

/** Past the server's ten second grace, which is as long as the fault could last. */
const WATCH_MS = 20_000
/** The lost cookie was a race, seen in about one reload in ten. */
const RELOADS = 25

const email = `unlock-${Date.now()}@meadow.dev`
const password = 'correct-horse-battery-staple'
const boardPassword = 'open-sesame-please'

async function post(path, body, token, method = 'POST') {
  const response = await fetch(`${apiBase}/api/v1${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

await post('/auth/register', { email, password, display_name: 'Ada Lovelace' })
const { access_token: token } = await post('/auth/login', { email, password })
const workspaces = await (
  await fetch(`${apiBase}/api/v1/workspaces`, { headers: { authorization: `Bearer ${token}` } })
).json()
const newBoard = (title) => post('/boards', { workspace_id: workspaces[0].id, title }, token)
const locked = await newBoard('Locked glade')
await post(`/boards/${locked.id}/password`, { password: boardPassword }, token, 'PUT')
const open = await newBoard('Open glade')

const browser = await chromium.launch()

/** A signed-in page, and a running count of what it asked for. */
async function signIn() {
  const context = await browser.newContext()
  const page = await context.newPage()
  const seen = { sockets: 0, refusedFeeds: 0, feeds: 0, refreshes: 0 }
  page.on('websocket', (socket) => {
    if (socket.url().includes('/ws/board/')) seen.sockets += 1
  })
  page.on('response', (response) => {
    const url = response.url()
    if (url.endsWith('/auth/refresh')) seen.refreshes += 1
    if (!url.endsWith('/auth/sessions/stream')) return
    if (response.status() === 401) seen.refusedFeeds += 1
    else seen.feeds += 1
  })
  await page.goto(`${webBase}/app#/`, { waitUntil: 'load' })
  await page.fill('input[type=email]', email)
  await page.fill('input[type=password]', password)
  await page.click('button[type=submit]')
  await page.waitForSelector('.sidebar', { timeout: 20000 })
  const reset = () => {
    for (const key of Object.keys(seen)) seen[key] = 0
  }
  return { context, page, seen, reset }
}

const ZOOM = 'input[aria-label="Zoom percentage"]'
const visible = (page) => page.waitForSelector('.canvas-host canvas', { timeout: 20000 })

/** Zoom in, watch, and report every zoom seen, so a reset that was undone still shows. */
async function watchZoom(page) {
  const before = await page.inputValue(ZOOM)
  await page.click('button[aria-label="Zoom in"]')
  await page.waitForFunction(
    ([selector, old]) => document.querySelector(selector)?.value !== old,
    [ZOOM, before],
  )
  const chosen = await page.inputValue(ZOOM)
  const others = new Set()
  const until = Date.now() + WATCH_MS
  while (Date.now() < until) {
    const now = await page.evaluate((s) => document.querySelector(s)?.value ?? 'gone', ZOOM)
    if (now !== chosen) others.add(now)
    await delay(50)
  }
  return { chosen, others: [...others] }
}

async function unlocking() {
  const { page, seen, reset } = await signIn()
  await page.goto(`${webBase}/app#/glade/${locked.id}`)
  await page.waitForSelector('form.password-gate input[type=password]', { timeout: 20000 })
  await page.fill('form.password-gate input[type=password]', boardPassword)
  // Let the feed open first: a feed that is not there cannot be closed by the reload.
  await delay(500)
  reset()
  await page.click('form.password-gate button[type=submit]')
  await visible(page)
  const zoom = await watchZoom(page)
  check('an unlocked glade keeps its zoom', zoom.others.length === 0, `${zoom.chosen} became ${zoom.others}`)
  check('an unlocked glade opens one socket', seen.sockets === 1, `${seen.sockets} sockets`)
  check('the sessions feed is not refused after an unlock', seen.refusedFeeds === 0, `${seen.refusedFeeds} refusals`)
}

async function reloading() {
  const { page, seen, reset } = await signIn()
  reset()
  for (let i = 0; i < RELOADS; i += 1) {
    const answered = page.waitForResponse((r) => r.url().endsWith('/auth/sessions/stream'))
    // Late enough that this call has returned before the page under it goes.
    await page.evaluate(() => {
      setTimeout(() => location.reload(), 30)
    })
    await answered
    // The feed has to be open, not only asked for, before the next reload closes it.
    await delay(150)
  }
  check(
    `${RELOADS} reloads leave a cookie the feed accepts`,
    seen.refusedFeeds === 0 && seen.feeds >= RELOADS,
    `${seen.refusedFeeds} refused, ${seen.feeds} accepted`,
  )
}

async function losingTheCookie() {
  const { context, page, seen, reset } = await signIn()
  const peer = await signIn()
  await peer.page.goto(`${webBase}/app#/glade/${open.id}`)
  await visible(peer.page)
  await page.goto(`${webBase}/app#/glade/${open.id}`)
  await visible(page)

  // A rotation this browser never heard about, which is what a lost response is.
  const [cookie] = (await context.cookies(`${webBase}/api/v1/auth`)).filter(
    (one) => one.name === 'meadow_refresh',
  )
  await fetch(`${apiBase}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { cookie: `${cookie.name}=${cookie.value}` },
  })
  reset()
  await page.reload()
  await visible(page)
  await post('/auth/me', { display_name: 'Grace Hopper' }, token, 'PATCH')
  const zoom = await watchZoom(page)

  check('the lost cookie was in fact refused', seen.refusedFeeds > 0)
  check('session checks leave the zoom alone', zoom.others.length === 0, `${zoom.chosen} became ${zoom.others}`)
  check('session checks leave the socket alone', seen.sockets === 1, `${seen.sockets} sockets`)
  check('the feed recovers', seen.feeds > 0)
  const heard = await peer.page.evaluate(() =>
    document.documentElement.outerHTML.includes('Grace Hopper'),
  )
  check('a changed name reaches the room on the same socket', heard)
}

for (const result of await Promise.allSettled([unlocking(), reloading(), losingTheCookie()])) {
  if (result.status === 'rejected') check('a scenario ran to its end', false, String(result.reason))
}

await browser.close()
stop()

console.log('')
if (failures.length > 0) {
  console.log(`${failures.length} failed: ${failures.join(', ')}`)
  process.exit(1)
}
console.log('unlock e2e passed')
process.exit(0)
