import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hash, snapshot, undo, useVersion } from '../files.mjs'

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
  assert.deepEqual(t.use(), { conflicts: [], skipped: [] })
  assert.deepEqual([t.read('a.txt'), t.read('src/b c.txt'), t.read('gone.txt')], ['new', 'added', null])
  assert.deepEqual(t.undo(), { conflicts: [] })
  assert.deepEqual([t.read('a.txt'), t.read('src/b c.txt'), t.read('gone.txt')], ['old', null, 'bye'])
  assert.equal(fs.existsSync(path.join(t.project, 'src')), false)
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
