// The whole path through the real server and script, with stand-in agents.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { openBrowser } from '../browser.mjs'
import { findPostgres } from '../database.mjs'
import { findBrowser } from '../system.mjs'

const fake = path.join(import.meta.dirname, 'fake-agent.mjs')
const servers = []
after(() => servers.forEach((s) => s.kill()))

const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
async function app(env = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'both-app-')))
  const project = path.join(root, 'project'), runs = path.join(root, 'runs'), home = path.join(root, 'home'), window = path.join(root, 'folder-window')
  fs.mkdirSync(home)
  fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'readme.txt'), 'line one\nmine\n'); execFileSync('git', ['init', '-q'], { cwd: project })
  const t = { root, project, home, window, read: (f) => { try { return fs.readFileSync(path.join(project, f), 'utf8') } catch { return null } } }
  t.start = async () => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../server.mjs')], { env: { ...process.env, PORT: '0', BOTH_RUNS: runs, HOME: home, JOIN_FOR: '0', PACKAGE_INFO: 'http://127.0.0.1:9', FOLDER_WINDOW: window, TERMINAL_WINDOW: path.join(root, 'terminal'), OPEN_WINDOW: path.join(root, 'open'), CLAUDE_BIN: fake, CODEX_BIN: fake, ...env }, stdio: ['ignore', 'pipe', 'inherit'] })
    servers.push(child); t.child = child
    t.url = await new Promise((ok) => child.stdout.on('data', (d) => { const m = /http:\S+/.exec(d); if (m) ok(m[0]) }))
  }
  await t.start()
  // Shows the newest turn's fields next to the state's own, and acts on that turn unless told otherwise.
  const flat = (x) => ({ ...x, ...x.turns?.at(-1), steps: x.live?.steps })
  let newest
  const seen = (x) => { newest = x.turns?.at(-1)?.id ?? x.last?.id ?? newest; return flat(x) }
  t.post = async (what, data = {}, headers = {}) => {
    // A new request starts without a project, so this picks the usual one, as you would.
    if (what === 'build' && !(await t.state()).project) await t.post('project', { folder: project })
    const r = await fetch(`${t.url}/api/${what}`, { method: 'POST', headers: { origin: t.url, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ run: newest, ...data }) })
    const body = await r.json()
    return { status: r.status, ...body, ...(body.state && { state: seen(body.state) }) }
  }
  t.code = (name, file) => t.get(`/api/code/${newest}/${name}${file ? `?file=${file}` : ''}`)
  t.state = async () => seen(await t.get('/api/state'))
  t.get = async (p) => (await fetch(t.url + p)).json()
  t.until = async (ok) => { for (let i = 0; i < 400; i++) { const s = await t.state(); if (ok(s)) return s; await new Promise((r) => setTimeout(r, 100)) } throw new Error(`stuck: ${JSON.stringify(await t.get('/api/state'))}`) }
  // Where Standout would ask which version should change, this answers with the suggested one.
  t.build = async (request) => { const { choose: c } = await t.state(); assert.equal((await t.post('build', { request, ...(c && { change: { run: c.run, name: c.names[0] } }) })).status, 200); return t.until((s) => !s.live) }
  assert.equal((await t.post('project', { folder: project })).status, 200)
  return t
}

test('request, best result, code, warning, Use this, Undo', { concurrency: false }, async () => {
  const t = await app()
  const s = await t.build('do it')
  assert.deepEqual([s.screen, s.outcome.kind, s.outcome.winner, s.outcome.reasons[0], s.outcome.difference], ['chat', 'best', 'claude', 'codex judge says so', 'It is shorter.'])
  assert.equal(t.read('made.txt'), null)
  assert.deepEqual((await t.code('claude')).map((f) => [f.path, f.add, f.cut]), [['made.txt', 1, 0], ['readme.txt', 1, 1]])
  assert.deepEqual((await t.code('claude', 'readme.txt')).lines, [['@', '', ''], [' ', 1, 'line one'], ['-', '', 'mine'], ['+', 2, 'edited by claude']])
  fs.writeFileSync(path.join(t.project, 'readme.txt'), 'my edit')
  assert.deepEqual((await t.post('use', { name: 'claude' })).conflicts, ['readme.txt'])
  assert.equal(t.read('readme.txt'), 'my edit')
  assert.equal((await t.post('use', { name: 'claude', force: true })).state.used, 'claude')
  assert.equal(t.read('made.txt'), '<b>by claude</b>\n')
  assert.equal((await t.post('use', { name: 'claude' })).status, 409) // it's in already
  t.child.kill(); await t.start() // the result survives a restart
  assert.equal((await t.state()).used, 'claude')
  assert.equal((await t.post('undo')).state.used, null)
  assert.deepEqual([t.read('readme.txt'), t.read('made.txt')], ['my edit', null])
})

test('when the judges disagree there is no clear best, and either can be used', async () => {
  const t = await app()
  const { outcome } = await t.build('SPLIT')
  assert.deepEqual([outcome.kind, Object.keys(outcome.for).sort()], ['near', ['claude', 'codex']])
  const name = outcome.winner === 'claude' ? 'codex' : 'claude'
  await t.post('use', { name })
  assert.equal(t.read('made.txt'), `<b>by ${name}</b>\n`)
})

test('typing goes on from the best result, and with no clear best your message waits until you pick', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app()
  await t.post('internet', { allow: false })
  await t.build('do it')
  const browser = await openBrowser({ internet: true }), on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const picks = () => on(`return [...document.querySelectorAll('.go .take')].map((x) => [x.id.split('/').at(-1), x.textContent, x.classList.contains('main')])`)
  const type = (text) => on(`const box = document.getElementById('ask'); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event('input')); box.form.requestSubmit()`)
  const shown = async (ok) => { for (let i = 0; i < 100; i++) { if (ok(await picks())) return picks(); await new Promise((r) => setTimeout(r, 100)) } throw new Error(JSON.stringify(await picks())) }
  try {
    await browser.go(t.url)
    assert.deepEqual(await shown((x) => x.length), [['claude', 'Add to my project', true], ['codex', 'Add to my project', false]])
    assert.deepEqual(await on(`return [document.querySelector('.turn h2').textContent, document.querySelector('.tag').textContent]`), ['Claude’s stands out', 'Standout'])
    await on(`document.getElementById('list').click()`)
    assert.match(await on(`return document.querySelector('.chat').title`), /Claude’s stands out/)
    await on(`document.getElementById('list').click()`)
    await type('SECOND SPLIT')
    let s = await t.until((x) => x.turns.length === 2)
    assert.equal(s.turns[0].continued, 'claude')
    assert.deepEqual((await shown((x) => x.length && !x.some(([, , main]) => main))).map(([n]) => n).sort(), ['claude', 'codex'])
    assert.equal(await on(`return document.querySelector('.turn:last-of-type h2').textContent`), 'A close call')
    await type('do it again')
    await new Promise((r) => setTimeout(r, 500))
    s = await t.state()
    assert.deepEqual([s.live, s.turns.length, await on(`return document.getElementById('ask').value`)], [null, 2, 'do it again'])
    assert.deepEqual((await picks()).map(([, text]) => text), ['Build on this one', 'Build on this one'])
    await on(`document.querySelector('.go .take[id$=codex]').click()`)
    s = await t.until((x) => x.turns.length === 3)
    assert.deepEqual([s.turns[1].continued, s.request], ['codex', 'do it again'])
  } finally { await browser.close() }
})

test('adding a version says which earlier changes come along, and they go in and out together', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app()
  await t.post('internet', { allow: false })
  await t.build('do it')
  await t.build('SECOND')
  const browser = await openBrowser({ internet: true }), on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (want) => { for (let i = 0; i < 100; i++) { if (want.test(await on(`return document.querySelector('.turn:last-of-type')?.textContent ?? ''`))) return; await new Promise((r) => setTimeout(r, 100)) } throw new Error(await on(`return document.body.textContent`)) }
  const press = (text) => on(`[...document.querySelectorAll('.turn:last-of-type button')].find((b) => b.textContent === '${text}').click()`)
  try {
    await browser.go(t.url)
    await until(/Which one do you want\?Adding one also adds your earlier change: do it/)
    assert.equal(t.read('made.txt'), null)
    await press('Add to my project')
    await until(/Both changes are in your project3 files changed in project\. Undo puts them back the way they were\./)
    assert.deepEqual([t.read('made.txt'), t.read('second.txt')], ['<b>by claude</b>\n', 'second by claude\n'])
    await press('Undo')
    await until(/Which one do you want/)
    assert.deepEqual([t.read('made.txt'), t.read('second.txt')], [null, null])
  } finally { await browser.close() }
})

test('another version takes the place of the one in your project, unless something builds on it', async () => {
  const t = await app()
  const s = await t.build('do it')
  await t.post('use', { name: 'claude' })
  assert.equal((await t.state()).canSwap, true)
  let r = await t.post('use', { name: 'codex' })
  assert.deepEqual([r.status, r.state.used, t.read('made.txt'), t.read('readme.txt')], [200, 'codex', '<b>by codex</b>\n', 'line one\nedited by codex\n'])
  fs.writeFileSync(path.join(t.project, 'readme.txt'), 'my edit')
  r = await t.post('use', { name: 'claude' })
  assert.deepEqual([r.edited, r.conflicts, t.read('readme.txt'), r.state.used], [true, ['readme.txt'], 'my edit', 'codex'])
  r = await t.post('use', { name: 'claude', force: true })
  assert.deepEqual([r.state.used, t.read('readme.txt')], ['claude', 'line one\nedited by claude\n'])
  await t.build('SECOND')
  assert.equal((await t.state()).turns[0].canSwap, false)
  assert.deepEqual([(await t.post('use', { run: s.id, name: 'codex' })).status, t.read('made.txt')], [409, '<b>by claude</b>\n'])
})

test('when another version can’t come in its place, the one in your project stays', async () => {
  const t = await app()
  fs.writeFileSync(path.join(t.project, 'page.txt'), Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n'))
  const s = await t.build('LINE-5')
  await t.post('use', { name: 'claude' })
  const before = t.read('page.txt'), start = path.join(t.root, 'runs', s.turns[0].id, 'start.json')
  // As if the project already had something else in that place before this one went in.
  fs.writeFileSync(start, JSON.stringify({ ...JSON.parse(fs.readFileSync(start, 'utf8')), 'page.txt': 'something else' }))
  const r = await t.post('use', { name: 'codex' }), now = await t.state()
  assert.deepEqual([r.status, t.read('page.txt'), now.used], [409, before, 'claude'])
  assert.equal((await t.post('undo')).state.used, null) // and it can still be taken out
  assert.match(t.read('page.txt'), /line 5\n/)
})

test('next to another conversation’s change it says so, and shows both together', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app()
  fs.writeFileSync(path.join(t.project, 'index.html'), '<h1>Bakery</h1>'); fs.writeFileSync(path.join(t.project, 'page.txt'), Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n'))
  const chat = async (request) => { await t.post('fresh', { folder: t.project }); assert.equal((await t.post('build', { request })).status, 200); return t.until((s) => !s.live && s.turns) }
  const one = await chat('Menu LINE-5'), two = await chat('Hours LINE-30')
  await t.post('reopen', { id: one.chat }); await t.post('use', { run: one.turns[0].id, name: 'claude' })
  await t.post('reopen', { id: two.chat })
  let s = (await t.post('use', { run: two.turns[0].id, name: 'claude' })).state
  assert.deepEqual([s.fitted, s.versions.claude.shot.includes('?in=')], [{ by: null, with: ['Menu LINE-5'] }, false])
  s = await t.until((x) => x.versions.claude.shot?.includes('?in='))
  const copy = path.join(t.root, 'runs', two.turns[0].id, s.versions.claude.shot.split('?in=')[1], 'copy')
  assert.match(fs.readFileSync(path.join(copy, 'page.txt'), 'utf8'), /line 5 by claude[^]*line 30 by claude/)
  assert.equal((await fetch(t.url + s.versions.claude.shot)).status, 200)
  await t.post('undo')
  assert.equal(fs.existsSync(copy), false)
})

test('the changes page opens the unchanged lines between changes, a part at a time', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), page = Array.from({ length: 400 }, (_, i) => `line ${i}`)
  fs.writeFileSync(path.join(t.project, 'page.txt'), `${page.join('\n')}\n`)
  await t.post('internet', { allow: false })
  const s = await t.build('LINE-150'), url = `/api/code/${s.turns[0].id}/claude?file=page.txt`
  assert.equal((await t.get(url)).total, 400)
  assert.deepEqual(await t.get(`${url}&from=1&to=2`), [[' ', 1, 'line 0'], [' ', 2, 'line 1']])
  for (const wrong of ['from=5&to=2', 'from=1&to=5000', 'from=-3&to=2', 'from=1.5&to=2', 'from=1']) assert.equal((await fetch(`${t.url}${url}&${wrong}`)).status, 404)
  const browser = await openBrowser({ internet: true }), on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const bars = () => on(`return [...document.querySelectorAll('.more-lines')].map((b) => b.textContent)`), numbers = () => on(`return [...document.querySelectorAll('.scroll .n')].map((n) => n.textContent).filter(Boolean).map(Number)`)
  const until = async (want) => { for (let i = 0; i < 100; i++) { if (JSON.stringify(await bars()) === JSON.stringify(want)) return; await new Promise((r) => setTimeout(r, 100)) } throw new Error(JSON.stringify(await bars())) }
  const press = (i) => on(`document.querySelectorAll('.more-lines')[${i}].click()`)
  try {
    await browser.go(t.url)
    for (let i = 0; i < 50 && !await on(`return !!document.querySelector('.go')`); i++) await new Promise((r) => setTimeout(r, 100))
    await on(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'See what changed').click()`)
    await until(['Show 100 more unchanged lines', 'Show 100 more unchanged lines'])
    assert.deepEqual(await numbers(), [148, 149, 150, 151, 152, 153, 154])
    await press(0) // the ones nearest to the change come first
    await until(['Show 47 unchanged lines', 'Show 100 more unchanged lines'])
    assert.equal((await numbers())[0], 48)
    await press(0)
    await until(['Show 100 more unchanged lines'])
    for (const left of [['Show 100 more unchanged lines'], ['Show 46 unchanged lines'], []]) { const before = (await numbers()).length; await press(0); for (let i = 0; i < 50 && (await numbers()).length === before; i++) await new Promise((r) => setTimeout(r, 100)); await until(left) }
    assert.deepEqual(await numbers(), page.map((_, i) => i + 1)) // the whole file, each line once and in order
  } finally { await browser.close() }
})

test('a version may be shown inside Standout and nowhere else, whatever it says itself, and a sign-in still works there', async () => {
  const t = await app(), s = await t.build('SERVER'), { copies } = JSON.parse(fs.readFileSync(path.join(t.root, 'runs', s.turns[0].id, 'result.json')))
  fs.writeFileSync(path.join(copies.claude, 'server.js'), `require('http').createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html', 'x-frame-options': 'DENY', 'content-security-policy': "img-src 'self'; frame-ancestors 'none'", 'set-cookie': ['session=1; Path=/; HttpOnly; SameSite=Lax', 'theme=dark; Secure'] }); r.end('<h1>hi</h1>') }).listen(process.env.PORT)`)
  await t.post('internet', { allow: true })
  const { url } = await t.post('open', { name: 'claude' }), { port } = new URL(t.url)
  const chrome = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 Chrome/150.0' } }), other = await fetch(url, { headers: { 'user-agent': 'Safari' } })
  assert.equal(chrome.headers.get('x-frame-options'), null)
  const policy = chrome.headers.get('content-security-policy')
  assert.ok(policy.startsWith(`img-src 'self'; , frame-ancestors http://localhost:${port} http://127.0.0.1:${port}, default-src 'self'`), policy) // its own, where it may be shown, and what it may reach
  assert.deepEqual(chrome.headers.getSetCookie(), ['session=1; Path=/; HttpOnly; SameSite=None; Secure; Partitioned', 'theme=dark; SameSite=None; Secure; Partitioned'])
  assert.deepEqual(other.headers.getSetCookie(), ['session=1; Path=/; HttpOnly; SameSite=Lax', 'theme=dark; Secure'])
  const page = await fetch(t.url)
  assert.match(page.headers.get('content-security-policy'), /frame-src http:\/\/127\.0\.0\.1:\*/)
  assert.equal(page.headers.get('x-frame-options'), 'DENY') // Standout itself is never shown inside another page
})

test('asking for something else starts from one version, and gives everyone the others to look at', async () => {
  const t = await app(), s = await t.build('PAGE'), run = s.turns[0].id
  assert.equal((await t.post('build', { request: 'LOOK codex’s heading with claude’s page', change: { run, name: 'claude', other: true } })).status, 200)
  const after = await t.until((x) => !x.live), looked = fs.readFileSync(path.join(t.home, 'looked'), 'utf8')
  assert.equal(after.turns.length, 2)
  const seen = looked.trim().split('\n')
  assert.ok(seen.length >= 3 && seen.every((line) => /\bcodex\b(,|$)/.test(line.replace(/^\w+/, ''))), looked) // both builders and the judges
  const { copies } = JSON.parse(fs.readFileSync(path.join(t.root, 'runs', after.turns[1].id, 'result.json')))
  for (const n of ['claude', 'codex']) assert.equal(fs.existsSync(path.join(copies[n], 'both-files')), false)
  assert.ok((await t.get(`/api/code/${after.turns[1].id}/codex`)).every((f) => !f.path.startsWith('both-files')))
})

test('something you add that changes nothing in a version leaves that version as it was', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app()
  fs.writeFileSync(path.join(t.project, 'page.txt'), Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n'))
  const run = (await t.build('PAGE')).turns[0].id
  await t.post('build', { request: 'LINE-3 PAUSE-claude', change: { run, name: 'claude' } })
  await t.until((x) => x.live?.steps.codex === 'Looking at its own screenshots')
  const { id } = (await t.get('/api/state')).live, saved = () => execFileSync('git', [`--git-dir=${path.join(t.root, 'runs', id, 'codex.git')}`, 'log', '--format=%s'], { encoding: 'utf8' }).includes('first version')
  while (!saved()) await new Promise((r) => setTimeout(r, 20)) // its first draft, which it now goes over
  await t.post('wait', { request: 'thanks' }); await t.post('sendnow')
  const s = await t.until((x) => !x.live)
  assert.deepEqual(['claude', 'codex'].map((n) => s.turns[1].versions[n].failed), [null, null])
})

test('naming another agent’s version gives everyone that version to look at, and nothing when none is named', async () => {
  const t = await app(), log = path.join(t.home, 'looked')
  fs.writeFileSync(path.join(t.project, 'page.txt'), Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n'))
  const first = (await t.build('PAGE')).turns[0].id
  const say = async (request) => {
    fs.rmSync(log, { force: true })
    const { turns } = await t.get('/api/state'), at = turns.at(-1)
    assert.equal((await t.post('build', { request, ...(!at.used && { change: { run: at.id, name: 'claude' } }) })).status, 200) // as if you had picked it, in case of a close call
    const s = await t.until((x) => !x.live), built = fs.readFileSync(log, 'utf8').trim().split('\n').filter((l) => l.includes(' built with '))
    assert.ok(built.length >= 2, built)
    return [s, [...new Set(built.map((l) => /with (.*?), \d+ attached/.exec(l)[1]))]]
  }
  assert.equal((await t.post('build', { request: 'LOOK LINE-1 make it blue', change: { run: first, name: 'claude' } })).status, 200)
  await t.until((x) => !x.live)
  assert.match(fs.readFileSync(log, 'utf8'), /built with none/)
  await t.post('use', { name: 'claude' })
  // both of codex's versions, as you may mean the older one, and none of claude's that the project already has
  assert.deepEqual((await say('LOOK LINE-2 use code-x’s heading'))[1], ['codex,codex-2,codex-2-pictures,codex-pictures'])
  assert.deepEqual((await say('LOOK LINE-3 make it green'))[1], ['none'])
  const [s, seen] = await say('LOOK LINE-4 mix in the other version')
  assert.match(seen[0], /^codex/)
  const { copies } = JSON.parse(fs.readFileSync(path.join(t.root, 'runs', s.turns.at(-1).id, 'result.json')))
  for (const n of ['claude', 'codex']) assert.equal(fs.existsSync(path.join(copies[n], 'both-files')), false)
})

test('clicking a version’s picture runs it in a preview, and what you typed there stays', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app()
  await t.post('internet', { allow: false })
  await t.build('PAGE')
  const browser = await openBrowser({ internet: true }), on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (what) => { for (let i = 0; i < 100; i++) { if (await on(`return !!(${what})`)) return; await new Promise((r) => setTimeout(r, 100)) } throw new Error(what) }
  const whose = () => on(`return document.querySelector('#try .whose b').textContent`), running = `document.querySelector('#try iframe') && !document.querySelector('#try .cover')`
  try {
    await browser.go(t.url)
    await until(`document.querySelector('.option .try')`)
    assert.equal(await on(`return [...document.querySelectorAll('main button')].some((b) => b.textContent === 'Open it')`), false)
    await on(`document.querySelector('.option .try').click()`)
    await until(running)
    assert.equal(await whose(), 'Claude’s version')
    await on(`document.querySelector('#try iframe').mark = 1; document.getElementById('try-right').click()`)
    await until(`document.querySelectorAll('#try iframe').length === 2 && !document.querySelector('#try .cover')`)
    assert.equal(await whose(), 'Codex’s version')
    await on(`document.getElementById('try-left').click(); document.getElementById('try-phone').click()`)
    await until(`document.querySelector('#try .app').getBoundingClientRect().width === 390`)
    assert.equal(await on(`return document.querySelector('#try iframe:not(.away)').mark`), 1) // the same one, still running
    await on(`document.getElementById('try-close').click()`)
    assert.equal(await on(`return document.getElementById('try').open || document.activeElement.className !== 'try'`), false)
    await on(`document.querySelector('.else').click()`)
    assert.equal(await on(`return document.getElementById('ask').placeholder`), 'What would you like instead?')
    await on(`document.querySelector('.option .try').click(); document.getElementById('try-add').click()`)
    await until(`document.querySelector('.added .try')`)
    assert.match(t.read('index.html'), /by claude/)
  } finally { await browser.close() }
})

test('in the preview, a link to another website and an app that stops both offer a way back', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app()
  await t.post('internet', { allow: true })
  const s = await t.build('SERVER PAGE'), { copies } = JSON.parse(fs.readFileSync(path.join(t.root, 'runs', s.turns[0].id, 'result.json')))
  fs.writeFileSync(path.join(copies.claude, 'server.js'), `require('http').createServer((q, r) => { if (q.url === '/order') process.exit(1); r.setHeader('content-type', 'text/html'); r.end('<style>body{margin:0}a{display:block;height:100px}</style><a href="https://example.com/">Elsewhere</a><a href="/order">Order</a>') }).listen(process.env.PORT)`)
  const browser = await openBrowser({ internet: true }), on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (what) => { for (let i = 0; i < 100; i++) { if (await on(`return !!(${what})`)) return; await new Promise((r) => setTimeout(r, 100)) } throw new Error(what) }
  const running = `document.querySelector('#try iframe') && !document.querySelector('#try .cover')`
  const click = async (down, then) => { // inside the app, as you would. A click in its very first moment can get lost, so it tries again.
    const { x, y } = await on(`const r = document.querySelector('#try iframe').getBoundingClientRect(); return { x: r.x + 20, y: r.y + ${down} }`)
    for (let i = 0; i < 20; i++) {
      for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
      await new Promise((r) => setTimeout(r, 500))
      if (await on(`return document.querySelector('#try .cover')?.textContent.includes('${then}')`)) return
    }
    throw new Error(then)
  }
  try {
    await browser.go(t.url)
    await until(`document.querySelector('.option .try')`)
    const before = await on(`return history.length`)
    for (let i = 0; i < 5; i++) await on(`document.querySelector('.option .try').click(); document.getElementById('try-close').click()`)
    assert.equal(await on(`return history.length`), before + 1) // Back isn't filled with previews you closed
    await on(`document.querySelector('.option .try').click()`)
    await until(running)
    await click(50, 'It leads to example.com')
    await on(`document.getElementById('try-back').click()`)
    await until(running) // the app itself is back
    await click(150, 'This one stopped')
    await on(`document.getElementById('try-again').click()`)
    await until(running)
  } finally { await browser.close() }
})

test('one judge writes the advice, without knowing whose version is whose', async () => {
  const t = await app(), advised = () => fs.readFileSync(path.join(t.home, 'advised'), 'utf8').trim().split('\n')
  let s = await t.build('COUNT')
  assert.equal(s.outcome.advice, '{claude}’s version is by claude. {codex}’s is by codex.\n\nYou still **must do this**.')
  assert.deepEqual(advised(), ['codex'])
  assert.deepEqual([s.versions.claude.points.good.sort(), s.versions.codex.points.good], [['claude judge says so', 'codex judge says so'], ['It is shorter.']])
  assert.doesNotMatch(fs.readFileSync(path.join(t.home, 'advice-prompt'), 'utf8'), /\bversion_(claude|codex)|(claude|codex) was chosen/i)
  await t.post('fresh')
  s = await t.build('SPLIT COUNT WORDLESS-codex') // another one writes it, and says when to pick each
  assert.match(s.outcome.advice, /Pick \{claude\}’s version if you like claude/); assert.match(s.outcome.advice, /Pick \{codex\}’s version if you like codex/)
  assert.deepEqual(advised(), ['codex', 'codex', 'claude'])
})

test('without the advice there is still a result', async () => {
  const t = await app()
  const s = await t.build('WORDLESS-codex WORDLESS-claude')
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.outcome.advice, s.outcome.reasons], ['best', 'claude', undefined, ['codex judge says so']])
})

test('skipping the wait while the advice is written keeps the result', async () => {
  const t = await app()
  await t.post('build', { request: 'PAUSE-advice COUNT' })
  await t.until(() => fs.existsSync(path.join(t.home, 'advised')))
  await t.post('finish')
  const s = await t.until((x) => !x.live)
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.outcome.advice], ['best', 'claude', undefined])
})

test('equal versions need no advice', async () => {
  const t = await app()
  const s = await t.build('EVEN-all COUNT')
  assert.deepEqual([s.outcome.kind, s.outcome.advice, fs.existsSync(path.join(t.home, 'advised'))], ['equal', undefined, false])
})

test('versions without a real difference are called equal, and a change still asks which', async () => {
  const t = await app()
  const s = await t.build('EVEN-all')
  assert.deepEqual([s.outcome.kind, s.outcome.among, s.choose.names.length, s.chats[0].kind], ['equal', ['claude', 'codex'], 2, 'equal'])
  await t.post('use', { name: s.outcome.winner })
  assert.equal(t.read('made.txt'), `<b>by ${s.outcome.winner}</b>\n`)
})

test('versions that match are shown as one, without judges or a choice', async () => {
  const t = await app()
  const s = await t.build('MATCH COUNT')
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.outcome.same, s.choose], ['same', 'claude', { codex: 'claude' }, null])
  assert.equal(fs.existsSync(path.join(t.home, 'judged')), false)
  await t.post('use', { name: 'claude' })
  assert.equal(t.read('made.txt'), 'the same for everyone\n')
})

test('the notes on how to get started are there after Use this', async () => {
  const t = await app()
  await t.build('NOTES')
  assert.equal((await t.post('use', { name: 'claude' })).state.versions.claude.start, '- Run npm start with your Claude key')
  assert.equal((await t.state()).versions.claude.note, 'Made it.')
})

test('one agent fails, or both do, or neither changes anything', async () => {
  const t = await app()
  let s = await t.build('BREAK-codex')
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.versions.codex.failed], ['only', 'claude', 'service unavailable'])
  assert.equal((await t.post('use', { name: 'codex' })).status, 404)
  await t.post('fresh')
  assert.equal((await t.build('BREAK-codex BREAK-claude')).outcome.kind, 'failed')
  await t.post('fresh')
  assert.equal((await t.build('NOTHING')).outcome.kind, 'nochange')
})

test('stop one agent, and cancel', async () => {
  const t = await app()
  await t.post('build', { request: 'SLOW-codex' })
  await t.until((s) => s.steps?.claude === 'Finished' && s.steps.codex === 'Building')
  assert.equal((await t.post('build', { request: 'again' })).status, 409)
  await t.post('stop', { name: 'codex' })
  const s = await t.until((x) => !x.live)
  assert.deepEqual([s.outcome.kind, s.versions.codex.failed], ['only', 'you stopped it'])
  await t.post('who', { who: 'all' })
  await t.post('build', { request: 'SLOW-codex SLOW-claude' })
  await t.until((x) => x.steps?.claude === 'Building')
  for (const name of ['claude', 'codex']) await t.post('stop', { name })
  const both = await t.until((x) => !x.live)
  assert.deepEqual([both.outcome, both.chats[0].stopped], [{ kind: 'failed', stopped: true }, false])
  assert.equal(both.chats[0].count, 1) // the stopped one isn't counted
  await t.post('build', { request: 'SLOW-codex SLOW-claude' })
  await t.until((x) => x.steps?.claude === 'Building')
  const back = (await t.post('cancel')).state
  assert.deepEqual([back.screen, back.turns.length, back.live], ['chat', 2, null])
  await new Promise((r) => setTimeout(r, 500))
  const left = execFileSync('ps', ['axo', 'command'], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(t.root))
  assert.deepEqual(left, [])
})

test('a build you stopped is not kept as history', async () => {
  const t = await app()
  await t.post('build', { request: 'SLOW-codex SLOW-claude' })
  await t.until((x) => x.steps?.claude === 'Building' && x.steps.codex === 'Building')
  for (const name of ['claude', 'codex']) await t.post('stop', { name })
  let s = await t.until((x) => !x.live)
  assert.deepEqual([s.screen, s.chats.length, s.chats[0].stopped], ['chat', 1, true]) // you stay where you are
  assert.equal((await t.post('fresh')).state.chats.length, 0)
  await t.post('reopen', { id: s.chat })
  await t.build('TELL')
  assert.doesNotMatch((await t.code('claude', 'told.txt')).lines.map((l) => l[2]).join(' '), /SLOW-codex/)
})

test('ending early with what is finished, and hearing when a build ends', async () => {
  const t = await app()
  assert.deepEqual(await t.get('/api/ending'), { heard: 0, end: null }) // nothing is being built
  await t.post('build', { request: 'SLOW-codex SLOW-claude' })
  assert.equal((await t.post('finish')).status, 409) // nothing is finished yet
  let end = t.get('/api/ending')
  await t.post('cancel')
  assert.deepEqual(await end, { heard: 1, end: null }) // you know, you cancelled it
  await t.post('build', { request: 'SLOW-codex' })
  end = t.get('/api/ending')
  await t.until((x) => x.steps?.claude === 'Finished')
  assert.equal((await t.post('finish')).status, 200)
  const { end: heard } = await end
  assert.deepEqual([heard.request, heard.outcome, heard.chat], ['SLOW-codex', { kind: 'only', winner: 'claude' }, (await t.state()).chat])
  await t.post('fresh')
  await t.post('build', { request: 'SLOW-judges' })
  await t.until((x) => x.live?.judging)
  await t.post('finish')
  assert.deepEqual((await t.until((x) => !x.live)).outcome, { kind: 'unjudged', skipped: true })
})

test('a finished version can be looked at and used while the other still builds', async () => {
  const t = await app()
  await t.post('build', { request: 'SLOW-codex PAGE' })
  let s = await t.until((x) => x.steps?.claude === 'Finished')
  const run = s.live.id
  assert.deepEqual([Object.keys(s.live.versions), s.live.versions.claude.changed, s.live.versions.claude.page], [['claude'], true, true])
  assert.equal((await fetch(t.url + s.live.versions.claude.shot)).status, 200)
  assert.ok((await t.get(`/api/code/${run}/claude`)).some((f) => f.path === 'made.txt'))
  const { url } = await t.post('open', { run, name: 'claude' })
  assert.match(await (await fetch(url)).text(), /by claude/)
  assert.equal((await t.post('use', { run, name: 'codex' })).status, 404) // not finished
  assert.equal((await t.state()).live.steps.codex, 'Building') // so nothing was stopped
  s = (await t.post('use', { run, name: 'claude' })).state
  assert.deepEqual([s.live, s.used, s.outcome.kind, s.versions.codex.failed], [null, 'claude', 'only', 'you stopped it'])
  assert.equal(t.read('made.txt'), '<b>by claude</b>\n')
  assert.equal((await t.post('undo')).state.used, null)
})

test('using a version early stops nothing until your own edits are safe', async () => {
  const t = await app()
  await t.post('build', { request: 'SLOW-codex' })
  const { live } = await t.until((x) => x.steps?.claude === 'Finished')
  fs.writeFileSync(path.join(t.project, 'readme.txt'), 'my edit')
  const r = await t.post('use', { run: live.id, name: 'claude' })
  assert.deepEqual([r.conflicts, r.state.live?.steps.codex, t.read('made.txt')], [['readme.txt'], 'Building', null])
  const s = (await t.post('use', { run: live.id, name: 'claude', force: true })).state
  assert.deepEqual([s.live, s.used], [null, 'claude'])
})

test('Resume isn’t offered for a request you replaced, or one built on something you undid', async () => {
  const t = await app(), cutOff = async (request) => {
    fs.rmSync(path.join(t.home, 'paused'), { force: true })
    await t.post('build', { request })
    await t.until((x) => x.steps?.claude === 'Building' && fs.existsSync(path.join(t.home, 'paused')))
    t.child.kill('SIGKILL'); await t.start()
    return (await t.until((x) => x.paused)).paused
  }
  assert.ok(await cutOff('PAUSE-claude'))
  await t.post('build', { request: 'SLOW-claude' })
  assert.equal((await t.post('cancel')).state.paused, undefined) // the first one was given up for this
  await t.build('first')
  await t.post('use', { name: 'claude' })
  const { id } = await cutOff('SECOND PAUSE-claude')
  assert.equal((await t.post('undo')).status, 200)
  assert.equal((await t.state()).paused.lost, true)
  assert.equal((await t.post('resume', { run: id })).status, 409)
})

test('a build that was cut off while copying still keeps the earlier version', async () => {
  const t = await app()
  await t.post('who', { who: 'claude' })
  await t.build('do it')
  await t.post('also')
  await t.until((x) => x.live)
  t.child.kill('SIGKILL'); await t.start()
  const { paused } = await t.until((x) => x.paused)
  fs.rmSync(path.join(t.root, 'runs', paused.id, 'begun.json'), { force: true }) // as if it was still copying
  await t.post('resume', { run: paused.id })
  await t.until((x) => x.steps?.claude === 'Finished')
  assert.equal((await t.until((x) => !x.live)).outcome.kind, 'best')
})

test('opening a version early doesn’t keep the port the other one needs', async () => {
  const t = await app()
  await t.post('build', { request: 'SERVER TRY FIXEDPORT-39642 LATE-codex' })
  const { live } = await t.until((x) => x.steps?.claude === 'Finished')
  const opened = await t.post('open', { run: live.id, name: 'claude' })
  assert.equal(opened.error, undefined)
  fs.writeFileSync(path.join(t.home, 'go'), '')
  const s = await t.until((x) => !x.live)
  assert.deepEqual(s.versions.codex.tried.map((x) => x.worked), ['yes', 'yes'])
})

test('a second Standout doesn’t take a running build for an interrupted one', async () => {
  const t = await app()
  const run = (await t.build('do it')).turns.at(-1).id
  await t.post('build', { request: 'SLOW-claude', change: { run, name: 'claude' } })
  await t.until((x) => x.steps?.claude === 'Building')
  const first = t.child, url = t.url
  await t.start()
  const s = await t.state()
  assert.deepEqual([s.paused, s.chats.length, s.chats[0].paused], [null, 1, undefined])
  assert.equal((await t.post('delete', { id: s.chat })).status, 409)
  first.kill('SIGKILL')
  assert.ok((await t.until((x) => x.paused)).paused)
})

test('using a version while they are being compared skips the comparison', async () => {
  const t = await app()
  await t.post('build', { request: 'SLOW-judges' })
  const { live } = await t.until((x) => x.live?.judging)
  assert.deepEqual(Object.keys(live.versions).sort(), ['claude', 'codex'])
  const s = (await t.post('use', { run: live.id, name: 'codex' })).state
  assert.deepEqual([s.live, s.used, s.outcome.skipped], [null, 'codex', true])
})

test('when one agent isn’t available, the other carries on and you are told', async () => {
  const t = await app({ CODEX_BIN: '/nowhere/codex' })
  await t.post('build', { request: 'SLOW-claude' })
  let s = await t.until((x) => x.steps?.claude === 'Building')
  assert.deepEqual([s.steps.codex, s.live.whys.codex], ['Not available', 'it isn’t installed'])
  await t.post('cancel')
  s = await t.build('TRY SERVER')
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.versions.codex.failed, s.versions.codex.unavailable], ['only', 'claude', 'it isn’t installed', true])
  assert.equal(s.versions.claude.tried.at(-1).worked, 'yes')
  await t.post('fresh')
  s = await t.build('OUT-claude') // and now nobody is
  assert.deepEqual([s.outcome.kind, s.outcome.unavailable, s.versions.claude.failed], ['failed', true, 'it isn’t signed in'])
})

test('an agent that gives no reason is said to have stopped unexpectedly', async () => {
  const t = await app()
  await t.post('who', { who: 'claude' })
  const s = await t.build('QUIET-claude')
  assert.deepEqual([s.outcome.kind, s.versions.claude.failed], ['failed', 'it stopped unexpectedly'])
})

test('with more than one version, a change waits until you say which one', async () => {
  const t = await app()
  let s = await t.build('do it')
  const run = s.turns.at(-1).id
  assert.deepEqual([s.choose, s.from, s.who], [{ run, names: ['claude', 'codex'], suggested: 'claude' }, null, ['claude', 'codex']])
  assert.equal((await t.post('build', { request: 'make it red' })).status, 400)
  assert.equal((await t.state()).turns.length, 1) // nothing was sent
  await t.post('build', { request: 'SECOND', change: { run, name: 'codex' } }) // not the suggested one
  assert.deepEqual((await t.state()).who, ['claude', 'codex'])
  s = await t.until((x) => !x.live)
  assert.deepEqual([Object.keys(s.versions), s.turns[0].continued, s.choose.run, s.who], [['claude', 'codex'], 'codex', s.turns.at(-1).id, ['claude', 'codex']]) // both went on from it
  await t.post('use', { name: 'codex' })
  assert.deepEqual([t.read('made.txt'), t.read('second.txt')], ['<b>by codex</b>\n', 'second by codex\n'])
})

test('every ticked agent keeps getting your messages, until you change it yourself', async () => {
  const t = await app(), both = ['claude', 'codex']
  await t.build('do it')
  assert.deepEqual((await t.post('use', { name: 'claude' })).state.who, both) // using a version doesn't change who's next
  let s = await t.build('SECOND')
  assert.deepEqual([Object.keys(s.versions), s.who], [both, both])
  assert.match((await t.code('codex', 'second.txt')).lines.join(), /second by codex/)
  await t.post('use', { name: 'codex' })
  assert.deepEqual([t.read('made.txt'), t.read('second.txt')], ['<b>by claude</b>\n', 'second by codex\n']) // Codex went on from Claude's
  await t.post('who', { who: 'codex' })
  s = await t.build('do it again')
  assert.deepEqual([Object.keys(s.versions), s.who], [['codex'], ['codex']])
  const { chat } = s
  await t.post('fresh')
  assert.deepEqual((await t.post('reopen', { id: chat })).state.who, ['codex']) // each conversation remembers its own
  await t.post('fresh')
  assert.deepEqual((await t.state()).who, both)
})

test('an agent you picked yourself makes the change, whichever version you choose', async () => {
  const t = await app()
  const run = (await t.build('do it')).turns.at(-1).id
  await t.post('who', { who: 'codex' })
  await t.post('build', { request: 'SECOND', change: { run, name: 'claude' } })
  const s = await t.until((x) => !x.live)
  assert.deepEqual([Object.keys(s.versions), s.turns[0].continued], [['codex'], 'claude'])
})

test('a fix goes only to the agent whose version doesn’t start, and carries on from that version', async () => {
  const t = await app()
  await t.post('who', { who: 'all' })
  let s = await t.build('SPLIT SERVER CRASH')
  assert.deepEqual([s.outcome, s.choose], [{ kind: 'unjudged', unopened: true }, { run: s.turns.at(-1).id, names: ['claude', 'codex'], suggested: null }]) // so no version is suggested
  const name = 'codex', run = s.turns.at(-1).id
  assert.equal(s.versions.codex.crash, 'Error: no such thing')
  const r = await t.post('open', { run, name })
  assert.deepEqual([r.status, r.error, r.crash], [400, 'This version couldn’t start.', 'Error: no such thing'])
  assert.equal((await t.post('build', { request: 'x', change: { run, name: 'nobody' } })).status, 400)
  assert.equal((await t.post('build', { request: 'SECOND TELL fix it', change: { run, name, fix: true } })).status, 200)
  s = await t.until((x) => !x.live)
  assert.deepEqual([Object.keys(s.versions), s.outcome.kind, s.turns[0].continued, s.who], [[name], 'single', name, ['claude', 'codex']]) // and later changes go to everyone again
  await t.post('build', { request: `SLOW-${name}`, change: { run: s.turns.at(-1).id, name } })
  s = await t.until((x) => x.live?.steps?.[name] === 'Building')
  assert.deepEqual(s.live.change, { run: s.turns.at(-1).id, name }) // so cancelling can put it back as it was
  await t.post('cancel')
  await t.post('use', { name })
  assert.deepEqual([t.read('made.txt'), t.read('second.txt')], [`<b>by ${name}</b>\n`, `second by ${name}\n`])
})

test('a fix that changes nothing still leaves you on the version you were fixing', async () => {
  const t = await app()
  let s = await t.build('SPLIT SERVER CRASH')
  const name = 'codex'
  await t.post('build', { request: 'NOTHING', change: { run: s.turns.at(-1).id, name } })
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.outcome.kind, s.from], ['nochange', name])
})

test('a signed-out agent can be signed in from the terminal', async () => {
  const t = await app(), opened = path.join(t.root, 'opened')
  fs.writeFileSync(path.join(t.root, 'terminal'), `#!/bin/sh\nfor f; do :; done\ncp "$f" '${opened}'\n`, { mode: 0o755 }) // stands in for Terminal, and keeps what it was asked to run
  assert.equal((await t.post('signin', { name: 'claude' })).status, 200)
  assert.match(fs.readFileSync(opened, 'utf8'), new RegExp(`'${fake}' auth login`))
  assert.equal((await t.post('signin', { name: 'codex' })).status, 200)
  assert.match(fs.readFileSync(opened, 'utf8'), new RegExp(`'${fake}' login`))
  assert.equal((await t.post('signin', { name: 'nobody' })).status, 400)
  fs.rmSync(path.join(t.root, 'terminal'))
  assert.equal((await t.post('signin', { name: 'claude' })).status, 400)
})

test('when the one agent you picked isn’t available, another can take the request', async () => {
  const t = await app()
  await t.post('who', { who: 'codex' })
  let s = await t.build('OUT-codex TELL')
  assert.deepEqual([s.outcome.kind, s.outcome.unavailable, Object.keys(s.versions)], ['failed', true, ['codex']])
  assert.equal((await t.post('build', { request: 'x', who: 'nobody' })).status, 400)
  await t.post('build', { request: 'OUT-codex TELL', who: 'claude' })
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.who], ['single', 'claude', ['claude']])
  assert.doesNotMatch((await t.code('claude', 'told.txt')).lines.map((l) => l[2]).join(' '), /earlier_requests/) // the failed try isn't history
})

test('an interrupted build waits for Resume, and keeps what was finished', async () => {
  const t = await app(), builds = () => fs.readFileSync(path.join(t.home, 'builds'), 'utf8').trim().split('\n').sort()
  await t.post('build', { request: 'PAUSE-codex COUNT' })
  await t.until((x) => x.steps?.claude === 'Finished' && x.steps.codex === 'Building')
  t.child.kill('SIGKILL'); await t.start()
  let s = await t.until((x) => x.paused)
  assert.deepEqual([s.screen, s.live, s.building, s.paused.request, s.paused.kept, s.chats[0].paused], ['chat', null, false, 'PAUSE-codex COUNT', ['claude'], true])
  await new Promise((r) => setTimeout(r, 1000))
  assert.deepEqual([(await t.state()).live, builds()], [null, ['claude', 'codex']]) // never by itself
  fs.writeFileSync(path.join(t.project, 'readme.txt'), 'edited since')
  s = (await t.post('resume', { run: s.paused.id })).state
  assert.deepEqual([s.paused, s.live.steps.claude], [null, 'Finished'])
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.outcome.kind, s.turns.length, s.paused, builds()], ['best', 1, null, ['claude', 'codex', 'codex']])
  assert.match((await t.code('codex', 'readme.txt')).lines.join(), /mine/) // both started from the same files
  assert.deepEqual((await t.post('use', { name: 'codex' })).conflicts, ['readme.txt'])
})

test('a comparison that was interrupted is picked up again, or replaced by what you ask next', async () => {
  const t = await app()
  await t.post('build', { request: 'PAUSE-judges COUNT' })
  await t.until((x) => x.live?.judging && ['claude', 'codex'].every((n) => fs.existsSync(path.join(t.home, `paused-${n}`))))
  t.child.kill('SIGKILL'); await t.start()
  let s = await t.until((x) => x.paused)
  assert.deepEqual([s.turns.length, s.paused.kept.sort()], [0, ['claude', 'codex']])
  const run = s.paused.id
  await t.post('fresh')
  assert.equal((await t.post('resume', { run })).status, 409) // it isn't in front of you
  await t.post('reopen', { id: s.chat })
  await t.post('resume', { run })
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.outcome.kind, s.turns.length], ['best', 1])
  assert.equal(fs.readFileSync(path.join(t.home, 'builds'), 'utf8').trim().split('\n').length, 2)
  await t.post('build', { request: 'PAUSE-claude', change: { run: s.choose.run, name: 'claude' } })
  await t.until((x) => x.steps?.claude === 'Building')
  t.child.kill('SIGKILL'); await t.start()
  await t.until((x) => x.paused)
  s = await t.build('something else')
  assert.deepEqual([s.paused, s.turns.map((x) => x.request)], [null, ['PAUSE-judges COUNT', 'something else']])
  assert.equal((await t.post('delete', { id: s.chat })).state.chats.length, 0)
})

test('you can follow each agent live, with its running time', async () => {
  const t = await app()
  await t.post('build', { request: 'CHATTY SLOW-claude' })
  const s = await t.until((x) => x.live?.ended.codex)
  assert.ok(s.live.started.claude <= Date.now() && !s.live.ended.claude && s.live.ended.codex >= s.live.started.codex)
  const lines = async (n) => (await t.get(`/api/did/${n}`)).map((x) => x.step ?? `${x.text} ${x.code}`.trim())
  assert.deepEqual(await lines('claude'), ['Building', 'Starting.', 'Wrote made.txt'])
  assert.deepEqual((await lines('codex')).slice(0, 2), ['Building', 'Ran npm test'])
  assert.equal((await fetch(`${t.url}/api/did/toString`)).status, 404)
  await t.post('cancel')
  assert.equal((await fetch(`${t.url}/api/did/claude`)).status, 404)
})

test('a question is told apart from a build, by its words, the plan and what the agents do', async () => {
  const t = await app(), during = async (request, ok) => { await t.post('build', { request }); const s = await t.until((x) => x.live && ok(x.live)); await t.post('cancel'); await t.post('fresh'); return s.live }
  const going = (l) => l.steps.claude === 'Building'
  assert.equal((await during('LATE-claude LATE-codex which colours suit a bakery?', going)).asks, true)
  assert.equal((await during('Can you add a menu LATE-claude LATE-codex?', going)).asks, false)
  await during('LATE-claude LATE-codex PLANASKS tell me what this does', (l) => l.asks)
  await during('LATE-claude LATE-codex PLANBUILDS shouldn’t it say hello?', (l) => !l.asks)
  await during('LATE-codex is this right?', (l) => l.asks); await during('LATE-codex is this right?', (l) => l.versions.claude && !l.asks) // it changed something after all
  await during('LATE-claude LATE-codex CHATTY what is this?', (l) => !l.asks) // one of them is writing a file
})

test('the characters hop next to their names while they build, lie down without usage, and one ends on top', { skip: !findBrowser() && 'no browser here' }, async () => {
  const extra = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'extra-')), 'extra-agent.mjs'); fs.symlinkSync(fake, extra)
  const t = await app({ EXTRA_BIN: extra }), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: code, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 150; i++) { const x = await on(code); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  try {
    await t.post('who', { who: ['claude', 'codex', 'extra'] })
    await t.post('build', { request: 'a menu LATE-claude LATE-extra DRY-codex-2h' })
    await browser.go(t.url)
    await until(`document.querySelectorAll('.seat').length === 3 && !!document.querySelector('.body.down')`)
    assert.deepEqual(await on(`[...document.querySelectorAll('.seat')].map((x) => [!!x.querySelector('.jogs'), x.querySelectorAll('.zed').length])`), [[true, 0], [false, 1], [true, 0]])
    fs.writeFileSync(path.join(t.home, 'go'), '')
    assert.equal(await until(`document.querySelectorAll('.ending.top.now > span').length`), 2) // whoever has nothing to show isn't there
    await t.post('fresh'); await t.post('who', { who: ['claude', 'codex'] })
    fs.rmSync(path.join(t.home, 'go'))
    await t.post('build', { request: 'QUESTION LATE-claude LATE-codex which colour?' })
    await browser.go(t.url)
    assert.equal(await until(`/thinking/.test(document.querySelector('#t-live h2')?.textContent) && document.title`), 'Thinking… · Standout')
    assert.equal(await on(`document.querySelectorAll('.seat, .lane').length`), 0)
  } finally { await browser.close() }
})

test('each line says what that agent is doing, in its own app’s words', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true }), on = async (code) => (await browser.send('Runtime.evaluate', { expression: code, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(code); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(`${code}: ${await on(`document.querySelector('#main').innerText`)}`) }
  const words = `[...document.querySelectorAll('.lane .word')].map((x) => x.textContent).join('|')`
  try {
    await t.post('build', { request: 'a menu CHATTY LATE-claude LATE-codex' })
    await browser.go(t.url)
    await until(`${words} === 'Crafting made.txt|Running npm test'`)
    await t.post('cancel'); await t.post('build', { request: 'a menu LATE-claude LATE-codex' })
    await browser.go(t.url)
    await until(`/^(Thinking|Cerebrating|Cogitating|Considering|Contemplating|Deliberating|Mulling|Pondering|Ruminating)\\|Thinking$/.test(${words})`) // nothing said yet
  } finally { await browser.close() }
})

test('several conversations build at the same time, also in one project', async () => {
  const t = await app()
  await t.build('first')
  const one = (await t.state()).chat
  await t.post('fresh')
  await t.post('build', { request: 'SLOW-claude SLOW-codex' })
  const two = (await t.state()).chat
  assert.notEqual(one, two)
  let s = (await t.post('reopen', { id: one })).state
  assert.deepEqual([s.request, s.live, s.building, s.chats.map((c) => [c.id, c.building])], ['first', null, true, [[two, true], [one, false]]])
  await t.until((s) => s.chats[0].building)
  await t.post('build', { request: 'SECOND', change: { run: s.id, name: 'claude' } }) // here too, without waiting for the other one
  s = await t.until((s) => !s.live)
  assert.deepEqual([s.request, s.outcome.kind, s.building, s.chats.map((c) => c.building)], ['SECOND', 'best', true, [false, true]])
  assert.equal((await t.post('use', { name: 'claude' })).status, 200) // and it can go into the project the other one is about
  assert.deepEqual([t.read('second.txt'), t.read('made.txt')], ['second by claude\n', '<b>by claude</b>\n'])
  assert.equal((await t.post('undo')).status, 200)
  assert.equal((await t.post('fresh')).state.screen, 'home')
  const other = path.join(t.root, 'other'); fs.mkdirSync(other)
  await t.post('project', { folder: other })
  s = (await t.post('reopen', { id: two })).state
  assert.deepEqual([s.live.request, s.project], ['SLOW-claude SLOW-codex', t.project])
  assert.equal((await t.post('build', { request: 'too soon' })).status, 409) // one at a time in the same conversation
  await t.post('reopen', { id: one })
  s = (await t.post('cancel')).state // stops only what you're looking at, and here that's nothing
  assert.deepEqual([s.chat, s.building, s.chats.length], [one, true, 2])
  await t.post('reopen', { id: two }); await t.post('cancel'); s = (await t.post('reopen', { id: one })).state
  assert.deepEqual([s.chat, s.building, s.chats.length], [one, false, 1])
  assert.equal((await t.post('use', { name: 'claude' })).status, 200)
})

test('a message right after the last one joins it, and Send now reaches everyone, also whoever was done', async () => {
  const t = await app({ JOIN_FOR: '4000' }), file = (name, text) => ({ name, data: Buffer.from(text).toString('base64') })
  await t.post('build', { request: 'a menu HALF TELL COUNT LATE-codex', files: [file('a.txt', 'one')] })
  let r = await t.post('wait', { request: 'and a map', files: [file('a.txt', 'two')] })
  assert.deepEqual([r.joined, r.state.next, r.state.live.request, r.state.live.files], [true, null, 'a menu HALF TELL COUNT LATE-codex\nand a map', ['a.txt', 'a (2).txt']])
  await t.until((x) => x.steps?.claude === 'Finished' && x.steps.codex === 'Building')
  await new Promise((ok) => setTimeout(ok, 4000))
  r = await t.post('wait', { request: 'closed on Sunday' })
  assert.deepEqual([r.joined, r.state.next.request], [undefined, 'closed on Sunday'])
  r = await t.post('sendnow')
  assert.deepEqual([r.status, r.late, r.state.next, r.state.live.request.split('\n').at(-1)], [200, false, null, 'closed on Sunday'])
  await t.until((x) => x.steps?.claude === 'Building')
  fs.writeFileSync(path.join(t.home, 'go'), '')
  const s = await t.until((x) => !x.live)
  assert.deepEqual([s.request, s.files, s.outcome.kind, s.turns.length], ['a menu HALF TELL COUNT LATE-codex\nand a map\nclosed on Sunday', ['a.txt', 'a (2).txt'], 'best', 1])
  for (const n of ['claude', 'codex']) {
    const told = (await t.code(n, 'told.txt')).lines.map((l) => l[2]).join('\n')
    assert.match(told, /and a map\nclosed on Sunday\n<\/request>/); assert.match(told, /<added>\nclosed on Sunday\n<\/added>/); assert.match(told, /so far is in this folder: .*half\.txt/)
    assert.deepEqual((await t.code(n)).map((f) => f.path).sort(), ['half.txt', 'made.txt', 'readme.txt', 'told.txt'])
  }
  t.child.kill(); await t.start()
  assert.equal((await t.state()).request, s.request)
})

test('two conversations change the same file, and both changes end up in the project', async () => {
  const t = await app(), page = (change = {}) => Array.from({ length: 12 }, (_, i) => change[i] ?? `line ${i}`).join('\n')
  fs.writeFileSync(path.join(t.project, 'page.txt'), page())
  const one = await t.build('LINE-1')
  await t.post('fresh', { folder: t.project })
  const two = await t.build('LINE-9')
  assert.deepEqual((await t.post('use', { run: two.turns[0].id, name: 'claude' })).conflicts, [])
  assert.equal(t.read('page.txt'), page({ 9: 'line 9 by claude' }))
  // The first one goes on from what the project is now, without adding anything first.
  await t.post('reopen', { id: one.chat })
  const s = await t.build('LINE-5')
  assert.deepEqual((await t.code('claude', 'page.txt')).lines.filter((l) => l[0] === '+').map((l) => l[2]), ['line 5 by claude'])
  assert.deepEqual((await t.post('use', { run: s.turns.at(-1).id, name: 'claude' })).conflicts, [])
  assert.equal(t.read('page.txt'), page({ 1: 'line 1 by claude', 5: 'line 5 by claude', 9: 'line 9 by claude' }))
  await t.post('undo', { run: s.turns.at(-1).id })
  assert.equal(t.read('page.txt'), page({ 9: 'line 9 by claude' }))
})

// Two conversations changed the same line, and the second one is in the project already.
async function clash(request = '') {
  const t = await app(), page = (line) => Array.from({ length: 12 }, (_, i) => (i === 5 ? line : `line ${i}`)).join('\n')
  fs.writeFileSync(path.join(t.project, 'page.txt'), page('line 5'))
  const one = await t.build(`LINE-5 ${request}`)
  await t.post('fresh', { folder: t.project })
  const two = await t.build('LINE-5 for the footer')
  assert.deepEqual((await t.post('use', { run: two.turns[0].id, name: 'codex' })).conflicts, [])
  await t.post('reopen', { id: one.chat })
  const run = one.turns[0].id
  assert.deepEqual((await t.post('use', { run, name: 'claude' })).conflicts, ['page.txt'])
  return { ...t, run, page, theirs: page('line 5 by codex'), prompts: () => fs.readFileSync(path.join(t.home, 'fit-prompts'), 'utf8') }
}

// Two conversations at work on the same line of the same project, or as told.
async function beside(one = '', two = 'LINE-5') {
  const t = await app({ LOOK_EVERY: '150' })
  fs.writeFileSync(path.join(t.project, 'page.txt'), Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n'))
  const first = (await t.post('build', { request: `Opening hours LINE-5 SHOWS ${one}` })).state.chat
  await t.post('fresh', { folder: t.project })
  const second = (await t.post('build', { request: `The footer ${two} SHOWS OTHER` })).state.chat
  const read = (f) => { try { return fs.readFileSync(path.join(t.home, f), 'utf8') } catch { return '' } }
  return { ...t, first, second, go: () => fs.writeFileSync(path.join(t.home, 'go'), ''), asked: () => read('tell-prompts').split('has two conversations going').length - 1, prompts: () => read('tell-prompts'), heard: () => read('heard') }
}

test('two conversations change the same part: you’re offered a message, and it goes to every agent there', async () => {
  const t = await beside()
  let s = await t.until((x) => x.live?.beside?.length)
  const [m] = s.live.beside
  assert.deepEqual([m.name, m.what, m.text], ['Opening hours LINE-5 SHOWS', 'the opening hours', m.text])
  assert.ok(['The second one says 9 to 5.', 'The first one says 8 to 6.'].includes(m.text))
  assert.match(t.prompts(), /line 5 by/) // it sees the edits themselves
  assert.equal(t.heard(), '') // nothing goes by itself
  assert.match((await t.post('tell', { run: m.run, text: ' ' })).error, /Type what they should know/)
  assert.equal((await t.post('tell', { run: m.run, text: 'We say 10 to 4. Please use that too.' })).status, 200)
  assert.deepEqual((await t.state()).live.beside, [])
  assert.equal((await t.post('tell', { run: m.run, text: 'again' })).status, 409)
  await t.post('reopen', { id: t.first })
  s = await t.state()
  assert.deepEqual(s.live.notes, [{ from: 'The footer LINE-5 SHOWS OTHER', text: 'We say 10 to 4. Please use that too.' }])
  assert.deepEqual(s.live.beside, []) // one way, and only once
  t.go()
  s = await t.until((x) => !x.live)
  assert.equal(t.heard().split('=====').length - 1, 2) // both agents of that conversation
  assert.match(t.heard(), /the request wins/)
  assert.equal(s.turns[0].request, 'Opening hours LINE-5 SHOWS') // your own words stay as they were
  assert.equal(s.turns[0].notes.length, 1)
  assert.equal(t.asked(), 1)
})

test('it stays quiet about different parts, about what can stand together, and once you say not now', async () => {
  const [apart, fine, no] = await Promise.all([beside('', 'LINE-9'), beside('NOCLASH'), beside()])
  await no.until((x) => x.live?.beside?.length)
  const { live } = await no.state()
  await no.post('donttell', { run: live.beside[0].run })
  assert.deepEqual((await no.state()).live.beside, [])
  await fine.until(() => fine.asked() === 2) // looked at once more, because what they do may still change
  await new Promise((r) => setTimeout(r, 2500))
  assert.deepEqual([apart.asked(), fine.asked(), no.asked()], [0, 2, 1])
  for (const t of [apart, fine, no]) { assert.deepEqual((await t.state()).live.beside, []); t.go() }
})

test('what a stopped agent changed doesn’t count, and a passed-on message never outranks the request', async () => {
  const [t, both] = await Promise.all([beside('NOCLASH'), beside()])
  await t.until(() => t.asked() === 1) // the second look is still to come
  await t.post('stop', { name: 'claude' }); await t.post('stop', { name: 'codex' })
  await new Promise((r) => setTimeout(r, 2500))
  assert.equal(t.asked(), 1)
  const s = await both.until((x) => x.live?.beside?.length)
  await both.post('tell', { run: s.live.beside[0].run, text: 'We say 10 to 4.' })
  await both.until(() => both.heard().split('=====').length > 2)
  assert.doesNotMatch(both.heard(), /the addition wins/)
  t.go(); both.go()
})

test('a message goes when the other is done, and the other hears it when this one is stopped', async () => {
  const [done, stopped] = await Promise.all([beside(), beside()])
  await done.until((x) => x.live?.beside?.length)
  const [m] = (await done.state()).live.beside
  await done.post('reopen', { id: done.first }); await done.post('cancel'); await done.post('reopen', { id: done.second })
  assert.deepEqual((await done.state()).live.beside, [])
  assert.equal((await done.post('tell', { run: m.run, text: 'too late' })).status, 409)
  const s = await stopped.until((x) => x.live?.beside?.length)
  await stopped.post('tell', { run: s.live.beside[0].run, text: 'We say 10 to 4.' })
  await stopped.post('cancel')
  await stopped.post('reopen', { id: stopped.first })
  assert.match((await stopped.until((x) => x.live?.notes.length === 2)).live.notes[1].text, /was stopped/)
  done.go(); stopped.go()
})

test('with many conversations on the same part, the messages are written one at a time, for the one you’re looking at first', async () => {
  const t = await beside('SLOWTELL'), start = async (request) => { await t.post('fresh', { folder: t.project }); return (await t.post('build', { request })).state.chat }
  await t.until(() => t.asked() === 1)
  await start('The sign LINE-5 SHOWS SLOWTELL')
  const here = await start('The menu LINE-5 SHOWS SLOWTELL')
  await t.until((x) => x.live.steps.claude === 'Building')
  await new Promise((r) => setTimeout(r, 1500))
  assert.equal(t.asked(), 1)
  fs.writeFileSync(path.join(t.home, 'tell'), '')
  const s = await t.until((x) => x.live.beside.length === 3)
  assert.equal(s.chat, here)
  assert.ok(t.asked() <= 5) // the first one, its own three, and maybe the next
  await t.until(() => t.asked() === 6)
  await new Promise((r) => setTimeout(r, 600))
  assert.equal(t.asked(), 6) // every pair once, whichever one you look at
  t.go()
})

test('a double click on Send doesn’t stop your agents, and a second Enter does nothing', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app({ JOIN_FOR: '10000' })
  await t.post('internet', { allow: false })
  await t.post('build', { request: 'LATE-claude LATE-codex' })
  const browser = await openBrowser({ internet: true }), nap = (ms) => new Promise((r) => setTimeout(r, ms))
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const type = async (text) => { await on(`document.getElementById('ask').focus()`); await browser.send('Input.insertText', { text }); await nap(100) }
  const middle = (id) => on(`const r = document.getElementById('${id}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`)
  const enter = async () => { await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }) }
  const press = async ([x, y]) => { for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }) }
  try {
    await browser.go(t.url)
    for (let i = 0; i < 50 && !await on(`return !!document.getElementById('stop')`); i++) await nap(100)
    await type('also this')
    const at = await middle('send')
    await press(at); await nap(250); await press(at); await nap(400)
    assert.equal((await t.state()).live?.request, 'LATE-claude LATE-codex\nalso this')
    await nap(800)
    await type('and this')
    for (let i = 0; i < 2; i++) { await enter(); await nap(250) }
    assert.doesNotMatch(await on(`return document.body.innerText`), /Type what you want first/)
    await nap(1000)
    await press(await middle('stop')) // Stop itself still works
    await t.until((x) => !x.live)
  } finally { await browser.close(); fs.writeFileSync(path.join(t.home, 'go'), '') }
})

test('both changed the same part: one agent fits them together, and only then it goes in', async () => {
  const t = await clash('FITWAITS')
  await t.post('fit', { run: t.run, name: 'claude' })
  const at = await t.until((x) => x.fit?.steps.claude === 'Building')
  assert.deepEqual([at.fit.with, at.fit.asks, at.chats.find((c) => c.id === at.chat).building, t.read('page.txt')], [['LINE-5 for the footer'], null, true, t.theirs])
  assert.equal((await t.post('build', { request: 'more' })).status, 409)
  fs.writeFileSync(path.join(t.project, 'other.txt'), 'meanwhile')
  fs.writeFileSync(path.join(t.home, 'go'), '')
  const s = await t.until((x) => !x.fit)
  assert.deepEqual([s.used, s.fitted, t.read('page.txt'), t.read('other.txt')], ['claude', { by: 'claude', with: ['LINE-5 for the footer'], asked: false }, t.page('line 5 by codex\nline 5 by claude'), 'meanwhile'])
  assert.match(t.prompts(), /The project was changed for this:[\s\S]*for the footer/)
  // What it shows is what went in, not the version from before.
  assert.deepEqual((await t.get(`/api/code/${t.run}/claude?file=page.txt`)).lines.filter(([sign]) => '+-'.includes(sign)), [['+', 7, 'line 5 by claude']])
  await t.post('undo', { run: t.run })
  assert.equal(t.read('page.txt'), t.theirs)
  assert.equal(fs.readdirSync(path.join(t.root, 'runs', t.run)).some((f) => f.startsWith('fit-')), false)
})

test('two answers to the same thing: you choose, and nothing changes until you do', async () => {
  for (const [pick, line] of [['project', 'line 5 by codex'], ['version', 'line 5 by claude']]) {
    const t = await clash('EITHER')
    await t.post('fit', { run: t.run, name: 'claude' })
    const s = await t.until((x) => x.fit?.asks)
    assert.deepEqual([s.fit.asks, s.chats.find((c) => c.id === s.chat).question, t.read('page.txt')], [[{ question: 'Which opening hours should it be?', project: '9 to 5', version: '8 to 6' }], true, t.theirs])
    assert.equal((await t.post('choosefit', { run: t.run, answers: ['both'] })).status, 400)
    assert.equal((await t.post('choosefit', { run: t.run, answers: [pick] })).status, 200)
    assert.equal((await t.until((x) => !x.fit)).used, 'claude')
    assert.equal(t.read('page.txt'), t.page(line))
    assert.match(t.prompts(), pick === 'project' ? /should it be\? 9 to 5/ : /should it be\? 8 to 6/)
  }
})

test('a clash can be settled in your own words, also after it didn’t fit', async () => {
  let t = await clash('EITHER')
  await t.post('fit', { run: t.run, name: 'claude' })
  await t.until((x) => x.fit?.asks)
  for (const answers of [[{ text: '  ' }], [{}], [{ text: 5 }], [null]]) assert.equal((await t.post('choosefit', { run: t.run, answers })).status, 400)
  assert.equal((await t.post('choosefit', { run: t.run, answers: [{ text: '8 to 5, closed on Sundays' }] })).status, 200)
  assert.equal((await t.until((x) => !x.fit)).used, 'claude')
  assert.equal(t.read('page.txt'), t.page('8 to 5, closed on Sundays'))
  // A file that can't be combined by hand: the agent gets both, and nothing of that is left behind.
  t = await clash('LOGO')
  fs.writeFileSync(path.join(t.project, 'logo.bin'), Buffer.from([0, 9]))
  await t.post('fit', { run: t.run, name: 'claude' })
  assert.equal((await t.until((x) => x.fit?.asks)).fit.asks[0].question, 'Which logo.bin should it be?')
  await t.post('choosefit', { run: t.run, answers: [{ text: 'mine with a border' }] })
  assert.equal((await t.until((x) => !x.fit)).used, 'claude')
  assert.deepEqual([...fs.readFileSync(path.join(t.project, 'logo.bin'))], [0, 9, 0, 1, 6])
  assert.equal(fs.existsSync(path.join(t.project, 'from-this-version')), false)
  // It couldn't be finished, and then you say how.
  t = await clash('LEFTOPEN EITHER')
  await t.post('fit', { run: t.run, name: 'claude' })
  await t.until((x) => x.fit?.asks)
  await t.post('choosefit', { run: t.run, answers: ['project'] })
  await t.until((x) => x.fit?.error)
  assert.equal((await t.post('fit', { run: t.run, name: 'claude', say: ' ' })).status, 400)
  assert.equal((await t.post('fit', { run: t.run, name: 'claude', say: 'use both, one below the other' })).status, 200)
  const s = await t.until((x) => !x.fit || x.fit.asks || x.fit.error)
  assert.match(t.prompts(), /<their_words>\nuse both, one below the other/)
  assert.ok(s.fit?.error && !s.fit.asks) // this one never finishes, and doesn't ask the same again
})

test('what doesn’t fit, or breaks something, never reaches the project', async () => {
  for (const [word, why] of [['UNFIT-claude UNFIT-codex', /couldn’t finish it this time/], ['LEFTOPEN', /still open/], ['FITBREAKS', /tests fail/]]) {
    const t = await clash(word)
    await t.post('fit', { run: t.run, name: 'claude' })
    const s = await t.until((x) => x.fit?.error)
    assert.match(s.fit.error, why)
    assert.deepEqual([s.used, t.read('page.txt')], [null, t.theirs])
    if (word !== 'LEFTOPEN') continue
    assert.equal((await t.post('use', { run: t.run, name: 'claude', force: true })).state.fit, null)
    assert.equal(t.read('page.txt'), t.page('line 5 by claude'))
  }
})

test('the next agent takes over when one can’t, and Stop leaves everything as it was', async () => {
  const t = await clash('UNFIT-claude FITWAITS')
  await t.post('fit', { run: t.run, name: 'claude' })
  await t.until((x) => x.fit?.steps.codex === 'Building')
  assert.equal((await t.post('dropfit')).state.fit, null)
  assert.deepEqual([(await t.state()).used, t.read('page.txt')], [null, t.theirs])
  fs.writeFileSync(path.join(t.home, 'go'), '')
  await t.post('fit', { run: t.run, name: 'claude' })
  assert.equal((await t.until((x) => !x.fit)).fitted.by, 'codex')
  assert.equal(t.read('page.txt'), t.page('line 5 by codex\nline 5 by claude'))
})

test('a finished version stays when its agent can’t manage what you added', async () => {
  const t = await app()
  await t.post('build', { request: 'UNADDED-claude LATE-codex' })
  await t.until((x) => x.steps?.claude === 'Finished')
  await t.post('wait', { request: 'and a map' }); await t.post('sendnow')
  await t.until((x) => x.steps?.claude === 'Building')
  await t.until((x) => x.steps?.claude === 'Finished')
  fs.writeFileSync(path.join(t.home, 'go'), '')
  const s = await t.until((x) => !x.live)
  assert.deepEqual([s.versions.claude.failed, s.versions.claude.missed, s.versions.codex.missed], [null, 'and a map', undefined])
  assert.deepEqual((await t.code('claude', 'made.txt')).lines.map((l) => l[2]).filter(Boolean), ['<b>by claude</b>'])
  assert.equal((await t.post('use', { name: 'claude' })).status, 200)
  assert.equal(t.read('made.txt'), '<b>by claude</b>\n')
})

test('Send now while they compare waits for the result, and nothing is lost', async () => {
  const t = await app()
  await t.post('build', { request: 'SLOW-judges' })
  await t.until((x) => x.live?.judging)
  await t.post('wait', { request: 'and a map' })
  const r = await t.post('sendnow')
  assert.deepEqual([r.status, r.late, r.state.next.request], [200, true, 'and a map'])
  await t.post('cancel')
  await t.post('build', { request: 'LATE-claude LATE-codex' })
  await t.post('wait', { request: 'and a map' })
  const [a, b] = await Promise.all([t.post('sendnow'), t.post('sendnow')]) // pressed twice
  assert.deepEqual([a.status, b.status].sort(), [200, 409])
  assert.equal((await t.state()).live.request, 'LATE-claude LATE-codex\nand a map')
  await t.post('cancel')
})

test('a conversation gets a short name, and yours wins', async () => {
  const t = await app()
  await t.build('NAMED please')
  const id = (await t.state()).chat, name = async () => (await t.state()).chats.find((c) => c.id === id).name
  await t.build('something else')
  assert.equal(await name(), 'Opening hours')
  assert.equal((await t.post('rename', { id, name: '  Shop \n hours ' })).status, 200)
  t.child.kill(); await t.start()
  assert.equal(await name(), 'Shop hours')
  await t.post('rename', { id, name: ' ' })
  assert.equal(await name(), 'Opening hours')
  for (const bad of ['nope', null, '__proto__']) assert.equal((await t.post('rename', { id: bad, name: 'x' })).status, 404)
  await t.post('fresh'); await t.build('without a name')
  assert.equal((await t.state()).chats[0].name, null)
})

test('two chats in one project never get the same name, and yours stays as you typed it', async () => {
  const t = await app(), names = async () => (await t.state()).chats.toSorted((a, b) => (a.id < b.id ? -1 : 1)).map((c) => c.name), chat = async (request) => { await t.post('fresh', { folder: t.project }); return (await t.build(request)).chat }
  const one = await chat('NAMED please'), two = await chat('NAMED for SATURDAY')
  await chat('NAMED again'); await chat('NAMED for SATURDAY too')
  const all = ['Opening hours', 'Opening hours on Saturday', 'Opening hours 2', 'Opening hours 3']
  assert.deepEqual(await names(), all)
  t.child.kill(); await t.start()
  assert.deepEqual(await names(), all)
  // A name doesn't change because another one went, but a new chat may have it.
  await t.post('rename', { id: two, name: 'opening hours 4' })
  await t.post('delete', { id: one })
  assert.deepEqual(await names(), ['opening hours 4', ...all.slice(2)])
  await chat('NAMED once more')
  await chat('NAMED and again')
  assert.deepEqual(await names(), ['opening hours 4', ...all.slice(2), 'Opening hours', 'Opening hours 5'])
  // The same name in another project is fine.
  const other = path.join(t.root, 'other'); fs.mkdirSync(other)
  await t.post('fresh'); await t.post('project', { folder: other })
  await t.build('NAMED please')
  assert.equal((await names()).at(-1), 'Opening hours')
})

test('opening the name and leaving it as it was saves nothing', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true }), on = async (code) => (await browser.send('Runtime.evaluate', { expression: code, returnByValue: true })).result.value
  const nap = (ms) => new Promise((r) => setTimeout(r, ms))
  try {
    await t.build(`a menu ${'with a long wish list '.repeat(6)}`)
    const id = (await t.state()).chat, name = async () => (await t.state()).chats[0].name
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, mobile: false, deviceScaleFactor: 1 }) // wide enough for the list
    await browser.go(t.url)
    for (let i = 0; i < 100 && !await on(`!!document.getElementById('rename-${id}')`); i++) await nap(100)
    await on(`document.getElementById('rename-${id}').click()`)
    assert.equal(await on(`document.getElementById('new-name').value.length`), 60)
    await on(`document.querySelector('#main h2').click()`); await nap(500)
    assert.deepEqual([await on(`!!document.getElementById('new-name')`), await name()], [false, null])
    await on(`document.getElementById('rename-${id}').click()`); await on(`document.execCommand('insertText', false, 'Menu')`)
    await on(`document.querySelector('#main h2').click()`); await nap(500)
    assert.equal(await name(), 'Menu')
  } finally { await browser.close() }
})

test('the list only moves when you send something, and says what you haven’t opened', async () => {
  const t = await app()
  await t.build('older')
  const one = (await t.state()).chat
  await t.post('fresh')
  await t.post('build', { request: 'LATE-claude LATE-codex' })
  const two = (await t.state()).chat, list = (s) => s.chats.map((c) => [c.id, c.unseen])
  await t.post('reopen', { id: one })
  await t.until((s) => s.building)
  assert.deepEqual(list(await t.state()), [[two, false], [one, false]]) // looking at it doesn't move it
  await t.post('wait', { request: 'and this' }).then((r) => assert.equal(r.status, 200))
  await t.post('unwait')
  assert.deepEqual(list(await t.state()), [[one, false], [two, false]])
  fs.writeFileSync(path.join(t.home, 'go'), '')
  await t.until((s) => !s.building)
  assert.deepEqual(list(await t.state()), [[one, false], [two, true]]) // finishing doesn't either
  t.child.kill(); await t.start()
  assert.deepEqual(list((await t.post('reopen', { id: two })).state), [[one, false], [two, false]])
})

test('a new request in a project from the list, and one whose folder is gone', async () => {
  const t = await app()
  await t.build('here')
  const id = (await t.state()).chat
  assert.deepEqual([(await t.state()).chats[0].folder, (await t.state()).chats[0].gone], [t.project, false])
  let s = (await t.post('fresh', { folder: t.project })).state
  assert.deepEqual([s.screen, s.project], ['home', t.project])
  assert.equal((await t.post('fresh')).state.project, null)
  await t.post('reopen', { id })
  fs.mkdirSync(path.join(t.root, '.Trash')); fs.renameSync(t.project, path.join(t.root, '.Trash', 'project')) // thrown away
  const r = await t.post('fresh', { folder: t.project })
  assert.deepEqual([r.status, (await t.state()).chat], [409, id]) // you stay where you are
  assert.equal((await t.state()).chats[0].gone, true)
  const b = await t.post('build', { request: 'more', change: { run: (await t.state()).turns[0].id, name: 'claude' } })
  assert.deepEqual([b.status, b.error], [409, 'The folder project can’t be found. Put it back to carry on here, or start a new request.'])
  assert.equal(fs.existsSync(t.project), false)
})

test('a project that was renamed or moved is followed, with its answers, its versions and Undo', { skip: process.platform !== 'darwin' && 'only on a Mac' }, async () => {
  const t = await app()
  await t.post('internet', { allow: false })
  await t.build('do it')
  const to = path.join(t.root, 'deeper', 'shop'), there = (f) => { try { return fs.readFileSync(path.join(to, f), 'utf8') } catch { return null } }
  fs.mkdirSync(path.dirname(to)); fs.renameSync(t.project, to)
  let s = (await t.post('use', { name: 'claude' })).state // also when that's the very next thing you do
  assert.deepEqual([s.project, s.internet, s.chats[0].folder, s.chats[0].project, s.chats[0].gone, s.used], [to, false, to, 'shop', false, 'claude'])
  fs.mkdirSync(t.project) // something new with the old name is not this project
  t.child.kill(); await t.start()
  assert.equal((await t.state()).project, to)
  assert.deepEqual((await t.post('undo')).conflicts, [])
  assert.deepEqual([there('made.txt'), there('readme.txt')], [null, 'line one\nmine\n'])
  // While something is being built it stays put, and is followed right after.
  await t.post('build', { request: 'LATE-claude LATE-codex', change: { run: s.turns[0].id, name: 'claude' } })
  await t.until((x) => x.live?.steps.claude === 'Building')
  const again = path.join(t.root, 'shop-2'); fs.renameSync(to, again)
  assert.equal((await t.state()).project, to)
  fs.writeFileSync(path.join(t.home, 'go'), '')
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.project, s.chats[0].gone, s.outcome.kind], [again, false, 'best'])
  assert.deepEqual((await t.post('use', { name: 'claude' })).conflicts, [])
  assert.match(fs.readFileSync(path.join(again, 'made.txt'), 'utf8'), /by claude/)
})

test('you can show where a project went, and one that looks different is only used if you say so', async () => {
  const t = await app(), picks = (line) => fs.writeFileSync(t.window, `#!/bin/sh\n${line}\n`, { mode: 0o755 })
  await t.build('do it')
  const copy = path.join(t.root, 'restored'), wrong = path.join(t.root, 'recipes')
  fs.cpSync(t.project, copy, { recursive: true }); fs.mkdirSync(wrong); fs.writeFileSync(path.join(wrong, 'soup.txt'), 'soup')
  assert.equal((await t.post('find', { folder: t.project })).found, undefined) // it's still there
  fs.rmSync(t.project, { recursive: true })
  assert.equal((await t.state()).chats[0].gone, true)
  assert.equal((await t.post('find', { folder: '/nowhere' })).status, 404)
  picks('echo "execution error: User canceled. (-128)" >&2; exit 1')
  let r = await t.post('find', { folder: t.project })
  assert.deepEqual([r.status, r.found, r.state.chats[0].gone], [200, undefined, true])
  picks(`echo "${wrong}/"`)
  r = await t.post('find', { folder: t.project })
  assert.deepEqual([r.different, r.name, r.state.chats[0].gone, fs.existsSync(path.join(wrong, '.git'))], [wrong, 'recipes', true, false]) // nothing is touched before you say so
  picks(`echo "${copy}/"`)
  r = await t.post('find', { folder: t.project })
  assert.deepEqual([r.found, r.state.project, r.state.chats[0].gone], ['restored', copy, false])
  fs.rmSync(copy, { recursive: true })
  r = await t.post('find', { folder: copy, to: wrong })
  assert.deepEqual([r.found, r.state.project], ['recipes', wrong])
})

test('an archived chat is out of the way with everything kept, and a new message brings it back', async () => {
  const t = await app()
  let s = await t.build('Opening hours')
  const one = s.chat
  await t.post('use', { name: 'claude' })
  await t.post('fresh', { folder: t.project })
  await t.post('build', { request: 'LATE-claude LATE-codex' })
  const two = (await t.state()).chat, away = (x) => x.chats.filter((c) => c.archived).map((c) => c.id)
  assert.equal((await t.post('archive', { id: two })).status, 409)
  for (const id of ['2026-nothing', '', null, [one]]) assert.equal((await t.post('archive', { id })).status, 404)
  s = (await t.post('archive', { id: one })).state
  assert.deepEqual([away(s), s.chat], [[one], two]) // you stay where you are
  await t.post('archive', { id: one })
  fs.writeFileSync(path.join(t.home, 'go'), ''); await t.until((x) => !x.live)
  s = (await t.post('archive', { id: two })).state
  assert.deepEqual([away(s).length, s.screen, s.project], [2, 'home', null]) // the one you were in makes room for something new
  t.child.kill(); await t.start()
  assert.deepEqual(Object.keys((await t.post('search', { text: 'opening' })).found), [one])
  s = (await t.post('reopen', { id: one })).state
  assert.deepEqual([away(s).length, s.turns[0].used], [2, 'claude']) // looking isn't enough to bring it back
  assert.deepEqual((await t.post('undo', { run: s.turns[0].id })).conflicts, [])
  assert.equal(away(await t.state()).length, 2)
  await t.post('build', { request: 'more', change: { run: s.turns[0].id, name: 'claude' } })
  s = await t.until((x) => !x.live)
  assert.deepEqual([away(s), s.chats[0].id], [[two], one])
  assert.deepEqual(away((await t.post('putback', { id: two })).state), [])
  await t.post('archive', { id: two }); await t.post('delete', { id: two })
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(t.root, 'runs', 'settings.json'))).archived, [])
})

test('searching looks at names and at what you wrote', async () => {
  const t = await app()
  await t.build('NAMED please')
  const one = (await t.state()).chat
  await t.build('Make the header green')
  await t.post('fresh'); await t.build('a quiz')
  const two = (await t.state()).chat, find = async (text) => (await t.post('search', { text })).found
  assert.deepEqual(await find('opening H'), { [one]: '' })
  assert.deepEqual(await find('HEADER'), { [one]: 'Make the header green' })
  await t.post('reopen', { id: one }); await t.build('We need a form where customers can order a birthday cake')
  assert.equal((await find('order a'))[one], '…customers can order a birthday cake')
  assert.deepEqual(await find('quiz'), { [two]: 'a quiz' })
  assert.deepEqual([await find('by claude'), await find(' '), (await t.post('search', {})).status], [{}, {}, 400])
})

test('deleting a conversation removes all of it and nothing else', async () => {
  const t = await app()
  const saved = () => fs.readdirSync(path.join(t.root, 'runs')).filter((f) => /^\d{4}-/.test(f)).length
  await t.build('keep me')
  const keep = (await t.state()).chat
  await t.post('fresh')
  await t.build('first')
  await t.post('use', { name: 'claude' })
  const gone = (await t.state()).chat
  await t.post('build', { request: 'SLOW-claude' })
  assert.equal((await t.post('delete', { id: gone })).status, 409)
  await t.post('cancel')
  assert.equal(saved(), 3) // the cancelled one is still on disk
  for (const id of ['../../etc', '..', '', null, '2026-nothing', [gone]]) assert.equal((await t.post('delete', { id })).status, 404)
  const s = (await t.post('delete', { id: gone })).state
  assert.deepEqual([s.screen, s.last, s.chats.map((c) => c.id), saved()], ['home', null, [keep], 1])
  assert.equal(t.read('made.txt'), '<b>by claude</b>\n') // your project keeps what you used
  assert.equal((await t.post('reopen', { id: keep })).state.request, 'keep me')
  assert.equal((await t.post('delete', { id: gone })).status, 404)
})

test('a finished page opens at its own address, with screenshots', async () => {
  const t = await app()
  const s = await t.build('PAGE')
  assert.equal(s.versions.claude.page, true)
  if (findBrowser()) assert.equal((await fetch(t.url + s.versions.claude.shot)).headers.get('content-type'), 'image/png')
  const { url } = await t.post('open', { name: 'claude' })
  assert.notEqual(new URL(url).origin, t.url)
  assert.match(await (await fetch(url)).text(), /by claude/)
  assert.equal((await fetch(`${url}..%2f..%2fsettings.json`)).status, 404)
  assert.equal((await t.post('build', { request: 'x' }, { origin: new URL(url).origin })).status, 403)
})

test('in a project that was already there, agents only polish their own part and report all of it', { skip: !findBrowser() }, async () => {
  const t = await app(), file = (f) => fs.readFileSync(path.join(t.home, f), 'utf8')
  const { claude } = (await t.build('PAGE TWICE')).versions
  assert.deepEqual([claude.note, claude.start], ['Everything the developer changed.', '- Run it'])
  assert.match(file('again-claude'), /First words\.[\s\S]*Everything else was there before:[\s\S]*by claude[\s\S]*leave the rest of the project as it was/)
  assert.match(file('judge-claude'), /nobody asked for counts against a version/)
  // In a new one everything is theirs, so they polish all of it.
  const fresh = await app(); fs.rmSync(path.join(fresh.project, 'readme.txt'))
  await fresh.build('PAGE TWICE')
  const again = fs.readFileSync(path.join(fresh.home, 'again-claude'), 'utf8')
  assert.match(again, /Fix anything that looks broken/)
  assert.doesNotMatch(again, /<your_changes>/)
  assert.doesNotMatch(fs.readFileSync(path.join(fresh.home, 'judge-claude'), 'utf8'), /nobody asked for/)
})

test('a version with its own server opens in a spare copy, and says why when it can’t', async () => {
  const t = await app()
  await t.build('SERVER')
  assert.equal((await t.state()).versions.claude.page, true)
  assert.ok((await t.state()).versions.claude.shot && (await t.state()).versions.codex.shot) // pictures of the running app
  fs.writeFileSync(path.join(t.project, '.env'), 'KEY=1')
  const [a, b] = await Promise.all([t.post('open', { name: 'claude' }), t.post('open', { name: 'codex' })])
  assert.deepEqual([a.error, b.error], [undefined, undefined])
  assert.equal(a.keys, true)
  const page = await fetch(a.url)
  assert.match(await page.text(), /served by claude, host localhost:/)
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/) // only the places it needs
  assert.match(await (await fetch(b.url)).text(), /served by codex/)
  assert.equal((await t.post('open', { name: 'claude' })).url, a.url) // already running
  assert.equal((await t.post('internet', { allow: false })).state.internet, false)
  const again = await t.post('open', { name: 'claude' })
  assert.notEqual(again.url, a.url)
  assert.doesNotMatch((await fetch(again.url)).headers.get('content-security-policy'), /https:/) // no website at all now
  await t.post('delete', { id: (await t.state()).chat })
  await assert.rejects(fetch(again.url))
  await t.build('SERVER CRASH')
  const broken = await t.post('open', { name: 'claude' })
  assert.equal(broken.status, 400)
  assert.deepEqual([broken.error, broken.crash], ['This version couldn’t start.', 'Error: no such thing'])
})

test('what you asked for is tried in every version, and a failure only counts twice', async () => {
  const t = await app()
  await t.build('SERVER TRY FAILS-claude')
  const tried = async (n) => (await t.state()).versions[n].tried.map((x) => [x.what, x.worked])
  assert.deepEqual(await tried('claude'), [['It opens', 'yes'], ['Someone sees the page', 'no']])
  assert.deepEqual(await tried('codex'), [['It opens', 'yes'], ['Someone sees the page', 'yes']])
  const o = (await t.state()).outcome
  assert.deepEqual([o.winner, o.judges], ['codex', 0]) // the judges here always prefer claude's
  await t.post('fresh')
  await t.build('PAGE TRY FLAKY-claude')
  assert.deepEqual(await tried('claude'), [['It opens', 'yes'], ['Someone sees the page', 'yes']])
  await t.post('fresh')
  await t.build('SERVER CRASH TRY')
  assert.deepEqual(await tried('codex'), [['It opens', 'no']])
  await t.post('fresh')
  await t.build('PAGE NOSCREEN TRY')
  assert.deepEqual([await tried('codex'), (await t.state()).versions.codex.shot], [[], null])
})

test('a project that couldn’t start before the change isn’t held against a version', async () => {
  const t = await app()
  fs.writeFileSync(path.join(t.project, 'package.json'), JSON.stringify({ scripts: { start: 'echo "Error: no database"; exit 1' } }))
  await t.build('SERVER CRASH TRY')
  const s = await t.state()
  assert.deepEqual([s.versions.claude.tried[0].worked, s.outcome.broken], ['unsure', undefined])
})

test('a version is kept away from your own database, and needing one isn’t held against it', { skip: process.platform !== 'darwin' }, async () => {
  let visits = 0
  const yours = net.createServer((c) => { visits++; c.end() }); await new Promise((ok) => yours.listen(0, '127.0.0.1', ok))
  const t = await app(), port = yours.address().port, saw = 'It needs another program that runs on this computer.'
  try {
    await t.build(`SERVER TRY FAILS-claude YOURDATA-${port}`)
    let { claude, codex } = (await t.state()).versions
    assert.deepEqual(claude.tried.map((x) => [x.what, x.worked, x.saw]), [['It opens', 'yes', ''], ['Someone sees the page', 'unsure', saw]])
    assert.deepEqual([codex.tried[1].worked, codex.shot], ['yes', null]) // a picture would only show an error
    await t.post('fresh')
    await t.build(`SERVER TRY STOPS DBTESTS YOURDATA-${port}`);
    ({ claude } = (await t.state()).versions)
    assert.deepEqual([claude.crash, claude.tried[0].worked, claude.tried[0].saw], [undefined, 'unsure', saw])
    assert.deepEqual([claude.build, claude.buildWhy, claude.test, claude.testWhy], ['unchecked', 'it needs another program that runs on this computer', 'unchecked', 'they need another program that runs on this computer'])
    assert.equal(visits, 0)
  } finally { yours.close() }
})

for (const [how, stops] of [['shows an error', ''], ['can’t start', 'STOPS']]) test(`a version that ${how} without Postgres gets an empty one of its own`, { skip: !findPostgres() && 'Postgres isn’t installed' }, async () => {
  const t = await app()
  await t.build(`SERVER TRY POSTGRES ${stops}`)
  const { claude, codex } = (await t.state()).versions
  for (const v of [claude, codex]) assert.deepEqual([v.test, v.tried.map((x) => x.worked), !!v.shot], ['passed', ['yes', 'yes'], true])
  assert.equal(fs.readFileSync(path.join(t.home, 'settings-asked'), 'utf8').trim().split('\n').length, 2) // once for each version
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('standout-db-')).filter((f) => !alive(+f.split('-')[2])), []) // nothing left behind
})

test('without Postgres on this computer, a version that needs it says so', async () => {
  const t = await app({ POSTGRES_BIN: '' })
  await t.build('SERVER TRY POSTGRES STOPS')
  const { claude } = (await t.state()).versions
  assert.deepEqual([claude.test, claude.testWhy, claude.tried[0].worked, claude.tried[0].saw], ['unchecked', 'they need a database', 'unsure', 'It needs a database.'])
})

test('tests are skipped when every version only changed how things look', async () => {
  const t = await app()
  fs.writeFileSync(path.join(t.project, 'package.json'), JSON.stringify({ scripts: { test: 'exit 0' } }))
  const tested = async () => { const { claude, codex } = (await t.state()).versions; return [claude.test, codex.test] }
  await t.build('STYLES-all')
  assert.deepEqual(await tested(), ['skipped', 'skipped'])
  await t.post('fresh')
  await t.build('STYLES-claude')
  assert.deepEqual(await tested(), ['passed', 'passed']) // the other one changed more, so both have to show they still work
})

test('side by side, both pictures show the same moment', async () => {
  const t = await app()
  await t.build('SERVER TRY')
  const { shot } = (await t.state()).versions.claude, get = async (u) => (await fetch(t.url + u)).text()
  assert.equal(await get(shot), 'after trying it')
  assert.match(await get(`${shot}?first`), /PNG/)
})

test('a plain server.js without a package.json is opened and tried too', async () => {
  const t = await app()
  await t.build('SERVER BARESERVER TRY')
  const { claude } = (await t.state()).versions
  assert.deepEqual([claude.tried.map((x) => x.worked).join(), claude.page, !!claude.shot], ['yes,yes', true, true])
  const opened = await t.post('open', { name: 'claude' })
  assert.match(opened.url ?? JSON.stringify(opened), /^http:/) // says why, if it doesn't open
})

test('a version that only needs a setting first goes to the judges', async () => {
  const t = await app(), s = await t.build('SERVER TRY NEEDSSETTING-codex')
  assert.deepEqual([s.versions.codex.tried[0].worked, s.outcome.judges], ['unsure', 2])
})

test('versions that need the same port, or a build first, are both tried', async () => {
  const t = await app(), works = async () => Object.values((await t.state()).versions).map((v) => v.tried.map((x) => x.worked).join())
  await t.build('SERVER TRY FIXEDPORT-39641')
  assert.deepEqual(await works(), ['yes,yes', 'yes,yes'])
  const [a, b] = Object.values((await t.state()).versions).map((v) => v.tried[1].saw)
  assert.equal(a, b) // the same tester for both
  await t.post('fresh')
  await t.build('BUILDFIRST TRY')
  assert.deepEqual(await works(), ['yes,yes', 'yes,yes'])
})

test('tests run in any language, and say so when they can’t', async () => {
  const t = await app()
  await t.build('OTHERTEST')
  let v = (await t.state()).versions
  assert.deepEqual([v.claude.test, v.codex.test], ['passed', 'failed'])
  await t.post('fresh')
  await t.build('NOTOOL')
  v = (await t.state()).versions
  assert.deepEqual([v.claude.test, v.claude.testWhy], ['unchecked', 'nosuchtool isn’t installed'])
  // With the internet off nothing is installed first, but a test that fails still counts as failed.
  await t.post('fresh')
  await t.post('internet', { allow: false })
  await t.build('OTHERTEST SETUP')
  v = (await t.state()).versions
  assert.deepEqual([v.claude.test, v.codex.test], ['passed', 'failed'])
})

// Stands in for the public list and the package sites: 'evil' does harm, and 'baby' came out just now.
async function packageInfo() {
  const old = '2020-01-01T00:00:00Z', server = http.createServer(async (q, r) => {
    let body = ''; for await (const d of q) body += d
    const say = (x) => r.writeHead(x ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(x))
    if (q.url === '/osv/v1/querybatch') return say({ results: JSON.parse(body).queries.map((x) => (x.package.name === 'evil' ? { vulns: [{ id: 'MAL-1' }] } : {})) })
    say({ '/npm/evil': { time: { '1.0.0': old } }, '/npm/good': { time: { '1.0.0': old } }, '/npm/baby': { time: { '1.0.0': new Date(Date.now() - 5 * 3_600_000).toISOString() } } }[q.url])
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); server.unref()
  return { PACKAGE_INFO: `http://127.0.0.1:${server.address().port}` }
}
const linesOf = (t, f) => { try { return fs.readFileSync(path.join(t.home, f), 'utf8').trim().split('\n').toSorted() } catch { return [] } }

test('a harmful package is swapped by whoever brought it, and the result says so', async () => {
  const t = await app(await packageInfo()), s = await t.build('ADDS-codex-evil ADDS-claude-good')
  assert.deepEqual([s.outcome.kind, s.versions.claude.added, s.versions.claude.left, s.versions.codex.added, s.versions.codex.left], ['best', ['good'], [], ['good'], ['evil']])
  assert.deepEqual(linesOf(t, 'swapped'), ['codex: another'])
})

test('a version that can’t do without a harmful package is left out when another can', async () => {
  const t = await app(await packageInfo()), s = await t.build('ADDS-codex-evil KEEPS')
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.versions.codex.failed], ['only', 'claude', 'it needs evil, which is known to be harmful'])
})

test('when nobody can do without a harmful package you are asked, and it never goes in', async () => {
  const t = await app(await packageInfo())
  let s = await t.build('ADDS-all-evil KEEPS PAGE')
  assert.deepEqual([s.outcome.kind, s.outcome.ask.kind, s.outcome.ask.wrong.why, s.outcome.ask.who, s.chats[0].asks], ['unjudged', 'package', 'harmful', ['claude', 'codex'], true])
  assert.deepEqual([s.versions.claude.shot, s.versions.claude.tried], [null, []]) // nothing of it ran
  for (const say of ['anyway', 'yes', undefined]) assert.equal((await t.post('decide', { say })).status, 400)
  assert.equal((await t.post('decide', { say: 'without' })).status, 200)
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.turns.length, s.outcome.kind, s.outcome.ask, s.versions.claude.added, s.versions.claude.left], [1, 'best', undefined, ['good'], ['evil']])
  assert.deepEqual(linesOf(t, 'swapped'), ['claude: another', 'claude: without', 'codex: another', 'codex: without'])
  assert.doesNotMatch((await t.code('claude', 'package.json')).lines.map((l) => l[2]).join(''), /evil/)
})

test('a package with no older version is only used if you say so, and that is remembered', async () => {
  const t = await app(await packageInfo())
  let s = await t.build('ADDS-all-baby')
  assert.deepEqual([s.outcome.ask.wrong.name, s.outcome.ask.wrong.why, linesOf(t, 'swapped')], ['baby', 'brandnew', []])
  await t.post('decide', { say: 'anyway' })
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.outcome.kind, s.versions.claude.added], ['best', ['baby']])
  await t.post('fresh')
  assert.equal((await t.build('ADDS-all-baby')).outcome.kind, 'best')
})

test('a website the app needs is asked about once, and only that one opens up', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(await packageInfo())
  let s = await t.build('WEATHER PAGE')
  assert.deepEqual([s.outcome.ask.kind, s.outcome.ask.sites, s.outcome.ask.why], ['sites', ['api.weather.example'], 'It gets the weather from there.'])
  await t.post('decide', { say: 'yes' })
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.turns.length, s.outcome.kind], [1, 'best'])
  const policy = (await fetch((await t.post('open', { name: 'claude' })).url)).headers.get('content-security-policy')
  assert.match(policy, /https:\/\/api\.weather\.example/); assert.doesNotMatch(policy, /\*/)
  await t.post('fresh')
  assert.equal((await t.build('WEATHER PAGE again')).outcome.kind, 'best')
  // Not now counts too: the versions are compared as they are.
  const other = path.join(t.root, 'other'); fs.mkdirSync(other)
  await t.post('fresh'); await t.post('project', { folder: other })
  assert.equal((await t.build('WEATHER PAGE')).outcome.ask.kind, 'sites')
  await t.post('decide', { say: 'no' })
  assert.equal((await t.until((x) => !x.live)).outcome.kind, 'best')
})

test('something else can be typed instead of an answer, and builds on what is there', async () => {
  for (const who of [['claude', 'codex'], ['claude']]) {
    const t = await app(await packageInfo())
    await t.post('who', { who })
    const s = await t.build('ADDS-all-evil KEEPS'), change = s.choose && { run: s.choose.run, name: s.choose.names[0], other: true }
    assert.equal((await t.post('build', { request: 'use a plain list SECOND', change })).status, 200)
    const now = await t.until((x) => !x.live)
    assert.ok(!Object.values(now.versions).some((v) => v.failed === null && !v.left.includes('evil'))) // still not allowed to bring it along
  }
})

test('a harmful package never reaches your real project, and nothing is installed that couldn’t be checked', async () => {
  const lists = [await packageInfo(), {}], says = [/evil is on a public list of harmful packages/, /couldn’t check these packages/]
  for (const [i, env] of lists.entries()) {
    const t = await app(env)
    await t.post('internet', { allow: false })
    await t.build('LISTS-evil')
    await t.post('use', { name: 'claude' })
    assert.match((await t.post('install')).error, says[i])
    assert.equal(t.read('node_modules/evil/package.json'), null)
  }
})

test('nobody is asked about packages first, and agents are told what they can reach', async () => {
  const t = await app()
  assert.equal((await t.state()).internet, true)
  await t.build('TELL')
  const told = async () => (await t.code('claude', 'told.txt')).lines.map((l) => l[2]).join(' ')
  assert.match(await told(), /install packages from the usual package sites/)
  await t.post('internet', { allow: false }) // what someone said before there was a gate
  await t.post('fresh'); await t.build('TELL')
  assert.match(await told(), /There is no internet access/)
})

test('nobody is asked about packages, and installs show while the build goes on', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  const ask = (text) => on(`const box = document.getElementById('ask'); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event('input')); box.form.requestSubmit()`)
  try {
    await browser.go(t.url)
    await until(`!!document.getElementById('ask')`)
    await ask('INSTALLS-claude')
    assert.equal(await until(`[...document.querySelectorAll('.lane p')].map((p) => p.textContent).find((x) => /^Installing/.test(x))`), 'Installing chart.js and date-fns')
    fs.writeFileSync(path.join(t.home, 'go'), '')
    await on(`document.getElementById('watch-claude').click()`)
    assert.match(await until(`document.querySelector('.out')?.textContent`), /added 3 packages/)
    fs.writeFileSync(path.join(t.home, 'go2'), '')
    await t.until((x) => !x.live)
    await until(`!!document.querySelector('.go .take')`)
    await ask('SECOND')
    await t.until((x) => x.turns.length === 2)
  } finally { await browser.close() }
})

test('while an agent installs something, you see what, and then what it printed', async () => {
  const t = await app()
  await t.post('build', { request: 'INSTALLS-claude' })
  await t.until((x) => x.live?.installing?.claude === 'chart.js and date-fns')
  fs.writeFileSync(path.join(t.home, 'go'), '')
  await t.until((x) => x.live && !x.live.installing.claude)
  assert.ok((await t.get('/api/did/claude')).some((x) => /added 3 packages/.test(x.out)))
  fs.writeFileSync(path.join(t.home, 'go2'), '')
  await t.until((x) => !x.live)
})

test('versions that need packages wait for them, and are then compared without being built again', async () => {
  const t = await app()
  await t.post('internet', { allow: false })
  let s = await t.build('SERVER PACKAGE COUNT')
  const first = s.id
  assert.deepEqual([s.outcome.kind, s.outcome.packages, s.versions.claude.packages, s.versions.codex.packages], ['unjudged', true, ['tiny'], ['tiny']])
  const count = (f) => fs.readFileSync(path.join(t.home, f), 'utf8').trim().split('\n').length
  assert.equal(fs.existsSync(path.join(t.home, 'judged')), false) // nobody judges what can't be opened
  // Stopping it leaves the versions as they were.
  assert.equal((await t.post('compare')).status, 200)
  await t.post('cancel')
  assert.deepEqual((await t.state()).turns.map((x) => x.id), [first])
  await t.post('compare', { run: first })
  assert.equal((await t.state()).turns.length, 0) // it takes the place of the one that waited
  const said = []
  s = await t.until((x) => { if (x.live?.installing?.claude) said.push(x.live.installing.claude); return !x.live })
  assert.ok(said.includes('tiny'))
  assert.deepEqual([s.turns.length, s.internet, s.outcome.kind, s.outcome.winner, s.outcome.packages, s.versions.claude.packages], [1, true, 'best', 'claude', undefined, null])
  assert.ok(s.versions.claude.shot)
  assert.deepEqual([count('builds'), count('judged')], [2, 2])
  assert.equal((await t.post('compare')).status, 409)
  assert.deepEqual((await t.code('claude')).map((f) => f.path).filter((f) => /lock|node_modules/.test(f)), []) // installing changed nothing in the version
})

test('new packages are offered after Use this, and Undo covers the lock file', async () => {
  const t = await app(await packageInfo())
  await t.post('internet', { allow: false })
  await t.build('PACKAGE')
  assert.match((await t.post('open', { name: 'claude' })).error, /needs packages that aren’t installed yet/)
  assert.equal((await t.post('install')).status, 409)
  let s = (await t.post('use', { name: 'claude' })).state
  assert.deepEqual(s.turns.at(-1).needs, ['tiny'])
  assert.equal(t.read('node_modules/tiny/package.json'), null) // nothing is installed by itself
  s = (await t.post('install')).state
  assert.deepEqual(s.turns.at(-1).needs, [])
  assert.match(t.read('node_modules/tiny/package.json'), /1\.0\.0/)
  assert.ok(t.read('package-lock.json'))
  assert.deepEqual((await t.post('undo')).conflicts, [])
  assert.deepEqual([t.read('package.json'), t.read('package-lock.json')], [null, null])
})

test('other websites are refused, and so is the home folder', async () => {
  const t = await app()
  assert.equal((await t.post('undo', {}, { origin: 'https://example.com' })).status, 403)
  assert.equal((await t.post('undo', {}, { 'content-type': 'text/plain' })).status, 403)
  const status = await new Promise((ok) => http.get(`${t.url}/api/state`, { headers: { host: 'example.com' } }, (r) => { r.resume(); ok(r.statusCode) }))
  assert.equal(status, 403)
  const r = await t.post('project', { folder: t.root })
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
  assert.equal((await t.post('undo', { run: s.last.id })).status, 200)
  assert.deepEqual([t.read('made.txt'), t.read('readme.txt')], [null, 'line one\nmine\n'])
  assert.equal((await t.post('undo', { run: s.last.id })).status, 409)
})

test('build output from the checks is not part of the result', async () => {
  const t = await app()
  const s = await t.build('SCRIPTS')
  assert.equal(s.versions.claude.build, 'passed')
  assert.deepEqual((await t.code('claude')).map((f) => f.path), ['made.txt', 'package.json', 'readme.txt'])
})

test('one agent’s broken output doesn’t cost the other’s work', async () => {
  const t = await app()
  const s = await t.build('NESTED-codex')
  assert.deepEqual([s.screen, s.outcome.kind, s.outcome.winner], ['chat', 'only', 'claude'])
})

test('when neither agent finishes, it doesn’t wait for the project’s own slow tests', async () => {
  const t = await app()
  fs.writeFileSync(path.join(t.project, 'package.json'), JSON.stringify({ scripts: { test: 'sleep 25' } }))
  const from = Date.now()
  assert.equal((await t.build('BREAK-claude BREAK-codex')).outcome.kind, 'failed')
  assert.ok(Date.now() - from < 10_000)
})

test('earlier conversations can be reopened, and Undo never removes the wrong one', async () => {
  const t = await app()
  await t.build('first request')
  await t.post('use', { name: 'claude' })
  await t.post('fresh')
  await t.build('second request')
  await t.post('use', { name: 'codex' })
  const home = (await t.post('fresh')).state
  assert.deepEqual(home.chats.map((x) => [x.request, x.used, x.count]), [['second request', 'codex', 1], ['first request', 'claude', 1]])
  assert.equal((await t.post('reopen', { id: '../../etc' })).status, 404)
  assert.equal((await t.post('use', { run: '../../etc', name: 'claude' })).status, 404)
  const first = (await t.post('reopen', { id: home.chats[1].id })).state
  assert.deepEqual([first.used, first.request, first.canUndo], ['claude', 'first request', false])
  assert.equal((await t.post('undo')).status, 409)
  assert.equal(t.read('made.txt'), '<b>by codex</b>\n')
  await t.post('reopen', { id: home.chats[0].id })
  assert.equal((await t.post('undo')).status, 200)
  assert.equal(t.read('made.txt'), '<b>by claude</b>\n')
  assert.equal((await t.post('reopen', { id: home.chats[1].id })).state.canUndo, true)
  await t.post('undo')
  assert.equal(t.read('made.txt'), null)
})

test('a follow-up goes to every ticked agent, and each is told what came before', async () => {
  const t = await app()
  await t.build('first idea')
  assert.deepEqual((await t.post('use', { name: 'codex' })).state.who, ['claude', 'codex'])
  const s = await t.build('SECOND TELL')
  assert.deepEqual([s.turns.length, s.outcome.kind, Object.keys(s.versions)], [2, 'best', ['claude', 'codex']])
  assert.equal(t.read('second.txt'), null)
  await t.post('use', { name: 'codex' })
  assert.deepEqual([t.read('second.txt'), t.read('made.txt')], ['second by codex\n', '<b>by codex</b>\n'])
  const told = t.read('told.txt')
  assert.match(told, /1\. They asked: first idea\n   They kept this result/)
  assert.match(told, /passed over another version/)
  assert.doesNotMatch(told, /claude|codex/i)
  // Undo goes back one step at a time.
  assert.equal((await t.post('undo', { run: s.turns[0].id })).status, 409)
  await t.post('undo')
  assert.deepEqual([t.read('second.txt'), t.read('made.txt')], [null, '<b>by codex</b>\n'])
  assert.deepEqual((await t.post('who', { who: 'all' })).state.who, ['claude', 'codex'])
  assert.deepEqual(Object.keys((await t.build('third')).versions), ['claude', 'codex'])
})

test('a follow-up before Use this continues from the version you chose, and brings both in', async () => {
  const t = await app()
  const one = await t.build('first')
  assert.equal(one.choose.suggested, 'claude')
  const two = await t.build('SECOND')
  assert.deepEqual([t.read('made.txt'), two.includes, two.turns[0].continued], [null, true, 'claude'])
  assert.deepEqual((await t.code('claude')).map((f) => f.path), ['second.txt'])
  fs.writeFileSync(path.join(t.project, 'readme.txt'), 'my edit') // changed by the first step, so it still has to warn
  assert.deepEqual((await t.post('use', { name: 'claude' })).conflicts, ['readme.txt'])
  fs.writeFileSync(path.join(t.project, 'readme.txt'), 'line one\nmine\n')
  assert.deepEqual((await t.post('use', { name: 'claude' })).conflicts, [])
  assert.deepEqual([t.read('made.txt'), t.read('second.txt')], ['<b>by claude</b>\n', 'second by claude\n'])
  await t.post('undo')
  assert.deepEqual([t.read('made.txt'), t.read('second.txt'), t.read('readme.txt')], [null, null, 'line one\nmine\n'])
  // Using the first step on its own and then the second is not a conflict.
  await t.post('use', { run: two.turns[0].id, name: 'claude' })
  assert.deepEqual((await t.post('use', { run: two.id, name: 'claude' })).conflicts, [])
  assert.equal(t.read('second.txt'), 'second by claude\n')
})

test('a follow-up doesn’t start with files that only the checks made', async () => {
  const t = await app()
  await t.build('SCRIPTS')
  const s = await t.build('REBUILD')
  assert.deepEqual((await t.code('claude')).map((f) => f.path), ['second.txt'])
  await t.post('use', { run: s.id, name: 'claude' })
  assert.deepEqual([t.read('second.txt'), t.read('dist/out.js')], ['no leftovers', null])
})

test('a second try starts clean, even after the project’s own checks ran', async () => {
  const t = await app()
  fs.writeFileSync(path.join(t.project, 'package.json'), JSON.stringify({ scripts: { build: 'mkdir -p dist && echo built > dist/out.js' } }))
  assert.equal((await t.build('REBUILD ONCE-codex')).outcome.kind, 'only')
  fs.writeFileSync(path.join(t.home, 'again'), '')
  await t.post('also')
  const s = await t.until((x) => !x.live)
  assert.equal(s.versions.codex.failed, null)
  await t.post('use', { name: 'codex' })
  assert.equal(t.read('second.txt'), 'no leftovers')
})

test('a version can’t be used without the earlier one it was built on', async () => {
  const t = await app()
  await t.build('first')
  await t.post('use', { name: 'claude' })
  const s = await t.build('SECOND')
  await t.post('undo', { run: s.turns[0].id })
  const now = await t.state()
  assert.deepEqual([now.lost, now.from], [true, null])
  const r = await t.post('use', { run: s.id, name: 'claude' })
  assert.deepEqual([r.status, t.read('second.txt')], [409, null])
  await t.post('use', { run: s.turns[0].id, name: 'claude' })
  assert.equal((await t.post('use', { run: s.id, name: 'claude' })).status, 200)
  assert.equal(t.read('second.txt'), 'second by claude\n')
})

test('a follow-up goes on from the suggested version', async () => {
  const t = await app()
  const { outcome, choose } = await t.build('SPLIT')
  assert.equal(choose.suggested, outcome.winner)
  await t.build('SECOND')
  const { turns } = await (await fetch(`${t.url}/api/state`)).json()
  assert.equal(turns[0].continued, outcome.winner)
})

test('a second agent can try the same request, and then both are judged', async () => {
  const t = await app()
  await t.post('who', { who: 'codex' })
  const one = await t.build('PAGE')
  assert.deepEqual([one.outcome.kind, one.outcome.winner], ['single', 'codex'])
  assert.equal((await t.post('also')).status, 200)
  const two = await t.until((s) => !s.live)
  assert.deepEqual([two.turns.length, two.added, two.outcome.kind, two.outcome.winner], [2, 'claude', 'best', 'claude'])
  assert.deepEqual((await t.code('codex')).map((f) => f.path), ['index.html', 'made.txt', 'readme.txt'])
  assert.equal((await t.post('also')).status, 409)
  await t.post('use', { name: 'codex' })
  assert.equal(t.read('made.txt'), '<b>by codex</b>\n')
})

test('a new request starts without a project, and offers the ones you used before', async () => {
  const t = await app()
  let s = await t.state()
  assert.deepEqual([s.project, s.started, s.recent], [t.project, true, []]) // it has a file in it
  await t.build('first')
  s = (await t.post('fresh')).state
  assert.deepEqual([s.project, s.started, s.recent.map((p) => p.folder)], [null, false, [t.project]])
  const empty = path.join(t.root, 'empty'); fs.mkdirSync(empty)
  s = (await t.post('project', { folder: empty })).state
  assert.deepEqual([s.project, s.started], [empty, false]) // Git's own folder doesn't count as work
  await t.build('second')
  assert.deepEqual((await t.post('fresh')).state.recent.map((p) => p.name), ['empty', 'project'])
  await t.post('reopen', { id: (await t.state()).chats[0].id })
  assert.equal((await t.post('delete', { id: (await t.state()).chat })).state.project, null)
  await t.build('third'); await t.post('fresh')
  fs.rmSync(empty, { recursive: true })
  assert.deepEqual((await t.state()).recent.map((p) => p.name), ['project']) // a folder that is gone isn't offered
})

test('the first screen fits the project, asks where to build, and the characters read along', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  const type = (text) => on(`const box = document.getElementById('ask'); box.focus(); box.value = ${JSON.stringify(text)}; box.setSelectionRange(${text.length}, ${text.length}); box.dispatchEvent(new Event('input'))`)
  const look = (name) => on(`return Number.parseFloat(document.querySelector('.perch [data-name=${name}]').style.getPropertyValue('--ex'))`)
  try {
    await t.post('internet', { allow: false })
    await browser.go(t.url)
    assert.equal(await until(`document.querySelector('h1')?.textContent`), 'What’s next for project?')
    assert.equal(await on(`return document.getElementById('ask').placeholder`), 'Describe a change, or paste an error')
    await t.build('first'); await t.post('fresh')
    await browser.go(t.url)
    await until(`document.querySelector('h1')?.textContent === 'What should we build?'`)
    assert.deepEqual(await on(`return [...document.querySelectorAll('.perch > :not(.away)')].map((x) => x.dataset.name)`), ['claude', 'codex'])
    await type('a')
    const start = await look('claude')
    await type('a much longer line of words that goes on')
    assert.ok(start < 0 && await look('claude') > start) // the cursor moved to the right, so they look further right
    await type('do it')
    await on(`document.getElementById('ask').form.requestSubmit()`)
    assert.match(await until(`document.querySelector('.places')?.textContent`), /Start something new.*project.*Choose another folder…/)
    await on(`document.querySelectorAll('.places button')[1].click()`)
    await t.until((s) => s.screen === 'chat' && !s.live) // picking it sends what you had typed
    assert.equal((await t.state()).request, 'do it')
    // Something new: it makes the folder and builds.
    await t.post('fresh')
    await browser.go(t.url)
    await until(`document.querySelector('h1')?.textContent === 'What should we build?'`)
    await type('a tiny shop')
    await on(`document.getElementById('ask').form.requestSubmit()`)
    await until(`document.getElementById('start-new')`)
    await on(`document.getElementById('start-new').click()`)
    await t.until((s) => s.screen === 'chat' && !s.live && s.project)
    assert.equal(path.basename((await t.state()).project), 'tiny-shop')
  } finally { await browser.close() }
})

test('one menu says who builds it and with which models', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  const label = `document.getElementById('pick-agents')?.textContent`, press = (id) => on(`const b = document.getElementById('${id}'); b.focus(); b.click()`)
  try {
    await t.post('internet', { allow: false })
    await browser.go(t.url)
    assert.equal(await until(label), '2 agents · Most capable')
    await press('pick-agents')
    assert.deepEqual(await on(`return [...document.querySelectorAll('.crew .box')].map((x) => x.offsetWidth)`), [20, 20, 20, 20, 20])
    assert.match(await until(`document.querySelector('.crew')?.textContent`), /Claude.*Opus.*Most capable.*Faster/)
    await press('level-fast') // the names change, and the menu stays open
    await until(`${label} === '2 agents · Faster' && /Sonnet/.test(document.getElementById('who-claude')?.textContent)`)
    await press('who-codex')
    assert.match(await until(`/^Claude/.test(${label}) && ${label}`), /^Claude · Sonnet/)
    assert.equal(await on(`return document.activeElement.id`), 'who-codex')
    await press('who-claude') // somebody has to build it
    await new Promise((r) => setTimeout(r, 300))
    assert.deepEqual((await t.state()).who, ['claude'])
    await press('who-codex')
    await until(`${label} === '2 agents · Faster'`)
    await on(`document.querySelector('h1').click()`)
    await until(`!document.querySelector('.crew')`)
    // In a conversation it opens above the box, fully on the screen.
    await t.build('do it')
    await browser.go(t.url)
    await until(`document.querySelector('.dock .picker')?.offsetHeight`)
    await press('pick-agents')
    assert.ok(await until(`document.querySelector('.crew')?.getBoundingClientRect().top > 0`))
    assert.ok(await on(`return document.querySelector('.crew').getBoundingClientRect().bottom <= document.getElementById('pick-agents').getBoundingClientRect().top`))
    await on(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await until(`!document.querySelector('.crew') && document.activeElement.id === 'pick-agents'`)
  } finally { await browser.close() }
})

test('the chat box is one line, and Stop is in it while agents build', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  const type = (text) => on(`const box = document.getElementById('ask'); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event('input'))`)
  const shown = `[...document.querySelectorAll('.tools .stop, .tools .main')].filter((x) => x.offsetHeight).map((x) => x.textContent).join()`
  try {
    await t.post('internet', { allow: false })
    await t.build('first')
    await browser.go(t.url)
    await until(`document.getElementById('ask')?.placeholder === 'What’s next?'`)
    assert.ok(await on(`return document.getElementById('ask').offsetHeight < 30`))
    assert.equal(await on(`return ${shown}`), 'Send')
    await type('one\ntwo\nthree')
    assert.ok(await on(`return document.getElementById('ask').offsetHeight > 60`)) // it grows with what you type
    await type('SLOW-claude SLOW-codex')
    await on(`document.getElementById('send').click()`)
    await until(`${shown} === 'Stop'`)
    await type('and one more thing')
    assert.equal(await on(`return ${shown}`), 'Stop,Send')
    // After the first minute it checks with you, right above the box.
    await on(`const now = Date.now; Date.now = () => now() + 61000; document.getElementById('stop').click()`)
    assert.match(await until(`document.querySelector('.dock .asking')?.textContent`), /Stop this build\?/)
    await on(`document.getElementById('keep-building').click()`)
    await until(`!document.querySelector('.asking') && document.activeElement.id === 'stop'`)
    assert.ok((await t.state()).live)
    await on(`document.getElementById('stop').click()`)
    await until(`document.querySelector('.asking')`)
    await on(`[...document.querySelectorAll('.asking button')].find((b) => b.textContent === 'Stop it').click()`)
    await t.until((s) => !s.live)
    await until(`${shown} === 'Send'`)
    assert.equal(await on(`return document.getElementById('ask').value`), 'and one more thing') // what you typed is still there
  } finally { await browser.close() }
})

test('a message sent while agents build waits its turn, then goes on from the best result', async () => {
  const t = await app(), file = (name, text) => ({ name, data: Buffer.from(text).toString('base64') })
  await t.post('build', { request: 'first' })
  assert.equal((await t.post('wait', { request: ' ' })).status, 400)
  let s = (await t.post('wait', { request: 'make it green', files: [file('a.txt', 'one')] })).state
  assert.deepEqual(s.next, { request: 'make it green', files: ['a.txt'] })
  s = (await t.post('wait', { request: 'and add a map', files: [file('a.txt', 'two')] })).state // there's only ever one
  assert.deepEqual(s.next, { request: 'make it green\nand add a map', files: ['a.txt', 'a (2).txt'] })
  assert.equal(await (await fetch(`${t.url}/api/waiting/${s.chat}/a%20(2).txt`)).text(), 'two')
  assert.equal((await fetch(`${t.url}/api/waiting/${s.chat}/message.json`)).status, 404)
  const { chat } = s
  await t.post('fresh') // you look at something else, and that stays as it is
  await t.until((x) => !x.building && x.chats[0].count === 2)
  assert.deepEqual([(await t.state()).chat, (await t.state()).project], [null, null])
  s = (await t.post('reopen', { id: chat })).state
  assert.deepEqual([s.next, s.turns.map((x) => x.request), s.turns[1].files, s.turns[0].continued], [null, ['first', 'make it green\nand add a map'], ['a.txt', 'a (2).txt'], 'claude'])
})

test('a waiting message stays put when there is no clear best, or the build failed or was stopped', async () => {
  const t = await app()
  await t.post('build', { request: 'SPLIT' })
  await t.post('wait', { request: 'make it green' })
  let s = await t.until((x) => !x.live)
  assert.deepEqual([s.next.request, s.turns.length], ['make it green', 1])
  assert.equal((await t.post('sendnow')).status, 400) // it needs to know which version
  t.child.kill(); await t.start() // and it's still there after a restart
  assert.equal((await t.state()).next.request, 'make it green')
  s = (await t.post('sendnow', { change: { run: s.id, name: 'codex' } })).state
  assert.equal(s.next, null)
  s = await t.until((x) => !x.live)
  assert.equal(s.turns[0].continued, 'codex')
  // Stopped: it waits for you.
  await t.post('build', { request: 'SLOW-claude SLOW-codex', change: { run: s.id, name: 'claude' } })
  await t.post('wait', { request: 'and a map' })
  s = (await t.post('cancel')).state
  assert.deepEqual([s.live, s.next.request, s.turns.length], [null, 'and a map', 2])
  assert.equal((await t.post('unwait')).state.next, null)
  assert.equal((await t.post('unwait')).status, 409)
  // Cut short to see what's finished: nothing else starts by itself.
  await t.post('build', { request: 'SLOW-codex', change: { run: s.id, name: 'claude' } })
  await t.post('wait', { request: 'and a map' })
  await t.until((x) => x.live?.steps.claude === 'Finished')
  await t.post('finish')
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.next?.request, s.turns.length], ['and a map', 3])
  // Deleting the conversation takes it along, files and all.
  await t.post('delete', { id: s.chat })
  assert.deepEqual(fs.readdirSync(path.join(t.root, 'runs', 'up-next')), [])
})

test('Up next in the chat: add, edit, remove, stop, and pick a version', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, returnByValue: true, awaitPromise: true })).result.value
  const until = async (code) => { for (let i = 0; i < 120; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  const send = (text) => on(`const box = document.getElementById('ask'); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event('input')); document.getElementById('send').click()`)
  const click = (id) => on(`document.getElementById('${id}').click()`), waiting = `document.querySelector('#up-next .asked')?.textContent`, label = `document.querySelector('#up-next [role=status]')?.textContent`, box = `document.getElementById('ask').value`
  try {
    await t.post('internet', { allow: false })
    await browser.go(t.url)
    await until(`document.getElementById('send')`)
    await send('SLOW-claude SLOW-codex')
    await until(`document.getElementById('stop')`)
    await send('green')
    await until(`${waiting} === 'green'`)
    assert.deepEqual([await on(`return ${label}`), await on(`return ${box}`)], ['Up next', ''])
    await send('and a map')
    await until(`${waiting} === 'green\\nand a map'`)
    await click('next-edit')
    await until(`!document.getElementById('up-next') && ${box} === 'green\\nand a map'`)
    await send('blue')
    await until(`${waiting} === 'blue'`)
    await click('next-remove')
    await until(`!document.getElementById('up-next')`)
    await send('red')
    await until(waiting)
    await new Promise((r) => setTimeout(r, 900)) // a press right after sending doesn't count
    await click('stop') // the first request leaves nothing behind, so both come back
    await until(`document.body.className.includes('on-home') && ${box} === 'SLOW-claude SLOW-codex\\nred'`)
    await send('SPLIT')
    await until(`document.getElementById('stop')`)
    await send('make it green')
    await until(`${label} === 'Up next, once you’ve picked a version'`)
    await send('and a map') // still only one
    await until(`${waiting} === 'make it green\\nand a map'`)
    await on(`document.querySelectorAll('.go .take')[1].click()`)
    await until(`!document.getElementById('up-next')`)
    const s = await t.until((x) => !x.live && x.turns?.length === 2)
    assert.deepEqual([s.turns[1].request, s.next], ['make it green\nand a map', null])
  } finally { await browser.close() }
})

test('something new gets its own folder, named after the request, and only once you build', async () => {
  const t = await app(), made = () => { try { return fs.readdirSync(path.join(t.home, 'Standout')).sort() } catch { return null } }
  const begin = async (request) => (await fetch(`${t.url}/api/build`, { method: 'POST', headers: { origin: t.url, 'content-type': 'application/json' }, body: JSON.stringify({ request }) })).json()
  await t.post('fresh')
  assert.match((await begin('hello')).error, /Choose a project/)
  let s = (await t.post('startnew')).state
  assert.deepEqual([s.startNew, s.project, s.internet], [true, null, true])
  s = (await t.post('internet', { allow: false })).state
  assert.deepEqual([s.internet, made()], [false, null])
  assert.match((await begin('   ')).error, /Type what you want/)
  assert.equal(made(), null)
  s = (await begin('A quiz game about the world’s capitals!')).state
  assert.deepEqual([made(), path.basename(s.project), s.internet, s.startNew], [['quiz-game-worlds-capitals'], 'quiz-game-worlds-capitals', false, false])
  s = await t.until((x) => !x.live)
  assert.equal(s.outcome.kind, 'best')
  await t.post('use', { name: 'claude' })
  assert.ok(fs.existsSync(path.join(t.home, 'Standout', 'quiz-game-worlds-capitals', 'made.txt')))
  // The same words again get a folder of their own, and odd ones still work.
  for (const [request, folder] of [['a quiz game about the worlds capitals', 'quiz-game-worlds-capitals-2'], ['../../ ???', 'new-project'], ['Un café à Paris', 'un-café-à-paris']]) {
    await t.post('fresh'); await t.post('startnew')
    s = (await begin(request)).state
    assert.equal(path.basename(s.project).normalize('NFC'), folder)
    assert.equal(path.basename(path.dirname(s.project)), 'Standout')
    await t.post('cancel')
  }
  // If it can't start, no folder is left behind.
  await t.post('fresh'); await t.post('startnew')
  const before = made()
  const bad = await fetch(`${t.url}/api/build`, { method: 'POST', headers: { origin: t.url, 'content-type': 'application/json' }, body: JSON.stringify({ request: 'broken file', files: [{ name: 'x.zip', data: Buffer.from('PK\u0003\u0004').toString('base64') }] }) })
  assert.equal(bad.status, 400)
  s = await t.state()
  assert.deepEqual([made(), s.startNew, s.project], [before, true, null])
})

test('a long paste becomes a file, and a short one stays in the box', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  // True when the page took it over, so the box didn't get it as words.
  const paste = (code) => on(`const d = new DataTransfer(); d.setData('text/plain', ${code}); return !document.getElementById('ask').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))`)
  try {
    await t.post('internet', { allow: false })
    await browser.go(t.url)
    await until(`document.getElementById('ask')`)
    assert.equal(await paste(`'one\\ntwo'`), false)
    assert.equal(await paste(`Array.from({ length: 120 }, (_, i) => 'error ' + i).join('\\n')`), true)
    assert.equal(await until(`document.querySelector('.composer .thumb a')?.textContent`), 'Pasted text 120 lines')
    assert.equal(await paste(`'x'.repeat(5000)`), true)
    await until(`document.querySelectorAll('.composer .thumb').length === 2`)
    await on(`const box = document.getElementById('ask'); box.value = 'fix this'; box.dispatchEvent(new Event('input')); document.getElementById('send').click()`)
    const s = await t.until((x) => x.screen === 'chat' && !x.live)
    assert.deepEqual([s.request, s.files], ['fix this', ['Pasted text.txt', 'Pasted text (2).txt']])
    assert.match(await (await fetch(`${t.url}/api/file/${s.id}/Pasted%20text.txt`)).text(), /^error 0\nerror 1\n/)
    assert.equal(await until(`document.querySelector('.turn .thumb a')?.textContent`), 'Pasted text')
  } finally { await browser.close() }
})

test('a message you sent can be copied or used again, with its files', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, returnByValue: true, awaitPromise: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  try {
    await t.post('internet', { allow: false })
    await t.post('build', { request: 'make it green', files: [{ name: 'a.txt', data: Buffer.from('one').toString('base64') }] })
    const { id } = await t.until((s) => !s.live)
    await browser.go(t.url)
    await until(`document.getElementById('reuse-${id}')`)
    await browser.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    assert.equal(await on(`return getComputedStyle(document.querySelector('.bar')).opacity`), '0')
    await on(`document.getElementById('asked-${id}').focus()`) // as a tap does
    assert.equal(await on(`return getComputedStyle(document.querySelector('.bar')).opacity`), '1')
    assert.match(await on(`return document.querySelector('.bar span').textContent`), /^\d\d:\d\d$/)
    await on(`navigator.clipboard.writeText = async (x) => { window.copied = x }; document.getElementById('copy-${id}').click()`)
    assert.equal(await until(`window.copied`), 'make it green')
    await on(`const box = document.getElementById('ask'); box.value = 'and please'; box.dispatchEvent(new Event('input')); document.getElementById('reuse-${id}').click()`)
    assert.deepEqual(await on(`return [document.getElementById('ask').value, document.querySelector('.composer .thumb a').textContent]`), ['and please\nmake it green', 'a.txt'])
    await on(`document.getElementById('send').click()`)
    const s = await t.until((x) => !x.live && x.turns?.length === 2)
    assert.deepEqual([s.request, s.files], ['and please\nmake it green', ['a.txt']])
  } finally { await browser.close() }
})

test('the project name opens your real project in Finder or VS Code', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true }), opened = path.join(t.root, 'opened')
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  const asked = async () => { for (let i = 0; i < 50 && !fs.existsSync(opened); i++) await new Promise((r) => setTimeout(r, 100)); const x = fs.readFileSync(opened, 'utf8').trim(); fs.rmSync(opened); return x }
  fs.writeFileSync(path.join(t.root, 'open'), `#!/bin/sh\necho "$@" > '${opened}.part' && mv '${opened}.part' '${opened}'\n`, { mode: 0o755 }) // stands in for macOS opening things
  try {
    await t.build('first')
    await browser.go(t.url)
    for (const [id, wanted] of [['show-finder', t.project], ['show-editor', `-a Visual Studio Code ${t.project}`]]) {
      await until(`document.getElementById('pick-project')`)
      await on(`document.getElementById('pick-project').click()`)
      await until(`document.getElementById('${id}')`)
      await on(`document.getElementById('${id}').click()`)
      assert.equal(await asked(), wanted)
      assert.equal(await on(`return document.querySelector('.where .menu')`), null)
    }
    assert.equal((await t.post('show', { how: 'other' })).status, 404)
    fs.rmSync(t.project, { recursive: true })
    assert.match((await t.post('show', { how: 'finder' })).error, /moved or was deleted/)
  } finally { await browser.close() }
})

test('a question gets the best answer in full, with the others a click away', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  const card = `document.querySelector('.turn:last-of-type .card')`
  try {
    await t.post('internet', { allow: false })
    let s = await t.build('QUESTION which one')
    assert.deepEqual([s.outcome.kind, s.outcome.winner, s.outcome.answers, s.outcome.says, s.notAdded], ['best', 'claude', true, { claude: 'Paint it blue.', codex: 'Paint it green.' }, []])
    const judged = fs.readFileSync(path.join(t.home, 'replies-codex'), 'utf8')
    assert.ok(judged.includes('is what the developer Code would use') && !/Claude/.test(judged)) // they never learn who said what
    await browser.go(t.url)
    assert.equal(await until(`${card}?.querySelector('h2')?.textContent`), 'Claude’s stands out')
    assert.deepEqual(await on(`const c = ${card}; return [c.querySelector('.advice, .worth'), c.children[1].className, [...c.querySelectorAll('h3')].map((x) => x.textContent), [...c.querySelectorAll('.gist')].map((x) => x.textContent), c.querySelectorAll('.go, input, .option').length]`),
      [null, 'stack written', ['Codex says'], ['Paint it green.'], 0])
    // All of it, with its own names back, laid out, and never run as a page.
    assert.deepEqual(await on(`const w = ${card}.querySelector('.written'); return [w.firstChild.textContent, w.querySelectorAll('li').length, w.querySelector('td').textContent, w.querySelector('pre').textContent, w.querySelector('a').href, w.textContent.includes('<b>this</b>'), w.textContent.endsWith('The end.')]`),
      ['blue is what Claude Code would use.', 2, 'File', 'save(1)', 'https://example.com/guide', true, true])
    await on(`${card}.querySelector('h3 button').click()`)
    assert.equal(await until(`${card}.querySelectorAll('.written')[1]?.firstChild.textContent`), 'green is what Claude Code would use.')
    await t.build('QUESTION MISSED')
    assert.equal(await until(`${card}.querySelector('.worth')?.textContent`), 'Worth knowing: Paint needs a dry day.')
    // The next message knows both answers, by the names on the page.
    s = await t.build('TELL go with that')
    const told = await (async () => { await t.post('use', { name: 'claude' }); return t.read('told.txt') })()
    assert.match(told, /They read these answers:\n +Claude \(the one that stood out\): blue[^]*The end\.[^]*\n +Codex: green/)
  } finally { await browser.close() }
})

test('answers can be a close call, the same, or left uncompared, and a change still gets the usual card', async () => {
  const t = await app()
  let s = await t.build('QUESTION SPLIT')
  assert.deepEqual([s.outcome.kind, s.outcome.answers, s.outcome.winner, s.outcome.advice, Object.keys(s.outcome.says)], ['near', true, undefined, 'It depends on you.', ['claude', 'codex']])
  s = await t.build('QUESTION EVEN')
  assert.deepEqual([s.outcome.kind, s.outcome.answers, s.outcome.says], ['equal', true, undefined])
  s = await t.build('QUESTION DEAF-claude DEAF-codex')
  assert.deepEqual([s.outcome.kind, s.outcome.answers], ['unjudged', true])
  s = await t.build('QUESTION WORDLESS-claude WORDLESS-codex') // the answer is still there
  assert.deepEqual([s.outcome.kind, s.outcome.says, s.outcome.advice], ['best', undefined, undefined])
  s = await t.build('QUESTION EDITS-codex') // one answers, the other changes something
  assert.deepEqual([s.outcome.answers, s.versions.claude.changed, s.versions.codex.changed, s.versions.claude.note.endsWith('The end.')], [undefined, false, true, true])
  assert.equal((await t.build('NOTHING')).outcome.kind, 'nochange') // asked for a change that is already there
})

test('any folder from the folder window works, and Git is set up when it has none', async () => {
  const t = await app()
  const picks = (line) => fs.writeFileSync(t.window, `#!/bin/sh\n${line}\n`, { mode: 0o755 })
  execFileSync('git', ['init', '-q'], { cwd: t.home }) // a home folder kept in Git
  const made = path.join(t.home, 'my app'), inside = path.join(t.project, 'part')
  fs.mkdirSync(made); fs.mkdirSync(inside); fs.mkdirSync(path.join(t.home, 'Desktop'))
  fs.writeFileSync(path.join(made, 'keep.txt'), 'mine')
  picks(`echo '${made}/'`)
  let r = await t.post('project')
  assert.deepEqual([r.chosen, r.setUp, r.state.project], ['my app', true, made])
  assert.deepEqual(fs.readdirSync(made).sort(), ['.git', 'keep.txt'])
  assert.equal((await t.post('project')).setUp, false)
  await t.build('do it')
  await t.post('use', { name: 'claude' })
  assert.equal(fs.readFileSync(path.join(made, 'made.txt'), 'utf8'), '<b>by claude</b>\n')
  assert.equal(fs.readFileSync(path.join(made, 'keep.txt'), 'utf8'), 'mine')
  await t.post('fresh')
  r = await t.post('project', { folder: inside }) // part of a bigger project keeps that project's Git
  assert.deepEqual([r.setUp, fs.readdirSync(inside)], [false, []])
  for (const bad of [t.home, path.join(t.home, 'Desktop'), t.root, '/']) assert.equal((await t.post('project', { folder: bad })).status, 400, bad)
  assert.deepEqual(fs.readdirSync(path.join(t.home, 'Desktop')), [])
  picks('echo "execution error: User canceled. (-128)" >&2; exit 1')
  r = await t.post('project')
  assert.deepEqual([r.status, r.chosen, r.state.project], [200, undefined, inside])
})

const b64 = (x) => Buffer.from(x).toString('base64')
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.from('a picture')]), png = { name: 'like this.png', data: b64(PNG) }
const PDF = fs.readFileSync(path.join(import.meta.dirname, 'menu.pdf'))

test('files reach whoever builds and compares, and stay out of the result unless they are used', async () => {
  const t = await app()
  assert.equal((await t.post('build', { request: 'LOOK KEEP like this', files: [png, { name: 'Prices, 2026.csv', data: b64('cake,4\n') }] })).status, 200)
  let s = await t.until((x) => !x.live)
  const looked = () => fs.readFileSync(path.join(t.home, 'looked'), 'utf8').trim().split('\n').sort(), two = 'Prices- 2026.csv,like this.png'
  assert.deepEqual(looked(), [`claude built with ${two}, 0 attached`, `claude compared with ${two}`, `codex built with ${two}, 1 attached`, `codex compared with ${two}`])
  assert.deepEqual(s.turns[0].files, ['like this.png', 'Prices- 2026.csv'])
  assert.deepEqual((await t.code('claude')).map((f) => f.path).sort(), ['logo.png', 'made.txt', 'readme.txt'])
  const run = s.turns[0].id, shown = await fetch(`${t.url}/api/file/${run}/like%20this.png`)
  assert.deepEqual([shown.headers.get('content-type'), Buffer.from(await shown.arrayBuffer()).equals(PNG)], ['image/png', true])
  for (const other of ['result.json', '..%2Fturn.json']) assert.equal((await fetch(`${t.url}/api/file/${run}/${other}`)).status, 404)
  await t.post('use', { name: 'claude' })
  assert.deepEqual([t.read('logo.png') !== null, fs.existsSync(path.join(t.project, 'both-files'))], [true, false])
  // The same file again, without sending it again.
  fs.rmSync(path.join(t.home, 'looked'))
  await t.post('build', { request: 'LOOK again', who: 'codex', files: [{ run, file: 'like this.png' }] })
  s = await t.until((x) => !x.live)
  assert.deepEqual([looked(), s.turns.at(-1).files], [['codex built with like this.png, 1 attached'], ['like this.png']])
  await t.post('also')
  await t.until((x) => !x.live)
  assert.ok(looked().includes('claude built with like this.png, 0 attached')) // the second agent sees it too
})

test('every agent gets the words and pages of a PDF', async () => {
  const t = await app()
  await t.post('build', { request: 'LOOK', files: [{ name: 'menu.pdf', data: b64(PDF) }] })
  const s = await t.until((x) => !x.live)
  const all = 'menu.pdf,menu.pdf-page-1.png,menu.pdf-page-2.png,menu.pdf.txt', looked = fs.readFileSync(path.join(t.home, 'looked'), 'utf8')
  for (const line of [`claude built with ${all}, 0`, `codex built with ${all}, 2`, `claude compared with ${all}`, `codex compared with ${all}`]) assert.ok(looked.includes(line), line)
  assert.deepEqual(s.turns[0].files, ['menu.pdf'])
})

test('a page someone added opens as its text, never as a page', async () => {
  const t = await app()
  await t.post('build', { request: 'do it', who: 'claude', files: [{ name: 'old.html', data: b64('<script>alert(1)</script>') }, { name: 'old.html', data: b64('two') }, { name: '../../x\n<b>.svg', data: b64('<svg/>') }] })
  const s = await t.until((x) => !x.live)
  assert.deepEqual(s.turns[0].files, ['old.html', 'old (2).html', 'x--b-.svg'])
  for (const f of s.turns[0].files) assert.equal((await fetch(`${t.url}/api/file/${s.turns[0].id}/${encodeURIComponent(f)}`)).headers.get('content-type'), 'text/plain; charset=utf-8')
})

test('files that can’t be used are refused before anything starts', async () => {
  const t = await app()
  const no = async (files) => { const r = await t.post('build', { request: 'do it', files }); return [r.status, r.error] }
  const office = 'Word, Excel, PowerPoint and zip files can’t be read. Save it as a PDF or CSV, then add that.'
  assert.deepEqual(await no(Array(6).fill(png)), [400, 'You can add up to 5 files.'])
  assert.deepEqual(await no([{ name: 'plan.docx', data: b64('PK\u0003\u0004 and more') }]), [400, office])
  assert.deepEqual(await no([{ name: 'renamed.txt', data: b64(Buffer.from([0x50, 0x4b, 3, 4, 0, 0])) }]), [400, office])
  assert.deepEqual(await no([{ name: '.env', data: b64('KEY=1') }]), [400, '.env holds private keys, so it can’t be added.'])
  assert.deepEqual(await no([{ name: 'id.txt', data: b64('-----BEGIN OPENSSH PRIVATE KEY-----') }]), [400, 'id.txt holds private keys, so it can’t be added.'])
  assert.deepEqual(await no([{ name: 'song.mp3', data: b64(Buffer.from([0x49, 0x44, 0x33, 0, 0, 0xff])) }]), [400, 'song.mp3 can’t be read. You can add pictures, PDFs, text, CSV and code.'])
  assert.deepEqual(await no([{ name: 'big.txt', data: b64(Buffer.alloc(10 * 1024 * 1024 + 1, 'a')) }]), [400, 'Each file can be up to 10 MB.'])
  assert.equal((await no([{ run: '../..', file: 'settings.json' }]))[0], 404)
  assert.equal((await no('x'))[0], 400)
  assert.equal((await no([null]))[0], 400)
  assert.equal((await t.state()).screen, 'home')
})

test('an interrupted build still has its files', async () => {
  const t = await app()
  await t.post('build', { request: 'LOOK PAUSE-claude', files: [png] })
  await t.until((x) => x.steps?.claude === 'Building' && fs.existsSync(path.join(t.home, 'paused')))
  t.child.kill('SIGKILL'); await t.start()
  const s = await t.until((x) => x.paused)
  assert.deepEqual(s.paused.files, ['like this.png'])
  await t.post('resume', { run: s.paused.id })
  await t.until((x) => !x.live)
  assert.match(fs.readFileSync(path.join(t.home, 'looked'), 'utf8'), /claude built with like this\.png/)
})

const empty = async () => { const t = await app(); fs.rmSync(path.join(t.project, 'readme.txt')); return t }

test('a vague first request in an empty folder gets one question, and the answer goes to the agents', async () => {
  const t = await empty()
  await t.post('build', { request: 'VAGUE TELL make me a website' })
  let s = await t.until((x) => !x.live)
  assert.deepEqual([s.paused.question, s.paused.request, s.turns.length], [{ question: 'What’s the website for?', example: 'my bakery' }, 'VAGUE TELL make me a website', 0])
  assert.deepEqual([s.chats.length, s.chats[0].question], [1, true])
  t.child.kill('SIGKILL'); await t.start() // it still waits after a restart
  const run = (await t.until((x) => x.paused)).paused.id
  assert.equal((await t.post('answer', { run: 'x', text: 'hi' })).status, 409)
  assert.equal((await t.post('answer', { run, text: ' my bakery ', files: [png] })).status, 200)
  s = await t.until((x) => !x.live)
  const asked = { question: 'What’s the website for?', answer: 'my bakery' }
  assert.deepEqual([s.paused, s.turns.length, s.turns[0].request, s.turns[0].asked, s.turns[0].files], [null, 1, 'VAGUE TELL make me a website', asked, ['like this.png']])
  await t.post('use', { name: 'claude' })
  assert.match(t.read('told.txt'), /make me a website\n\nWhen asked “What’s the website for\?”, they answered: my bakery\n/)
  assert.equal(fs.readFileSync(path.join(t.home, 'asked'), 'utf8'), 'claude\n') // asked once, by one agent
  assert.equal((await t.post('answer', { run, text: 'again' })).status, 409)
})

test('a waiting message holds on while Standout asks something, and goes out after your answer', async () => {
  const t = await empty()
  await t.post('build', { request: 'VAGUE' })
  await t.post('wait', { request: 'make it green' })
  let s = await t.until((x) => !x.live)
  assert.deepEqual([!!s.paused.question, s.next.request], [true, 'make it green'])
  await t.post('answer', { run: s.paused.id, text: 'my bakery' })
  s = await t.until((x) => !x.live && x.turns.length === 2)
  assert.deepEqual([s.next, s.turns[1].request, s.turns[0].continued], [null, 'make it green', 'claude'])
})

test('you can skip the question, or cancel after answering it', async () => {
  const t = await empty()
  await t.post('build', { request: 'VAGUE SLOW-claude SLOW-codex site' })
  let run = (await t.until((x) => x.paused)).paused.id
  await t.post('answer', { run, text: 'cakes' })
  assert.equal((await t.state()).live.asked.answer, 'cakes')
  await t.post('cancel')
  assert.deepEqual([(await t.state()).screen, (await t.state()).chats.length], ['home', 0]) // the old question doesn't come back
  await t.post('build', { request: 'VAGUE site' })
  run = (await t.until((x) => x.paused)).paused.id
  await t.post('answer', { run, text: '' })
  const s = await t.until((x) => !x.live)
  assert.deepEqual([s.turns.length, s.turns[0].asked, s.outcome.kind], [1, null, 'best'])
})

test('nobody is asked anything when there is enough to go on', async () => {
  const t = await app()
  await t.build('VAGUE in a folder with files')
  const t2 = await empty()
  await t2.post('build', { request: 'VAGUE', files: [png] })
  await t2.until((x) => !x.live)
  await t2.build('VAGUE but not the first message')
  await t2.post('fresh')
  await t2.build(`VAGUE ${'with many words '.repeat(6)}`)
  for (const x of [t, t2]) assert.equal(fs.existsSync(path.join(x.home, 'asked')), false)
  const t3 = await empty()
  assert.equal((await t3.build('a snake game')).outcome.kind, 'best') // checked, and clear enough
  const t4 = await empty()
  assert.equal((await t4.build('VAGUE ASKSTUCK')).outcome.kind, 'best') // no answer from the agent never holds you up
})

// With a pretend third agent, which only these tests know.
const three = async () => {
  const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'both-extra-')), 'extra-agent.mjs')
  fs.symlinkSync(fake, link)
  const t = await app({ EXTRA_BIN: link })
  assert.deepEqual((await t.state()).who, ['claude', 'codex']) // a new agent doesn't join by itself
  await t.post('who', { who: ['extra', 'codex', 'claude'] })
  assert.deepEqual((await t.state()).who, ['claude', 'codex', 'extra'])
  return t
}

test('three agents: most votes win, and every judge starts with another version', async () => {
  const t = await three()
  const s = await t.build('OUTVOTED COUNT')
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.outcome.judges, s.outcome.reasons], ['best', 'extra', 3, ['codex judge says so']])
  assert.deepEqual([s.outcome.differences.claude, s.outcome.differences.codex], ['It is like claude.', 'It is like codex.'])
  const seen = fs.readFileSync(path.join(t.home, 'judged'), 'utf8').trim().split('\n').map((l) => l.split(': ')[1].split(','))
  assert.deepEqual([seen.length, new Set(seen.map((x) => x[0])).size, new Set(seen.map((x) => x.at(-1))).size], [3, 3, 3])
  await t.post('use', { name: 'codex' }) // any of them can still be used
  assert.equal(t.read('made.txt'), '<b>by codex</b>\n')
  await t.build('SECOND')
  assert.match(JSON.stringify((await t.state()).turns.at(-1).versions), /codex/)
})

test('three agents: when each judge prefers another, it is a close call and a change asks which', async () => {
  const t = await three()
  const s = await t.build('SPLIT')
  assert.deepEqual([s.outcome.kind, Object.keys(s.outcome.for).sort(), s.choose.names.length], ['near', ['claude', 'codex', 'extra'], 3])
  assert.equal((await t.post('build', { request: 'SECOND' })).status, 400)
  await t.post('build', { request: 'SECOND', change: { run: s.choose.run, name: 'extra' } })
  const next = await t.until((x) => !x.live)
  assert.deepEqual([Object.keys(next.versions), next.who], [['claude', 'codex', 'extra'], ['claude', 'codex', 'extra']])
})

test('three agents: one that fails something is out, and the rest are judged', async () => {
  const t = await three()
  const s = await t.build('PAGE TRY COUNT FAILS-claude')
  assert.deepEqual([s.outcome.kind, s.outcome.winner === 'claude', s.outcome.judges], ['best', false, 3])
  for (const l of fs.readFileSync(path.join(t.home, 'judged'), 'utf8').trim().split('\n')) assert.doesNotMatch(l.split(': ')[1], /claude/)
  assert.deepEqual((await t.post('fresh')).state.who, ['claude', 'codex', 'extra']) // the group is remembered
  const two = await t.build('PAGE TRY FAILS-claude FAILS-codex')
  assert.deepEqual([two.outcome.winner, two.outcome.judges, two.outcome.lost[0].in], ['extra', 0, ['claude', 'codex']])
  assert.match(two.outcome.advice, /^\{extra\}’s version is by extra/) // nothing to vote on, but still something to explain
})

test('three agents: one or two that don’t finish don’t stop the rest, and one can join later', async () => {
  const t = await three()
  let s = await t.build('BREAK-codex')
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.outcome.judges, s.versions.codex.unavailable], ['best', 'claude', 2, true])
  await t.post('who', { who: 'codex' })
  assert.deepEqual((await t.post('fresh')).state.who, ['claude', 'codex', 'extra']) // one agent is only for now
  await t.post('who', { who: ['claude', 'extra'] })
  s = await t.build('ONCE-extra')
  assert.deepEqual([s.outcome.kind, Object.keys(s.versions)], ['only', ['claude', 'extra']])
  fs.writeFileSync(path.join(t.home, 'again'), '')
  assert.equal((await t.post('also', { name: 'claude' })).status, 409) // it already has a version
  assert.equal((await t.post('also', { name: 'extra' })).status, 200)
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.added, s.outcome.kind, s.outcome.judges], ['extra', 'best', 2])
})

test('only known agents can be chosen, and never none', async () => {
  const t = await three()
  for (const who of [[], ['nobody'], ['claude', 'nobody'], null, 7]) assert.equal((await t.post('who', { who })).status, 400)
  assert.deepEqual((await t.state()).who, ['claude', 'codex', 'extra'])
})

// ---------- Results that are files ----------

const onMac = { skip: process.platform !== 'darwin' || !findBrowser() }
test('a Word file: judges read it, the card shows it, and Open it opens a spare copy in the same format', onMac, async () => {
  const t = await app(), opened = path.join(t.root, 'opened')
  fs.writeFileSync(path.join(t.root, 'open'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${opened}'\n`, { mode: 0o700 })
  const s = await t.build('DOCUMENT'), v = s.versions.claude
  assert.deepEqual([s.outcome.kind, s.outcome.winner, v.file, v.page], ['best', 'claude', { name: 'menu.docx', more: 0 }, false]) // the stand-in only finds Claude's by the words inside
  assert.match(s.outcome.advice, /by claude/)
  const picture = await fetch(t.url + v.shot)
  assert.deepEqual([picture.status, picture.headers.get('content-type')], [200, 'image/png'])
  const [file] = await t.code('claude')
  assert.deepEqual([file.path, file.pictures], ['menu.docx', 1])
  assert.equal((await fetch(`${t.url}/api/made/${s.turns.at(-1).id}/claude?file=menu.docx&n=0`)).status, 200)
  assert.equal((await fetch(`${t.url}/api/made/${s.turns.at(-1).id}/claude?file=../turn.json&n=0`)).status, 404)
  assert.equal((await t.post('openfile', { name: 'claude' })).status, 200)
  const spare = fs.readFileSync(opened, 'utf8').trim()
  assert.ok(spare.endsWith('/menu.docx') && !spare.startsWith(t.root))
  await t.post('use', { name: 'claude' })
  await t.post('openfile', { name: 'claude' }) // now it's yours, so it's the real one
  assert.equal(fs.readFileSync(opened, 'utf8').trim(), path.join(t.project, 'menu.docx'))
  assert.equal((await t.post('openfile', { name: 'codex' })).status, 200)
})

test('several files open as a folder', onMac, async () => {
  const t = await app(), opened = path.join(t.root, 'opened')
  fs.writeFileSync(path.join(t.root, 'open'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${opened}'\n`, { mode: 0o700 })
  const s = await t.build('DOCUMENT LABELS menu')
  assert.deepEqual(s.versions.codex.file, { name: 'menu.docx', more: 1 })
  await t.post('openfile', { name: 'codex' })
  assert.deepEqual(fs.readdirSync(fs.readFileSync(opened, 'utf8').trim()).sort(), ['label.docx', 'menu.docx'])
})

test('a file nobody can look inside: its maker makes a readable copy, or else no best is named', async () => {
  const t = await app()
  let s = await t.build('SEALED COUNT')
  assert.deepEqual([s.outcome, s.choose.suggested], [{ kind: 'unjudged', unread: ['poster.pages'] }, null])
  assert.equal(fs.existsSync(path.join(t.home, 'judged')), false) // nobody guessed
  fs.writeFileSync(path.join(t.home, 'copies'), '')
  await t.post('fresh')
  s = await t.build('SEALED COUNT')
  assert.deepEqual([s.outcome.kind, s.outcome.winner], ['best', 'claude'])
  assert.deepEqual((await t.code('claude')).map((f) => f.path), ['poster.pages']) // neither the copy nor anything else it left behind
})

test('a judge that didn’t get to see every version has no vote', async () => {
  const t = await app()
  let s = await t.build('SPLIT UNSEEN-codex')
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.outcome.judges], ['best', 'claude', 1])
  await t.post('fresh')
  s = await t.build('UNSEEN-codex UNSEEN-claude')
  assert.equal(s.outcome.kind, 'unjudged')
})

test('files survive an interruption, a second agent, and a follow-up', onMac, async () => {
  const t = await app(), opened = path.join(t.root, 'opened')
  fs.writeFileSync(path.join(t.root, 'open'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${opened}'\n`, { mode: 0o700 })
  await t.post('build', { request: 'DOCUMENT SLOW-codex PAUSE-codex' }) // Claude's is there early
  const { live } = await t.until((x) => x.steps?.claude === 'Finished')
  assert.deepEqual([live.versions.claude.file.name, (await fetch(t.url + live.versions.claude.shot)).status, (await t.post('openfile', { run: live.id, name: 'claude' })).status], ['menu.docx', 200, 200])
  assert.equal((await t.post('openfile', { run: live.id, name: 'codex' })).status, 404)
  await t.post('cancel')
  await t.post('fresh'); await t.post('who', { who: 'claude' })
  let s = await t.build('DOCUMENT')
  assert.deepEqual([s.outcome.kind, s.versions.claude.file.name], ['single', 'menu.docx'])
  await t.post('also', { name: 'codex' })
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.versions.claude.file.name, (await fetch(t.url + s.versions.claude.shot)).status], ['best', 'claude', 'menu.docx', 200])
  await t.post('fresh'); await t.post('who', { who: ['claude', 'codex'] })
  await t.post('build', { request: 'DOCUMENT PAUSE-judges' })
  await t.until((x) => x.live?.judging && fs.existsSync(path.join(t.home, 'paused-claude')) && fs.existsSync(path.join(t.home, 'paused-codex')))
  t.child.kill('SIGKILL'); await t.start()
  const { paused } = await t.until((x) => x.paused)
  await t.post('resume', { run: paused.id })
  s = await t.until((x) => !x.live)
  assert.deepEqual([s.outcome.kind, s.outcome.winner, (await fetch(t.url + s.versions.codex.shot)).status], ['best', 'claude', 200])
  s = await t.build('DOCUMENT LABELS') // on top of the one that stood out
  assert.deepEqual([s.outcome.kind, s.versions.claude.file], ['best', { name: 'label.docx', more: 1 }]) // the stand-in writes both again
})

test('opening a file says what went wrong when it can’t', onMac, async () => {
  const t = await app()
  await t.build('DOCUMENT')
  fs.writeFileSync(path.join(t.root, 'open'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  assert.match((await t.post('openfile', { name: 'claude' })).error, /menu\.docx didn’t open/)
  await t.post('use', { name: 'claude' })
  fs.rmSync(path.join(t.project, 'menu.docx'))
  assert.match((await t.post('openfile', { name: 'claude' })).error, /menu\.docx has moved or was deleted/)
  await t.post('fresh'); await t.build('do it')
  assert.match((await t.post('openfile', { name: 'claude' })).error, /no file to open/)
  assert.equal((await t.post('openfile', { name: '__proto__' })).status, 404)
})

test('one runs out while the others build: you still get a result, and it sits out until it’s back', async () => {
  const extra = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'extra-')), 'extra-agent.mjs')
  fs.symlinkSync(fake, extra)
  const t = await app({ EXTRA_BIN: extra })
  await t.post('who', { who: ['claude', 'codex', 'extra'] })
  await t.post('build', { request: 'do it DRY-claude-2h SLOW-extra' })
  let s = await t.until((s) => s.live?.out?.claude && s.live.steps.codex === 'Finished')
  assert.ok(Math.abs(s.live.out.claude.back - Date.now() - 7_200_000) < 90_000)
  await t.post('stop', { name: 'extra' })
  s = await t.until((s) => !s.live)
  assert.deepEqual([s.outcome.kind, s.outcome.winner, s.versions.claude.out, s.versions.claude.back > Date.now()], ['only', 'codex', true, true])
  assert.deepEqual([s.usage.claude.out, s.usage.claude.back], [true, s.versions.claude.back])
  assert.deepEqual(s.who, ['claude', 'codex', 'extra']) // still ticked
  s = await t.build('again COUNT')
  assert.deepEqual([Object.keys(s.versions), s.who], [['codex', 'extra'], ['claude', 'codex', 'extra']])
})

test('the only agent runs out: it waits if you say so, and goes on from what it had done', async () => {
  const t = await app()
  await t.post('who', { who: ['claude'] })
  let s = await t.build('do it DRY-claude-6s')
  assert.deepEqual([s.outcome.kind, s.outcome.out, s.versions.claude.isBack], ['failed', ['claude'], false])
  s = (await t.post('holdon')).state
  assert.equal(s.waiting.name, 'claude')
  assert.equal(s.chats[0].waiting.name, 'claude')
  assert.equal((await t.post('dontwait')).state.waiting, null)
  await t.post('holdon')
  t.child.kill(); await t.start() // it still waits after a restart
  assert.equal((await t.state()).waiting.name, 'claude')
  await t.until((s) => s.live)
  s = await t.until((s) => !s.live)
  assert.deepEqual([s.turns.length, s.outcome.kind, s.outcome.winner, s.waiting], [1, 'single', 'claude', null])
  assert.deepEqual((await t.code('claude')).map((f) => f.path), ['half.txt', 'made.txt', 'readme.txt'])
  assert.match(fs.readFileSync(path.join(t.home, 'went-on'), 'utf8'), /so far is in this folder: half\.txt\./)
})

test('all of them run out: the first one back goes on alone', async () => {
  const t = await app()
  let s = await t.build('do it DRY-claude-3h DRY-codex-1s')
  assert.deepEqual([s.outcome.out, s.chats[0].out], [['codex', 'claude'], ['codex', 'claude']])
  s = await t.until((s) => s.versions.codex.isBack)
  assert.equal((await t.post('goon')).status, 200)
  s = await t.until((s) => !s.live)
  assert.deepEqual([s.turns.length, s.outcome.kind, s.outcome.winner, s.who], [1, 'single', 'codex', ['claude', 'codex']])
  assert.equal((await t.post('also', { name: 'claude' })).status, 200)
  await t.until((s) => !s.live)
})

test('stopping it while it goes on, or sending something else instead, loses nothing', async () => {
  const t = await app()
  await t.post('who', { who: ['claude'] })
  await t.build('do it DRY-claude SLOW-claude')
  assert.equal((await t.post('goon')).status, 200)
  await t.until((s) => s.live?.steps.claude === 'Building')
  let s = (await t.post('cancel')).state
  assert.deepEqual([s.turns.length, s.outcome.out], [1, ['claude']])
  s = await t.build('do it DRY-claude-9s')
  await t.post('holdon')
  s = await t.build('something else')
  assert.deepEqual([s.turns.at(-2).waiting, s.outcome.kind], [null, 'single'])
  assert.equal((await t.post('goon', { run: s.turns.at(-2).id })).status, 409)
})

test('what each agent has left comes from its own program', async () => {
  const t = await app(), resets = Math.ceil(Date.now() / 60_000) * 60 + 3600
  fs.writeFileSync(path.join(t.home, 'usage-codex'), JSON.stringify({ used: 38, resets }))
  assert.deepEqual((await t.post('usage')).state.usage, { codex: { left: 62, out: false, back: null } }) // Claude doesn't say, so nothing is shown
  const u = await app()
  fs.writeFileSync(path.join(u.home, 'usage-codex'), JSON.stringify({ used: 100, resets }))
  fs.writeFileSync(path.join(u.home, 'usage-claude'), JSON.stringify({ used: 20, resets: 'Jan 1, 2030 at 11am' }))
  assert.deepEqual((await u.post('usage')).state.usage, { claude: { left: 80, out: false, back: null }, codex: { left: 0, out: true, back: resets * 1000 } })
  assert.deepEqual(Object.keys((await u.build('do it')).versions), ['claude'])
})

test('one goes quiet: you’re told, and nothing stops by itself', async () => {
  const t = await app({ QUIET_AFTER: '1500' })
  await t.post('build', { request: 'do it SLOW-codex' })
  let s = await t.until((s) => s.live?.quiet.codex)
  assert.deepEqual([s.live.quiet, s.live.steps.codex], [{ codex: 1 }, 'Building'])
  assert.deepEqual((await t.post('calm', { name: 'codex' })).state.live.quiet, {})
  s = await t.until((s) => s.live.quiet.codex)
  await t.post('stop', { name: 'codex' })
  assert.equal((await t.until((s) => !s.live)).outcome.kind, 'only')
})

test('each tab keeps its own conversation, also after a restart', async () => {
  const t = await app(), as = (tab, at) => ({ 'x-standout-tab': tab, ...(at && { 'x-standout-at': at }) })
  const see = async (tab, at) => (await fetch(`${t.url}/api/state`, { headers: as(tab, at) })).json()
  await t.build('one'); const one = (await t.state()).chat
  await t.post('fresh'); await t.build('two'); const two = (await t.state()).chat
  assert.equal((await see('a')).chat, two) // without an address: wherever you were
  await t.post('reopen', { id: one }, as('a'))
  assert.equal((await see('b', two)).chat, two)
  assert.equal((await see('a')).chat, one)
  assert.equal((await t.post('build', { request: 'SECOND', change: { run: one, name: 'claude' } }, as('a'))).status, 200) // b was the last one you opened
  await t.until((s) => !s.building)
  assert.deepEqual([(await see('a')).turns.length, (await see('b')).turns.length], [2, 1])
  t.child.kill(); await t.start()
  assert.deepEqual([(await see('a', one)).chat, (await see('b', two)).chat, (await see('c', 'new')).chat, (await see('d', '2020-gone')).chat], [one, two, null, null])
  await t.post('delete', { id: two }, as('a'))
  assert.deepEqual([(await see('a')).chat, (await see('b')).screen], [one, 'home'])
  assert.equal((await fetch(`${t.url}/chat/${one}`)).status, 200)
})

test('See what changed lists everything that went in, not only the last message', async () => {
  const t = await app()
  await t.build('do it')
  await t.build('SECOND')
  const s = (await t.post('use', { name: 'claude' })).state
  assert.equal(s.used, 'claude')
  const files = async () => (await t.code('claude')).map((f) => f.path).sort(), all = await files()
  assert.deepEqual(all, execFileSync('git', ['status', '--porcelain', '-uall'], { cwd: t.project, encoding: 'utf8' }).trim().split('\n').map((l) => l.slice(3)).sort())
  await t.post('undo')
  assert.ok((await files()).length < all.length)
})

test('typed text survives a reload, and quick clicks all count', { skip: !findBrowser() && 'no browser here' }, async () => {
  const t = await app(), browser = await openBrowser({ internet: true })
  const on = async (code) => (await browser.send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true })).result.value
  const until = async (code) => { for (let i = 0; i < 100; i++) { const x = await on(`return ${code}`); if (x) return x; await new Promise((r) => setTimeout(r, 100)) } throw new Error(code) }
  const chat = (n) => `document.querySelectorAll('.chat')[${n}]`
  try {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1240, height: 760, mobile: false, deviceScaleFactor: 1 })
    await t.post('internet', { allow: false })
    await t.build('one'); const one = (await t.state()).chat
    await t.post('fresh'); await t.build('two')
    await browser.go(t.url)
    await until(chat(1))
    await on(`const box = document.getElementById('ask'); box.value = 'half typed'; box.dispatchEvent(new Event('input')); location.reload()`)
    await until(`document.getElementById('ask')?.value === 'half typed'`)
    await on(`document.getElementById('pick-agents').click()`)
    await until(`document.getElementById('level-fast')`)
    await on(`document.getElementById('who-codex').click(); document.getElementById('level-fast').click()`)
    await until(`document.getElementById('level-fast')?.getAttribute('aria-pressed') === 'true' && document.getElementById('who-codex').getAttribute('aria-checked') === 'false'`)
    await on(`${chat(1)}.click()`)
    await until(`location.pathname === '/chat/${one}' && document.getElementById('ask').value === ''`)
    await on(`history.back()`)
    await until(`location.pathname !== '/chat/${one}' && document.getElementById('ask').value === 'half typed'`)
  } finally { await browser.close() }
})
