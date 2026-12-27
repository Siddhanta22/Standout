// The whole path through the real server and script, with stand-in agents.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const fake = path.join(import.meta.dirname, 'fake-agent.mjs')
const servers = []
after(() => servers.forEach((s) => s.kill()))

async function app() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'both-app-')))
  const project = path.join(root, 'project'), runs = path.join(root, 'runs')
  fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'readme.txt'), 'line one\nmine\n'); execFileSync('git', ['init', '-q'], { cwd: project })
  const t = { root, project, read: (f) => { try { return fs.readFileSync(path.join(project, f), 'utf8') } catch { return null } } }
  t.start = async () => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../server.mjs')], { env: { ...process.env, PORT: '0', BOTH_RUNS: runs, CLAUDE_BIN: fake, CODEX_BIN: fake }, stdio: ['ignore', 'pipe', 'inherit'] })
    servers.push(child); t.child = child
    t.url = await new Promise((ok) => child.stdout.on('data', (d) => { const m = /http:\S+/.exec(d); if (m) ok(m[0]) }))
  }
  await t.start()
  t.post = async (what, data = {}, headers = {}) => { const r = await fetch(`${t.url}/api/${what}`, { method: 'POST', headers: { origin: t.url, 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) }); return { status: r.status, ...await r.json() } }
  t.get = async (p) => (await fetch(t.url + p)).json()
  t.until = async (ok) => { for (let i = 0; i < 400; i++) { const s = await t.get('/api/state'); if (ok(s)) return s; await new Promise((r) => setTimeout(r, 100)) } throw new Error(`stuck: ${JSON.stringify(await t.get('/api/state'))}`) }
  t.build = async (request) => { assert.equal((await t.post('build', { request })).status, 200); return t.until((s) => s.screen !== 'building') }
  assert.equal((await t.post('project', { folder: project })).status, 200)
  return t
}

test('request, best result, code, warning, Use this, Undo', { concurrency: false }, async () => {
  const t = await app()
  const s = await t.build('do it')
  assert.deepEqual([s.screen, s.outcome.kind, s.outcome.winner, s.outcome.reasons[0], s.outcome.difference], ['result', 'best', 'claude', 'codex judge says so', 'It is shorter.'])
  assert.equal(t.read('made.txt'), null)
  assert.deepEqual((await t.get('/api/code/claude')).map((f) => [f.path, f.add, f.cut]), [['made.txt', 1, 0], ['readme.txt', 1, 1]])
  assert.deepEqual((await t.get('/api/code/claude?file=readme.txt')).lines, [['@', '', ''], [' ', 1, 'line one'], ['-', '', 'mine'], ['+', 2, 'edited by claude']])
  fs.writeFileSync(path.join(t.project, 'readme.txt'), 'my edit')
  assert.deepEqual((await t.post('use', { name: 'claude' })).conflicts, ['readme.txt'])
  assert.equal(t.read('readme.txt'), 'my edit')
  assert.equal((await t.post('use', { name: 'claude', force: true })).state.screen, 'used')
  assert.equal(t.read('made.txt'), '<b>by claude</b>\n')
  assert.equal((await t.post('use', { name: 'codex' })).status, 409)
  t.child.kill(); await t.start() // the result survives a restart
  assert.equal((await t.get('/api/state')).screen, 'used')
  assert.equal((await t.post('undo')).state.screen, 'result')
  assert.deepEqual([t.read('readme.txt'), t.read('made.txt')], ['my edit', null])
})

test('close call, then the other version', async () => {
  const t = await app()
  const s = await t.build('SPLIT')
  assert.equal(s.outcome.kind, 'close')
  await t.post('use', { name: 'codex' })
  assert.equal(t.read('made.txt'), '<b>by codex</b>\n')
})

test('one agent fails, or both do, or neither changes anything', async () => {
  const t = await app()
  let s = await t.build('BREAK-codex')
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.versions.codex.failed], ['only', 'claude', 'usage limit reached'])
  assert.equal((await t.post('use', { name: 'codex' })).status, 404)
  assert.equal((await t.build('BREAK-codex BREAK-claude')).outcome.kind, 'failed')
  assert.equal((await t.build('NOTHING')).outcome.kind, 'nochange')
})

test('stop one agent, and cancel', async () => {
  const t = await app()
  await t.post('build', { request: 'SLOW-codex' })
  await t.until((s) => s.steps?.claude === 'Finished' && s.steps.codex === 'Building')
  assert.equal((await t.post('build', { request: 'again' })).status, 409)
  await t.post('stop', { name: 'codex' })
  const s = await t.until((x) => x.screen === 'result')
  assert.deepEqual([s.outcome.kind, s.versions.codex.failed], ['only', 'you stopped it'])
  await t.post('build', { request: 'SLOW-codex SLOW-claude' })
  await t.until((x) => x.steps?.claude === 'Building')
  assert.equal((await t.post('cancel')).state.screen, 'home')
  await new Promise((r) => setTimeout(r, 500))
  const left = execFileSync('ps', ['axo', 'command'], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(t.root))
  assert.deepEqual(left, [])
})

test('a finished page opens at its own address, with screenshots', async () => {
  const t = await app()
  const s = await t.build('PAGE')
  assert.equal(s.versions.claude.page, true)
  assert.equal((await fetch(t.url + s.versions.claude.shot)).headers.get('content-type'), 'image/png')
  const { url } = await t.post('open', { name: 'claude' })
  assert.notEqual(new URL(url).origin, t.url)
  assert.match(await (await fetch(url)).text(), /by claude/)
  assert.equal((await fetch(`${url}..%2f..%2fsettings.json`)).status, 404)
  assert.equal((await t.post('build', { request: 'x' }, { origin: new URL(url).origin })).status, 403)
})

test('other websites are refused, and a folder without Git is explained', async () => {
  const t = await app()
  assert.equal((await t.post('undo', {}, { origin: 'https://example.com' })).status, 403)
  assert.equal((await t.post('undo', {}, { 'content-type': 'text/plain' })).status, 403)
  const status = await new Promise((ok) => http.get(`${t.url}/api/state`, { headers: { host: 'example.com' } }, (r) => { r.resume(); ok(r.statusCode) }))
  assert.equal(status, 403)
  const r = await t.post('project', { folder: t.root })
  assert.match(r.error, /git init/)
  for (const folder of ['~', '/']) assert.match((await t.post('project', { folder })).error, /home folder/)
  assert.equal((await t.post('build', { request: '  ' })).status, 400)
})

test('Undo still works after moving on to another request', async () => {
  const t = await app()
  await t.build('first')
  await t.post('use', { name: 'claude' })
  const s = (await t.post('fresh')).state
  assert.deepEqual([s.screen, s.last.name], ['home', 'claude'])
  await t.build('NOTHING')
  assert.equal((await t.post('undo')).status, 200)
  assert.deepEqual([t.read('made.txt'), t.read('readme.txt')], [null, 'line one\nmine\n'])
  assert.equal((await t.post('undo')).status, 409)
})

test('build output from the checks is not part of the result', async () => {
  const t = await app()
  const s = await t.build('SCRIPTS')
  assert.equal(s.versions.claude.build, 'passed')
  assert.deepEqual((await t.get('/api/code/claude')).map((f) => f.path), ['made.txt', 'package.json', 'readme.txt'])
})

test('one agent’s broken output doesn’t cost the other’s work', async () => {
  const t = await app()
  const s = await t.build('NESTED-codex')
  assert.deepEqual([s.screen, s.outcome.kind, s.outcome.winner], ['result', 'only', 'claude'])
})

test('when neither agent finishes, it doesn’t wait for the project’s own slow tests', async () => {
  const t = await app()
  fs.writeFileSync(path.join(t.project, 'package.json'), JSON.stringify({ scripts: { test: 'sleep 25' } }))
  const from = Date.now()
  assert.equal((await t.build('BREAK-claude BREAK-codex')).outcome.kind, 'failed')
  assert.ok(Date.now() - from < 10_000)
})
