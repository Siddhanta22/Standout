// Reading what an agent changed, and safely putting it in (or taking it out of) the real project.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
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

export function snapshot(gitDir, copy) {
  must('git', ['init', '-q', '--bare', gitDir])
  fs.appendFileSync(path.join(gitDir, 'info/exclude'), '\nnode_modules\n/both-screenshots/\n/both-files/\n')
  git(gitDir, copy, 'add', '-A')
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
  git(gitDir, copy, 'add', '-A')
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
  if (start < 0) return { lines: [], cut: false }
  let n = 0
  const all = text.slice(start + 1).replace(/\n$/, '').split('\n').filter((l) => l[0] !== '\\')
  const lines = all.slice(0, MAX_LINES).map((l) => {
    if (l[0] === '@') { n = +/\+(\d+)/.exec(l)[1]; return ['@', '', ''] }
    return [l[0], l[0] === '-' ? '' : n++, l.slice(1)]
  })
  return { lines, cut: all.length > MAX_LINES }
}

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

export function useVersion(project, runDir, name, copy, { force = false, check = false } = {}) {
  const start = readJson(path.join(runDir, 'start.json'))
  // Files from earlier requests this version was built on, if those never went into the project.
  const carried = fs.existsSync(path.join(runDir, 'carried.json')) ? readJson(path.join(runDir, 'carried.json')) : {}
  const all = [...new Set([...Object.keys(carried), ...changedFiles(path.join(runDir, `${name}.git`), copy).map((f) => f.path)])]
  const skipped = all.filter((f) => leaveOut(f) || look(path.join(copy, f))?.isSymbolicLink())
  const files = all.filter((f) => !skipped.includes(f))
  const applied = Object.fromEntries(files.map((f) => [f, hash(path.join(copy, f))]))
  const conflicts = files.filter((f) => { const now = hash(path.join(project, f)); return now !== (start[f] ?? null) && now !== applied[f] && !(f in carried && now === carried[f]) })
  if (check || (conflicts.length && !force)) return { conflicts, skipped } // `check` only looks
  const backup = path.join(runDir, `restore-${Date.now()}`)
  const point = path.join(runDir, 'restore.json')
  try {
    swap(project, copy, files, backup, () => fs.writeFileSync(point, JSON.stringify({ name, backup, applied, at: new Date().toISOString() })))
  } catch (e) { if (!e.halfway) fs.rmSync(point, { force: true }); throw e }
  return { conflicts: [], skipped }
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

export function undo(project, runDir, { force = false } = {}) {
  const point = path.join(runDir, 'restore.json')
  const { backup, applied } = readJson(point)
  const files = Object.keys(applied)
  const conflicts = files.filter((f) => hash(path.join(project, f)) !== applied[f])
  if (conflicts.length && !force) return { conflicts }
  swap(project, backup, files, path.join(runDir, `undone-${Date.now()}`))
  fs.rmSync(point)
  return { conflicts: [] }
}
