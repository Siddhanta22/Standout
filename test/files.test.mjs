import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { bringUpToDate, changedFiles, hash, layTogether, snapshot, takeFile, undo, useVersion, withoutMadeAgain } from '../files.mjs'

// A project with two files, and a finished version that edits one, deletes one and adds one.
function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'both-test-')))
  const project = path.join(root, 'project'), runDir = path.join(root, 'run'), copy = path.join(runDir, 'copy')
  const put = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text) }
  for (const dir of [project, copy]) { put(dir, 'a.txt', 'old'); put(dir, 'gone.txt', 'bye') }
  fs.writeFileSync(path.join(runDir, 'start.json'), JSON.stringify({ 'a.txt': hash(path.join(project, 'a.txt')), 'gone.txt': hash(path.join(project, 'gone.txt')) }))
  snapshot(path.join(runDir, 'claude.git'), copy)
  put(copy, 'a.txt', 'new'); put(copy, 'src/b c.txt', 'added'); fs.rmSync(path.join(copy, 'gone.txt'))
  const read = (f) => { try { return fs.readFileSync(path.join(project, f), 'utf8') } catch { return null } }
  return { root, project, runDir, copy, put, read, use: (o) => useVersion(project, runDir, 'claude', copy, o), undo: (o) => undo(project, runDir, o) }
}

test('Use this edits, adds and deletes, and Undo puts everything back', () => {
  const t = setup()
  assert.deepEqual(t.use(), { conflicts: [], skipped: [], combined: [] })
  assert.deepEqual([t.read('a.txt'), t.read('src/b c.txt'), t.read('gone.txt')], ['new', 'added', null])
  assert.deepEqual(t.undo().conflicts, [])
  assert.deepEqual([t.read('a.txt'), t.read('src/b c.txt'), t.read('gone.txt')], ['old', null, 'bye'])
  assert.equal(fs.existsSync(path.join(t.project, 'src')), false)
})

test('folders a tool can make again are never part of a change', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'standout-made-')), copy = path.join(root, 'copy'), git = path.join(root, 'x.git'), put = (f, text = 'x') => { fs.mkdirSync(path.dirname(path.join(copy, f)), { recursive: true }); fs.writeFileSync(path.join(copy, f), text) }
  put('Cargo.toml'); put('old [1]/target/CACHEDIR.TAG'); put('old [1]/target/a.o')
  snapshot(git, copy)
  put('src/main.rs'); put('target/CACHEDIR.TAG'); put('target/debug/shop'); put('old [1]/target/b.o'); put('docs/target/plan.md') // that one is yours
  assert.deepEqual(changedFiles(git, copy).map((f) => f.path).toSorted(), ['docs/target/plan.md', 'src/main.rs'])
  assert.deepEqual(withoutMadeAgain(['a', 'target/CACHEDIR.TAG', 'target/a', 'targets/b']), ['a', 'targets/b'])
  fs.rmSync(root, { recursive: true })
})

test('files you edited meanwhile are not touched until you agree', () => {
  const t = setup()
  t.put(t.project, 'a.txt', 'my edit')
  assert.deepEqual(t.use().conflicts, ['a.txt'])
  assert.deepEqual([t.read('a.txt'), t.read('src/b c.txt'), t.read('gone.txt')], ['my edit', null, 'bye'])
  t.use({ force: true })
  assert.equal(t.read('a.txt'), 'new')
  t.undo()
  assert.equal(t.read('a.txt'), 'my edit')
})

test('a new file of yours with the same name counts as an edit', () => {
  const t = setup()
  t.put(t.project, 'src/b c.txt', 'mine')
  assert.deepEqual(t.use().conflicts, ['src/b c.txt'])
})

test('edits to other files are kept', () => {
  const t = setup()
  t.put(t.project, 'other.txt', 'mine')
  assert.deepEqual(t.use().conflicts, [])
  t.undo()
  assert.equal(t.read('other.txt'), 'mine')
})

test('Undo warns about edits made after Use this, and keeps a copy if you go ahead', () => {
  const t = setup()
  t.use()
  t.put(t.project, 'a.txt', 'later edit')
  assert.deepEqual(t.undo().conflicts, ['a.txt'])
  assert.equal(t.read('a.txt'), 'later edit')
  t.undo({ force: true })
  assert.equal(t.read('a.txt'), 'old')
  const saved = fs.readdirSync(t.runDir).find((d) => d.startsWith('undone-'))
  assert.equal(fs.readFileSync(path.join(t.runDir, saved, 'a.txt'), 'utf8'), 'later edit')
})

test('secrets, tool settings and links are never put in the project', () => {
  const t = setup()
  t.put(t.copy, '.env', 'KEY=1'); t.put(t.copy, '.envrc', 'KEY=1'); t.put(t.copy, '.npmrc', 'KEY=1'); t.put(t.copy, '.claude/settings.json', '{}')
  fs.symlinkSync('/etc', path.join(t.copy, 'link'))
  assert.deepEqual(t.use().skipped.sort(), ['.claude/settings.json', '.env', '.envrc', '.npmrc', 'link'])
  assert.deepEqual([t.read('.env'), t.read('.claude/settings.json'), fs.existsSync(path.join(t.project, 'link'))], [null, null, false])
})

test('never writes outside the project through a linked folder', () => {
  const t = setup()
  fs.mkdirSync(path.join(t.root, 'outside'))
  fs.symlinkSync(path.join(t.root, 'outside'), path.join(t.project, 'src'))
  assert.throws(() => t.use({ force: true }), /outside/)
  assert.deepEqual(fs.readdirSync(path.join(t.root, 'outside')), [])
  assert.equal(t.read('a.txt'), 'old')
})

test('if a write fails halfway, the project goes back to how it was', () => {
  const t = setup()
  fs.mkdirSync(path.join(t.project, 'src')); fs.chmodSync(path.join(t.project, 'src'), 0o555)
  assert.throws(() => t.use())
  fs.chmodSync(path.join(t.project, 'src'), 0o755)
  assert.deepEqual([t.read('a.txt'), t.read('gone.txt')], ['old', 'bye'])
  assert.equal(fs.existsSync(path.join(t.runDir, 'restore.json')), false)
})

test('a file can become a folder and back again', () => {
  const t = setup()
  fs.rmSync(path.join(t.copy, 'a.txt')); t.put(t.copy, 'a.txt/inner', 'x')
  assert.deepEqual(t.use().conflicts, [])
  assert.equal(t.read('a.txt/inner'), 'x')
  assert.deepEqual(t.undo().conflicts, [])
  assert.equal(t.read('a.txt'), 'old')
})

test('a folder of yours in the way stops it, with nothing changed', () => {
  const t = setup()
  t.put(t.project, 'src/b c.txt/mine', 'keep')
  assert.throws(() => t.use({ force: true }), /folder/)
  assert.deepEqual([t.read('a.txt'), t.read('src/b c.txt/mine')], ['old', 'keep'])
})

test('the restore point exists before the first file changes', () => {
  const t = setup(), rm = fs.rmSync
  let seen = null
  fs.rmSync = (...a) => { seen ??= fs.existsSync(path.join(t.runDir, 'restore.json')); return rm(...a) }
  try { t.use() } finally { fs.rmSync = rm }
  assert.equal(seen, true)
})

test('signing your Git commits doesn’t get in the way', () => {
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'true' })
  try { setup() } finally { for (const k of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) delete process.env[k] }
})

// A version that changed the top of a longer file, while you changed something else in it.
const LINES = ['title', 'one', 'two', 'three', 'four', 'five', 'six', 'hours', 'end', '']
const lines = (change = {}) => LINES.map((l) => change[l] ?? l).join('\n')
function longer(file = 'page.txt', start = lines(), version = lines({ title: 'new title' })) {
  const t = setup(), runDir = path.join(t.root, 'run2'), copy = path.join(runDir, 'copy')
  t.put(t.project, file, start); t.put(copy, file, start)
  fs.writeFileSync(path.join(runDir, 'start.json'), JSON.stringify({ [file]: hash(path.join(copy, file)) }))
  snapshot(path.join(runDir, 'claude.git'), copy)
  t.put(copy, file, version)
  return { ...t, runDir, copy, use: (o) => useVersion(t.project, runDir, 'claude', copy, o), undo: (o) => undo(t.project, runDir, o) }
}

test('edits to different parts of a file go in together, and Undo only takes out the version’s', () => {
  const t = longer()
  t.put(t.project, 'page.txt', lines({ hours: '8 to 6' }))
  assert.deepEqual(t.use({ check: true }), { conflicts: [], skipped: [] })
  assert.equal(t.read('page.txt'), lines({ hours: '8 to 6' }))
  assert.deepEqual(t.use().conflicts, [])
  assert.equal(t.read('page.txt'), lines({ title: 'new title', hours: '8 to 6' }))
  assert.equal(fs.readFileSync(path.join(t.copy, 'page.txt'), 'utf8'), lines({ title: 'new title' }))
  assert.deepEqual(t.undo().conflicts, [])
  assert.equal(t.read('page.txt'), lines({ hours: '8 to 6' }))
})

test('edits to the same part, a deleted file and a file that isn’t text are yours to decide', () => {
  const same = longer(); same.put(same.project, 'page.txt', lines({ title: 'my title' }))
  const gone = longer(); fs.rmSync(path.join(gone.project, 'page.txt'))
  const picture = longer('a.bin', '\0\n1\n2\n3\n4\n5\n6\n', '\0x\n1\n2\n3\n4\n5\n6\n'); picture.put(picture.project, 'a.bin', '\0\n1\n2\n3\n4\n5\n6x\n')
  for (const [t, f] of [[same, 'page.txt'], [gone, 'page.txt'], [picture, 'a.bin']]) { const was = t.read(f); assert.deepEqual(t.use().conflicts, [f]); assert.equal(t.read(f), was) }
})

test('a settings file that would no longer be valid isn’t combined', () => {
  const file = 'package.json', json = (a, b) => `{\n  "a": 1${a}\n\n\n\n\n  "z": 2${b}\n}\n`, t = longer(file, json(',', ''), json(',', ',\n  "new": 1'))
  t.put(t.project, file, json(',\n  "new": 2,', ''))
  assert.deepEqual(t.use().conflicts, []) // both are fine together
  const bad = longer(file, '{\n  "a": 1,\n\n\n\n  "z": 2\n}\n', '{\n  "a": 1\n\n\n\n}\n')
  bad.put(bad.project, file, '{\n  "b": 1,\n  "a": 1,\n\n\n\n  "z": 2\n}\n')
  for (const f of bad.use().conflicts) assert.equal(f, file)
  assert.doesNotThrow(() => JSON.parse(bad.read(file)))
})

test('the next message starts from the latest project plus what this conversation changed', () => {
  const t = longer(), dest = path.join(t.root, 'next'), next = path.join(t.root, 'run3')
  t.put(t.copy, 'mine.txt', 'by the version')
  t.put(t.project, 'page.txt', lines({ hours: '8 to 6' })); t.put(t.project, 'other.txt', 'from another conversation'); fs.rmSync(path.join(t.project, 'a.txt'))
  fs.writeFileSync(path.join(t.runDir, 'start.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(t.runDir, 'start.json'), 'utf8')), 'a.txt': hash(path.join(t.root, 'run', 'copy', 'gone.txt')) }))
  t.put(t.copy, 'a.txt', 'old')
  fs.mkdirSync(next); fs.cpSync(t.copy, dest, { recursive: true })
  const listed = Object.fromEntries(['page.txt', 'other.txt', 'gone.txt'].map((f) => [f, hash(path.join(t.project, f))]))
  bringUpToDate(t.project, listed, { runDir: t.runDir, name: 'claude', copy: t.copy }, next, dest)
  const read = (f) => { try { return fs.readFileSync(path.join(dest, f), 'utf8') } catch { return null } }
  assert.deepEqual([read('page.txt'), read('other.txt'), read('mine.txt')], [lines({ title: 'new title', hours: '8 to 6' }), 'from another conversation', 'by the version'])
  // It goes in without a question, also after yet another edit to that file.
  snapshot(path.join(next, 'codex.git'), dest)
  fs.writeFileSync(path.join(dest, 'page.txt'), lines({ title: 'new title', hours: '8 to 6', four: 'FOUR' }))
  t.put(t.project, 'page.txt', lines({ hours: '8 to 6', end: 'the end' }))
  assert.deepEqual(useVersion(t.project, next, 'codex', dest).conflicts, [])
  assert.deepEqual([t.read('page.txt'), t.read('mine.txt')], [lines({ title: 'new title', hours: '8 to 6', four: 'FOUR', end: 'the end' }), 'by the version'])
})

test('a part both changed stays as this conversation has it, and is still asked about when it’s added', () => {
  const t = longer(), dest = path.join(t.root, 'next'), next = path.join(t.root, 'run3')
  t.put(t.project, 'page.txt', lines({ title: 'my title' }))
  fs.mkdirSync(next); fs.cpSync(t.copy, dest, { recursive: true })
  bringUpToDate(t.project, { 'page.txt': hash(path.join(t.project, 'page.txt')) }, { runDir: t.runDir, name: 'claude', copy: t.copy }, next, dest)
  snapshot(path.join(next, 'codex.git'), dest)
  assert.equal(fs.readFileSync(path.join(dest, 'page.txt'), 'utf8'), lines({ title: 'new title' }))
  assert.deepEqual(useVersion(t.project, next, 'codex', dest).conflicts, ['page.txt'])
})

test('what can’t be combined is laid side by side, in a copy', () => {
  const t = longer(), dest = path.join(t.root, 'dest'), marks = ['mine', 'before', 'theirs']
  for (const f of ['photo.bin', 'package-lock.json']) { t.put(t.copy, f, 'a\0'); t.put(t.project, f, 'b\0') }
  t.put(t.copy, 'new.txt', 'new'); t.put(t.project, 'page.txt', lines({ title: 'my title' }))
  fs.cpSync(t.project, dest, { recursive: true })
  assert.deepEqual(layTogether(dest, { runDir: t.runDir, name: 'claude', copy: t.copy }, marks), { marked: ['page.txt'], whole: [{ file: 'photo.bin', yours: true, theirs: true }], locks: ['package-lock.json'] })
  assert.equal(fs.readFileSync(path.join(dest, 'page.txt'), 'utf8').split('\n').slice(0, 8).join('|'), '<<<<<<< mine|my title|||||||| before|title|=======|new title|>>>>>>> theirs|one')
  assert.equal(fs.readFileSync(path.join(dest, 'new.txt'), 'utf8'), 'new')
  assert.equal(t.read('page.txt'), lines({ title: 'my title' }))
  takeFile(dest, t.copy, 'photo.bin')
  assert.equal(fs.readFileSync(path.join(dest, 'photo.bin'), 'utf8'), 'a\0')
})
