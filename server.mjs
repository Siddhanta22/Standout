#!/usr/bin/env node
// The app. Only reachable from this computer.
//
//   node server.mjs        then open http://localhost:4100
import { execFile, fork, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { base, lostBase, remember } from './conversation.mjs'
import { alongside, changedFiles, fileDiff, leaveOut, undo, useVersion } from './files.mjs'
import { CantOpen, canStart, installer, newPackages, startVersion } from './open.mjs'
import { editor, folderWindows, fromWindow, holdsHome, missing, tooWide } from './system.mjs'

const HERE = import.meta.dirname
const RUNS = process.env.BOTH_RUNS || path.join(HERE, 'runs')
const SETTINGS = path.join(RUNS, 'settings.json')
const PORT = Number(process.env.PORT ?? 4100)
const AGENTS = ['claude', 'codex']
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain', '.md': 'text/plain' }

const readJson = (file, other) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return other } }
fs.mkdirSync(RUNS, { recursive: true })
let settings = readJson(SETTINGS, { project: null, level: 'best', chat: null, who: null, applied: [] })
const save = (change) => { settings = { ...settings, ...change }; fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2)) }

class Problem extends Error { constructor(message, status = 400) { super(message); this.status = status } }

// ---------- The current request ----------

let live = null // { child, id, request, names, steps, judging, error } while the agents work, or when they couldn't start
// Folder names start with the time, down to the millisecond (older ones only to the second).
const startedAt = (id) => id.replace(/T(\d\d)-(\d\d)-(\d\d)(?:-(\d{3})(?=-))?.*/, (_, h, m, s, ms = '000') => `T${h}:${m}:${s}.${ms}Z`)
const dirOf = (id) => path.join(RUNS, id)
const agentsOf = (who) => (who === 'all' ? AGENTS : [who])

// A finished request never changes, so the big file is read once. What was used or undone is read every time.
const cache = new Map()
function readRun(id) {
  if (id === live?.id) return null
  if (!cache.has(id)) {
    const r = readJson(path.join(dirOf(id), 'result.json')), turn = readJson(path.join(dirOf(id), 'turn.json'), {})
    if (!r?.outcome || turn.cancelled) return null
    const results = Object.fromEntries(Object.entries(r.results).map(([n, v]) => [n, { failed: v.failed, diff: !!v.diff, note: v.note, model: v.model, minutes: v.minutes, files: v.files, build: v.checks.build, test: v.checks.test, shot: !!v.shots?.length }]))
    if (r.outcome.kind === 'failed' && Object.values(r.results).every((v) => v.failed === 'you stopped it')) r.outcome.stopped = true
    cache.set(id, { id, chat: turn.chat ?? id, who: turn.who ?? 'all', from: turn.from ?? null, on: turn.on ?? [], added: turn.added ?? null, also: turn.also ?? null,
      request: r.request, project: r.project, copies: r.copies, outcome: r.outcome, results, at: startedAt(id) })
  }
  const used = readJson(path.join(dirOf(id), 'restore.json'))?.name ?? null, choice = readJson(path.join(dirOf(id), 'choice.json'))
  return { ...cache.get(id), used, undone: !used && !!choice, skipped: used ? choice?.skipped ?? [] : [] }
}
const allRuns = () => fs.readdirSync(RUNS).filter((id) => /^\d{4}-/.test(id)).sort().map(readRun).filter(Boolean)
const turnsOf = (chat) => (chat ? allRuns().filter((t) => t.chat === chat) : [])
function findRun(id) {
  const t = /^\d{4}-[\w-]+$/.test(id) ? readRun(id) : null
  if (!t) throw new Problem('That request isn’t available any more.', 404)
  return t
}
function finished(id, name) {
  const t = findRun(id)
  if (!AGENTS.includes(name) || !t.results[name] || t.results[name].failed) throw new Problem('That version isn’t available.', 404)
  return { t, copy: t.copies[name], gitDir: path.join(dirOf(id), `${name}.git`) }
}
// Your answer for this project: true, false, or null when you haven't been asked yet.
const allowed = (project) => settings.internet?.[project] ?? null
// With a project, only a build in that same project is in the way.
const idle = (project) => {
  if (project && installing.has(project)) throw new Problem('Packages are still being installed. Try again in a moment.', 409)
  if (live?.child && (!project || project === live.project)) throw new Problem('A request is still being built. Wait for it, or cancel it first.', 409)
}

// ---------- Building ----------

// Who gets the next request: your own pick, or else the agent whose version you're going on with.
function nextAgent(turns) {
  const last = turns.at(-1)
  return settings.who ?? (last ? last.used ?? base(turns).from?.name ?? last.who : 'all')
}

function build(request) {
  idle()
  if (typeof request !== 'string' || !request.trim()) throw new Problem('Type what you want first.')
  const turns = turnsOf(settings.chat)
  const project = turns.at(-1)?.project ?? settings.project
  if (!project) throw new Problem('Choose a project folder first.')
  const { from, choose } = base(turns)
  if (choose) throw new Problem('Choose one of the versions above first, so the agents know which one to change.')
  start({ request: request.trim(), project, who: nextAgent(turns), from, memory: remember(turns.filter((t) => !t.outcome.stopped), from),
    on: from ? turns.find((t) => t.id === from.run).on : turns.filter((t) => t.used).map((t) => t.id) })
}

// The other agent does the same request from the same starting point, then both are judged.
function also(id) {
  idle()
  const t = findRun(id), turns = turnsOf(t.chat), done = AGENTS.filter((n) => t.results[n]?.diff && !t.results[n].failed)
  if (t.chat !== settings.chat || turns.at(-1).id !== id || t.used || done.length !== 1) throw new Problem('That isn’t possible for this request any more.', 409)
  const old = readJson(path.join(dirOf(id), 'turn.json'), {})
  start({ request: t.request, project: t.project, who: 'all', from: t.from, also: id, added: AGENTS.find((n) => n !== done[0]), memory: old.memory ?? '', on: t.on, internet: !!old.internet })
}

function start({ from, also: other, ...job }) {
  setProject(job.project)
  const needs = missing()
  if (needs) throw new Problem(needs)
  const id = `${new Date().toISOString().slice(0, 23).replace(/[:.]/g, '-')}-${randomBytes(2).toString('hex')}`
  fs.mkdirSync(dirOf(id))
  save({ chat: settings.chat ?? id })
  fs.writeFileSync(path.join(dirOf(id), 'turn.json'), JSON.stringify({ internet: allowed(job.project) === true, ...job, chat: settings.chat, level: settings.level, from: from ?? null, also: other ?? null }))
  const child = fork(path.join(HERE, 'both.mjs'), ['--run', dirOf(id)], { silent: true, env: { ...process.env, BOTH_RUNS: RUNS, STANDOUT_PORT: String(server.address().port) } })
  const names = agentsOf(job.who)
  const run = live = { child, id, chat: settings.chat, project: job.project, request: job.request, added: job.added ?? null, names, judging: false, error: null,
    steps: Object.fromEntries(names.map((n) => [n, job.added && n !== job.added ? 'Finished' : 'Copying your project'])) }
  // When each agent started and ended, and what it has done so far, for the page.
  const working = names.filter((n) => run.steps[n] !== 'Finished')
  Object.assign(run, { started: Object.fromEntries(working.map((n) => [n, Date.now()])), ended: {}, judgingSince: null, did: Object.fromEntries(working.map((n) => [n, []])) })
  const add = (n, entry) => { run.did[n]?.push({ at: Date.now() - run.started[n], ...entry }); if (run.did[n]?.length > 500) run.did[n].shift() }
  let problem = ''
  child.stdout.resume()
  child.stderr.on('data', (d) => (problem = (problem + d).slice(-1000)))
  child.on('message', (m) => {
    if (m.did) add(m.by, m.did)
    if (m.step) {
      run.steps[m.agent] = m.step
      if (['Finished', 'Stopped'].includes(m.step)) run.ended[m.agent] ??= Date.now()
      else add(m.agent, { step: m.step })
    }
    if (m.judging) { run.judging = true; run.judgingSince = Date.now() }
  })
  child.on('close', () => {
    if (live !== run) return // cancelled
    if (fs.existsSync(path.join(dirOf(id), 'result.json'))) live = null
    else { run.child = null; run.error = problem.trim() || 'It stopped without saying why.' }
    ended({ id, chat: run.chat, request: run.request, outcome: readRun(id)?.outcome ?? null })
  })
}

// Pages wait here for a build to end. A browser slows down timers in a hidden tab, but not an answer it's waiting for.
const waiting = new Set()
function ended(what) { for (const res of waiting) res.end(JSON.stringify(what)); waiting.clear() }
function waitForEnd(res) {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  if (!live?.child) return res.end('null')
  res.flushHeaders()
  waiting.add(res)
  res.on('close', () => waiting.delete(res))
}

// Ends the build with what's already finished: the other agents stop, and so do the judges.
function finishNow() {
  if (!live?.child?.connected || !Object.values(live.steps).includes('Finished')) throw new Problem('Nothing is finished yet.', 409)
  for (const n of live.names) if (live.steps[n] !== 'Finished') live.child.send({ stop: n })
  live.child.send({ stop: 'judges' })
}

function cancel() {
  if (!live) return
  const { child, id, chat } = live, file = path.join(dirOf(id), 'turn.json')
  fs.writeFileSync(file, JSON.stringify({ ...readJson(file, {}), cancelled: true })) // so half-judged results never show up
  live = null
  child?.kill()
  ended(null)
  if (settings.chat === chat && !turnsOf(chat).length) save({ chat: null })
}
process.on('exit', () => { live?.child?.kill(); for (const key of previews.keys()) closePreview(key) })
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0))

// ---------- Using and undoing ----------

function use(id, name, force) {
  const { t, copy } = finished(id, name)
  idle(t.project)
  if (t.used) throw new Problem('A version is already in your project. Undo it first.', 409)
  if (!fs.existsSync(t.project)) throw new Problem('The project folder has moved or was deleted.')
  if (lostBase(t, turnsOf(t.chat))) throw new Problem('This version builds on an earlier one that you’ve since undone. Use that one first.', 409)
  const done = useVersion(t.project, dirOf(id), name, copy, { force })
  if (done.conflicts.length) return done
  save({ applied: [...(settings.applied ?? []).filter((dir) => dir !== dirOf(id)), dirOf(id)], who: null })
  // Kept on this computer only, to learn how often the recommendation is the one you use.
  fs.writeFileSync(path.join(dirOf(id), 'choice.json'), JSON.stringify({ used: name, recommended: t.outcome.winner ?? null, outcome: t.outcome.kind, skipped: done.skipped, at: new Date().toISOString() }))
  return done
}

// Versions still in a project, newest last. Only the newest one in each project can be undone.
const applied = () => (settings.applied ?? []).map((dir) => readRun(path.basename(dir))).filter((t) => t?.used)
const canUndo = (t, all = applied()) => all.findLast((x) => x.project === t.project)?.id === t.id

function takeBack(id, force) {
  const t = findRun(id)
  idle(t.project)
  if (!t.used) throw new Problem('There is nothing to undo.', 409)
  if (!canUndo(t)) throw new Problem('A newer version was added after this one. Undo that one first.', 409)
  const done = undo(t.project, dirOf(id), { force })
  if (!done.conflicts.length) save({ applied: settings.applied.filter((dir) => dir !== dirOf(id)) })
  return done
}

// ---------- What the page shows ----------

// Every conversation, newest first, including one whose first request is still being built.
function listChats(runs) {
  // Attempts you stopped don't count, and a conversation with nothing else is only listed while it's open.
  const chats = Object.values(Object.groupBy(runs, (t) => t.chat)).filter((turns) => turns[0].chat === settings.chat || turns.some((t) => !t.outcome.stopped)).map((all) => {
    const kept = all.filter((t) => !t.outcome.stopped), turns = kept.length ? kept : all.slice(-1), last = turns.at(-1)
    return { id: last.chat, request: turns[0].request, count: turns.length, project: path.basename(last.project), kind: last.outcome.kind, winner: last.outcome.winner ?? null, stopped: !!last.outcome.stopped, used: turns.findLast((t) => t.used)?.used ?? null, at: last.at, building: false }
  })
  if (live) {
    let chat = chats.find((c) => c.id === live.chat)
    if (!chat) chats.push(chat = { id: live.chat, request: live.request, count: 0, project: path.basename(live.project), kind: 'failed', winner: null, used: null })
    Object.assign(chat, { count: chat.count + 1, at: startedAt(live.id), building: !!live.child })
  }
  return chats.sort((a, b) => (a.at < b.at ? 1 : -1))
}

// A build carries on while you look at something else.
function leave(chat) {
  if (!live?.child) live = null
  save({ chat, who: null })
}
function reopen(id) {
  if (!turnsOf(id).length && live?.chat !== id) throw new Problem('That conversation isn’t available any more.', 404)
  if (id !== settings.chat) leave(id)
}

// Removes a conversation's saved versions for good. Your project isn't touched.
function deleteChat(id) {
  if (typeof id !== 'string' || !/^\d{4}-[\w-]+$/.test(id)) throw new Problem('That conversation isn’t available any more.', 404)
  if (live?.chat === id && live.child) throw new Problem('This conversation is still building. Cancel it first.', 409)
  const mine = fs.readdirSync(RUNS).filter((run) => /^\d{4}-/.test(run) && (readJson(path.join(dirOf(run), 'turn.json'), {}).chat ?? run) === id)
  if (!mine.length) throw new Problem('That conversation isn’t available any more.', 404)
  if (live?.chat === id) live = null
  for (const [key, p] of previews) if (mine.includes(p.run)) closePreview(key)
  save({ applied: (settings.applied ?? []).filter((dir) => !mine.includes(path.basename(dir))), ...(settings.chat === id && { chat: null, who: null }) })
  for (const run of mine) { fs.rmSync(dirOf(run), { recursive: true, force: true }); cache.delete(run) }
}

function show(t, turns, undoable) {
  const versions = Object.fromEntries(Object.entries(t.results).map(([n, { diff, shot, ...v }]) => [n, { ...v, changed: diff, shot: shot ? `/api/shot/${t.id}/${n}` : null, page: !v.failed && (isPage(t.copies[n]) || canStart(t.copies[n])) }]))
  return { id: t.id, request: t.request, added: t.added, versions, outcome: t.outcome, used: t.used, undone: t.undone, skipped: t.skipped,
    canUndo: !!t.used && canUndo(t, undoable), needs: t.used && canUndo(t, undoable) ? needs(t) : [], continued: turns.find((x) => x.from?.run === t.id)?.from.name ?? null, compared: turns.find((x) => x.also === t.id)?.added ?? null, includes: !!t.from, lost: !t.used && lostBase(t, turns) }
}

function state() {
  const runs = allRuns(), turns = runs.filter((t) => t.chat === settings.chat), here = live?.chat === settings.chat ? live : null
  const project = turns.at(-1)?.project ?? here?.project ?? settings.project
  const common = { project, internet: project ? allowed(project) : null, level: settings.level, who: nextAgent(turns), chat: settings.chat, chats: listChats(runs), building: live?.child ? { chat: live.chat, request: live.request } : null }
  if (!turns.length && !here) {
    const last = applied().at(-1)
    return { ...common, chat: null, screen: 'home', last: last ? { id: last.id, request: last.request, name: last.used, project: path.basename(last.project) } : null }
  }
  const undoable = applied(), { from, choose } = base(turns)
  return { ...common, screen: 'chat', from: from?.name ?? null, choose: !!choose, turns: turns.map((t) => show(t, turns, undoable)),
    live: here && { request: here.request, added: here.added, names: here.names, steps: here.steps, judging: here.judging, error: here.error, started: here.started, ended: here.ended, judgingSince: here.judgingSince } }
}

// ---------- Projects ----------

const repoOf = (folder) => { const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: folder, encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null }

let choosing = null // one folder window at a time, even with two tabs open
const ask = (command, args) => new Promise((resolve) => execFile(command, args, { timeout: 300_000 }, (error, out, err) => resolve({ error, err, answer: out.trim().replace(/(.)\/$/, '$1') })))
async function openWindow() {
  const start = settings.project && fs.existsSync(path.dirname(settings.project)) ? path.dirname(settings.project) : os.homedir()
  for (const [command, args] of folderWindows(start)) {
    const { error, err, answer } = await ask(process.env.FOLDER_WINDOW || command, args)
    if (!error) return answer ? { folder: fromWindow(answer) } : {}
    if (error.killed || /-128/.test(err) || (command !== 'osascript' && error.code === 1 && !/display/i.test(err))) return {} // you pressed Cancel, or left it open for 5 minutes
  }
  return { typePath: true } // no folder window on this system, so the page asks for the path
}
const chooseFolder = () => (choosing ??= openWindow().finally(() => { choosing = null }))

// Any folder will do: if it has no Git history of its own, it gets one. Files in it aren't touched.
function setProject(chosen) {
  const full = path.resolve(chosen.trim().replace(/^~(?=\/|$)/, os.homedir()))
  if (!fs.existsSync(full)) throw new Problem('That folder doesn’t exist any more. Choose another one.')
  const folder = fs.realpathSync(full), name = path.basename(folder)
  if (tooWide(folder) === 'home') throw new Problem('That folder holds your whole home folder, so the agents would see all your files. Choose one project inside it.')
  if (tooWide(folder)) throw new Problem(`${name} holds more than one project, so the agents would see all of it. Choose or make a folder inside it.`)
  const repo = repoOf(folder)
  const setUp = !repo || holdsHome(repo) // a home folder kept in Git doesn't count as this project's own
  if (setUp) {
    spawnSync('git', ['init', '-q'], { cwd: folder })
    if (repoOf(folder) !== folder) throw new Problem(`Git couldn’t be set up in ${name}. Check that Git is installed and that you can change files in that folder.`)
  }
  save({ project: folder })
  return { chosen: name, setUp }
}

// ---------- Opening a finished page ----------
// Each version gets its own address, so a page an agent wrote can't reach this app's buttons.

const isPage = (copy) => fs.existsSync(path.join(copy, 'index.html')) && !Object.keys(readJson(path.join(copy, 'package.json'), {})?.scripts ?? {}).some((s) => s === 'start' || s === 'dev')
const previews = new Map() // copy -> { run, ready, close }
const MOST_OPEN = 4
function closePreview(key) { const p = previews.get(key); previews.delete(key); p?.close() }

// Private settings such as .env are never in a copy, so parts of it may not work there.
const hasKeys = (project) => { try { return fs.readdirSync(project).some((f) => /^\.env(\.|$)/i.test(f) && leaveOut(f)) } catch { return false } }

async function openVersion(id, name) {
  const { t, copy } = finished(id, name), internet = allowed(t.project) === true
  if (previews.has(copy) && previews.get(copy).internet !== internet) closePreview(copy) // you changed your mind since
  if (!previews.has(copy)) {
    if (!isPage(copy) && !canStart(copy)) throw new Problem('This version has no page to open. You can read its code instead.')
    while (previews.size >= MOST_OPEN) closePreview(previews.keys().next().value)
    const stop = new AbortController(), p = { run: id, internet, close: () => stop.abort() }
    previews.set(copy, p)
    p.ready = isPage(copy) ? servePage(copy, internet, stop.signal) : startVersion(copy, { internet, hidden: [], block: server.address().port, signal: stop.signal })
    const gone = () => { if (previews.get(copy) === p) closePreview(copy) }
    p.ready.then((r) => r.over?.then(gone), gone)
  }
  try { return { url: (await previews.get(copy).ready).url, keys: canStart(copy) && hasKeys(t.project) } } catch (e) { throw e instanceof CantOpen ? new Problem(e.message) : e }
}

async function servePage(copy, internet, signal) {
    const root = fs.realpathSync(copy)
    const server = http.createServer((req, res) => {
      if (req.headers.host !== `127.0.0.1:${server.address().port}`) return res.writeHead(403).end()
      try {
        const wanted = decodeURIComponent(new URL(req.url, 'http://x').pathname)
        const file = fs.realpathSync(path.join(root, wanted.endsWith('/') ? `${wanted}index.html` : wanted))
        if (!file.startsWith(root + path.sep)) throw new Error()
        const body = fs.readFileSync(file)
        res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
          ...(!internet && { 'content-security-policy': "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:" }) }) // no internet here either
        res.end(body)
      } catch { res.writeHead(404).end('Not found') }
    })
    await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))
    signal.addEventListener('abort', () => { server.close(); server.closeAllConnections() })
    return { url: `http://127.0.0.1:${server.address().port}/` }
}

// ---------- New packages, once a version is in your project ----------

const installing = new Set()
function needs(t) {
  const { applied, backup } = readJson(path.join(dirOf(t.id), 'restore.json'), {})
  return applied && 'package.json' in applied ? newPackages(t.project, backup, t.copies[t.used]) : []
}
async function install(id) {
  const t = findRun(id)
  idle(t.project)
  if (!t.used || !needs(t).length) throw new Problem('There is nothing to install.', 409)
  if (installing.has(t.project)) throw new Problem('It’s already installing.', 409)
  const { lock, command, args } = installer(t.project)
  installing.add(t.project)
  try {
    await alongside(t.project, dirOf(id), lock, () => new Promise((ok, no) => execFile(command, args, { cwd: t.project, timeout: 600_000, maxBuffer: 1 << 26 }, (e, out, err) => (e
      ? no(new Problem(e.code === 'ENOENT' ? `${command} isn’t installed on this computer.` : `It didn’t install. ${err.trim().split('\n').filter((l) => /error/i.test(l)).slice(0, 2).join(' ').slice(0, 300)}`)) : ok()))))
  } finally { installing.delete(t.project) }
}

const openEditor = (id, name) => new Promise((resolve, reject) => {
  const { t, copy } = finished(id, name)
  const folder = t.used ? t.project : copy // once it's used, your project is the real one
  execFile(...editor(folder), (e) => (e ? reject(new Problem('VS Code didn’t open. Is it installed?')) : resolve({})))
})

// ---------- Requests from the page ----------

const actions = {
  project: async ({ folder }) => {
    const r = folder ? { folder } : await chooseFolder()
    return r.folder ? setProject(r.folder) : r
  },
  level: ({ level }) => { if (!['best', 'fast'].includes(level)) throw new Problem('Unknown level.'); save({ level }) },
  internet: ({ allow }) => {
    const { project } = state()
    if (!project || typeof allow !== 'boolean') throw new Problem('Choose a project first.')
    save({ internet: { ...settings.internet, [project]: allow } })
  },
  who: ({ who }) => { if (!['all', ...AGENTS].includes(who)) throw new Problem('Unknown agent.'); save({ who }) },
  build: ({ request }) => build(request),
  also: ({ run }) => also(run),
  stop: ({ name }) => { if (AGENTS.includes(name) && live?.child?.connected) live.child.send({ stop: name }) },
  finish: finishNow,
  cancel,
  fresh: () => leave(null),
  reopen: ({ id }) => reopen(id),
  delete: ({ id }) => deleteChat(id),
  use: ({ run, name, force }) => use(run, name, force === true),
  undo: ({ run, force }) => takeBack(run, force === true),
  open: ({ run, name }) => openVersion(run, name),
  install: ({ run }) => install(run),
  editor: ({ run, name }) => openEditor(run, name),
}

async function readBody(req) {
  let text = ''
  for await (const part of req) { text += part; if (text.length > 1_000_000) throw new Problem('That request is too long.', 413) }
  return JSON.parse(text || '{}')
}

const server = http.createServer(async (req, res) => {
  const send = (status, body, type = 'application/json', keep = 'no-store') => res.writeHead(status, { 'content-type': type, 'cache-control': keep, 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com" }).end(type === 'application/json' ? JSON.stringify(body) : body)
  try {
    const port = server.address().port
    // Other websites open in your browser must not be able to read or press anything here.
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) throw new Problem('Not allowed.', 403)
    const url = new URL(req.url, `http://${req.headers.host}`)
    const [, api, what, run, name] = url.pathname.split('/')
    if (req.method === 'POST') {
      if (req.headers.origin !== url.origin || !req.headers['content-type']?.startsWith('application/json')) throw new Problem('Not allowed.', 403)
      if (api !== 'api' || !Object.hasOwn(actions, what)) throw new Problem('Not found.', 404)
      const reply = await actions[what](await readBody(req))
      return send(200, { ...reply, state: state() })
    }
    if (url.pathname === '/api/state') return send(200, state())
    if (url.pathname === '/api/ending') return waitForEnd(res)
    if (api === 'api' && what === 'did') {
      if (!live || !Object.hasOwn(live.did, run)) throw new Problem('Nothing to show.', 404)
      return send(200, live.did[run])
    }
    if (api === 'api' && what === 'shot') { finished(run, name); return send(200, fs.readFileSync(path.join(dirOf(run), 'screens', `${name}-desktop.png`)), 'image/png', 'private, max-age=86400') }
    if (api === 'api' && what === 'code') {
      const { copy, gitDir } = finished(run, name)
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
server.listen(PORT, '127.0.0.1', () => console.log(`Standout is ready: http://localhost:${server.address().port}`))
