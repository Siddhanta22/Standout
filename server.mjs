#!/usr/bin/env node
// The app. Only reachable from this computer.
//
//   node server.mjs        then open http://localhost:4100
import { execFile, fork, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { NAMES, ALL, agentsOf, forPage } from './agents.mjs'
import { base, cameWith, inFull, lostBase, notAdded, readNote, remember } from './conversation.mjs'
import { contenders, decide, points } from './outcome.mjs'
import { alongside, changedFiles, clashIn, fileDiff, hasKeys, hash, unchanged, undo, useVersion, wentIn } from './files.mjs'
import { SIDES } from './telling.mjs'
import { openGate } from './gate.mjs'
import { CantOpen, PORT_TAKEN, TYPES, canStart, installer, isPage, newPackages, openCopy } from './open.mjs'
import { awake } from './awake.mjs'
import { readUsage } from './usage.mjs'
import { needsSetting } from './trying.mjs'
import { BODY_LIMIT, readFiles, saveFiles } from './attached.mjs'
import { mightBeVague, soundsAsked } from './asking.mjs'
import { isPicture } from './app/kinds.js'
import { canOpen, spareCopy } from './reading.mjs'
import { cleanEnv, editor, findAgent, folderWindows, fromWindow, holdsHome, markOf, missing, movedTo, sandboxed, signInScript, tooWide } from './system.mjs'
import { newlyListed, idOf, packagesIn, problems, stillToCome, workOut } from './guard.mjs'
import { caches } from './testing.mjs'

const HERE = import.meta.dirname
const RUNS = process.env.BOTH_RUNS || path.join(HERE, 'runs')
const SETTINGS = path.join(RUNS, 'settings.json')
const PORT = Number(process.env.PORT ?? 4100)

const readJson = (file, other) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return other } }
fs.mkdirSync(RUNS, { recursive: true })
let settings = readJson(SETTINGS, { project: null, level: 'best', chat: null, who: null, applied: [] })
// What you're looking at is each tab's own: its conversation, the folder for a new one, and who builds next. The settings keep the last one, to open with next time.
const tabs = new Map(), tab = new AsyncLocalStorage(), OWN = ['chat', 'project', 'startNew', 'who']
const view = () => tab.getStore() ?? settings
const own = (from) => Object.fromEntries(OWN.map((k) => [k, from[k] ?? null]))
const save = (change) => {
  const mine = tab.getStore()
  if (mine) for (const k of OWN) if (k in change) mine[k] = change[k]
  keep(change)
}
const keep = (change) => { settings = { ...settings, ...change }; fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2)) }

class Problem extends Error { constructor(message, status = 400) { super(message); this.status = status } }

// ---------- What is being built ----------

// Conversation -> { child, id, request, names, steps, judging, error } while its agents work, or when they couldn't start.
const lives = new Map()
const liveHere = () => lives.get(view().chat) ?? null
const liveRun = (id) => [...lives.values()].find((r) => r.id === id) ?? null
const isBusy = (chat) => !!lives.get(chat)?.child
// Conversation -> a version being fitted into a project that changed in the same place, or what it still has to ask or tell you.
const fits = new Map()
const isFitting = (chat) => { const f = fits.get(chat); return !!f?.child && !f.asks }
// Folder names start with the time, down to the millisecond (older ones only to the second).
const startedAt = (id) => id.replace(/T(\d\d)-(\d\d)-(\d\d)(?:-(\d{3})(?=-))?.*/, (_, h, m, s, ms = '000') => `T${h}:${m}:${s}.${ms}Z`)
const dirOf = (id) => path.join(RUNS, id)

// What the page needs to know about one version.
// What a version said when it couldn't start, for the agent that has to fix it.
const crashOf = (v) => { const t = v.tried?.find((x) => x.what === 'It opens' && x.worked === 'no'); return t && t.saw.replace(/^It couldn’t start\.\s*/, '') }
const brief = (v) => ({ failed: v.failed, missed: v.missed, out: !!v.out, back: v.back ?? null, crash: crashOf(v), unavailable: !!v.unavailable, diff: !!v.diff, note: v.said ?? v.note, start: v.start, model: v.model, minutes: v.minutes, files: v.files, packages: v.packages ?? null, added: v.guard?.added ?? [], left: v.guard?.left ?? [], build: v.checks.build, test: v.checks.test, testWhy: v.checks.testWhy, buildWhy: v.checks.buildWhy, file: v.file ?? null, made: v.made ?? [], shot: v.file ? (v.file.picture ? 'file' : null) : v.shots?.length ? (v.shots.some((f) => f.endsWith('-used.png')) ? 'used' : 'desktop') : null, tried: v.tried ?? [] })

// A finished request never changes, so the big file is read once. What was used or undone is read every time.
const cache = new Map()
function readRun(id) {
  if (liveRun(id)) return null
  if (!cache.has(id)) {
    const r = readJson(path.join(dirOf(id), 'result.json')), turn = readJson(path.join(dirOf(id), 'turn.json'), {})
    if (!r?.outcome || r.judging || turn.cancelled) return null
    const results = Object.fromEntries(Object.entries(r.results).map(([n, v]) => [n, brief(v)]))
    if (r.outcome.kind === 'close') r.outcome = decide(r.results, r.verdicts, r.before) // saved before every result had a suggestion
    if (r.outcome.kind === 'failed' && Object.values(r.results).every((v) => v.failed === 'you stopped it')) r.outcome.stopped = true
    if (r.outcome.kind === 'failed' && Object.values(r.results).every((v) => v.unavailable)) r.outcome.unavailable = true
    // Whoever ran out of usage, the first one back at the front. Their work so far is kept.
    if (r.outcome.kind === 'failed' && Object.values(r.results).some((v) => v.out)) r.outcome.out = Object.keys(r.results).filter((n) => r.results[n].out).sort((a, b) => (r.results[a].back ?? Infinity) - (r.results[b].back ?? Infinity) || 0)
    cache.set(id, { id, chat: turn.chat ?? id, who: agentsOf(turn.who), ticked: turn.ticked ?? null, from: turn.from ?? null, on: turn.on ?? [], added: turn.added ?? null, also: turn.also ?? null, recheck: turn.recheck ?? null, continues: turn.continues ?? null, files: turn.files ?? [], notes: turn.notes ?? [], asked: turn.asked ?? null,
      request: r.request, project: r.project, copies: r.copies, outcome: r.outcome, points: Object.fromEntries(Object.keys(results).map((n) => [n, points(r.verdicts, n, contenders(r.results, r.before))])), results, at: startedAt(id), ended: fs.statSync(path.join(dirOf(id), 'result.json')).mtimeMs })
  }
  const used = readJson(path.join(dirOf(id), 'restore.json'))?.name ?? null, choice = readJson(path.join(dirOf(id), 'choice.json'))
  return { ...cache.get(id), used, undone: used ? null : choice?.used ?? null, fitted: used ? choice?.fitted ?? null : null, together: used && choice?.fitted?.place && fs.existsSync(path.join(dirOf(id), choice.fitted.place, 'copy')) ? path.join(dirOf(id), choice.fitted.place) : null, skipped: used ? choice?.skipped ?? [] : [] }
}
const allRuns = () => fs.readdirSync(RUNS).filter((id) => /^\d{4}-/.test(id)).sort().map(readRun).filter(Boolean)
  .filter((t, _, all) => !all.some((x) => x.recheck === t.id && x.outcome.kind !== 'failed')) // checked again, so the new one takes its place
  .filter((t, _, all) => !all.some((x) => x.continues === t.id && (x.outcome.kind !== 'failed' || x.outcome.out))) // and so does one that went on from it
const turnsOf = (chat) => (chat ? allRuns().filter((t) => t.chat === chat) : [])
function findRun(id) {
  const t = /^\d{4}-[\w-]+$/.test(id) ? readRun(id) : null
  if (!t) throw new Problem('That request isn’t available any more.', 404)
  return t
}
// A version that's finished while the rest of its build isn't.
function early(live, name) {
  if (live.steps[name] !== 'Finished') return null
  return (live.ready[name] ??= readJson(path.join(dirOf(live.id), `ready-${name}.json`), null))
}
function finished(id, name) {
  const live = liveRun(id)
  if (live) {
    const v = ALL.includes(name) ? early(live, name) : null
    if (!v) throw new Problem('That version isn’t finished yet.', 404)
    return { t: { id, project: live.project, copies: { [name]: v.copy }, results: { [name]: brief(v.result) }, used: null }, copy: v.copy, gitDir: path.join(dirOf(id), `${name}.git`) }
  }
  const t = findRun(id)
  if (!ALL.includes(name) || !t.results[name] || t.results[name].failed) throw new Problem('That version isn’t available.', 404)
  return { t, copy: t.together && t.used === name ? path.join(t.together, 'copy') : t.copies[name], gitDir: path.join(dirOf(id), `${name}.git`) } // once it's fitted together, that's the one in your project
}
// Whether a build's own process is there, maybe started by a second Standout. After a restart its number can belong to something else.
function stillRuns(id) {
  const pid = readJson(path.join(dirOf(id), 'pid.json'), null)
  if (!pid) return false
  try { process.kill(pid, 0) } catch (e) { if (e.code === 'ESRCH') return false }
  return spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.includes(id)
}
// The newest build of a conversation, if it was cut off before it had an answer. Asking for something else takes its place.
// What Standout asked back before building, if the request was too vague.
const questionOf = (id) => readJson(path.join(dirOf(id), 'question.json'), null)
function pausedIn(chat, turns = turnsOf(chat)) {
  if (!chat || lives.has(chat)) return null
  for (const id of fs.readdirSync(RUNS).filter((x) => /^\d{4}-/.test(x)).sort().reverse()) {
    if (turns.at(-1)?.id >= id) return null
    const job = readJson(path.join(dirOf(id), 'turn.json'), {})
    if (job.chat !== chat || job.cancelled || job.replaced || !job.resumes || cache.has(id)) continue
    if (stillRuns(id)) return null
    const names = agentsOf(job.who)
    return { id, chat, job, names, question: questionOf(id), kept: names.filter((n) => readJson(path.join(dirOf(id), `ready-${n}.json`), null)), lost: lostBase({ on: job.on ?? [] }, turns) }
  }
  return null
}
// Packages are installed unless you said not to, back when that was a question. Either way only through a gate (see gate.mjs).
const allowed = (project) => settings.internet?.[project] ?? true
const sitesFor = (project) => settings.sites?.[project] ?? []
// Your answers for a project: websites it may use, ones it may not, and packages you want even though they're new.
const answers = (project) => ({ internet: allowed(project), sites: sitesFor(project), quiet: settings.quiet?.[project] ?? [], fine: settings.fine?.[project] ?? [] })
const noteFor = (what, project, more) => save({ [what]: { ...settings[what], [project]: [...new Set([...(settings[what]?.[project] ?? []), ...more])] } })
// Each conversation builds one thing at a time, and others don't have to wait for it.
// With a project, it's also about that folder: nothing may change in it while it's being copied for a build.
const idle = (chat, project) => {
  if (project && installing.has(project)) throw new Problem('Packages are still being installed. Try again in a moment.', 409)
  if (isBusy(chat)) throw new Problem('A request is still being built. Wait for it, or stop it first.', 409)
  if (isFitting(chat)) throw new Problem('Your changes are still being fitted together. Wait for it, or stop it first.', 409)
  if (project && [...lives.values()].some((r) => r.child && r.project === project && Object.values(r.steps).includes('Copying your project'))) throw new Problem('Another request in this project is just starting. Try again in a moment.', 409)
}

// ---------- Usage ----------
// What each agent last said about its plan: { left, out, back, at }. One that's out sits out until it's back, and stays ticked.

const usage = {}
const isOut = (n) => !!usage[n]?.out && !(usage[n].back <= Date.now() && usage[n].back)
const ready = (names) => { const can = names.filter((n) => !isOut(n)); return can.length ? can : names } // if they're all out, you may know better
const FRESH = 60_000
let looking = null
async function lookUp(names = ALL) {
  await Promise.all(names.map(async (n) => {
    const bin = findAgent(n), at = Date.now(), u = bin && await readUsage(n, bin, settings.level)
    if (u && !(usage[n]?.at > at)) usage[n] = { ...u, at }
  }))
}
const checkUsage = () => (looking ??= lookUp(ALL.filter((n) => !(Date.now() - usage[n]?.at < FRESH))).finally(() => { looking = null }))
const usageNow = () => Object.fromEntries(Object.entries(usage).filter(([n, u]) => isOut(n) || !u.out).map(([n, { left, back }]) => [n, { left, out: isOut(n), back }]))

// ---------- Waiting for an agent to be back ----------

const waitFile = (id) => path.join(dirOf(id), 'wait.json')
const waits = new Map() // request -> { name, at }
for (const id of fs.readdirSync(RUNS)) { // if its time came while Standout was closed, it's up to you again
  const w = /^\d{4}-/.test(id) && readJson(waitFile(id), null)
  if (w?.at > Date.now()) waits.set(id, w); else if (w) fs.rmSync(waitFile(id), { force: true })
}
const stopWaiting = (id) => { waits.delete(id); fs.rmSync(waitFile(id), { force: true }) }
const wentOut = (id) => { const t = findRun(id); if (!t.outcome.out || turnsOf(t.chat).at(-1)?.id !== id) throw new Problem('That isn’t possible for this request any more.', 409); return t }
function waitFor(id) {
  const t = wentOut(id), [name] = t.outcome.out, at = t.results[name].back
  if (!(at > Date.now())) return goOn(id)
  const w = { name, at }
  fs.writeFileSync(waitFile(id), JSON.stringify(w)); waits.set(id, w)
}
// The first one back goes on alone, from what it had done. The others can try it afterwards.
function goOn(id) {
  const t = wentOut(id); idle(t.chat)
  const old = readJson(path.join(dirOf(id), 'turn.json'), {})
  if (lostBase(t, turnsOf(t.chat))) throw new Problem('This builds on a change you’ve since undone. Add that one again first.', 409)
  start({ request: t.request, asked: t.asked, notes: t.notes, project: t.project, files: sameAs(id, t.files), change: old.change, others: old.others, who: [t.outcome.out[0]], ticked: old.ticked, from: t.from, continues: id, memory: old.memory ?? '', on: t.on, level: old.level ?? settings.level, chat: t.chat, internet: !!old.internet && allowed(t.project) !== false })
  stopWaiting(id)
}
// Its clock and this one may differ a little, so it's asked first. The time is looked at every second, because a longer timer stops while the computer sleeps.
let asking = false
setInterval(async () => {
  const chatOf = (id) => readJson(path.join(dirOf(id), 'turn.json'), {}).chat ?? id, [id, w] = [...waits].find(([id, w]) => w.at <= Date.now() && !isBusy(chatOf(id))) ?? []
  if (!id || asking) return
  asking = true
  try {
    await lookUp([w.name])
    if (waits.get(id) !== w || isBusy(chatOf(id))) return
    if (isOut(w.name)) return void waits.set(id, { ...w, at: usage[w.name].back ?? Date.now() + FRESH })
    delete usage[w.name]
    goOn(id)
  } catch (e) { stopWaiting(id); console.error(e.message) } finally { asking = false }
}, 1000).unref()

// ---------- Building ----------

// Who gets the next request: whoever is ticked, and only you change that. One that's out of usage is skipped until it's back. Each conversation remembers its own.
const usual = () => { const list = settings.group ? agentsOf(settings.group) : []; return list.length ? list : agentsOf() } // the last group you built with, or left ticked
const picked = () => { const list = view().who ? agentsOf(view().who) : []; return list.length ? list : null }
// Ends your pick. A group is remembered for new conversations; a single agent isn't.
const unpick = () => ({ who: null, ...(picked()?.length > 1 && { group: picked() }) })
// `going` is a build that isn't a turn yet. Conversations from before this was saved go by who built last.
function nextAgents(turns, going) {
  const last = going ?? turns.at(-1)
  return picked() ?? (last ? agentsOf(last.ticked ?? last.who ?? last.names) : usual())
}
// The agents you ticked, as they're saved. 'all' still means the usual ones.
function choice(who) {
  const list = [who].flat()
  if (!list.length || !list.every((n) => n === 'all' || ALL.includes(n))) throw new Problem('Unknown agent.')
  return who === 'all' ? agentsOf() : agentsOf(list)
}

// The version you chose to change.
function chosen(turns, { run, name }) {
  const t = turns.find((x) => x.id === run), open = t && (t === turns.at(-1) || base(turns).choose?.run === run), v = open && ALL.includes(name) ? t.results[name] : null
  if (!v || v.failed || !v.diff || lostBase(t, turns) || (t.used && t.used !== name)) throw new Problem('That version can’t be changed any more.')
  return t.used ? {} : { from: { run, name } } // once it's used, your project is that version
}

// Every version you may mean by its agent's name, newest first: all but the ones your project or this request already builds on.
function others(turns, from, change) {
  if (change?.fix) return undefined
  const used = turns.findLast((t) => t.used), start = from?.name ?? used?.used ?? null, mine = new Set(turns.filter((t) => t.used).map((t) => `${t.id}/${t.used}`))
  for (let at = from ?? used?.from; at; at = turns.find((t) => t.id === at.run)?.from) mine.add(`${at.run}/${at.name}`)
  const list = turns.toReversed().flatMap((t) => ALL.filter((n) => t.results[n]?.diff && !t.results[n].failed && !mine.has(`${t.id}/${n}`)).map((name) => ({ run: t.id, name, request: t.request.replace(/\s+/g, ' ').slice(0, 120) })))
  return list.length ? { start, all: change?.other ? change.run : null, list: ALL.flatMap((n) => list.filter((v) => v.name === n).slice(0, 4)).sort((a, b) => list.indexOf(a) - list.indexOf(b)) } : undefined
}

// `change` is { run, name }, the version to go on with. Every ticked agent starts from it.
// With `fix` it only goes back to its own agent. With `other` you want something else than any of the versions, so they may look at all of them.
// `later` is a message that waited its turn: { chat, who, level }. You may be looking at something else by now, and that stays as it is.
function build(request, who, change, files = [], later) {
  idle(later?.chat ?? view().chat)
  const only = who === undefined ? null : choice(who)
  if (typeof request !== 'string' || !request.trim()) throw new Problem('Type what you want first.')
  const chat = later?.chat ?? view().chat, turns = turnsOf(chat)
  const cut = pausedIn(chat, turns), project = turns.at(-1)?.project ?? cut?.job.project ?? view().project
  if (!project && view().startNew && !later) return buildNew(request, who, files)
  if (!project) throw new Problem('Choose a project folder first.')
  if (installing.has(project)) idle(chat, project)
  if (!fs.existsSync(project)) throw new Problem(`The folder ${path.basename(project)} can’t be found. Put it back to carry on here, or start a new request.`, 409)
  const { from, choose } = change ? chosen(turns, change) : base(turns)
  if (choose) throw new Problem('Choose which version should change first.')
  const seen = later ? readFiles(later.files) : filesFrom(files)
  if (only) save({ who: only })
  const ticked = later?.who ?? nextAgents(turns, cut?.job)
  if (!later && picked()?.length > 1) save({ group: ticked }) // ticking down to one agent later won't lose it
  start({ ...(later && { chat, level: later.level }), request: request.trim(), project, change, files: seen, mayAsk: !turns.length && !seen.length && mightBeVague(request), who: change?.fix ? [change.name] : ready(ticked), ticked, from, others: others(turns, from, change), memory: remember(turns.filter((t) => !t.outcome.stopped && !t.outcome.unavailable), from),
    on: from ? turns.find((t) => t.id === from.run).on : turns.filter((t) => t.used).map((t) => t.id) })
  for (const t of turns) if (waits.has(t.id)) stopWaiting(t.id)
  if (cut) fs.writeFileSync(path.join(dirOf(cut.id), 'turn.json'), JSON.stringify({ ...cut.job, replaced: true })) // you moved on from it
}

// The first request of something new. If it can't start, the folder made for it goes again.
function buildNew(request, who, files) {
  const { startNew } = view(), folder = newFolder(request)
  try {
    setProject(folder)
    if (typeof startNew.internet === 'boolean') save({ internet: { ...settings.internet, [view().project]: startNew.internet } })
    build(request, who, undefined, files)
  } catch (e) {
    const { [view().project]: _, ...internet } = settings.internet ?? {}
    if (view().project && path.basename(view().project) === path.basename(folder)) save({ internet })
    fs.rmSync(folder, { recursive: true, force: true })
    save({ project: null, startNew })
    throw e
  }
}

// New ones from the page, or { run, file } for ones that came with an earlier request.
const fileAt = (run, file) => {
  const names = /^\d{4}-[\w-]+$/.test(run) ? readJson(path.join(dirOf(run), 'turn.json'), {}).files ?? [] : []
  if (!names.includes(file)) throw new Problem('That file isn’t available any more.', 404)
  return path.join(dirOf(run), 'files', file)
}
const filesFrom = (list) => {
  const found = Array.isArray(list) ? list.map((x) => (x?.run ? { name: x.file, path: fileAt(x.run, x.file) } : { name: x?.name, data: x?.data })) : list
  try { return readFiles(found) } catch (e) { throw new Problem(e.message) }
}
const sameAs = (run, names = []) => filesFrom(names.map((file) => ({ run, file })))

// Another agent does the same request from the same starting point, then all of them are judged.
function also(id, name) {
  idle(view().chat)
  const t = findRun(id), turns = turnsOf(t.chat), done = ALL.filter((n) => t.results[n]?.diff && !t.results[n].failed), added = name ?? ALL.find((n) => !done.includes(n))
  if (t.chat !== view().chat || turns.at(-1).id !== id || t.used || !done.length || !['single', 'only'].includes(t.outcome.kind) || !ALL.includes(added) || done.includes(added)) throw new Problem('That isn’t possible for this request any more.', 409)
  const old = readJson(path.join(dirOf(id), 'turn.json'), {})
  start({ request: t.request, asked: t.asked, notes: t.notes, project: t.project, files: sameAs(id, t.files), who: agentsOf([...done, added]), ticked: old.ticked, from: t.from, also: id, added, others: old.others, memory: old.memory ?? '', on: t.on, internet: !!old.internet })
}

// Installs what the finished versions were waiting for, then checks and compares them. Nothing is built again.
function compare(id) {
  const t = held(id, (o) => o.packages)
  save({ internet: { ...settings.internet, [t.project]: true } })
  recheck(t)
}
// Your answer about a website or a package: 'yes' or 'no', 'another', 'without' or 'anyway'. Then it goes on from there.
function decideOn(id, say) {
  const t = held(id, (o) => o.ask), { ask } = t.outcome
  if (ask.kind === 'sites' && say === 'yes') noteFor('sites', t.project, ask.sites)
  else if (ask.kind === 'sites' && say === 'no') noteFor('quiet', t.project, ask.sites)
  else if (ask.kind === 'package' && say === 'anyway' && ask.wrong.why !== 'harmful') noteFor('fine', t.project, [`${ask.wrong.system}:${ask.wrong.name}@${ask.wrong.version}`])
  else if (ask.kind !== 'package' || !['another', 'without'].includes(say)) throw new Problem('Choose one of the answers.')
  recheck(t, { asIs: say === 'no', swap: ['another', 'without'].includes(say) ? say : undefined })
}
function held(id, isIt) {
  idle(view().chat)
  const t = findRun(id)
  if (t.chat !== view().chat || turnsOf(t.chat).at(-1).id !== id || t.used || !isIt(t.outcome)) throw new Problem('That isn’t possible for this request any more.', 409)
  return t
}
function recheck(t, more = {}) {
  const { id } = t, old = readJson(path.join(dirOf(id), 'turn.json'), {})
  start({ request: t.request, asked: t.asked, notes: t.notes, project: t.project, files: sameAs(id, t.files), change: old.change, others: old.others, who: Object.keys(t.results), ticked: old.ticked, from: t.from, recheck: id, memory: old.memory ?? '', on: t.on, level: old.level ?? settings.level, ...more })
}

// Goes on with a build that was cut off: what was finished is kept, and the rest starts again from the same files.
function resume(id) {
  idle(view().chat)
  const cut = pausedIn(view().chat)
  if (!cut || cut.id !== id) throw new Problem('That build can’t be resumed any more.', 409)
  if (cut.question) return answer(id, '')
  if (cut.lost) throw new Problem('This builds on a change you’ve since undone. Add that one again first.', 409)
  const { job } = cut, begun = fs.existsSync(path.join(dirOf(id), 'begun.json'))
  start({ request: job.request, asked: job.asked, notes: job.notes, project: job.project, files: sameAs(id, job.files), change: job.change, others: job.others, who: job.who, ticked: job.ticked, from: job.from, also: job.also, recheck: job.recheck, asIs: job.asIs, swap: job.swap, continues: job.continues, added: job.added, memory: job.memory, on: job.on, level: job.level,
    internet: !!job.internet && allowed(job.project) !== false, resume: begun ? id : job.resume ?? null, done: begun ? cut.kept : [] })
}

// Builds the request with your answer, or as it was if you'd rather not say more.
function answer(id, text, files = []) {
  idle(view().chat)
  const cut = pausedIn(view().chat)
  if (!cut?.question || cut.id !== id) throw new Problem('That question isn’t waiting for an answer any more.', 409)
  if (typeof text !== 'string') throw new Problem('Type your answer, or choose Just build it.')
  const { request, project, memory, on } = cut.job, said = text.trim(), ticked = nextAgents([], cut.job)
  start({ request, asked: said ? { question: cut.question.question, answer: said } : null, project, files: filesFrom(files), who: ready(ticked), ticked, memory, on })
  fs.writeFileSync(path.join(dirOf(id), 'turn.json'), JSON.stringify({ ...cut.job, replaced: true }))
}

function start({ from, also: other, done, files = [], chat = view().chat, ...job }) {
  const { project } = view(), behind = chat !== view().chat
  setProject(job.project); putBack(chat)
  if (behind) save({ project })
  const needs = missing()
  if (needs) throw new Problem(needs)
  const id = `${new Date().toISOString().slice(0, 23).replace(/[:.]/g, '-')}-${randomBytes(2).toString('hex')}`
  fs.mkdirSync(dirOf(id))
  const saved = saveFiles(files, path.join(dirOf(id), 'files'))
  chat ??= id
  if (!behind) save({ chat })
  fs.writeFileSync(path.join(dirOf(id), 'turn.json'), JSON.stringify({ level: settings.level, ...answers(job.project), ...job, files: saved, resumes: true, chat, from: from ?? null, also: other ?? null }))
  dropFit(chat) // you moved on
  const child = fork(path.join(HERE, 'both.mjs'), ['--run', dirOf(id)], { silent: true, env: { ...process.env, BOTH_RUNS: RUNS, STANDOUT_PORT: String(server.address().port) } })
  fs.writeFileSync(path.join(dirOf(id), 'pid.json'), String(child.pid))
  const names = agentsOf(job.who), kept = done ?? (job.added ? names.filter((n) => n !== job.added) : [])
  const run = { child, id, chat, project: job.project, request: job.request, files: saved, asked: job.asked ?? null, notes: job.notes ?? [], touched: new Set(), at: {}, added: job.added ?? null, recheck: job.recheck ?? null, continues: job.continues ?? null, installing: {}, out: {}, spoke: {}, calm: {}, change: job.change ?? null, names, ticked: job.ticked, judging: false, error: null,
    asks: soundsAsked(job.request), wrote: false, doing: {}, woke: (job.continues && readRun(job.continues)?.outcome.out?.filter((n) => names.includes(n))) || [],
    steps: Object.fromEntries(names.map((n) => [n, kept.includes(n) ? 'Finished' : 'Copying your project'])), whys: {}, ready: {}, closed: {}, sentAt: Date.now(), handed: new Map() }
  lives.set(chat, run)
  run.over = new Promise((ok) => child.on('close', ok))
  // When each agent started and ended, and what it has done so far, for the page.
  const working = names.filter((n) => run.steps[n] !== 'Finished')
  Object.assign(run, { started: Object.fromEntries(working.map((n) => [n, Date.now()])), ended: {}, judgingSince: null, did: Object.fromEntries(working.map((n) => [n, []])) })
  const add = (n, entry) => { run.did[n]?.push({ at: Date.now() - run.started[n], ...entry }); if (run.did[n]?.length > 500) run.did[n].shift() }
  let problem = ''
  child.stdout.resume()
  child.stderr.on('data', (d) => (problem = (problem + d).slice(-1000)))
  child.on('message', (m) => {
    if (m.took) return run.handed.get(m.took)?.(m.ok)
    if (m.works) return void (run.at[m.works] = m.copy)
    const from = m.heard ?? m.by ?? m.agent
    if (from) { run.spoke[from] = awake(); delete run.calm[from] }
    if (m.did) {
      const { installing, installed, ...said } = m.did
      if (installing) run.installing[m.by] = installing
      if (installed) delete run.installing[m.by]
      if (said.text || said.code || said.out) add(m.by, said)
      if (/^(Wrote|Edited)$/.test(said.text) && !/^(\/|\.\.)/.test(said.code)) run.touched.add(said.code)
      if (/^(Wrote|Edited|Deleted)$/.test(said.text) && run.steps[m.by] === 'Building') Object.assign(run, { asks: false, wrote: true }) // so it isn't only a question
    }
    // What it's doing now, and when it stopped doing that. Then it's thinking.
    if (m.now) { const { over, ...what } = m.now, was = run.doing[m.by] ?? {}, at = Date.now(); run.doing[m.by] = what.kind ? { ...what, at, ...(over && { end: at }) } : { ...was, end: at } }
    if (m.portTaken) for (const [key, p] of previews) if (p.project === run.project) { const its = liveRun(p.run); if (its) its.closed[p.name] = true; closePreview(key) }
    if (typeof m.asks === 'boolean') run.asks = m.asks && !run.wrote
    if (m.step === 'Building') { // a finished one may start again, with what you sent since
      for (const about of [run.ended, run.ready, run.closed, run.whys]) delete about[m.agent]
      for (const [key, p] of previews) if (p.run === id && p.name === m.agent) closePreview(key)
      run.started[m.agent] ??= Date.now(); run.did[m.agent] ??= []
    }
    if (m.step) {
      run.doing[m.agent] = { end: Date.now() }
      run.steps[m.agent] = m.step
      delete run.installing[m.agent]
      if (m.why) run.whys[m.agent] = m.why
      if (m.out) { run.out[m.agent] = m.out; if (m.out.back) usage[m.agent] = { left: 0, out: true, back: m.out.back, at: Date.now() } }
      if (['Finished', 'Stopped', 'Not available'].includes(m.step)) run.ended[m.agent] ??= Date.now()
      else add(m.agent, { step: m.step })
    }
    if (m.judging) { run.judging = true; run.answers = run.asks = !!m.answers; run.judgingSince = Date.now() }
  })
  child.on('close', () => tab.run(lookingAt(chat), () => {
    if (lives.get(chat) !== run) return // cancelled
    lives.delete(chat)
    // Cut off after it had begun: it waits for Resume. Before that, there is something to tell you.
    const question = questionOf(id)?.question
    if (!question && !readRun(id) && !fs.existsSync(path.join(dirOf(id), 'begun.json'))) {
      lives.set(chat, run); run.child = null; run.error = problem.trim() || 'It stopped unexpectedly. You can try again.'
    } else if (!question && !readRun(id)) console.error(problem.trim())
    finishedUnseen(run.chat)
    ended({ id, chat: run.chat, request: run.request, question, outcome: readRun(id)?.outcome ?? null })
    if (readRun(id) && !run.finishing) sendWaiting(run.chat)
  }))
}

// ---------- Up next ----------
// What you send while your agents work waits here, one message for each conversation. It goes out when there's a clear best result to go on from.

const waitingIn = (chat) => path.join(RUNS, 'up-next', chat)
const upNext = (chat) => (chat ? readJson(path.join(waitingIn(chat), 'message.json'), null) : null)
const forget = (chat) => fs.rmSync(waitingIn(chat), { recursive: true, force: true })
function keepWaiting(chat, message) {
  fs.mkdirSync(waitingIn(chat), { recursive: true })
  fs.writeFileSync(path.join(waitingIn(chat), 'message.json'), JSON.stringify(message))
}
const waitingFile = (chat, name) => {
  if (!/^\d{4}-[\w-]+$/.test(chat) || !upNext(chat)?.files.includes(name)) throw new Problem('That file isn’t available any more.', 404)
  return path.join(waitingIn(chat), 'files', name)
}
const waitingFiles = (chat, names) => names.map((name) => ({ name, path: path.join(waitingIn(chat), 'files', name) }))
// Gives what you sent to all the agents while they work. False if they're past that, so it has to wait for the result.
let handing = 0
const canHear = (run) => !!run?.child?.connected && !run.judging && !run.finishing && !run.added && !run.recheck
// `from` is the name of the conversation it came from, if you didn't write it here.
async function hand(run, text, files, from) {
  if (!canHear(run)) return false
  const dir = path.join(dirOf(run.id), 'files'), had = run.files.map((name) => ({ name, path: path.join(dir, name) }))
  let all
  try { all = readFiles([...had, ...files.map((f) => ({ name: f.name, data: f.bytes }))]) } catch (e) { throw new Problem(e.message) }
  const names = saveFiles(all.slice(had.length), dir), id = ++handing
  const took = await Promise.race([run.over.then(() => false), new Promise((ok) => { run.handed.set(id, ok); run.child.send({ add: { id, text, files: names, from } }, (e) => e && ok(false)) })])
  run.handed.delete(id)
  if (!took) { for (const n of names) fs.rmSync(path.join(dir, n), { force: true }); return false }
  Object.assign(run, from ? { notes: [...run.notes, { from, text }] } : { request: `${run.request}\n${text}`, files: [...run.files, ...names], sentAt: Date.now() })
  const file = path.join(dirOf(run.id), 'turn.json')
  fs.writeFileSync(file, JSON.stringify({ ...readJson(file, {}), request: run.request, files: run.files, notes: run.notes }))
  return true
}

// ---------- When two conversations change the same part at the same time ----------

// 'run|run' -> what one could tell the other: { runs, state, looks, at, what, to: { run: text }, told }. You're asked once, and nothing is sent by itself.
const meetings = new Map(), LOOK = Number(process.env.LOOK_EVERY) || 3000
const titleOf = (run) => (nameOf(run.chat, turnsOf(run.chat)[0]?.id ?? run.id) ?? run.request.split('\n')[0]).slice(0, 60)
const beganWith = (run) => (run.before ??= readJson(path.join(dirOf(run.id), 'begun.json'))?.before ?? null)
// Only files both of them wrote, that were the same when they started.
const fine = new Map() // 'copy|copy|file' -> what was in both when they didn't get in each other's way
function clashesOf(a, b) {
  const [was, its] = [a, b].map(beganWith), found = []
  if (!was || !its) return found
  for (const f of a.touched) {
    if (!b.touched.has(f) || found.length === 3 || hash(path.join(was, f)) !== hash(path.join(its, f))) continue
    const [ones, twos] = [a, b].map((r) => Object.entries(r.at).filter(([n]) => !['Stopped', 'Not available'].includes(r.steps[n])).map(([, copy]) => copy)) // nothing comes of those
    let text = null
    for (const x of ones) for (const y of twos) {
      const pair = `${x}|${y}|${f}`, now = `${hash(path.join(x, f))} ${hash(path.join(y, f))}`
      if (text || fine.get(pair) === now) continue // compared already, and nothing changed since
      text = clashIn(f, was, x, y, SIDES)
      if (!text) fine.set(pair, now)
    }
    if (text) found.push({ path: f, text })
  }
  return found
}
function lookAround() {
  if ([...meetings.values()].some((m) => m.state === 'looking')) return // one at a time, because every look costs you some usage
  const all = [...lives.values()].filter(canHear).sort((a, b) => (b.chat === view().chat) - (a.chat === view().chat)) // what you're looking at comes first
  for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) {
    if (a.project !== b.project) continue // other projects never hear of each other
    const key = [a.id, b.id].sort().join('|'), m = meetings.get(key)
    if (m && !(m.state === 'later' && Date.now() - m.at > 10 * LOOK)) continue
    const files = clashesOf(a, b)
    if (files.length) return draftFor(key, a, b, files, (m?.looks ?? 0) + 1)
  }
}
setInterval(() => { try { if (lives.size > 1) lookAround(); else fine.clear() } catch (e) { console.error(e.message) } }, LOOK).unref()
// An agent looks whether it matters, and writes the message either way.
function draftFor(key, a, b, files, looks) {
  const m = { runs: [a.id, b.id], state: 'looking', looks }, place = path.join(dirOf(a.id), `tell-${Date.now()}`)
  meetings.set(key, m)
  fs.mkdirSync(place)
  fs.writeFileSync(path.join(place, 'turn.json'), JSON.stringify({ draft: true, who: ready([...new Set([...a.names, ...b.names])]), first: inFull(a), second: inFull(b), files }))
  const child = m.child = fork(path.join(HERE, 'both.mjs'), ['--run', place], { silent: true, env: { ...process.env, BOTH_RUNS: RUNS } })
  child.stdout.resume(); child.stderr.resume()
  child.on('close', () => {
    const said = readJson(path.join(place, 'told.json'), null)
    m.child = null
    fs.rmSync(place, { recursive: true, force: true })
    // What they do may still change, so it's looked at once more. After that the project itself is the judge, when both go in.
    Object.assign(m, said ? { state: 'ready', what: said.what, to: { [a.id]: said.first, [b.id]: said.second } } : { state: looks < 2 ? 'later' : 'over', at: Date.now() })
  })
}
const between = (here, other) => [...meetings.values()].find((m) => m.runs.includes(here) && m.runs.includes(other))
// What this conversation could tell others right now. It goes when they're done, because then nobody is left to hear it.
const beside = (run) => [...meetings.values()].filter((m) => m.state === 'ready' && m.runs.includes(run.id)).map((m) => [m, liveRun(m.runs.find((id) => id !== run.id))])
  .filter(([, other]) => canHear(other)).map(([m, other]) => ({ run: other.id, name: titleOf(other), what: m.what, text: m.to[other.id] }))
async function tellOther(id, text) {
  const here = liveHere(), m = here && between(here.id, id), other = liveRun(id)
  if (typeof text !== 'string' || !text.trim()) throw new Problem('Type what they should know first.')
  if (m?.state !== 'ready') throw new Problem('That message isn’t waiting any more.', 409)
  Object.assign(m, { state: 'over', told: { by: here.id, to: id } })
  if (!await hand(other, text.trim().slice(0, 4000), [], titleOf(here))) throw new Problem('That one is just finishing, so it can’t hear you any more. If the two don’t fit, you’ll see it when you add them.', 409)
}
// The others may be working around something that isn't coming any more.
function tellStopped(run) {
  for (const [key, m] of meetings) {
    if (!m.runs.includes(run.id)) continue
    m.child?.kill()
    if (m.told?.by === run.id) hand(liveRun(m.told.to), 'This one was stopped, so its change isn’t coming. You don’t have to fit in with it any more.', [], titleOf(run)).catch((e) => console.error(e.message))
    meetings.delete(key)
  }
}
// Right after your last message, another one belongs to it. Later ones wait, and are added to each other, so there's only ever one.
const JOIN = Number(process.env.JOIN_FOR ?? 10_000)
async function wait(request, files = []) {
  const { chat } = view(), { who } = state(), run = lives.get(chat)
  if (typeof request !== 'string' || !request.trim()) throw new Problem('Type what you want first.')
  if (!chat || (!lives.has(chat) && !turnsOf(chat).length)) throw new Problem('That conversation isn’t available any more.', 409)
  const seen = [...filesFrom(files)]
  if (run && Date.now() - run.sentAt < JOIN && !upNext(chat) && await hand(run, request.trim(), seen)) return { joined: true }
  if (!lives.has(chat) && !turnsOf(chat).length) throw new Problem('That conversation isn’t available any more.', 409) // you stopped it meanwhile
  const old = upNext(chat)
  let all
  try { all = old ? readFiles([...waitingFiles(chat, old.files), ...seen.map((f) => ({ name: f.name, data: f.bytes }))]) : seen } catch (e) { throw new Problem(e.message) }
  fs.rmSync(path.join(waitingIn(chat), 'files'), { recursive: true, force: true })
  const names = saveFiles(all, path.join(waitingIn(chat), 'files'))
  keepWaiting(chat, { request: old ? `${old.request}\n${request.trim()}` : request.trim(), files: names, who, level: settings.level })
  sendWaiting(chat) // the build may have ended just before this
}
// While they work, all of them get it and go on with it. Between builds it's simply sent.
async function sendNow(chat, change) {
  const m = upNext(chat), run = lives.get(chat)
  if (!m || !run?.child) return sendNext(chat, change)
  const files = readFiles(waitingFiles(chat, m.files))
  forget(chat) // so a second press can't send it twice
  let took = false
  try { took = await hand(run, m.request, files) } finally {
    if (!took && (lives.has(chat) || turnsOf(chat).length)) { saveFiles(files, path.join(waitingIn(chat), 'files')); keepWaiting(chat, m); sendWaiting(chat) }
  }
  return { late: !took && !!upNext(chat) }
}
function sendNext(chat, change) {
  const m = upNext(chat)
  if (!m) throw new Problem('That message isn’t waiting any more.', 409)
  const here = chat === view().chat
  build(m.request, undefined, change, [], { chat, who: here ? state().who : m.who, level: here ? settings.level : m.level, files: waitingFiles(chat, m.files) })
  forget(chat)
}
function sendWaiting(chat) {
  if (lives.has(chat) || !upNext(chat)) return
  const turns = turnsOf(chat), last = turns.at(-1), { choose } = base(turns)
  if (!last || last.outcome.kind === 'failed' || last.outcome.broken || pausedIn(chat, turns)) return
  const clear = choose?.run === last.id && ['best', 'equal'].includes(last.outcome.kind) && choose.names.includes(last.outcome.winner)
  if (choose && !clear) return // only you can say which version it goes on from
  try { sendNext(chat, clear ? { run: last.id, name: last.outcome.winner } : undefined) } catch (e) { if (!(e instanceof Problem)) console.error(e) } // it stays, with a way to send it yourself
}

// Pages wait here for a build to end. A browser slows down timers in a hidden tab, but not an answer it's waiting for.
// Two builds can end right after each other, so a page says how many it has heard about, and gets the next one.
const waiting = new Set(), endings = []
function ended(what) { endings.push(what); for (const res of waiting) res.end(JSON.stringify({ heard: endings.length, end: what })); waiting.clear() }
function waitForEnd(res, heard) {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  if (heard !== null && heard < endings.length) return res.end(JSON.stringify({ heard: +heard + 1, end: endings[heard] ?? null }))
  if (![...lives.values()].some((r) => r.child)) return res.end(JSON.stringify({ heard: endings.length, end: null }))
  res.flushHeaders()
  waiting.add(res)
  res.on('close', () => waiting.delete(res))
}

// Ends the build with what's already finished: the rest stop, and so do the judges.
function finishNow(live = liveHere()) {
  if (!live?.child?.connected || !Object.values(live.steps).includes('Finished')) throw new Problem('Nothing is finished yet.', 409)
  for (const n of live.names) if (live.steps[n] !== 'Finished') live.child.send({ stop: n })
  live.child.send({ stop: 'judges' })
  live.finishing = true // you want to see what there is, so nothing else starts by itself
}

// Nothing stops because it's quiet. You're only told, and asked again if it stays that way.
const QUIET = Number(process.env.QUIET_AFTER) || 5 * 60_000
const quietIn = (run) => Object.fromEntries(run.names.filter((n) => ['Building', 'Looking at its own screenshots'].includes(run.steps[n]) && run.spoke[n] && awake() - (run.calm[n] ?? run.spoke[n]) >= QUIET).map((n) => [n, Math.max(1, Math.floor((awake() - run.spoke[n]) / 60_000))]))

function cancel() {
  const live = liveHere()
  if (!live) return
  const { child, id, chat } = live, file = path.join(dirOf(id), 'turn.json')
  fs.writeFileSync(file, JSON.stringify({ ...readJson(file, {}), cancelled: true })) // so half-judged results never show up
  lives.delete(chat)
  tellStopped(live)
  child?.kill()
  for (const [key, p] of previews) if (p.run === id) closePreview(key)
  ended(null)
  if (turnsOf(chat).length) return
  forget(chat)
  closeChat(chat)
}
process.on('exit', () => { for (const r of [...lives.values(), ...fits.values(), ...meetings.values()]) r.child?.kill(); for (const child of retakes.values()) child.kill(); for (const key of previews.keys()) closePreview(key) })
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0))

// ---------- Using and undoing ----------

// Whether this version may go into the project at all.
function mayGoIn(id, name) {
  const { t, copy } = finished(id, name)
  idle(t.chat, t.project)
  if (t.used) throw new Problem('A version is already in your project. Undo it first.', 409)
  if (!fs.existsSync(t.project)) throw new Problem('The project folder has moved or was deleted.')
  if (lostBase(t, turnsOf(t.chat))) throw new Problem('This version builds on a change you’ve since undone. Add that one again first.', 409)
  return { t, copy }
}
// Remembers that it's in, and what it was fitted together with. The choice is kept on this computer only, to learn how often the recommendation is the one you use.
function isIn(t, name, skipped, fitted) {
  save({ applied: [...(settings.applied ?? []).filter((dir) => dir !== dirOf(t.id)), dirOf(t.id)] })
  fs.writeFileSync(path.join(dirOf(t.id), 'choice.json'), JSON.stringify({ used: name, recommended: t.outcome.winner ?? null, outcome: t.outcome.kind, skipped, fitted, at: new Date().toISOString() }))
  if (fitted?.place && fits.get(t.chat)?.id === fitted.place) fits.delete(t.chat); else dropFit(t.chat) // what was fitted together stays, to look at
}
// Went in next to other changes without a clash. The version's own picture shows only one of them, so a new one is taken of both.
// Nothing waits for it, and until it's there you see the version as it was made.
const retakes = new Map()
function wentInWith(t, name, combined) {
  const later = applied().filter((x) => x.project === t.project && x.chat !== t.chat && readJson(path.join(dirOf(x.id), 'restore.json'), {}).at > t.at)
  return later.length || combined.length ? { by: null, with: later.map((x) => called(t, x)), place: `fit-${Date.now()}` } : undefined
}
function retake(t, name, fitted) {
  if (!fitted || t.results[name].file || !(isPage(t.copies[name]) || canStart(t.copies[name]))) return
  const place = path.join(dirOf(t.id), fitted.place)
  fs.mkdirSync(place)
  fs.writeFileSync(path.join(place, 'turn.json'), JSON.stringify({ retake: true, of: dirOf(t.id), name, version: t.copies[name], project: t.project, ...answers(t.project) }))
  const child = fork(path.join(HERE, 'both.mjs'), ['--run', place], { silent: true, env: { ...process.env, BOTH_RUNS: RUNS, STANDOUT_PORT: String(server.address().port) } })
  retakes.set(t.id, child)
  child.stdout.resume(); child.stderr.resume()
  child.on('close', () => { if (retakes.get(t.id) === child) retakes.delete(t.id) })
}
// What was fitted together goes when the version does.
function dropTogether(t) {
  if (!t.fitted?.place) return
  const place = path.join(dirOf(t.id), t.fitted.place), child = retakes.get(t.id), clean = () => fs.rmSync(place, { recursive: true, force: true, maxRetries: 3 })
  closePreview(path.join(place, 'copy'))
  retakes.delete(t.id); child?.once('close', clean); child?.kill()
  clean()
}

async function use(id, name, force) {
  const live = liveRun(id)
  if (live?.child) { // it's finished, but the rest isn't: that stops, and the build ends with what there is
    const { t, copy } = finished(id, name), { over, child } = live
    if (!force) { // nothing stops for a version that can't go in yet
      const look = useVersion(t.project, dirOf(id), name, copy, { check: true })
      if (look.conflicts.length) return look
    }
    if (child.connected) finishNow(live) // or else it's ending already
    await over
  }
  if (![null, name].includes(findRun(id).used)) return exchange(id, name, force)
  const { t, copy } = mayGoIn(id, name)
  const done = useVersion(t.project, dirOf(id), name, copy, { force })
  if (done.conflicts.length) return done
  const fitted = force ? undefined : wentInWith(t, name, done.combined) // it went over them
  isIn(t, name, done.skipped, fitted)
  retake(t, name, fitted)
  return { conflicts: [] }
}

// Only the newest one, and only while nothing was built on it.
const canSwap = (t, turns, all) => canUndo(t, all) && !turns.some((x) => x.on.includes(t.id) && Object.values(x.results).some((v) => !v.failed && v.diff))
// You changed your mind: this one comes in the other one's place. If it can't, the other one stays.
function exchange(id, name, force) {
  const { t } = finished(id, name), copy = t.copies[name]
  idle(t.chat, t.project)
  if (!t.results[name].diff) throw new Problem('That version changed nothing.')
  if (!fs.existsSync(t.project)) throw new Problem('The project folder has moved or was deleted.')
  if (!canSwap(t, turnsOf(t.chat))) throw new Problem('Something newer builds on the version in your project. Undo that first.', 409)
  const out = undo(t.project, dirOf(id), { force })
  if (out.conflicts.length) return { conflicts: out.conflicts, edited: true }
  let done
  try { done = useVersion(t.project, dirOf(id), name, copy) } catch (e) { if (!e.halfway) out.redo(); throw e }
  if (done.conflicts.length) { out.redo(); throw new Problem(`Your project has other changes in the same place now. Undo ${NAMES[t.used]}’s version first, then add ${NAMES[name]}’s.`, 409) }
  dropTogether(t)
  const fitted = wentInWith(t, name, done.combined)
  isIn(t, name, done.skipped, fitted)
  retake(t, name, fitted)
  return { conflicts: [] }
}

// ---------- When the project changed in the same place ----------

// Whose changes are in these files: other requests that are in this project, by the name of their conversation.
function changedBy(t, files) {
  const others = applied().filter((x) => x.project === t.project && x.id !== t.id).filter((x) => { const { applied: there = {} } = readJson(path.join(dirOf(x.id), 'restore.json'), {}); return files.some((f) => f in there) })
  return others.map((x) => ({ request: x.request, name: called(t, x) }))
}
const called = (t, x) => (x.chat === t.chat ? x.request : nameOf(x.chat, turnsOf(x.chat)[0].id) ?? x.request)
// Fits it together in a copy, and only then puts it in the project. You're only asked about what can't both be true.
async function fitIn(id, name, say, tries = 0) {
  if (say !== undefined) say = ownWords(say)
  const live = liveRun(id)
  if (live?.child) { if (live.child.connected) finishNow(live); await live.over }
  const { t, copy } = mayGoIn(id, name), look = useVersion(t.project, dirOf(id), name, copy, { check: true })
  if (!look.conflicts.length) return use(id, name)
  dropFit(t.chat)
  const theirs = changedBy(t, look.conflicts), place = path.join(dirOf(id), `fit-${Date.now()}`), full = readJson(path.join(dirOf(id), 'result.json')).results[name]
  fs.mkdirSync(place)
  fs.writeFileSync(path.join(place, 'turn.json'), JSON.stringify({ fit: true, of: dirOf(id), name, version: copy, project: t.project, say, request: inFull(t), theirs: theirs.map((x) => x.request), checks: full.checks, crash: t.results[name].crash, shown: !!t.results[name].shot && !t.results[name].file,
    who: [name, ...agentsOf(t.ticked ?? t.who).filter((n) => n !== name)].filter((n, i, all) => !isOut(n) || all.every(isOut)), level: readJson(path.join(dirOf(id), 'turn.json'), {}).level ?? settings.level, ...answers(t.project) }))
  const child = fork(path.join(HERE, 'both.mjs'), ['--run', place], { silent: true, env: { ...process.env, BOTH_RUNS: RUNS, STANDOUT_PORT: String(server.address().port) } })
  const f = { child, place, id: path.basename(place), run: id, name, with: theirs.map((x) => x.name), asks: null, asked: false, error: null, names: [], steps: {}, doing: {}, started: {}, ended: {}, did: {} }
  fits.set(t.chat, f)
  let problem = ''
  child.stdout.resume()
  child.stderr.on('data', (d) => (problem = (problem + d).slice(-1000)))
  child.on('message', (m) => {
    if (m.cannot) f.cannot = m.cannot
    if (m.asks) { f.asks = m.asks; finishedUnseen(t.chat) }
    if (m.step) {
      if (!f.names.includes(m.agent)) { f.names = [m.agent]; f.started[m.agent] = Date.now(); f.did[m.agent] = [] }
      f.steps[m.agent] = m.step; f.doing[m.agent] = { end: Date.now() }
    }
    if (m.did && (m.did.text || m.did.code || m.did.out)) { const { installing: _, installed: __, ...said } = m.did; f.did[m.by]?.push({ at: Date.now() - f.started[m.by], ...said }); if (f.did[m.by]?.length > 500) f.did[m.by].shift() }
    if (m.now) { const { over, ...what } = m.now, at = Date.now(); f.doing[m.by] = what.kind ? { ...what, at, ...(over && { end: at }) } : { ...f.doing[m.by], end: at } }
  })
  child.on('close', () => {
    if (fits.get(t.chat) !== f) return // stopped, or you moved on
    f.child = null; f.asks = null
    try {
      const done = readJson(path.join(place, 'fitted.json'), null)
      if (!done) { if (!f.cannot) console.error(problem.trim()); throw new Problem(f.cannot ?? 'Your agents couldn’t finish it this time.') }
      mayGoIn(id, name)
      const r = useVersion(t.project, place, 'fit', done.copy, { into: dirOf(id), as: name })
      if (!r.conflicts.length) return isIn(t, name, look.skipped, { by: done.by, with: f.with, asked: f.asked, place: path.basename(place) })
      if (tries > 1) throw new Problem('Your project keeps changing in the same place. Try again when the other changes are in.')
      fitIn(id, name, say, tries + 1).catch((e) => { f.error = e.message; fits.set(t.chat, f) }) // it changed again meanwhile
    } catch (e) { f.error = e.message; if (!(e instanceof Problem)) console.error(e) }
    finishedUnseen(t.chat)
  })
}
const ownWords = (text) => { if (typeof text !== 'string' || !text.trim()) throw new Problem('Type what you’d like instead.'); return text.trim().slice(0, 4000) }
function chooseFit(run, answers) {
  const f = fits.get(view().chat)
  if (!f?.asks || f.run !== run) throw new Problem('That question isn’t waiting for an answer any more.', 409)
  if (!Array.isArray(answers) || answers.length !== f.asks.length || !answers.every((a) => ['project', 'version'].includes(a) || a?.text)) throw new Problem('Choose one, or type what you’d like instead.')
  f.child.send({ answers: answers.map((a) => (a.text ? { text: ownWords(a.text) } : a)) }); f.asks = null; f.asked = true
}
// Nothing of it is in the project yet, so there's nothing to undo.
function dropFit(chat) {
  const f = fits.get(chat)
  if (!f) return
  fits.delete(chat); f.child?.kill()
  const clean = () => fs.rmSync(f.place, { recursive: true, force: true, maxRetries: 3 })
  if (f.child && f.child.exitCode === null && f.child.signalCode === null) f.child.once('close', clean); else clean()
}

// Versions still in a project, newest last. Only the newest one in each project can be undone.
const applied = () => (settings.applied ?? []).map((dir) => readRun(path.basename(dir))).filter((t) => t?.used)
const canUndo = (t, all = applied()) => all.findLast((x) => x.project === t.project)?.id === t.id

function takeBack(id, force) {
  const t = findRun(id)
  idle(t.chat, t.project)
  if (!t.used) throw new Problem('There is nothing to undo.', 409)
  if (!canUndo(t)) throw new Problem('A newer version was added after this one. Undo that one first.', 409)
  const done = undo(t.project, dirOf(id), { force })
  if (done.conflicts.length) return done
  save({ applied: settings.applied.filter((dir) => dir !== dirOf(id)) })
  dropTogether(t)
  return { conflicts: [] }
}

// ---------- What the page shows ----------

// The tab a request comes from. One this server hasn't met yet, also after a restart, says which conversation it has open: its id, 'new', or nothing for wherever you were last.
// `was` is the same tab before you reloaded it.
function tabOf(id, at, was) {
  if (!id) return undefined
  const now = Date.now()
  if (!tabs.has(id)) {
    for (const [key, t] of tabs) if (now - t.seen > 86_400_000) tabs.delete(key)
    const there = at && at !== 'new' && !!(turnsOf(at).length || lives.has(at) || pausedIn(at)), chat = there ? at : null
    const same = at ? [tabs.get(was), settings].find((t) => t && (t.chat ?? null) === (at === 'new' ? null : at)) : settings
    tabs.delete(was)
    tabs.set(id, { ...own(same ?? {}), ...(at && { chat }) })
    if (there) { save({ chat }); seen(chat) }
  }
  return Object.assign(tabs.get(id), { seen: now })
}
const lookingAt = (chat) => [...tabs.values()].filter((t) => t.chat === chat).sort((a, b) => b.seen - a.seen)[0]
// A tab you closed says nothing, so one that's been silent for a while doesn't count. A hidden one still asks every minute.
const isOpen = (chat) => settings.chat === chat || Date.now() - (lookingAt(chat)?.seen ?? 0) < 120_000
const finishedUnseen = (chat) => { if (!isOpen(chat)) save({ unseen: [...new Set([...settings.unseen ?? [], chat])] }) }
// The conversation is gone, in whichever tab it was open.
function closeChat(chat, change = {}) {
  for (const t of tabs.values()) if (t.chat === chat) Object.assign(t, { chat: null, ...change })
  if (settings.chat === chat) keep({ chat: null, ...change })
}

// Conversations with a build that has no answer.
const cutOff = () => fs.readdirSync(RUNS).filter((id) => /^\d{4}-/.test(id) && !cache.has(id) && !liveRun(id)).map((id) => readJson(path.join(dirOf(id), 'turn.json'), {})).filter((t) => t.resumes && !t.cancelled && !t.replaced).map((t) => t.chat)

// What a conversation is called: your own name for it, or the short one an agent gave its first request while planning the build.
// When another conversation in the project already has that one, it gets a longer one, and keeps it.
const given = new Map() // first request -> { chat, project, name }, without a name while that may still come
function nameOf(chat, first) {
  if (!given.has(first)) given.set(first, { chat, project: readJson(path.join(dirOf(first), 'turn.json'), {}).project })
  const its = given.get(first)
  if (its.name === undefined) {
    const { name, longer } = readJson(path.join(dirOf(first), 'plan.json'), {}), kept = path.join(dirOf(first), 'called.json')
    if (name) {
      its.name = readJson(kept, null) ?? different(name, longer, [...given.values()].filter((g) => g.chat !== chat && g.project === its.project).map((g) => settings.names?.[g.chat] ?? g.name))
      if (its.name !== name) fs.writeFileSync(kept, JSON.stringify(its.name))
    } else if (cache.has(first)) its.name = null
  }
  return settings.names?.[chat] ?? its.name ?? null
}
function different(name, longer, others) {
  const taken = new Set(others.filter(Boolean).map((n) => n.toLowerCase())), free = [name, longer].find((n) => n && !taken.has(n.toLowerCase()))
  if (free) return free
  let i = 2
  while (taken.has(`${name} ${i}`.toLowerCase())) i++
  return `${name} ${i}`
}
function rename(id, name) {
  if (typeof id !== 'string' || !state().chats.some((c) => c.id === id)) throw new Problem('That conversation isn’t available any more.', 404)
  if (typeof name !== 'string') throw new Problem('Type a name first.')
  const { [id]: _, ...names } = settings.names ?? {}, own = name.replace(/\s+/g, ' ').trim().slice(0, 60)
  save({ names: own ? { ...names, [id]: own } : names }) // without one it gets its first name back
}

// Every conversation, the one you last sent something in first, including one whose first request is still being built.
function listChats(runs) {
  // Attempts you stopped don't count, and a conversation with nothing else is only listed while it's open.
  const chats = Object.values(Object.groupBy(runs, (t) => t.chat)).filter((turns) => turns[0].chat === view().chat || turns.some((t) => !t.outcome.stopped)).map((all) => {
    const kept = all.filter((t) => !t.outcome.stopped), turns = kept.length ? kept : all.slice(-1), last = turns.at(-1)
    return { id: last.chat, first: turns[0].id, request: turns[0].request, count: turns.length, folder: last.project, kind: last.outcome.kind, winner: last.outcome.winner ?? null, broken: !!last.outcome.broken, asks: !!last.outcome.ask, judges: last.outcome.judges ?? null, answers: !!last.outcome.answers, unopened: !!last.outcome.unopened, packages: !!last.outcome.packages, stopped: !!last.outcome.stopped, unavailable: !!last.outcome.unavailable, out: last.outcome.out ?? null, waiting: waits.get(last.id) ?? null, used: turns.findLast((t) => t.used)?.used ?? null, at: last.at, building: false }
  })
  for (const chat of new Set(cutOff())) {
    const p = pausedIn(chat, runs.filter((t) => t.chat === chat))
    if (!p) continue
    let item = chats.find((c) => c.id === chat)
    if (!item) chats.push(item = { id: chat, first: p.id, request: p.job.request, count: 0, folder: p.job.project, kind: 'failed', winner: null, used: null, building: false })
    Object.assign(item, { count: item.count + 1, at: startedAt(p.id), paused: true, question: !!p.question })
  }
  for (const live of lives.values()) {
    let chat = chats.find((c) => c.id === live.chat)
    if (!chat) chats.push(chat = { id: live.chat, first: live.id, request: live.request, count: 0, folder: live.project, kind: 'failed', winner: null, used: null })
    Object.assign(chat, { count: chat.count + 1, at: startedAt(live.id), building: !!live.child })
  }
  for (const [id, f] of fits) { const chat = chats.find((c) => c.id === id); if (chat) Object.assign(chat, { building: isFitting(id), question: !!f.asks }) }
  for (const c of chats.toSorted((a, b) => (a.id < b.id ? -1 : 1))) nameOf(c.id, c.first) // the oldest one gets the short name
  const there = new Map([...new Set(chats.map((c) => c.folder))].map((f) => [f, fs.existsSync(f)]))
  return chats.map(({ first, ...c }) => ({ ...c, name: nameOf(c.id, first), project: path.basename(c.folder), gone: !there.get(c.folder), archived: !!settings.archived?.includes(c.id), unseen: !c.building && !!settings.unseen?.includes(c.id), sent: settings.sent?.[c.id] ?? c.at }))
    .sort((a, b) => (a.sent < b.sent ? 1 : -1))
}

// A build carries on while you look at something else.
function leave(chat) {
  const old = view().chat, m = upNext(old)
  if (m) keepWaiting(old, { ...m, who: state().who, level: settings.level }) // what you picked for it
  save({ chat, ...unpick() })
  if (isOpen(old)) return // in another tab
  if (!isBusy(old)) lives.delete(old)
  if (m && !turnsOf(old).length && !lives.has(old) && !pausedIn(old)) forget(old) // its first build never started, so there's nothing to go back to
}
function reopen(id) {
  if (!turnsOf(id).length && !lives.has(id) && !pausedIn(id)) throw new Problem('That conversation isn’t available any more.', 404)
  if (id !== view().chat) leave(id)
  seen(id)
}
const seen = (chat) => { if (settings.unseen?.includes(chat)) save({ unseen: settings.unseen.filter((c) => c !== chat) }) }

// Looks through the names and everything you wrote, not what the agents said or made.
function search(text) {
  if (typeof text !== 'string') throw new Problem('Type what you’re looking for.')
  const words = text.toLowerCase().trim(), runs = allRuns(), found = {}
  if (!words) return { found }
  for (const c of listChats(runs)) {
    const said = [...new Set([c.request, ...runs.filter((t) => t.chat === c.id && !t.outcome.stopped).map((t) => t.request)])]
    const line = said.join('\n').split('\n').find((l) => l.toLowerCase().includes(words))
    if ((c.name ?? '').toLowerCase().includes(words)) found[c.id] = ''
    else if (line) { const at = line.toLowerCase().indexOf(words), from = at < 20 ? 0 : line.lastIndexOf(' ', at - 12) + 1; found[c.id] = `${from ? '…' : ''}${line.slice(from, from + 90).trim()}` }
  }
  return { found }
}

// Out of the way, with everything kept. Whatever is built in it next brings it back.
function archive(id, away = true) {
  const chat = typeof id === 'string' && state().chats.find((c) => c.id === id)
  if (!chat) throw new Problem('That conversation isn’t available any more.', 404)
  if (away && chat.building) throw new Problem('This conversation is still building. Stop it first.', 409)
  putBack(id)
  if (!away) return
  save({ archived: [...settings.archived ?? [], id] }); seen(id)
  if (view().chat === id) { leave(null); save({ project: null, startNew: null }) }
}
const putBack = (id) => { if (settings.archived?.includes(id)) save({ archived: settings.archived.filter((c) => c !== id) }) }

// Removes a conversation's saved versions for good. Your project isn't touched.
function deleteChat(id) {
  if (typeof id !== 'string' || !/^\d{4}-[\w-]+$/.test(id)) throw new Problem('That conversation isn’t available any more.', 404)
  if (isBusy(id)) throw new Problem('This conversation is still building. Stop it first.', 409)
  const mine = fs.readdirSync(RUNS).filter((run) => /^\d{4}-/.test(run) && (readJson(path.join(dirOf(run), 'turn.json'), {}).chat ?? run) === id)
  if (!mine.length) throw new Problem('That conversation isn’t available any more.', 404)
  if (mine.some(stillRuns)) throw new Problem('This conversation is still building. Stop it first.', 409)
  if (isFitting(id)) throw new Problem('Its changes are still being fitted together. Stop it first.', 409)
  lives.delete(id); dropFit(id)
  for (const [key, p] of previews) if (mine.includes(p.run)) closePreview(key)
  save({ applied: (settings.applied ?? []).filter((dir) => !mine.includes(path.basename(dir))) })
  if (view().chat === id) save(unpick())
  closeChat(id, { project: null, who: null })
  const without = (all = {}) => Object.fromEntries(Object.entries(all).filter(([chat]) => chat !== id))
  save({ names: without(settings.names), sent: without(settings.sent) }); seen(id); putBack(id)
  for (const [first, g] of given) if (g.chat === id) given.delete(first)
  forget(id)
  for (const run of mine) { retakes.get(run)?.kill(); waits.delete(run); fs.rmSync(dirOf(run), { recursive: true, force: true }); cache.delete(run) }
}

// Whether it has a page to open. Finding out takes reading code, and the page asks for this all the time.
const opens = new Map() // copy -> { at, page }
function hasPage(copy) {
  if (!(Date.now() - opens.get(copy)?.at < 5000)) opens.set(copy, { at: Date.now(), page: isPage(copy) || canStart(copy) })
  return opens.get(copy).page
}
// One version as the page shows it.
const version = (id, n, copy, { diff, shot, note, made, file, ...v }) => ({ ...v, file: file && { name: file.name, more: file.more }, note: readNote(note).said, start: v.start ?? readNote(note).start, changed: diff, shot: shot ? `/api/shot/${id}/${n}` : null, page: !v.failed && !file && hasPage(copy) })
// Whether an agent that ran out can go on by now: its time has come, or it has said so since.
const whenBack = (t, n, { back }) => ({ back: back > Date.now() ? back : null, isBack: back ? back <= Date.now() : !!usage[n] && !usage[n].out && usage[n].at > t.ended })
function show(t, turns, undoable) {
  const user = turns.find((x) => cameWith(x, turns).some((y) => y.run === t.id))
  const versions = Object.fromEntries(Object.entries(t.results).map(([n, v]) => [n, { ...version(t.id, n, t.copies[n], v), ...(t.together && n === t.used && { shot: fs.existsSync(path.join(t.together, 'screens', `${n}-desktop.png`)) ? `/api/shot/${t.id}/${n}?in=${path.basename(t.together)}` : null }), points: t.points[n], ...(v.out && whenBack(t, n, v)) }]))
  return { id: t.id, at: t.at, request: t.request, files: t.files, notes: t.notes, asked: t.asked, added: t.added, waiting: waits.get(t.id) ?? null, versions, outcome: t.outcome, used: t.used, undone: t.undone, fitted: t.fitted && { by: t.fitted.by, with: t.fitted.with, asked: t.fitted.asked }, cameWith: cameWith(t, turns), inProject: t.used ?? (user ? cameWith(user, turns).find((y) => y.run === t.id).name : null), skipped: t.skipped,
    canUndo: !!t.used && canUndo(t, undoable), canSwap: !!t.used && canSwap(t, turns, undoable), changed: t.used && Object.keys(readJson(path.join(dirOf(t.id), 'restore.json'), {}).applied ?? {}).length, needs: t.used && canUndo(t, undoable) ? needs(t) : [], continued: turns.find((x) => x.from?.run === t.id)?.from.name ?? null, compared: turns.find((x) => x.also === t.id)?.added ?? null, includes: !!t.from, lost: !t.used && lostBase(t, turns) }
}

const fitHere = () => { const f = fits.get(view().chat); return f ? { id: f.id, run: f.run, name: f.name, with: f.with, asks: f.asks, error: f.error, names: f.names, steps: f.steps, doing: f.doing, started: f.started } : null }
function state() {
  let runs = allRuns()
  if (follow(runs)) runs = allRuns()
  const here = liveHere(), turns = runs.filter((t) => t.chat === view().chat && t.id !== here?.recheck && t.id !== here?.continues)
  const paused = here ? null : pausedIn(view().chat, turns)
  const project = turns.at(-1)?.project ?? here?.project ?? paused?.job.project ?? view().project
  const startNew = !project && !!view().startNew
  const common = { project, startNew, open: [...previews.values()].map((p) => `${p.run}/${p.name}`), usage: usageNow(), internet: project ? allowed(project) : view().startNew?.internet ?? true, level: settings.level, who: nextAgents(turns, here ?? paused?.job), chat: view().chat, chats: listChats(runs), building: [...lives.values()].some((r) => r.child), heard: endings.length }
  if (!turns.length && !here && !paused) {
    const last = applied().at(-1)
    return { ...common, chat: null, screen: 'home', recent: recent(runs), started: project ? hasWork(project) : false, last: last ? { id: last.id, request: last.request, name: last.used, project: path.basename(last.project) } : null }
  }
  const undoable = applied(), { from, choose } = base(turns), next = upNext(view().chat)
  return { ...common, screen: 'chat', from: from?.name ?? null, choose: choose ?? null, next: next && { request: next.request, files: next.files }, notAdded: notAdded(turns), fit: fitHere(), turns: turns.map((t) => show(t, turns, undoable)),
    paused: paused && { id: paused.id, at: startedAt(paused.id), request: paused.job.request, files: paused.job.files ?? [], notes: paused.job.notes ?? [], asked: paused.job.asked ?? null, question: paused.question, added: paused.job.added ?? null, names: paused.names, kept: paused.kept, lost: paused.lost },
    live: here && { id: here.id, at: startedAt(here.id), versions: Object.fromEntries(here.names.filter((n) => early(here, n)).map((n) => [n, version(here.id, n, here.ready[n].copy, brief(here.ready[n].result))])), whys: here.whys, out: here.out, quiet: quietIn(here), continues: !!here.continues, installing: here.installing, recheck: !!here.recheck, closed: here.closed, request: here.request, files: here.files, notes: here.notes, beside: beside(here), asked: here.asked, change: here.change, added: here.added, names: here.names, steps: here.steps, doing: here.doing, asks: here.asks && !here.recheck && !Object.values(here.ready).some((r) => r.result.diff), woke: here.woke, judging: here.judging, answers: here.answers, error: here.error, started: here.started, ended: here.ended, judgingSince: here.judgingSince } }
}

// ---------- Projects ----------

// Where you've built before, newest first, so going back takes one click.
const recent = (runs) => [...new Set(runs.map((t) => t.project).reverse())].filter((p) => fs.existsSync(p)).slice(0, 5)
  .map((p) => ({ folder: p, name: path.basename(p), where: path.dirname(p).replace(os.homedir(), '~') }))
// Hidden files, such as Git's own, don't count.
const hasWork = (folder) => { try { return fs.readdirSync(folder).some((f) => !f.startsWith('.')) } catch { return false } }

const repoOf = (folder) => { const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: folder, encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null }

let choosing = null // one folder window at a time, even with two tabs open
const ask = (command, args) => new Promise((resolve) => execFile(command, args, { timeout: 300_000 }, (error, out, err) => resolve({ error, err, answer: out.trim().replace(/(.)\/$/, '$1') })))
async function openWindow(near = view().project ?? recent(allRuns())[0]?.folder) {
  const start = near && fs.existsSync(path.dirname(near)) ? path.dirname(near) : os.homedir()
  for (const [command, args] of folderWindows(start)) {
    const { error, err, answer } = await ask(process.env.FOLDER_WINDOW || command, args)
    if (!error) return answer ? { folder: fromWindow(answer) } : {}
    if (error.killed || /-128/.test(err) || (command !== 'osascript' && error.code === 1 && !/display/i.test(err))) return {} // you pressed Cancel, or left it open for 5 minutes
  }
  return { typePath: true } // no folder window on this system, so the page asks for the path
}
const chooseFolder = (near) => (choosing ??= openWindow(near).finally(() => { choosing = null }))

// Something new gets a folder of its own, named after what you asked for. Nothing is made until you press Build it.
const PLAIN = new Set('a an the and or of for to in on at with about from by as my me i we our us you your it its is are be that this which who can could will would should want need like please make build create design write add use using some new simple small'.split(' '))
function folderName(request) {
  const words = request.normalize('NFC').toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [], main = words.filter((w) => !PLAIN.has(w))
  let name = ''
  for (const w of (main.length ? main : words).slice(0, 4)) if (!name || name.length + w.length < 40) name += (name && '-') + w.slice(0, 40)
  return name || 'new-project'
}
function newFolder(request) {
  let all = path.join(os.homedir(), 'Standout')
  if (fs.existsSync(path.join(all, '.git'))) all += ' projects' // someone keeps this app's own code there
  const name = folderName(request)
  fs.mkdirSync(all, { recursive: true })
  for (let i = 1; ; i++) {
    const folder = path.join(all, i === 1 ? name : `${name}-${i}`)
    try { fs.mkdirSync(folder); return folder } catch (e) { if (e.code !== 'EEXIST') throw new Problem('A folder couldn’t be made for this. Choose one instead.') }
  }
}

// Any folder will do: if it has no Git history of its own, it gets one. Files in it aren't touched.
function setProject(chosen) {
  const { folder, name, setUp } = checked(chosen)
  save({ project: folder, startNew: null })
  return { chosen: name, setUp }
}
function checked(chosen, ok = () => {}) {
  const full = path.resolve(chosen.trim().replace(/^~(?=\/|$)/, os.homedir()))
  if (!fs.existsSync(full)) throw new Problem('That folder doesn’t exist any more. Choose another one.')
  const folder = fs.realpathSync(full), name = path.basename(folder)
  if (tooWide(folder) === 'home') throw new Problem('That folder holds your whole home folder, so the agents would see all your files. Choose one project inside it.')
  if (tooWide(folder)) throw new Problem(`${name} holds more than one project, so the agents would see all of it. Choose or make a folder inside it.`)
  ok(folder)
  const repo = repoOf(folder)
  const setUp = !repo || holdsHome(repo) // a home folder kept in Git doesn't count as this project's own
  if (setUp) {
    spawnSync('git', ['init', '-q'], { cwd: folder })
    if (repoOf(folder) !== folder) throw new Problem(`Git couldn’t be set up in ${name}. Check that Git is installed and that you can change files in that folder.`)
  }
  return { folder, name, setUp }
}

// ---------- Projects that moved ----------
// You may rename or move a project's folder. Its conversations, saved versions and Undo go with it.

const looked = new Map() // a folder that isn't there -> when it was last looked for
const inUse = (folder) => installing.has(folder) || [...lives.values()].some((r) => r.child && r.project === folder) || [...fits.values()].some((f) => f.child && cache.get(f.run)?.project === folder) || [...retakes.keys()].some((id) => cache.get(id)?.project === folder)
function follow(runs) {
  const used = new Set(runs.map((t) => t.project)), places = { ...settings.places }, open = [settings, ...tabs.values()].map((t) => t.project)
  let followed = false, noted = false
  for (const folder of new Set([...used, ...Object.keys(places)])) {
    const mark = markOf(folder)
    if (mark) {
      looked.delete(folder)
      if (Object.keys(mark).some((k) => mark[k] !== places[folder]?.[k])) { places[folder] = mark; noted = true }
    } else if (!inUse(folder) && Date.now() - (looked.get(folder) ?? 0) > 30_000) {
      looked.set(folder, Date.now())
      const to = movedTo(folder, places[folder])
      if (to) { if (noted) keep({ places }); moveProject(folder, to); followed = true; Object.assign(places, settings.places); delete places[folder] }
    }
  }
  if (noted) keep({ places })
  return followed
}
// Everything that knows the project by its folder gets the new one.
function moveProject(from, to) {
  const swap = (all) => { if (!all || !(from in all)) return all; const { [from]: its, ...rest } = all; return { ...rest, [to]: rest[to] ?? its } }
  for (const id of fs.readdirSync(RUNS).filter((x) => /^\d{4}-/.test(x))) {
    for (const f of ['turn.json', 'result.json']) {
      const file = path.join(dirOf(id), f), was = readJson(file)
      if (was?.project !== from) continue
      fs.writeFileSync(`${file}.new`, JSON.stringify({ ...was, project: to }, null, 2)); fs.renameSync(`${file}.new`, file) // never half written
    }
  }
  for (const x of [...cache.values(), ...lives.values(), ...previews.values(), ...tabs.values(), ...given.values()]) if (x.project === from) x.project = to
  const { internet, sites, quiet, fine, places, project } = settings
  keep({ internet: swap(internet), sites: swap(sites), quiet: swap(quiet), fine: swap(fine), places: swap(places), project: project === from ? to : project })
  looked.delete(from)
}
// Whether a folder has what the project had when it was last built on or added to. Nothing known means it may well be.
function alike(project, folder) {
  const t = allRuns().findLast((x) => x.project === project), files = t ? [...new Set([...Object.keys(readJson(path.join(dirOf(t.id), 'start.json'), {})), ...Object.keys(readJson(path.join(dirOf(t.id), 'restore.json'), {}).applied ?? {})])] : []
  return !files.length || files.filter((f) => fs.existsSync(path.join(folder, f))).length * 3 >= files.length
}
// You show where it went. One that looks like something else is only used if you say so.
async function findProject(from, to) {
  if (typeof from !== 'string' || !allRuns().some((t) => t.project === from) && !settings.places?.[from]) throw new Problem('That project isn’t available any more.', 404)
  if (fs.existsSync(from)) return {}
  let picked = to
  if (!to) {
    let near = path.dirname(from)
    while (!fs.existsSync(near)) near = path.dirname(near)
    const r = await chooseFolder(path.join(near, path.basename(from)))
    if (r.typePath) throw new Problem('This computer has no folder window. Put the folder back where it was to carry on here.')
    if (!r.folder) return {}
    picked = r.folder
  }
  if (inUse(from)) throw new Problem('Something in this project is still being built. Try again when it’s done.', 409)
  let different = null
  try { const { folder, name } = checked(picked, (at) => { if (!to && !alike(from, at)) { different = at; throw null } }); moveProject(from, folder); return { found: name } } catch (e) { if (!different) throw e }
  return { different, name: path.basename(different) }
}

// ---------- Opening a finished page ----------
// Each version gets its own address, so a page an agent wrote can't reach this app's buttons.

const previews = new Map() // copy -> { run, ready, close }
const MOST_OPEN = 4
function closePreview(key) { const p = previews.get(key); previews.delete(key); p?.close() }

async function openVersion(id, name) {
  const { t, copy } = finished(id, name), internet = allowed(t.project) && String(sitesFor(t.project))
  const its = liveRun(id)
  if (its) delete its.closed[name]
  if (previews.has(copy) && previews.get(copy).internet !== internet) closePreview(copy) // you changed your mind since
  if (!previews.has(copy)) {
    if (!isPage(copy) && !canStart(copy)) throw new Problem('This version has no page to open. You can read its code instead.')
    while (previews.size >= MOST_OPEN) closePreview(previews.keys().next().value)
    const stop = new AbortController(), p = { run: id, name, project: t.project, internet, close: () => stop.abort() }
    previews.set(copy, p)
    const gate = internet !== false && openGate(sitesFor(t.project))
    stop.signal.addEventListener('abort', async () => (await gate)?.close?.())
    p.ready = Promise.resolve(gate).then((g) => openCopy(copy, { internet: g, block: server.address().port, within: server.address().port, signal: stop.signal }))
    const gone = () => { if (previews.get(copy) === p) closePreview(copy) }
    p.ready.then((r) => r.over?.then(gone), gone)
  }
  try { return { url: (await previews.get(copy).ready).url, keys: canStart(copy) && hasKeys(t.project) } } catch (e) {
    if (!(e instanceof CantOpen)) throw e
    if (e.message === PORT_TAKEN && [...lives.values()].some((r) => r.child && r.project === t.project)) throw new Problem('Another version is being checked right now. Open this one again in a moment.', 409) // they need the same port
    if (e.crash === undefined) throw new Problem(e.message)
    if (needsSetting(e.crash)) throw new Problem(`This version needs a setting from you before it can start: ${e.crash}`) // nothing an agent could fix
    throw Object.assign(new Problem('This version couldn’t start.'), { crash: e.crash })
  }
}

// ---------- New packages, once a version is in your project ----------

const installing = new Set()
function needs(t) {
  const { applied, backup } = readJson(path.join(dirOf(t.id), 'restore.json'), {})
  return applied && 'package.json' in applied ? newPackages(t.project, backup, t.copies[t.used]) : []
}
// Your real project gets the same care as a copy: every package is looked up first, and the install can only reach package sites and write in that folder.
async function safeToInstall(project, before, go) {
  let wrong
  try {
    const has = new Set(packagesIn(project).filter((p) => fs.existsSync(path.join(project, 'node_modules', p.name))).map(idOf)), all = (await workOut(project, go, 'npm')).filter((p) => p.system === 'npm' && !has.has(idOf(p))) // the others aren't installed here
    if (stillToCome(project).some((n) => !all.some((p) => p.name === n))) throw new Error('some couldn’t be found')
    wrong = (await problems(all, newlyListed(project, before), answers(project).fine))[0]
  } catch { throw new Problem('We couldn’t check these packages just now, so nothing was installed. Try again in a moment.') }
  if (wrong?.why === 'harmful') throw new Problem(`${wrong.name} is on a public list of harmful packages, so nothing was installed. Ask for a version without it.`)
  if (wrong) throw new Problem(`${wrong.name} ${wrong.version} only came out today, so nothing was installed. Try again tomorrow, or ask for ${wrong.older ? `version ${wrong.older}` : 'another package'}.`)
}
async function install(id) {
  const t = findRun(id)
  idle(t.chat, t.project)
  if (!t.used || !needs(t).length) throw new Problem('There is nothing to install.', 409)
  if (installing.has(t.project)) throw new Problem('It’s already installing.', 409)
  const { lock, command, args } = installer(t.project)
  installing.add(t.project)
  const gate = await openGate([], answers(t.project).fine), cache = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `standout-cache-${process.pid}-`))
  const go = (dir, [cmd, ...rest], done = () => {}) => new Promise((ok) => execFile(...sandboxed(dir, [], [cmd, ...rest], { internet: gate, block: server.address().port }), { cwd: dir, timeout: 600_000, maxBuffer: 1 << 26, env: { ...cleanEnv(), ...caches(cache), ...gate.env() } }, (...r) => { done(...r); ok() }))
  try {
    await safeToInstall(t.project, readJson(path.join(dirOf(id), 'restore.json'), {}).backup, go)
    await alongside(t.project, dirOf(id), lock, () => new Promise((ok, no) => go(t.project, [command, ...args], (e, out, err) => (e
      ? no(new Problem(e.code === 'ENOENT' || e.code === 71 || /execvp\(\) of .* failed: No such file/.test(err) ? `${command} isn’t installed on this computer.` : `It didn’t install. ${err.trim().split('\n').filter((l) => /error/i.test(l)).slice(0, 2).join(' ').slice(0, 300)}`)) : ok()))))
  } finally { installing.delete(t.project); gate.close(); fs.rmSync(cache, { recursive: true, force: true, maxRetries: 3 }) }
}

const openEditor = (id, name) => new Promise((resolve, reject) => {
  const { t, copy } = finished(id, name)
  const folder = t.used ? t.project : copy // once it's used, your project is the real one
  execFile(...editor(folder), (e) => (e ? reject(new Problem('VS Code didn’t open. Is it installed?')) : resolve({})))
})

// Opens a document in whatever app you use for it, or the folder if there are more. Until it's in your project that's a spare copy.
const openFile = (id, name) => new Promise((resolve, reject) => {
  const { t, copy } = finished(id, name), { file, made } = t.results[name]
  if (!file) throw new Problem('This version has no file to open.')
  const real = t.used === name && path.join(t.project, file.path)
  if (real && !fs.existsSync(real)) throw new Problem(`${file.name} has moved or was deleted.`)
  const target = real || spareCopy(copy, made.map((m) => m.path))
  if (!target || !canOpen(file.path)) throw new Problem(`${file.name} isn’t there any more.`)
  execFile(process.env.OPEN_WINDOW || 'open', real && file.more ? ['-R', real] : [target], (e) => (e ? reject(new Problem(`${file.name} didn’t open. You may not have an app for it.`)) : resolve({})))
})

// Your real project, whatever versions there are of it.
const showProject = (how) => new Promise((resolve, reject) => {
  const { project } = state()
  if (!project || !fs.existsSync(project)) throw new Problem('The project folder has moved or was deleted.')
  if (!['finder', 'editor'].includes(how)) throw new Problem('Not found.', 404)
  const [command, args] = how === 'editor' ? editor(project) : ['open', [project]]
  execFile(process.env.OPEN_WINDOW || command, args, (e) => (e ? reject(new Problem(how === 'editor' ? 'VS Code didn’t open. Is it installed?' : 'Finder didn’t open. Try again.')) : resolve({})))
})

// Opens Terminal with the agent's own sign-in running. You sign in there yourself; Standout never sees it.
const signIn = (name) => new Promise((resolve, reject) => {
  if (!ALL.includes(name)) throw new Problem('Unknown agent.')
  const bin = findAgent(name)
  if (!bin) throw new Problem('It isn’t installed on this computer.')
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'standout-')), 'sign-in.command')
  fs.writeFileSync(file, signInScript(name, bin), { mode: 0o700 })
  execFile(process.env.TERMINAL_WINDOW || 'open', ['-a', 'Terminal', file], (e) => (e ? reject(new Problem('The terminal didn’t open. Try again.')) : resolve({})))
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
    if ((!project && !view().startNew) || typeof allow !== 'boolean') throw new Problem('Choose a project first.')
    if (!project) return save({ startNew: { internet: allow } })
    save({ internet: { ...settings.internet, [project]: allow } })
  },
  who: ({ who }) => save({ who: choice(who) }),
  build: ({ request, who, change, files }) => build(request, who, change, files),
  wait: ({ request, files }) => wait(request, files),
  unwait: () => { if (!upNext(view().chat)) throw new Problem('Your agents have already started on that one.', 409); forget(view().chat) },
  sendnow: ({ change }) => sendNow(view().chat, change),
  resume: ({ run }) => resume(run),
  usage: checkUsage,
  holdon: ({ run }) => waitFor(run),
  dontwait: ({ run }) => { findRun(run); stopWaiting(run) },
  goon: ({ run }) => goOn(run),
  calm: ({ name }) => { const live = liveHere(); if (live?.spoke[name]) live.calm[name] = awake() },
  also: ({ run, name }) => also(run, name),
  compare: ({ run }) => compare(run),
  decide: ({ run, say }) => decideOn(run, say),
  answer: ({ run, text, files }) => answer(run, text, files),
  stop: ({ name }) => { const live = liveHere(); if (ALL.includes(name) && live?.child?.connected) live.child.send({ stop: name }) },
  finish: () => finishNow(),
  cancel,
  startnew: () => { if (state().screen === 'home') save({ project: null, startNew: {} }) },
  fresh: ({ folder }) => { // each new request says where it goes
    if (folder && !fs.existsSync(folder)) throw new Problem('That folder can’t be found any more.', 409)
    leave(null); save({ project: null, startNew: null })
    if (folder) setProject(folder)
  },
  find: ({ folder, to }) => findProject(folder, to),
  rename: ({ id, name }) => rename(id, name),
  search: ({ text }) => search(text),
  reopen: ({ id }) => reopen(id),
  archive: ({ id }) => archive(id),
  putback: ({ id }) => archive(id, false),
  delete: ({ id }) => deleteChat(id),
  fit: ({ run, name, say }) => fitIn(run, name, say),
  choosefit: ({ run, answers }) => chooseFit(run, answers),
  tell: ({ run, text }) => tellOther(run, text),
  donttell: ({ run }) => { const here = liveHere(), m = here && between(here.id, run); if (m) m.state = 'over' },
  dropfit: () => dropFit(view().chat),
  use: ({ run, name, force }) => use(run, name, force === true),
  undo: ({ run, force }) => takeBack(run, force === true),
  open: ({ run, name }) => openVersion(run, name),
  openfile: ({ run, name }) => openFile(run, name),
  install: ({ run }) => install(run),
  show: ({ how }) => showProject(how),
  signin: ({ name }) => signIn(name),
  editor: ({ run, name }) => openEditor(run, name),
}

// Only what you do yourself moves a conversation up in the list.
const SENDS = ['build', 'wait', 'sendnow', 'resume', 'goon', 'also', 'compare', 'decide', 'answer']

async function readBody(req, limit) {
  let text = ''
  req.setEncoding('utf8')
  for await (const part of req) { text += part; if (text.length > limit) throw new Problem(limit > 1_000_000 ? 'Those files are too large. Each one can be up to 10 MB.' : 'That request is too long.', 413) }
  return JSON.parse(text || '{}')
}

const server = http.createServer((req, res) => tab.run(undefined, async () => {
  const send = (status, body, type = 'application/json', keep = 'no-store') => res.writeHead(status, { 'content-type': type, 'cache-control': keep, 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'self'; img-src 'self' blob:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-src http://127.0.0.1:*" }).end(type === 'application/json' ? JSON.stringify(body) : body)
  try {
    const port = server.address().port
    // Other websites open in your browser must not be able to read or press anything here.
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) throw new Problem('Not allowed.', 403)
    const url = new URL(req.url, `http://${req.headers.host}`)
    if (url.pathname.startsWith('/api/')) tab.enterWith(tabOf(req.headers['x-standout-tab'], req.headers['x-standout-at'], req.headers['x-standout-was']))
    const [, api, what, run, name] = url.pathname.split('/')
    if (req.method === 'POST') {
      if (req.headers.origin !== url.origin || !req.headers['content-type']?.startsWith('application/json')) throw new Problem('Not allowed.', 403)
      if (api !== 'api' || !Object.hasOwn(actions, what)) throw new Problem('Not found.', 404)
      if (Object.keys(settings.places ?? {}).some((f) => !fs.existsSync(f))) follow(allRuns()) // you may have just renamed it
      const reply = await actions[what](await readBody(req, ['build', 'answer', 'wait'].includes(what) ? BODY_LIMIT : 1_000_000))
      if (SENDS.includes(what) && view().chat) save({ sent: { ...settings.sent, [view().chat]: new Date().toISOString() } })
      return send(200, { ...reply, state: state() })
    }
    if (url.pathname === '/api/state') return send(200, state())
    if (url.pathname === '/api/ending') return waitForEnd(res, url.searchParams.get('heard'))
    if (api === 'api' && what === 'did') {
      const live = liveHere() ?? fits.get(view().chat)
      if (!live || !Object.hasOwn(live.did, run)) throw new Problem('Nothing to show.', 404)
      return send(200, live.did[run])
    }
    if (api === 'api' && what === 'shot') { const { t } = finished(run, name), { file } = t.results[name]; if (t.together && url.searchParams.has('in')) return send(200, fs.readFileSync(path.join(t.together, 'screens', `${name}-desktop.png`)), 'image/png', 'private, max-age=86400'); return send(200, fs.readFileSync(file?.picture ? path.join(dirOf(run), 'made', name, file.picture) : path.join(dirOf(run), 'screens', `${name}-${url.searchParams.has('first') ? 'desktop' : t.results[name].shot}.png`)), 'image/png', 'private, max-age=86400') }
    if (api === 'api' && what === 'made') { // one picture of a file that isn't text
      const { t } = finished(run, name), picture = t.results[name].made.find((m) => m.path === url.searchParams.get('file'))?.pictures?.[+url.searchParams.get('n')]
      if (!picture) throw new Problem('Not found.', 404)
      return send(200, fs.readFileSync(path.join(dirOf(run), 'made', name, picture)), 'image/png', 'private, max-age=86400')
    }
    if (api === 'api' && ['file', 'waiting'].includes(what)) { // shown, never run: a page someone added opens as its text
      const file = decodeURIComponent(name ?? ''), type = isPicture(file) ? TYPES[path.extname(file)] : file.endsWith('.pdf') ? 'application/pdf' : 'text/plain; charset=utf-8'
      return send(200, fs.readFileSync(what === 'file' ? fileAt(run, file) : waitingFile(run, file)), type, 'private, max-age=86400')
    }
    if (api === 'api' && what === 'code') {
      const { t, ...its } = finished(run, name), { copy, gitDir } = t.used === name ? wentIn(t.project, dirOf(run), its.copy) : its, made = t.together && t.used === name ? [] : t.results[name].made
      const files = changedFiles(gitDir, copy).map((f) => ({ ...f, pictures: made.find((m) => m.path === f.path && !m.byMaker)?.pictures?.length ?? 0 }))
      const file = url.searchParams.get('file')
      if (file === null) return send(200, files)
      if (!files.some((f) => f.path === file)) throw new Problem('Not found.', 404)
      const [from, to] = ['from', 'to'].map((x) => Number(url.searchParams.get(x)))
      if (from) { // the lines between two changes
        if (!(Number.isInteger(from) && Number.isInteger(to) && from > 0 && to >= from && to - from < 1000)) throw new Problem('Not found.', 404)
        return send(200, unchanged(copy, file, from, to))
      }
      return send(200, fileDiff(gitDir, copy, file))
    }
    if (url.pathname === '/agents.js') return send(200, forPage(), TYPES['.js'])
    const page = { '/': 'index.html', '/app.js': 'app.js', '/kinds.js': 'kinds.js', '/style.css': 'style.css', '/new': 'index.html' }[url.pathname] ?? (/^\/chat\/\d{4}-[\w-]+$/.test(url.pathname) && 'index.html')
    if (!page) throw new Problem('Not found.', 404)
    send(200, fs.readFileSync(path.join(HERE, 'app', page)), `${TYPES[path.extname(page)]}; charset=utf-8`)
  } catch (e) {
    if (!(e instanceof Problem)) console.error(e)
    send(e.status ?? 500, { error: e.message, crash: e.crash })
  }
}))
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. The app may already be running at http://localhost:${PORT}` : e.message); process.exit(1) })
server.listen(PORT, '127.0.0.1', () => console.log(`Standout is ready: http://localhost:${server.address().port}`))
