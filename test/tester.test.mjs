import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { test } from 'node:test'
import { SIZES } from '../browser.mjs'
import { findBrowser } from '../system.mjs'
import { NEEDS_PACKAGES, readHow, readTests } from '../testing.mjs'
import { filesIn, overview, needsSetting, readPlan, tryAll, tryPrompt } from '../trying.mjs'

const PAGE = `<title>Shop</title><h1>Cakes</h1>
<form onsubmit="event.preventDefault(); if (!confirm('Order it?')) return; out.textContent = 'Ordered by ' + who.value + ' for ' + day.value + ', ' + size.value + (gift.checked ? ', as a gift' : '')">
<label>Name <input id="who" required></label><label>Day <input id="day" type="date"></label>
<label>Size <select id="size"><option>Small</option><option>Large</option></select></label>
<label><input id="gift" type="checkbox"> A gift</label><button>Order</button></form><p id="out"></p>
<div style="position:relative"><button onclick="out.textContent='covered was pressed'">Covered</button><div style="position:absolute;inset:0;background:red"></div></div>
<button onclick="nothing.here()">Broken</button>
<button onclick="window.open('/receipt')">Receipt</button>
<button onclick="const a = document.createElement('a'); a.href = window.URL.createObjectURL(new Blob(['x'])); a.download = 'orders.csv'; a.click()">Export</button>`

test('a tester can use a page the way a person does, and nothing else', { skip: !findBrowser() && 'no browser here' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tester-test-'))
  fs.writeFileSync(path.join(dir, 'password.txt'), 'letmein'); fs.writeFileSync(path.join(path.dirname(dir), 'outside-tester.txt'), 'secret')
  const site = http.createServer((q, s) => {
    if (q.url === '/admin' && q.headers.authorization !== `Basic ${btoa('owner:letmein')}`) return s.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }).end('No entry')
    s.setHeader('content-type', 'text/html').end(q.url === '/admin' ? '<h1>Orders</h1>' : q.url === '/receipt' ? '<h1>Your receipt</h1>' : PAGE)
  })
  await new Promise((r) => site.listen(0, '127.0.0.1', r))
  const out = path.join(dir, 'out.json'), picture = path.join(dir, 'used.png')
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '../tester.mjs'), JSON.stringify({ url: `http://127.0.0.1:${site.address().port}/`, dir, out, picture, count: 2, limit: 60_000 })])
  const waiting = new Map(); let id = 0
  readline.createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)(m.result) })
  const ask = (method, params) => new Promise((r) => { waiting.set(++id, r); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`) })
  const use = async (name, args = {}) => { const r = await ask('tools/call', { name, arguments: args }); return r.content[0].text ?? r.content[0].mimeType }
  try {
    assert.equal((await ask('initialize', { protocolVersion: '2025-06-18' })).protocolVersion, '2025-06-18')
    const seen = await use('look'), number = (what) => +new RegExp(`\\[(\\d+)\\] [^\\n]*“${what}`).exec(seen)[1]
    assert.match(seen, /Cakes[\s\S]*date field “Day”[\s\S]*choices: Small \| Large/)
    await use('type', { n: number('Name'), text: 'Test Person' })
    await use('type', { n: number('Day'), text: '2027-01-31' })
    await use('choose', { n: number('Size'), choice: 'Large' })
    await use('press', { n: number('A gift') })
    const done = await use('press', { n: number('Order') })
    assert.match(done, /confirm box said “Order it\?”/)
    assert.match(done, /Ordered by Test Person for 2027-01-31, Large, as a gift/)
    assert.match(await use('press', { n: number('Covered') }), /on top of that/)
    assert.match(await use('press', { n: number('Broken') }), /Page error: ReferenceError/)
    assert.match(await use('press', { n: number('Export') }), /orders\.csv/)
    assert.match(await use('press', { n: number('Receipt') }), /Your receipt/)
    assert.match(await use('go', { path: 'http://localhost:4100/' }), /Only pages of this app/)
    assert.match(await use('read_file', { path: '../outside-tester.txt' }), /isn’t part of the app/)
    assert.match(await use('go', { path: '/admin' }), /asks for a name and password/)
    assert.match(await use('sign_in', { name: 'owner', password: (await use('read_file', { path: 'password.txt' })).trim() }), /Orders/)
    assert.equal(await use('see'), 'image/jpeg')
    assert.match(await use('result', { number: 3, worked: 'yes', saw: '' }), /1 to 2/)
    await use('result', { number: 1, worked: 'yes', saw: 'Fine' }); await use('finish')
    assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { 1: { worked: 'yes', saw: 'Fine' } })
    assert.ok(fs.statSync(picture).size > 1000)
  } finally { child.stdin.end(); site.close(); site.closeAllConnections(); await new Promise((r) => child.once('exit', r)); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(path.join(path.dirname(dir), 'outside-tester.txt'), { force: true }) }
})

test('only a failure that happens twice is a failure', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tries-'))
  const go = (first, again) => tryAll(['a', 'b'], dir, async (n, out, second) => { fs.rmSync(out, { force: true }); const x = second ? again : first; if (x) fs.writeFileSync(out, JSON.stringify(x)) }).then((r) => r.map((t) => t.worked))
  const yes = { worked: 'yes', saw: '' }, no = { worked: 'no', saw: '' }
  assert.deepEqual(await go({ 1: yes, 2: no }, { 2: no }), ['yes', 'no'])
  assert.deepEqual(await go({ 1: yes, 2: no }, { 2: yes }), ['yes', 'yes'])
  assert.deepEqual(await go({ 1: yes, 2: no }, null), ['yes', 'unsure'])
  assert.deepEqual(await go({ 1: yes }, null), ['yes', 'unsure'])
  assert.deepEqual(await go(null, { 1: yes, 2: no }), ['yes', 'unsure']) // the first tester never answered
  fs.rmSync(dir, { recursive: true })
})

test('a plan is cleaned up, and nothing private is in the overview', () => {
  assert.deepEqual(readPlan(null), { visible: true, tries: [], setup: '', test: '' })
  assert.deepEqual(readPlan({ visible: false, tries: ['x'] }), { visible: false, tries: [], setup: '', test: '' })
  assert.deepEqual(readPlan({ visible: true, tries: [' a ', '', 5, 'b', 'c', 'd', 'e'] }).tries, ['a', 'b', 'c', 'd'])
  assert.deepEqual([true, false, 'yes', undefined].map((asks) => readPlan({ asks }).asks), [true, false, undefined, undefined])
  assert.deepEqual([' “Opening  hours.” ', '', 5, 'x'.repeat(51)].map((name) => readPlan({ name }).name), ['Opening hours', undefined, undefined, undefined])
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overview-'))
  assert.match(overview(dir), /the folder is empty/)
  fs.symlinkSync('/etc/hosts', path.join(dir, 'pyproject.toml')) // a version could link to a private file
  assert.doesNotMatch(overview(dir), /localhost/)
  fs.writeFileSync(path.join(dir, '.env'), 'KEY=1'); fs.writeFileSync(path.join(dir, 'README.md'), 'Run make test')
  assert.match(overview(dir), /Run make test/); assert.doesNotMatch(overview(dir), /\.env|KEY/)
  fs.rmSync(dir, { recursive: true })
})

test('a real test failure is never blamed on packages that weren’t installed', () => {
  const files = ['app/__init__.py', 'app/prices.py', 'tests/test_prices.py', 'src/store/cart.py']
  const read = (out, { code = 1, online = false } = {}) => { const r = readTests({ ok: false, code, out, err: '' }, false, online, files); assert.ok(code === 127 || r.testOutput); return r.testWhy ?? r.test }
  for (const out of ['1 failed, 3 passed', 'AssertionError: 12 != 10\n\nRan 4 tests in 0.002s\n\nFAILED (failures=1)', '--- FAIL: TestAdd (0.00s)\nFAIL\tex/lib\t0.2s\nFAIL',
    "ModuleNotFoundError: No module named 'app.helpers'", "No module named 'store.basket'", "Error: Cannot find module './cart.js'", 'cannot load such file -- ./cart', 'SyntaxError: invalid syntax']) {
    assert.equal(read(out), 'failed', out)
    assert.equal(read(out, { online: true }), 'failed', out)
  }
  for (const out of ["ModuleNotFoundError: No module named 'requests'", '/usr/bin/python3: No module named pytest', "Error: Cannot find module 'express'", "Cannot find package 'zod' imported from /x/a.mjs", 'cannot load such file -- rspec', 'Could not find rake-13.0 in locally installed gems',
    'main.go:3:8: no required module provides package github.com/x/y', 'error: no matching package named `serde` found', 'warning: Failed to open stream: vendor/autoload.php', "error NETSDK1004: Assets file 'project.assets.json' not found", 'error: package org.junit does not exist', 'Could not resolve dependencies for project']) {
    assert.equal(read(out), NEEDS_PACKAGES, out)
    assert.equal(read(out, { online: true }), 'the packages they need couldn’t be installed', out)
  }
  assert.equal(read('sh: .venv/bin/python: No such file or directory', { code: 127 }), NEEDS_PACKAGES)
  assert.equal(read('sh: go: command not found', { code: 127 }), 'Go isn’t installed')
})

test('tests that wait for packages say which ones', () => {
  const out = "ModuleNotFoundError: No module named 'requests'\nError: Cannot find package 'zod' imported from /x/a.mjs\nNo module named 'app.x'"
  assert.deepEqual(readTests({ ok: false, code: 1, out, err: '' }, false, false, ['app/__init__.py']).packages, ['requests', 'zod'])
})

test('what a test command says is read the same way in any language', () => {
  const read = (code, out, ready, more) => { const r = readTests({ ok: code === 0, code, out, err: '', timedOut: false, ...more }, ready); return r.testWhy ?? r.test }
  assert.equal(read(0, '4 passed in 0.1s'), 'passed')
  assert.equal(read(1, '1 failed, 3 passed'), 'failed')
  assert.equal(read(127, 'sh: go: command not found'), 'Go isn’t installed')
  assert.equal(read(127, 'sh: line 1: cargo: not found'), 'Rust isn’t installed')
  assert.equal(read(5, 'collected 0 items\n\nno tests ran in 0.00s'), 'no tests')
  assert.equal(read(0, 'Ran 0 tests in 0.000s\n\nOK'), 'no tests')
  assert.equal(read(1, '?   \tex/cmd\t[no test files]\n--- FAIL: TestAdd (0.00s)\nFAIL\tex/lib\t0.2s\nFAIL'), 'failed') // Go
  assert.equal(read(0, '?   \tex/cmd\t[no test files]\nok  \tex/lib\t0.2s'), 'passed')
  assert.equal(read(0, '?   \tex/cmd\t[no test files]'), 'no tests')
  assert.equal(read(0, 'Ran 10 tests in 0.000s\n\nOK'), 'passed')
  assert.equal(read(1, 'No module named requests', false), 'the packages they need couldn’t be installed')
  assert.equal(read(1, "error: no such module 'XCTest'"), 'Xcode isn’t installed')
  assert.equal(read(null, '', true, { timedOut: true }), 'they took too long')
  assert.equal(readTests({ ok: false, code: 1, out: 'dial tcp: lookup proxy.golang.org: no such host\nFAIL ex/lib [setup failed]', err: '' }, true, false).testWhy, NEEDS_PACKAGES)
  assert.equal(readTests({ ok: false, code: 1, out: "ModuleNotFoundError: No module named 'app.helpers'", err: '' }, true, false).test, 'failed') // not the network's ENOTFOUND
  assert.deepEqual(readHow({ setup: 'sudo apt install x', test: ' pytest ' }), { setup: '', test: 'pytest' })
})

test('the tester always sees how to sign in, however long the note is', () => {
  assert.match(tryPrompt('x', ['a'], [1], `${'word '.repeat(1100)}\n\nTo get started:\n- The password is letmein`), /The password is letmein/)
})

test('an app that only misses a setting isn’t broken', () => {
  for (const said of ['It couldn’t start. Set ADMIN_PASSWORD before starting the guestbook.', 'Error: Missing required environment variable: DATABASE_URL', 'Error: STRIPE_KEY is not defined']) assert.equal(needsSetting(said), true, said)
  for (const said of ['Error: Cannot find module ./views', 'code: ERR_MODULE_NOT_FOUND', 'ReferenceError: port is not defined', 'SQLITE_ERROR: no such table']) assert.equal(needsSetting(said), false, said)
})

test('a project’s tests are found past its Python packages, whatever that folder is called', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'standout-python-')), put = (f, text = '') => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text) }
  put('my_env/pyvenv.cfg'); put('my_env/bin/python'); for (let i = 0; i < 2100; i++) put(`my_env/lib/p${i}.py`)
  put('tests/test_add.py')
  assert.deepEqual(filesIn(dir), ['tests/test_add.py'])
  assert.match(overview(dir), /my_env\/bin\/python/)
  for (let i = 0; i < 2100; i++) put(`data/big/d${i}.txt`)
  assert.ok(filesIn(dir).includes('tests/test_add.py')) // nor behind any other huge folder
  fs.rmSync(dir, { recursive: true })
})

test('a picture is shown in the shape it was taken in, so its sides are never cut off', () => {
  const [, w, h] = /\.shot \{[^}]*aspect-ratio: (\d+) \/ (\d+)/.exec(fs.readFileSync(path.join(import.meta.dirname, '../app/style.css'), 'utf8'))
  assert.equal(w / h, SIZES.desktop.width / SIZES.desktop.height)
})
