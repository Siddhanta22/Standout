// Reading what an agent changed, and safely putting it in (or taking it out of) the real project.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEMO = 'both-demo.js' // sample data for the screenshots, never part of the result

export function must(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 29, ...options })
  if (r.status !== 0) throw new Error(`${cmd} ${args[0]} failed: ${r.stderr || r.error?.message}`)
  return r.stdout
}

// Changes that can't break a project's tests: only styles, pictures, fonts or documents.
export const onlyLooks = (paths) => paths.length > 0 && paths.every((p) => /\.(css|s[ac]ss|less|styl|png|jpe?g|gif|webp|avif|ico|svg|woff2?|ttf|otf|md)$/i.test(p))

// Your own Git settings, such as signing commits or running hooks, don't apply to our private bookkeeping.
const OURS = ['user.name=both', 'user.email=both@localhost', 'commit.gpgSign=false', 'tag.gpgSign=false', 'core.hooksPath=/dev/null', 'color.ui=false'].flatMap((s) => ['-c', s])

// The Git data lives outside the copy, so an agent can't tamper with it.
export const git = (gitDir, copy, ...args) => must('git', [`--git-dir=${gitDir}`, `--work-tree=${copy}`, ...OURS, ...args], { cwd: copy })

// Tools mark the folders they can make again with this file. Rust's target folder has thousands of files nobody wrote.
const MADE_AGAIN = 'CACHEDIR.TAG'
function* madeAgain(dir, at = '', deep = 0) {
  let all
  try { all = fs.readdirSync(path.join(dir, at), { withFileTypes: true }) } catch { return }
  if (at && all.some((f) => f.name === MADE_AGAIN)) return yield at
  for (const f of all) if (f.isDirectory() && deep < 8 && !['node_modules', '.git'].includes(f.name)) yield* madeAgain(dir, path.join(at, f.name), deep + 1)
}
export function withoutMadeAgain(files) {
  const folders = files.filter((f) => f.endsWith(`/${MADE_AGAIN}`)).map((f) => f.slice(0, -MADE_AGAIN.length))
  return folders.length ? files.filter((f) => !folders.some((d) => f.startsWith(d))) : files
}
// Takes note of every file as it is now. Such a folder may have come since the last time.
export function stage(gitDir, copy) {
  const leave = ['node_modules', '/both-screenshots/', '/both-files/', ...[...madeAgain(copy)].map((d) => `/${d.replace(/[\\*?[\]\s]/g, '\\$&')}/`)]
  fs.writeFileSync(path.join(gitDir, 'info/exclude'), `${leave.join('\n')}\n`)
  git(gitDir, copy, 'add', '-A')
}

export function snapshot(gitDir, copy) {
  must('git', ['init', '-q', '--bare', gitDir])
  stage(gitDir, copy)
  git(gitDir, copy, 'commit', '-qm', 'start', '--allow-empty', '--no-verify')
  git(gitDir, copy, 'tag', 'start')
}

// Never copied in or out: secrets, and each tool's private setup (hooks there could run outside the sandbox).
export const leaveOut = (f) => f.split('/').some((p) =>
  ['.claude', '.codex', '.agents', '.mcp.json', '.git', '.envrc', '.npmrc'].includes(p.toLowerCase()) || (/^\.env(\.|$)/i.test(p) && !/example|sample/.test(p)))

// Private settings such as .env are never in a copy, so parts of a version may not work there.
export const hasKeys = (project) => { try { return fs.readdirSync(project).some((f) => /^\.env(\.|$)/i.test(f) && leaveOut(f)) } catch { return false } }

const look = (file) => { try { return fs.lstatSync(file) } catch { return null } }

export function hash(file) {
  const stat = look(file)
  if (!stat) return null
  if (stat.isSymbolicLink()) return `link:${fs.readlinkSync(file)}`
  return stat.isFile() ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'folder'
}

const diff = (gitDir, copy, ...args) => {
  stage(gitDir, copy)
  return git(gitDir, copy, 'diff', '--cached', '--no-renames', '--no-ext-diff', '--no-textconv', ...args)
}

// Every file the agent added, edited or deleted, with line counts (null for pictures and other binary files).
export function changedFiles(gitDir, copy) {
  return diff(gitDir, copy, '--numstat', '-z', 'start', '--', '.', `:(exclude)${DEMO}`).split('\0').filter(Boolean).map((line) => {
    const [add, cut, ...name] = line.split('\t')
    return { path: name.join('\t'), add: add === '-' ? null : +add, cut: cut === '-' ? null : +cut }
  })
}

const MAX_LINES = 3000
export function fileDiff(gitDir, copy, file) {
  const text = diff(gitDir, copy, '-U3', 'start', '--', `:(literal)${file}`)
  const start = text.indexOf('\n@@')
  if (start < 0) return { lines: [], cut: false, total: 0 }
  let n = 0
  const all = text.slice(start + 1).replace(/\n$/, '').split('\n').filter((l) => l[0] !== '\\')
  const lines = all.slice(0, MAX_LINES).map((l) => {
    if (l[0] === '@') { n = +/\+(\d+)/.exec(l)[1]; return ['@', '', ''] }
    return [l[0], l[0] === '-' ? '' : n++, l.slice(1)]
  })
  return { lines, cut: all.length > MAX_LINES, total: linesOf(copy, file).length }
}
// A file as the version has it, also the parts that nobody changed. Lines are split where Git splits them, so the numbers match.
function linesOf(copy, file) {
  const at = path.join(copy, file)
  const text = look(at)?.isFile() ? fs.readFileSync(at, 'utf8') : ''
  return text ? text.replace(/\n$/, '').split('\n') : []
}
export const unchanged = (copy, file, from, to) => linesOf(copy, file).slice(from - 1, to).map((text, i) => [' ', from + i, text])

// Stops a linked folder from sending a write somewhere else on the computer.
function inside(project, file) {
  let folder = path.dirname(path.join(project, file))
  while (!look(folder)) folder = path.dirname(folder)
  const real = fs.realpathSync(folder), root = fs.realpathSync(project)
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error(`${file} would be saved outside your project, so nothing was changed.`)
}

const isFolder = (file) => look(file)?.isDirectory() ?? false
const copyIn = (from, to) => {
  if (isFolder(from)) return // its files are listed one by one
  if (isFolder(to)) throw new Error(`${path.basename(to)} is a folder with other files in your project, so nothing was changed.`)
  fs.mkdirSync(path.dirname(to), { recursive: true }); fs.cpSync(from, to, { verbatimSymlinks: true })
}

function removeFile(project, file) {
  if (!look(path.join(project, file)) || isFolder(path.join(project, file))) return
  fs.rmSync(path.join(project, file), { force: true })
  for (let d = path.dirname(file); d !== '.'; d = path.dirname(d)) try { fs.rmdirSync(path.join(project, d)) } catch { break } // only empty folders
}

// Makes these files in the project match `from`, saving what was there in `backup` first.
// `ready` runs once the backup is safe, just before the first change.
function swap(project, from, files, backup, ready = () => {}) {
  files.forEach((f) => inside(project, f))
  for (const f of files) if (look(path.join(project, f))) copyIn(path.join(project, f), path.join(backup, f))
  ready()
  const matchTo = (source) => {
    files.forEach((f) => removeFile(project, f))
    for (const f of files) if (look(path.join(source, f))) copyIn(path.join(source, f), path.join(project, f))
  }
  try { matchTo(from) } catch (e) {
    try { matchTo(backup) } catch { e.halfway = true } // keep the restore point, so Undo can try again
    throw e
  }
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

const maybe = (file, otherwise) => { try { return readJson(file) } catch { return otherwise } }
const sum = (data) => createHash('sha256').update(data).digest('hex')

// ---------- When the project changed since a version started ----------

// What a request started from. `start` is what your project's files looked like then. `carried` are files from earlier
// requests it builds on that never went into the project, and `origin` holds what the project had in their place.
const beginning = (runDir) => ({ start: readJson(path.join(runDir, 'start.json')), carried: maybe(path.join(runDir, 'carried.json'), {}) })

// The project's own file as it was then, or null if that isn't known.
function wasThere(runDir, name, file, { start, carried }) {
  if (!start[file]) return null
  let data = null
  try {
    if (Object.hasOwn(carried, file)) data = fs.readFileSync(path.join(runDir, 'origin', file))
    else { const r = spawnSync('git', [`--git-dir=${path.join(runDir, `${name}.git`)}`, 'cat-file', 'blob', `start:${file}`], { maxBuffer: 1 << 29 }); data = r.status === 0 ? r.stdout : null }
  } catch {}
  return data && sum(data) === start[file] ? data : null
}

const LOCKS = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|\w+\.lock)$/i // written by a program, all of a piece
const isJson = (data) => { try { JSON.parse(data); return true } catch { return false } }
// Two edits of the same text file as one, or null when they touch the same part.
function combine(file, was, yours, theirs) {
  if (!was || LOCKS.test(file) || ![yours, theirs].every((f) => look(f)?.isFile())) return null
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'standout-combine-'))
  try {
    fs.writeFileSync(path.join(dir, 'was'), was)
    const r = spawnSync('git', ['merge-file', '-p', yours, path.join(dir, 'was'), theirs], { maxBuffer: 1 << 29 })
    if (r.status !== 0) return null // it counts the parts that clash, or fails when it isn't text
    return /\.json$/i.test(file) && isJson(fs.readFileSync(yours)) && !isJson(r.stdout) ? null : r.stdout
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

// `dest` holds a version the next request builds on. This brings in what changed in the project since that version started.
// Where both changed the same part, the version's stays, and you're asked once it goes into the project.
// `listed` are the project's files now, with what's in them.
export function bringUpToDate(project, listed, { runDir: earlier, name, copy }, runDir, dest) {
  const from = beginning(earlier), start = { ...from.start }
  const mine = new Set([...Object.keys(from.carried), ...changedFiles(path.join(earlier, `${name}.git`), copy).map((f) => f.path)])
  for (const f of new Set([...Object.keys(from.start), ...Object.keys(listed)])) {
    const now = listed[f] ?? hash(path.join(project, f)), yours = path.join(project, f), here = path.join(dest, f)
    if (now === (from.start[f] ?? null) || now === 'folder') continue
    if (mine.has(f) && now !== hash(here)) {
      const both = combine(f, wasThere(earlier, name, f, from), yours, here)
      if (!both) continue
      fs.writeFileSync(here, both)
    } else if (!mine.has(f)) {
      if (isFolder(here)) continue
      removeFile(dest, f)
      if (now) copyIn(yours, here)
    }
    if (now) start[f] = now; else delete start[f]
  }
  for (const f of mine) { // what the project has in their place, for the next time
    const was = start[f] !== from.start[f] ? start[f] && !start[f].startsWith('link:') && fs.readFileSync(path.join(project, f)) : wasThere(earlier, name, f, from)
    if (!was) continue
    fs.mkdirSync(path.dirname(path.join(runDir, 'origin', f)), { recursive: true }); fs.writeFileSync(path.join(runDir, 'origin', f), was)
  }
  fs.writeFileSync(path.join(runDir, 'start.json'), JSON.stringify(start))
  fs.writeFileSync(path.join(runDir, 'carried.json'), JSON.stringify(Object.fromEntries([...mine].map((f) => [f, hash(path.join(dest, f))]))))
}

// Everything a version changes, and what was left out for safety.
function broughtBy(runDir, name, copy, { carried }) {
  const all = [...new Set([...Object.keys(carried), ...changedFiles(path.join(runDir, `${name}.git`), copy).map((f) => f.path)])]
  const skipped = all.filter((f) => leaveOut(f) || look(path.join(copy, f))?.isSymbolicLink())
  return { files: all.filter((f) => !skipped.includes(f)), skipped }
}
const since = (f, now, its, { start, carried }) => now !== (start[f] ?? null) && now !== its && !(f in carried && now === carried[f])

const isText = (file) => { const data = fs.readFileSync(file); return data.length < 2_000_000 && !data.includes(0) }
// `dest` is a copy of the project. This puts a version in it. Where both changed the same part, the file gets both, with marks around them.
// Tells which files have those, which can't be combined at all, and which a package manager writes.
export function layTogether(dest, { runDir, name, copy }, marks) {
  const from = beginning(runDir), marked = [], whole = [], locks = []
  for (const f of broughtBy(runDir, name, copy, from).files) {
    const yours = path.join(dest, f), theirs = path.join(copy, f), now = hash(yours), its = hash(theirs)
    if (now === its) continue
    if (!since(f, now, its, from)) { removeFile(dest, f); if (its) copyIn(theirs, yours); continue }
    const was = wasThere(runDir, name, f, from), both = combine(f, was, yours, theirs)
    if (both) { fs.writeFileSync(yours, both); continue }
    if (LOCKS.test(f)) { locks.push(f); continue }
    const text = [yours, theirs].every((x) => look(x)?.isFile() && isText(x)) ? withMarks(was, yours, theirs, marks) : null
    if (text === null) whole.push({ file: f, yours: !!now, theirs: !!its })
    else { fs.writeFileSync(yours, text); marked.push(f) }
  }
  return { marked, whole, locks }
}
function withMarks(was, yours, theirs, marks) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'standout-combine-'))
  try {
    fs.writeFileSync(path.join(dir, 'was'), was ?? '')
    const r = spawnSync('git', ['merge-file', '-p', '--diff3', ...marks.flatMap((m) => ['-L', m]), yours, path.join(dir, 'was'), theirs], { maxBuffer: 1 << 29 })
    return r.status >= 0 && r.status <= 127 ? r.stdout.toString() : null
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
// The same file in two copies that are being worked on, with marks where both changed the same part. Null if they don't get in each other's way.
export function clashIn(file, before, one, two, marks) {
  const there = (dir) => { try { const real = fs.realpathSync(path.join(dir, file)); return real === path.join(fs.realpathSync(dir), file) && look(real).isFile() && isText(real) ? real : null } catch { return null } } // never through a link to somewhere else
  const [was, a, b] = [before, one, two].map(there), [w, x, y] = [was, a, b].map((f) => f && hash(f))
  if (!a || !b || x === y || x === w || y === w || LOCKS.test(file) || leaveOut(file)) return null
  const base = was && fs.readFileSync(was)
  return combine(file, base, a, b) ? null : withMarks(base, a, b, marks)
}
// Takes one file as the version has it, also when that means it goes.
export function takeFile(dest, copy, file) {
  removeFile(dest, file)
  if (look(path.join(copy, file))) copyIn(path.join(copy, file), path.join(dest, file))
}

// `into` is where the restore point goes, and `as` whose version it says it is, when that isn't this one.
export function useVersion(project, runDir, name, copy, { force = false, check = false, into = runDir, as = name } = {}) {
  const from = beginning(runDir)
  const { files, skipped } = broughtBy(runDir, name, copy, from)
  const applied = Object.fromEntries(files.map((f) => [f, hash(path.join(copy, f))]))
  const changed = files.filter((f) => since(f, hash(path.join(project, f)), applied[f], from))
  const together = Object.fromEntries(changed.map((f) => [f, combine(f, wasThere(runDir, name, f, from), path.join(project, f), path.join(copy, f))]).filter(([, both]) => both))
  const conflicts = changed.filter((f) => !together[f])
  if (check || (conflicts.length && !force)) return { conflicts, skipped } // `check` only looks
  const backup = path.join(into, `restore-${Date.now()}`)
  const point = path.join(into, 'restore.json')
  let source = copy
  if (Object.keys(together).length) { // the version itself stays as it was made
    source = path.join(runDir, `together-${Date.now()}`)
    for (const f of files) if (look(path.join(copy, f))) copyIn(path.join(copy, f), path.join(source, f))
    for (const [f, both] of Object.entries(together)) { fs.writeFileSync(path.join(source, f), both); applied[f] = sum(both) }
  }
  try {
    swap(project, source, files, backup, () => fs.writeFileSync(point, JSON.stringify({ name: as, backup, applied, source, at: new Date().toISOString() })))
  } catch (e) { if (!e.halfway) fs.rmSync(point, { force: true }); if (source !== copy) fs.rmSync(source, { recursive: true, force: true }); throw e }
  return { conflicts: [], skipped, combined: Object.keys(together) }
}

// Lets something else change one file of the project, such as the lock file during an install, and has Undo cover it too.
export async function alongside(project, runDir, file, change) {
  const point = path.join(runDir, 'restore.json'), kept = readJson(point), before = hash(path.join(project, file))
  if (!(file in kept.applied) && before) copyIn(path.join(project, file), path.join(kept.backup, file))
  try { return await change() } finally {
    const now = hash(path.join(project, file))
    if (now !== before) fs.writeFileSync(point, JSON.stringify({ ...kept, applied: { ...kept.applied, [file]: now } }))
  }
}

// Everything that went into the project with a version, also from the requests before it and what it was combined with: { gitDir, copy }, as if one agent had made it.
export function wentIn(project, runDir, copy) {
  const { backup, applied, source = copy } = readJson(path.join(runDir, 'restore.json'))
  const place = path.join(runDir, `went-in-${sum(JSON.stringify([backup, applied])).slice(0, 12)}`), gitDir = path.join(place, 'git'), files = path.join(place, 'files')
  if (fs.existsSync(path.join(place, 'done'))) return { gitDir, copy: files }
  fs.rmSync(place, { recursive: true, force: true })
  fs.mkdirSync(files, { recursive: true })
  const all = Object.keys(applied)
  for (const f of all) if (look(path.join(backup, f))) copyIn(path.join(backup, f), path.join(files, f))
  snapshot(gitDir, files)
  for (const f of all) {
    const from = [source, project].find((dir) => hash(path.join(dir, f)) === applied[f])
    if (from) { removeFile(files, f); if (applied[f]) copyIn(path.join(from, f), path.join(files, f)) }
  }
  fs.writeFileSync(path.join(place, 'done'), '')
  return { gitDir, copy: files }
}

export function undo(project, runDir, { force = false } = {}) {
  const point = path.join(runDir, 'restore.json')
  const { backup, applied } = readJson(point)
  const files = Object.keys(applied)
  const conflicts = files.filter((f) => hash(path.join(project, f)) !== applied[f])
  if (conflicts.length && !force) return { conflicts }
  const taken = path.join(runDir, `undone-${Date.now()}`), was = fs.readFileSync(point)
  swap(project, backup, files, taken)
  fs.rmSync(point)
  // Puts it in again just as it was, for when what should have come in its place can't.
  return { conflicts: [], redo: () => { swap(project, taken, files, path.join(runDir, `redone-${Date.now()}`)); fs.writeFileSync(point, was) } }
}
