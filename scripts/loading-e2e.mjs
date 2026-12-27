/**
 * End-to-end check of how the app's code reaches the browser.
 *
 * The glade view is loaded on demand, which makes a production build something that can
 * fail in ways the dev server cannot show: a tab left open across a deploy asks for files
 * the new image does not have, and an installed app has to open a glade with no network.
 * So this one builds the app, twice with different file names, and serves the builds
 * itself so it can swap one for the other under an open tab. Every scenario gets a server
 * of its own, which is what lets them run side by side.
 *
 * Requires postgres and redis: docker compose -f docker-compose.local.yml up -d
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'

import { chromium } from 'playwright'

const API_PORT = Number(process.env.E2E_API_PORT ?? '8014')
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? '3094')
const APP = resolve('apps/web')

/** The largest the script behind the login page may be, uncompressed. It was 1.6 MB. */
const FIRST_LOAD_LIMIT_KB = 900

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` (${detail})`}`)
  if (!ok) failures += 1
}

const scratch = mkdtempSync(join(tmpdir(), 'meadow-loading-'))
let api = null
const stop = () => {
  api?.kill('SIGTERM')
  rmSync(scratch, { recursive: true, force: true })
}
process.on('exit', stop)

// --- two builds of the same source, whose files share no names -----------------------

const vitePath = createRequire(join(APP, 'package.json')).resolve('vite')
const { build } = await import(pathToFileURL(vitePath).href)
const buildAs = (name) =>
  build({
    root: APP,
    configFile: join(APP, 'vite.config.ts'),
    logLevel: 'error',
    build: {
      outDir: join(scratch, name),
      emptyOutDir: true,
      rollupOptions: {
        output: {
          entryFileNames: `assets/${name}-[name]-[hash].js`,
          chunkFileNames: `assets/${name}-[name]-[hash].js`,
        },
      },
    },
  })
await Promise.all([buildAs('before'), buildAs('after')])

// --- a server that behaves like the web container ------------------------------------

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
}
const upstream = { host: '127.0.0.1', port: API_PORT }
const servers = []

/**
 * `site.deployed` is the build being served, and `site.missing(path)` answers 404 for a
 * file, standing in for one that never arrives. Port 0 is any free one.
 */
async function serve(port) {
  const site = { deployed: 'before', missing: () => false, base: '' }
  const server = http.createServer((request, response) => {
    const path = new URL(request.url, site.base).pathname
    if (path.startsWith('/api/')) {
      const forward = http.request(
        { ...upstream, path: request.url, method: request.method, headers: request.headers },
        (answer) => {
          response.writeHead(answer.statusCode, answer.headers)
          answer.pipe(response)
        },
      )
      forward.on('error', () => response.writeHead(502).end())
      request.pipe(forward)
      return
    }
    const name = path === '/app' || path === '/app/' ? '/app/index.html' : path
    const file = join(scratch, site.deployed, name)
    if (site.missing(name) || !existsSync(file) || extname(file) === '') {
      response.writeHead(404).end('not found')
      return
    }
    response.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': name.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    response.end(readFileSync(file))
  })
  server.on('upgrade', (request, socket, head) => {
    const forward = net.connect(upstream.port, upstream.host, () => {
      const headers = Object.entries(request.headers).map(([key, value]) => `${key}: ${value}`)
      forward.write(`${request.method} ${request.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`)
      forward.write(head)
      socket.pipe(forward).pipe(socket)
    })
    forward.on('error', () => socket.destroy())
    socket.on('error', () => forward.destroy())
  })
  await new Promise((done) => server.listen(port, done))
  site.base = `http://localhost:${server.address().port}`
  servers.push(server)
  return site
}

const { base: BASE } = await serve(WEB_PORT)

api = spawn(
  'bash',
  [
    '-c',
    `cd services/api && exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port ${API_PORT} --log-level warning`,
  ],
  {
    stdio: 'ignore',
    env: {
      ...process.env,
      MEADOW_RATE_LIMIT_ENABLED: 'false',
      // No mail, so an account is open as soon as it registers. See board-e2e.mjs.
      MEADOW_SMTP_HOST: '',
      MEADOW_SMTP_FROM: '',
      MEADOW_MAIL_PROVIDER: 'none',
    },
  },
)
for (let i = 0; ; i += 1) {
  const up = await fetch(`${BASE}/api/v1/config`).then((r) => r.ok, () => false)
  if (up) break
  if (i > 80) throw new Error('the API did not start; is the database up and migrated?')
  await new Promise((done) => setTimeout(done, 250))
}

// --- an account with one glade -------------------------------------------------------

const email = `loading-${Date.now()}@meadow.dev`
const password = 'correct-horse-battery-staple'
const post = async (path, body, token) => {
  const response = await fetch(`${BASE}/api/v1${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`POST ${path} -> ${response.status}: ${await response.text()}`)
  return response.json()
}
await post('/auth/register', { email, password, display_name: 'Loading' })
const session = await post('/auth/login', { email, password })
const glade = await post(
  '/boards',
  { workspace_id: session.user.default_workspace_id, title: 'Loading glade' },
  session.access_token,
)

// --- helpers -------------------------------------------------------------------------

const browser = await chromium.launch({
  channel: 'chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const CANVAS = '.canvas-host canvas'

/** A fresh browser profile. The worker is off unless a check is about it. */
async function visitor({ worker = false } = {}) {
  const site = await serve(0)
  const context = await browser.newContext({ serviceWorkers: worker ? 'allow' : 'block' })
  const page = await context.newPage()
  const seen = { scripts: new Set(), loads: 0 }
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname
    if (path.startsWith('/assets/') && path.endsWith('.js')) seen.scripts.add(path)
  })
  page.on('load', () => (seen.loads += 1))
  return { context, page, seen, site }
}
async function signIn(page) {
  await page.fill('input[type="email"]', email)
  await page.fill('input[type="password"]', password)
  await page.click('button[type="submit"]')
  await page.waitForSelector('text=Loading glade', { timeout: 20000 })
}
const opens = (page) =>
  page.waitForSelector(CANVAS, { timeout: 15000 }).then(() => true, () => false)
/** Whether this page gets an active worker. A failed install only shows as never. */
const workerIsActive = (page) =>
  page.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise((done) => setTimeout(() => done(false), 10000)),
    ]),
  )
const settle = (ms) => new Promise((done) => setTimeout(done, ms))

const isAsset = (name) => name.startsWith('/assets/') && name.endsWith('.js')
/** Every script the signed-out app does not need. Filled in by the first check. */
let firstLoad = new Set()

// --- the checks ----------------------------------------------------------------------

async function firstScreen() {
  const { context, page, seen, site } = await visitor()
  await page.goto(`${site.base}/app`, { waitUntil: 'networkidle' })
  await page.waitForSelector('input[type="email"]')
  firstLoad = new Set(seen.scripts)
  const files = [...firstLoad].map((path) => readFileSync(join(scratch, 'before', path)))
  const kb = Math.round(files.reduce((sum, file) => sum + file.length, 0) / 1024)
  const zipped = Math.round(files.reduce((sum, file) => sum + gzipSync(file, { level: 5 }).length, 0) / 1024)
  check(
    `the login page loads under ${FIRST_LOAD_LIMIT_KB} KB of script`,
    kb < FIRST_LOAD_LIMIT_KB,
    `${kb} KB, ${zipped} KB compressed`,
  )

  await signIn(page)
  await page.waitForLoadState('networkidle')
  await settle(1500)
  check('the glade list fetches the glade view ahead of time', seen.scripts.size > firstLoad.size)
  await page.click('text=Loading glade')
  check('a glade opens from the list', await opens(page))
  await context.close()
}

async function directLink() {
  const { context, page, seen, site } = await visitor()
  await page.goto(`${site.base}/app#/glade/${glade.id}`, { waitUntil: 'load' })
  await page.fill('input[type="email"]', email)
  await page.fill('input[type="password"]', password)
  await page.click('button[type="submit"]')
  check('a glade opens from its own link', await opens(page))
  check('without reloading the page', seen.loads === 1, `${seen.loads} loads`)
  await context.close()
}

async function deployUnderAnOpenTab() {
  const { context, page, seen, site } = await visitor()
  await page.goto(`${site.base}/app`, { waitUntil: 'networkidle' })
  site.deployed = 'after'
  await signIn(page)
  await settle(1500)
  check('a deploy does not reload a tab that is only on the list', seen.loads === 1)
  await page.click('text=Loading glade')
  check('a tab from before a deploy still opens a glade', await opens(page))
  check('by reloading once', seen.loads === 2, `${seen.loads} loads`)
  check('and stays on that glade', page.url().includes(glade.id), page.url())
  await context.close()
}

async function deployAfterPreloading() {
  // The glade view is already here and only the renderer's own files are stale. This one
  // could happen before the view was split out.
  const { context, page, site } = await visitor()
  await page.goto(`${site.base}/app`, { waitUntil: 'networkidle' })
  await signIn(page)
  await page.waitForLoadState('networkidle')
  await settle(1500)
  site.deployed = 'after'
  await page.click('text=Loading glade')
  check('a deploy after the view was fetched still opens a glade', await opens(page))
  await context.close()
}

async function neverArrives() {
  const { context, page, seen, site } = await visitor()
  await page.goto(`${site.base}/app`, { waitUntil: 'networkidle' })
  site.missing = (name) => isAsset(name) && !firstLoad.has(name)
  await signIn(page)
  await page.click('text=Loading glade')
  const told = await page
    .waitForSelector('button:has-text("Try again")', { timeout: 10000 })
    .then(() => true, () => false)
  check('a glade view that never arrives says so', told)
  await settle(3000)
  check('and is not reloaded over and over', seen.loads === 2, `${seen.loads} loads`)
  if (process.env.E2E_LOADING_SHOT) await page.screenshot({ path: process.env.E2E_LOADING_SHOT })
  site.missing = () => false
  if (told) await page.click('button:has-text("Try again")')
  check('trying again opens it once it can be had', told && (await opens(page)))
  await context.close()
}

async function deployUnderAnInstalledApp() {
  // The new worker takes over open tabs and drops the old files from its cache, so an old
  // tab cannot count on the cache either.
  const { context, page, seen, site } = await visitor({ worker: true })
  await page.goto(`${site.base}/app`, { waitUntil: 'networkidle' })
  if (!(await workerIsActive(page))) {
    check('an installed app opens a glade after a deploy', false, 'no worker')
    return context.close()
  }
  const cached = () => page.evaluate(() => caches.keys().then((keys) => keys.join()))
  const old = await cached()
  site.deployed = 'after'
  await page.evaluate(() => navigator.serviceWorker.getRegistration('/app').then((r) => r.update()))
  for (let i = 0; i < 40 && ((await cached()) === old || (await cached()).includes(',')); i += 1) await settle(250)
  check('a deploy replaces the installed files', (await cached()) !== old)
  await signIn(page)
  await page.click('text=Loading glade')
  check('an installed app opens a glade after a deploy', await opens(page))
  check('with at most one reload', seen.loads <= 2, `${seen.loads} loads`)
  await context.close()
}

async function offline() {
  const { context, page, site } = await visitor({ worker: true })
  await page.goto(`${site.base}/app`, { waitUntil: 'networkidle' })
  const installed = await workerIsActive(page)
  check('the service worker installs', installed)
  if (!installed) return context.close()
  await signIn(page)
  // Everything a glade needs has to come from the worker's cache, so nothing else may
  // answer: the server stops having it before the glade is opened.
  site.missing = isAsset
  await page.reload({ waitUntil: 'load' })
  await page.waitForSelector('text=Loading glade', { timeout: 20000 })
  await context.setOffline(true)
  await page.click('text=Loading glade')
  check('an installed app opens a glade with no network', await opens(page))
  await context.setOffline(false)
  await context.close()
}

async function run(phase) {
  try {
    await phase()
  } catch (error) {
    check(phase.name, false, String(error).split('\n')[0])
  }
}

// First and alone: the others need to know which files it found.
await run(firstScreen)
await Promise.all([directLink, deployUnderAnOpenTab, deployAfterPreloading].map(run))
await Promise.all([neverArrives, deployUnderAnInstalledApp, offline].map(run))

await browser.close()
for (const server of servers) server.close()
console.log(failures === 0 ? '\nloading e2e passed' : `\nloading e2e failed: ${failures}`)
process.exit(failures === 0 ? 0 : 1)
