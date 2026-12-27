#!/usr/bin/env node
// The app. Only reachable from this computer.
//
//   node server.mjs        then open http://localhost:4100
import { execFile, fork, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { changedFiles, fileDiff, undo, useVersion } from './files.mjs'

const HERE = import.meta.dirname
const RUNS = process.env.BOTH_RUNS || path.join(HERE, 'runs')
const SETTINGS = path.join(RUNS, 'settings.json')
const PORT = Number(process.env.PORT ?? 4100)
const AGENTS = ['claude', 'codex']
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain', '.md': 'text/plain' }

const readJson = (file, other) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return other } }
fs.mkdirSync(RUNS, { recursive: true })
let settings = readJson(SETTINGS, { project: null, level: 'best', run: null, applied: [] })
const save = (change) => { settings = { ...settings, ...change }; fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2)) }

class Problem extends Error { constructor(message, status = 400) { super(message); this.status = status } }

// ---------- The current request ----------

let live = null // { child, request, steps, judging, runDir, error } while the agents work, or when they couldn't start
const result = () => (settings.run && !live ? readJson(path.join(settings.run, 'result.json')) : null)

function build(request) {
  if (live?.child) throw new Problem('A request is already being built.', 409)
  if (!request?.trim()) throw new Problem('Type what you want first.')
  if (!settings.project) throw new Problem('Choose a project folder first.')
  checkProject(settings.project)
  closePreviews()
  save({ run: null })
  const args = [settings.project, request.trim(), ...(settings.level === 'fast' ? ['--fast'] : [])]
  const child = fork(path.join(HERE, 'both.mjs'), args, { silent: true, env: { ...process.env, BOTH_RUNS: RUNS } })
  const run = live = { child, request: request.trim(), level: settings.level, steps: { claude: 'Copying your project', codex: 'Copying your project' }, judging: false, runDir: null, error: null }
  let problem = ''
  child.stdout.resume()
  child.stderr.on('data', (d) => (problem = (problem + d).slice(-1000)))
  child.on('message', (m) => {
    if (m.runDir) run.runDir = m.runDir
    if (m.agent) run.steps[m.agent] = m.step
    if (m.judging) run.judging = true
  })
  child.on('close', () => {
    if (live !== run) return // cancelled
    if (run.runDir && fs.existsSync(path.join(run.runDir, 'result.json'))) { save({ run: run.runDir }); live = null }
    else { run.child = null; run.error = problem.trim() || 'It stopped without saying why.' }
  })
}

function cancel() { const child = live?.child; live = null; child?.kill() }
process.on('exit', () => live?.child?.kill())
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0))

function finished(name) {
  const r = result()
  if (!AGENTS.includes(name) || !r?.results[name] || r.results[name].failed) throw new Problem('That version isn’t available.', 404)
  return { r, copy: r.copies[name], gitDir: path.join(settings.run, `${name}.git`) }
}

function use(name, force) {
  const { r, copy } = finished(name)
  if (fs.existsSync(path.join(settings.run, 'restore.json'))) throw new Problem('A version is already in your project. Undo it first.', 409)
  if (!fs.existsSync(r.project)) throw new Problem('The project folder has moved or was deleted.')
  const done = useVersion(r.project, settings.run, name, copy, { force })
  // Kept on this computer only, to learn how often the recommendation is the one you use.
  if (done.conflicts.length) return done
  save({ applied: [...(settings.applied ?? []), settings.run] })
  fs.writeFileSync(path.join(settings.run, 'choice.json'), JSON.stringify({ used: name, recommended: r.outcome.winner ?? null, outcome: r.outcome.kind, skipped: done.skipped, at: new Date().toISOString() }))
  return done
}

// The newest version that is still in a project, so Undo works even after you move on to another request.
function lastApplied() {
  const run = settings.applied?.findLast((dir) => fs.existsSync(path.join(dir, 'restore.json')))
  const r = run && readJson(path.join(run, 'result.json'))
  return r ? { run, project: r.project, request: r.request, name: readJson(path.join(run, 'restore.json')).name } : null
}

function takeBack(force) {
  const last = lastApplied()
  if (!last) throw new Problem('There is nothing to undo.', 409)
  if (live?.child) throw new Problem('Wait for the current request to finish, or cancel it, before undoing.', 409)
  const done = undo(last.project, last.run, { force })
  if (!done.conflicts.length) save({ applied: settings.applied.filter((run) => run !== last.run) })
  return done
}

function state() {
  const base = { project: settings.project, level: settings.level }
  if (live) return { ...base, screen: live.error ? 'error' : 'building', request: live.request, runLevel: live.level, steps: live.steps, judging: live.judging, error: live.error }
  const r = result()
  if (!r) { const last = lastApplied(); return { ...base, screen: 'home', last: last && { request: last.request, name: last.name, project: path.basename(last.project) } } }
  const point = readJson(path.join(settings.run, 'restore.json'))
  const versions = Object.fromEntries(AGENTS.map((n) => {
    const v = r.results[n]
    return [n, { failed: v.failed, model: v.model, minutes: v.minutes, files: v.files, changed: !!v.diff, note: v.note, build: v.checks.build, test: v.checks.test,
      shot: v.shots?.length ? `/api/shot/${n}?run=${path.basename(settings.run)}` : null, page: !v.failed && isPage(r.copies[n]) }]
  }))
  return { ...base, screen: point ? 'used' : 'result', request: r.request, runProject: r.project, versions, outcome: r.outcome, used: point?.name, skipped: point ? readJson(path.join(settings.run, 'choice.json'))?.skipped ?? [] : [] }
}

// ---------- Projects ----------

function checkProject(folder) {
  if (!fs.existsSync(folder)) throw new Problem('That folder doesn’t exist any more. Choose another one.')
  if (`${os.homedir()}/`.startsWith(`${fs.realpathSync(folder).replace(/\/$/, '')}/`)) throw new Problem('That folder holds your whole home folder, so the agents would see all your files. Choose one project inside it.')
  if (spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: folder }).status !== 0) throw new Problem(`${path.basename(folder)} isn’t set up with Git yet. Run “git init” in it, then choose it again.`)
}

const chooseFolder = () => new Promise((resolve, reject) => {
  execFile('osascript', ['-e', 'tell application "System Events" to activate', '-e', 'tell application "System Events" to POSIX path of (choose folder with prompt "Choose a project folder")'], { timeout: 300_000 }, (e, out) => {
    if (!e) return resolve(out.trim().replace(/(.)\/$/, '$1'))
    if (/-128/.test(e.message)) return resolve(null) // you pressed Cancel
    reject(new Problem('macOS didn’t open the folder window. Paste the folder’s path instead.'))
  })
})

function setProject(folder) {
  const full = path.resolve(folder.trim().replace(/^~(?=\/|$)/, process.env.HOME))
  checkProject(full)
  save({ project: fs.realpathSync(full) })
}

// ---------- Opening a finished page ----------
// Each version gets its own address, so a page an agent wrote can't reach this app's buttons.

const isPage = (copy) => fs.existsSync(path.join(copy, 'index.html')) && !Object.keys(readJson(path.join(copy, 'package.json'), {})?.scripts ?? {}).some((s) => s === 'start' || s === 'dev')
const previews = new Map()
function closePreviews() { for (const s of previews.values()) { s.close(); s.closeAllConnections() } previews.clear() }

async function openPage(name) {
  const { copy } = finished(name)
  if (!isPage(copy)) throw new Problem('This version isn’t a plain web page, so it can’t be opened here yet.')
  if (!previews.has(copy)) {
    const root = fs.realpathSync(copy)
    const server = http.createServer((req, res) => {
      if (req.headers.host !== `127.0.0.1:${server.address().port}`) return res.writeHead(403).end()
      try {
        const wanted = decodeURIComponent(new URL(req.url, 'http://x').pathname)
        const file = fs.realpathSync(path.join(root, wanted.endsWith('/') ? `${wanted}index.html` : wanted))
        if (!file.startsWith(root + path.sep)) throw new Error()
        const body = fs.readFileSync(file)
        res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:" }) // no internet here either
        res.end(body)
      } catch { res.writeHead(404).end('Not found') }
    })
    await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))
    previews.set(copy, server)
  }
  return { url: `http://127.0.0.1:${previews.get(copy).address().port}/` }
}

const openEditor = (name) => new Promise((resolve, reject) => {
  const { r, copy } = finished(name)
  const folder = fs.existsSync(path.join(settings.run, 'restore.json')) ? r.project : copy // once it's used, your project is the real one
  execFile('open', ['-a', 'Visual Studio Code', folder], (e) => (e ? reject(new Problem('VS Code didn’t open. Is it installed?')) : resolve({})))
})

// ---------- Requests from the page ----------

const actions = {
  project: async ({ folder }) => { const f = folder ?? await chooseFolder(); if (f) setProject(f) },
  level: ({ level }) => { if (!['best', 'fast'].includes(level)) throw new Problem('Unknown level.'); save({ level }) },
  build: ({ request }) => build(request),
  stop: ({ name }) => { if (AGENTS.includes(name) && live?.child?.connected) live.child.send({ stop: name }) },
  cancel,
  fresh: () => { if (live?.child) throw new Problem('A request is still being built.', 409); live = null; closePreviews(); save({ run: null }) },
  use: ({ name, force }) => use(name, force === true),
  undo: ({ force }) => takeBack(force === true),
  open: ({ name }) => openPage(name),
  editor: ({ name }) => openEditor(name),
}

async function readBody(req) {
  let text = ''
  for await (const part of req) { text += part; if (text.length > 1_000_000) throw new Problem('That request is too long.', 413) }
  return JSON.parse(text || '{}')
}

const server = http.createServer(async (req, res) => {
  const send = (status, body, type = 'application/json') => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com" }).end(type === 'application/json' ? JSON.stringify(body) : body)
  try {
    const port = server.address().port
    // Other websites open in your browser must not be able to read or press anything here.
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) throw new Problem('Not allowed.', 403)
    const url = new URL(req.url, `http://${req.headers.host}`)
    const [, api, what, name] = url.pathname.split('/')
    if (req.method === 'POST') {
      if (req.headers.origin !== url.origin || !req.headers['content-type']?.startsWith('application/json')) throw new Problem('Not allowed.', 403)
      if (api !== 'api' || !Object.hasOwn(actions, what)) throw new Problem('Not found.', 404)
      const reply = await actions[what](await readBody(req))
      return send(200, { ...reply, state: state() })
    }
    if (url.pathname === '/api/state') return send(200, state())
    if (api === 'api' && what === 'shot') { finished(name); return send(200, fs.readFileSync(path.join(settings.run, 'screens', `${name}-desktop.png`)), 'image/png') }
    if (api === 'api' && what === 'code') {
      const { copy, gitDir } = finished(name)
      const files = changedFiles(gitDir, copy)
      const file = url.searchParams.get('file')
      if (file === null) return send(200, files)
      if (!files.some((f) => f.path === file)) throw new Problem('Not found.', 404)
      return send(200, fileDiff(gitDir, copy, file))
    }
    const page = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' }[url.pathname]
    if (!page) throw new Problem('Not found.', 404)
    send(200, fs.readFileSync(path.join(HERE, 'app', page)), `${TYPES[path.extname(page)]}; charset=utf-8`)
  } catch (e) {
    if (!(e instanceof Problem)) console.error(e)
    send(e.status ?? 500, { error: e.message })
  }
})
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. The app may already be running at http://localhost:${PORT}` : e.message); process.exit(1) })
server.listen(PORT, '127.0.0.1', () => console.log(`Both is ready: http://localhost:${server.address().port}`))
