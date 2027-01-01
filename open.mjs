// Runs a finished version that needs its own server, such as a React project, so you can click around in it.
// It runs in a spare copy, kept away from the rest of your files, behind an address of its own.
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { howItRuns, lastCry, listensOn, whyNotBuilt } from './compiled.mjs'
import { freePort } from './ports.mjs'
import { cleanEnv, copyArgs, onPath, sandboxed } from './system.mjs'
import { buildCaches, keptFrom } from './testing.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }

// ---------- Packages ----------

const wanted = (folder) => { const p = readJson(path.join(folder, 'package.json')); return { ...p?.devDependencies, ...p?.dependencies } }
const installed = (folder, name) => readJson(path.join(folder, 'node_modules', name, 'package.json'))?.version ?? null
export const notInstalled = (folder) => Object.keys(wanted(folder)).filter((name) => !installed(folder, name))

// What your project still has to install after a version was put in it. `old` is how package.json was before.
export function newPackages(project, old, copy) {
  const now = wanted(project), was = wanted(old)
  return Object.keys(now).filter((name) => {
    const mine = installed(project, name), theirs = installed(copy, name)
    return !mine || (now[name] !== was[name] && theirs && theirs !== mine)
  })
}

const LOCKS = { 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun', 'package-lock.json': 'npm' }
export function installer(folder) {
  const lock = Object.keys(LOCKS).find((f) => fs.existsSync(path.join(folder, f))) ?? 'package-lock.json', command = LOCKS[lock]
  return { lock, command, args: command === 'npm' ? ['install', '--no-audit', '--no-fund'] : ['install'] }
}

export const TALKATIVE = ['--loglevel', 'http'] // npm says what it downloads

// ---------- Starting a version ----------

const scriptOf = (copy) => { const s = readJson(path.join(copy, 'package.json'))?.scripts ?? {}; return s.dev ? 'dev' : s.start ? 'start' : null }
// Without a start script, a server.js that listens is started the way npm itself would.
const bareServer = (copy) => { try { return /\.listen\(/.test(fs.readFileSync(path.join(copy, 'server.js'), 'utf8')) } catch { return false } }
const withNode = (copy) => !!scriptOf(copy) || bareServer(copy)
export const canStart = (copy) => withNode(copy) || !!howItRuns(copy)

const plain = (text) => text.replace(/\x1b\[[\d;?]*[a-zA-Z]/g, '')
// The most telling line of what a program printed: its first error, or else its last line.
const lastWords = (out) => {
  const lines = plain(out).split('\n').map((l) => l.trim()).filter((l) => l && !/^(>|at |Node\.js v|npm (error|notice|warn)? ?(A complete log|Lifecycle|code|path|workspace|location|command))/i.test(l))
  return (lines.find((l) => /\berror\b.*\w+|not found|cannot find/i.test(l)) ?? lines.at(-1) ?? '').slice(0, 240)
}

function answers(port, url) {
  return new Promise((ok) => {
    const req = http.get({ host: 'localhost', port, path: url, headers: { accept: 'text/html' }, timeout: 20_000 }, (res) => { res.resume(); ok({ html: /html/.test(res.headers['content-type'] ?? '') }) })
    req.on('error', () => ok(null)).on('timeout', () => req.destroy())
  })
}

// Standout shows a version inside its own page. Nothing else may, whatever the version itself says about that.
const FRAMES = /frame-ancestors[^;,]*;?/gi
const shownBy = (port) => `frame-ancestors http://localhost:${port} http://127.0.0.1:${port}`
// Inside another page, Chrome only keeps a sign-in that says it may be used there. It stays apart from your other tabs.
const keepSignIn = (cookie) => `${cookie.replace(/;\s*(samesite=[^;]*|secure|partitioned)(?=;|$)/gi, '')}; SameSite=None; Secure; Partitioned`

// A page may only load from itself and what its gate lets through, or only from itself without one. The browser tells us what it wanted besides that.
const REFUSED = '/.standout/refused'
function onlyFrom(gate, own = '') {
  const sites = gate ? gate.sites.map((s) => `https://${s}`).join(' ') : ''
  return `default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ${sites}; connect-src 'self' data: blob: ${own} ${sites} ${sites.replaceAll('https:', 'wss:')}${gate ? `; report-uri ${REFUSED}` : ''}`.replace(/ +/g, ' ').replaceAll(' ;', ';').trim()
}
// Whether this was only the browser telling us so.
function heard(req, res, gate) {
  if (req.method !== 'POST' || req.url !== REFUSED) return false
  let body = ''
  req.setEncoding('utf8').on('data', (d) => { if (body.length < 20_000) body += d }).on('end', () => {
    try { const { protocol, hostname } = new URL(JSON.parse(body)['csp-report']['blocked-uri']); if (/^(https?|wss?):$/.test(protocol)) gate?.refuse(hostname) } catch {} // something in the page itself
    res.writeHead(204).end()
  })
  return true
}

// Sends the page on from an address of its own. `gate` is what it may reach, if anything.
async function doorway(port, gate, within) {
  const inside = `localhost:${port}`
  const headers = (h) => ({ ...h, host: inside, ...(h.origin && { origin: `http://${inside}` }), ...(h.referer && { referer: h.referer.replace(/^http:\/\/[^/]+/, `http://${inside}`) }) })
  const mine = (req) => req.headers.host === `127.0.0.1:${server.address().port}`
  const server = http.createServer((req, res) => {
    if (!mine(req)) return res.writeHead(403).end()
    if (heard(req, res, gate)) return
    const on = http.request({ host: 'localhost', port, method: req.method, path: req.url, headers: headers(req.headers) }, (from) => {
      const h = { ...from.headers }
      if (h.location) h.location = h.location.replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1):${port}`), '')
      if (within) {
        delete h['x-frame-options']
        h['content-security-policy'] = [h['content-security-policy']?.replace(FRAMES, ''), shownBy(within)].filter((x) => x?.trim()).join(', ')
        if (h['set-cookie'] && /Chrome\//.test(req.headers['user-agent'])) h['set-cookie'] = h['set-cookie'].map(keepSignIn)
      }
      h['content-security-policy'] = [h['content-security-policy'], onlyFrom(gate, `ws://127.0.0.1:${server.address().port}`)].filter(Boolean)
      res.writeHead(from.statusCode, h); from.pipe(res)
    })
    on.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('This version has stopped. Open it again from Standout.') })
    req.pipe(on)
  })
  server.on('upgrade', (req, socket, head) => {
    if (!mine(req)) return socket.destroy()
    const on = net.connect(port, 'localhost', () => {
      on.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(headers(req.headers)).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`)
      on.write(head); on.pipe(socket); socket.pipe(on)
    })
    for (const s of [on, socket]) s.on('error', () => { on.destroy(); socket.destroy() })
    socket.on('close', () => on.destroy())
  })
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))
  return server
}

// `crash` is what a version said when it stopped by itself, for the agent that has to fix it.
export class CantOpen extends Error { constructor(message, crash, needs, said = '') { super(message); this.crash = crash; this.needs = needs; this.said = said } }
export const PORT_TAKEN = 'Something else is using the port it needs.'

// These build as they go. Anything else with a build script has to be built before it starts.
const BUILDS_ITSELF = /react-scripts|\bvite\b(?! preview)|webpack|parcel|nodemon|--watch|\b(ng|vue-cli-service|snowpack) serve|\b(next|astro|nuxt|remix|expo) (dev|start --dev)|gatsby develop/

// Gives back the address and a way to stop it. `block` is Standout's own port, which a version has no business with. `apart` keeps it from your databases while it's being tried, and `db` is one of its own.
// `within` is the port of a Standout that shows it inside its own page, and `internet` the gate it goes through, if it may use any.
// `keep` is a folder where Go and Rust leave what they built, so opening the same version again is quick.
export async function startVersion(copy, { internet = false, hidden = [], block, within, apart = false, db, limit = 120_000, signal, onInstall, keep } = {}) {
  const dir = path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `standout-open-${process.pid}-`)), 'project')
  const built = withNode(copy) ? null : howItRuns(copy), its = keep ?? path.join(path.dirname(dir), 'built')
  const env = built && { ...buildCaches(its), CARGO_TARGET_DIR: path.join(its, 'target'), TMPDIR: path.dirname(dir) }
  let child, server, out = '', over = false
  const stop = () => { try { process.kill(-child.pid, 'SIGKILL') } catch {} }
  const close = () => { over = true; if (child) stop(); server?.close(); server?.closeAllConnections(); fs.rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 3 }) }
  signal?.addEventListener('abort', close)
  const start = (command, extra = {}, heard) => {
    child = spawn(...sandboxed(dir, hidden, command, { localhost: true, internet, block, apart, mine: db ? [db.port] : [] }), { cwd: dir, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...cleanEnv(), npm_config_cache: path.join(os.tmpdir(), 'standout-npm'), ...env, ...(internet && internet.env()), ...db?.env, ...extra } })
    child.over = new Promise((ok) => child.on('error', () => ok(1)).on('close', (code) => ok(code ?? 1)))
    for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (d) => { out = (out + d).slice(-20_000); heard?.(d) })
  }
  try {
    await promisify(execFile)('cp', copyArgs(copy, dir))
    if (over) throw new CantOpen('It was closed.')
    if (notInstalled(dir).length) {
      if (!internet) throw new CantOpen('This version needs packages that aren’t installed yet.')
      const { command, args } = installer(dir)
      onInstall?.({ names: notInstalled(dir) })
      internet.during('install')
      start([command, ...args, ...(onInstall && command === 'npm' ? TALKATIVE : [])], {}, onInstall && ((text) => onInstall({ text: plain(text) })))
      const code = await Promise.race([child.over, wait(300_000).then(() => 'late')])
      onInstall?.({ done: true })
      if (code !== 0) throw new CantOpen(code === 'late' ? 'Installing its packages took too long.' : `Its packages couldn’t be installed. ${lastWords(out) ?? ''}`)
      out = ''
    }
    if (built) {
      const lacks = (needs) => new CantOpen(`It needs ${needs}.`, undefined, needs)
      if (!onPath(built.tool, cleanEnv().PATH)) throw lacks(`${built.language}, which isn’t installed on this computer`)
      fs.mkdirSync(its, { recursive: true })
      if (internet) internet.during('install')
      start(built.build(path.join(path.dirname(dir), 'app')))
      let timer
      const code = await Promise.race([child.over, new Promise((ok) => { timer = setTimeout(ok, 300_000, 'late') })])
      clearTimeout(timer); stop()
      if (over) throw new CantOpen('It was closed.')
      if (code === 'late') throw new CantOpen('Getting it ready to open took too long.')
      if (code !== 0) {
        const why = whyNotBuilt(built, plain(out), !!internet)
        if (why.needs) throw lacks(why.needs)
        if (why.packages) throw new CantOpen(internet ? 'Its packages couldn’t be installed.' : 'This version needs packages that aren’t installed yet.')
        throw new CantOpen(`It couldn’t start. ${why.crash}`.trim(), why.crash, null, out)
      }
      out = ''
    }
    if (internet) internet.during('app')
    if (db?.prepare) { // its tables
      start(['sh', '-c', db.prepare])
      await Promise.race([child.over, wait(120_000)]) // if it fails, the version will say what is missing
      stop(); out = ''
      if (over) throw new CantOpen('It was closed.')
    }
    const { build, start: begins } = readJson(path.join(dir, 'package.json'))?.scripts ?? {}
    if (build && scriptOf(dir) === 'start' && !BUILDS_ITSELF.test(begins)) {
      start(['npm', 'run', 'build'])
      await Promise.race([child.over, wait(300_000)]) // if it fails, starting it will say so
      stop(); out = ''
      if (over) throw new CantOpen('It was closed.')
    }
    const port = await freePort(), until = Date.now() + limit
    const command = built ? built.run(path.join(path.dirname(dir), 'app')) : scriptOf(dir) ? ['npm', 'run', scriptOf(dir)] : ['node', 'server.js']
    start(command, { PORT: String(port), HOST: 'localhost', BROWSER: 'none', NEXT_TELEMETRY_DISABLED: '1', ...(built && { HOST: '127.0.0.1', ROCKET_PORT: String(port) }) }) // Rust apps often only take a number there
    let ended = null, first = null
    child.over.then((code) => (ended = code))
    while (!over) {
      // Its own words come first, because some tools pick a port themselves.
      const said = [...plain(out).matchAll(/http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)(\/[^\s'"`)]*)?/g)].map((m) => [+m[1], m[2] ?? '/'])
      const own = built && await listensOn(child.pid) // only what it really listens on
      for (const [p, url] of own ? own.map((p) => said.find(([s]) => s === p) ?? [p, '/']) : [...said, [port, '/']]) {
        if (p === block) continue
        const found = await answers(p, url)
        if (found) first ??= Date.now()
        if (found) await wait(300) // the answer may come from another program, while this one is still finding out its port is taken
        if (ended !== null) break
        if (found && (found.html || Date.now() - first > 5000)) {
          server = await doorway(p, internet, within)
          if (over) break
          return { url: `http://127.0.0.1:${server.address().port}${url}`, dir, close, over: child.over, needs: () => (apart ? keptFrom(out) : null), said: () => out }
        }
      }
      if (ended !== null && /EADDRINUSE|address already in use|port \S+ is (already )?(in use|taken|busy|being used)/i.test(out)) throw new CantOpen(PORT_TAKEN)
      if (ended !== null && built && /^\s*usage\b/im.test(plain(out))) throw new CantOpen('It waits for a command when it starts, so it can’t be opened here.')
      if (ended === 0 && built) throw new CantOpen('It stopped right after it started, so it can’t be opened here.', undefined, apart ? keptFrom(out) : null, out)
      const words = (built && lastCry(plain(out))) || lastWords(out)
      if (ended !== null) throw new CantOpen(`It couldn’t start. ${words}`.trim(), words, apart ? keptFrom(out) : null, out)
      if (Date.now() > until) throw new CantOpen('It took too long to start.')
      await wait(300)
    }
    throw new CantOpen('It was closed.')
  } catch (e) { close(); throw e }
}

// ---------- Plain pages, which only have to be served ----------

export const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain', '.md': 'text/plain' }

export const isPage = (copy) => fs.existsSync(path.join(copy, 'index.html')) && !canStart(copy)

async function servePage(copy, { internet, signal, within }) {
  const root = fs.realpathSync(copy)
  if (internet) internet.during('app')
  const server = http.createServer((req, res) => {
    if (req.headers.host !== `127.0.0.1:${server.address().port}`) return res.writeHead(403).end()
    if (heard(req, res, internet)) return
    try {
      const wanted = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      const file = fs.realpathSync(path.join(root, wanted.endsWith('/') ? `${wanted}index.html` : wanted))
      if (!file.startsWith(root + path.sep)) throw new Error()
      const body = fs.readFileSync(file)
      res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'content-security-policy': [onlyFrom(internet), within && shownBy(within)].filter(Boolean).join('; ') })
      res.end(body)
    } catch { res.writeHead(404).end('Not found') }
  })
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))
  const close = () => { server.close(); server.closeAllConnections() }
  signal?.addEventListener('abort', close)
  return { url: `http://127.0.0.1:${server.address().port}/`, dir: root, close }
}

// Opens a version, whichever kind it is. Each one gets its own address, so a page an agent wrote can't reach Standout's buttons.
export const openCopy = (copy, options) => (isPage(copy) ? servePage(copy, options) : startVersion(copy, options))
