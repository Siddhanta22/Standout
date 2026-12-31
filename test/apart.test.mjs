// Checks run code the agents just wrote, so it may never reach your databases or anything else you have running.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { openCopy } from '../open.mjs'
import { SYSTEM, lockedLater, sandboxed, workFolder } from '../system.mjs'
import { keptFrom, readTests } from '../testing.mjs'

const folder = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'standout-apart-')))
const listen = (host, port = 0) => new Promise((ok) => { const s = net.createServer((c) => c.end()).listen(port, host, () => ok(s)) })
const onMac = { skip: SYSTEM !== 'mac' }

test('checks can’t reach what already runs on this computer, but can use what they start', onMac, async () => {
  const dir = folder(), yours = [await listen('127.0.0.1'), await listen('::1'), await listen('0.0.0.0')]
  const reach = (host, port) => `await new Promise((ok) => net.connect(${port}, '${host}').on('connect', () => ok('reached')).on('error', (e) => ok(e.code)))`
  const script = `import net from 'node:net'
    const own = net.createServer((c) => c.end()); await new Promise((ok) => own.listen(0, '127.0.0.1', ok))
    console.log([${yours.map((s) => reach(s.address().address === '0.0.0.0' ? '127.0.0.1' : s.address().address, s.address().port)).join(', ')}, ${reach('127.0.0.1', 'own.address().port')}].join(' ')); process.exit()`
  fs.writeFileSync(path.join(dir, 'try.mjs'), script)
  const run = (options) => new Promise((ok) => { let out = ''; const c = spawn(...sandboxed(dir, [], ['node', 'try.mjs'], { localhost: true, ...options }), { cwd: dir }); c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d)); c.on('close', () => ok(out.trim())) })
  try {
    assert.equal(await run({}), 'reached reached reached reached')
    for (const internet of [true, false]) assert.equal(await run({ apart: true, internet }), 'EPERM EPERM EPERM reached')
  } finally { yours.forEach((s) => s.close()); fs.rmSync(dir, { recursive: true }) }
})

test('without internet nothing gets out, not even straight to an address', onMac, async () => {
  const dir = folder()
  fs.writeFileSync(path.join(dir, 'try.mjs'), `import net from 'node:net'; import http from 'node:http'
    const own = http.createServer((q, r) => r.end('hi')); await new Promise((ok) => own.listen(0, ok))
    const out = await new Promise((ok) => net.connect(443, '1.1.1.1').on('connect', () => ok('reached')).on('error', (e) => ok(e.code)))
    console.log(out, await (await fetch('http://localhost:' + own.address().port)).text()); process.exit()`)
  try {
    for (const apart of [true, false]) assert.equal(await new Promise((ok) => { let out = ''; const c = spawn(...sandboxed(dir, [], [process.execPath, 'try.mjs'], { localhost: true, apart }), { cwd: dir }); for (const s of [c.stdout, c.stderr]) s.on('data', (d) => (out += d)); c.on('close', () => ok(out.trim())) }), 'EPERM hi')
  } finally { fs.rmSync(dir, { recursive: true }) }
})

test('work on one project can’t read a folder another build makes later', { skip: SYSTEM !== 'mac' || !fs.existsSync('/Users/Shared') }, async () => {
  const mine = workFolder(os.tmpdir()), copy = path.join(mine, 'copy')
  fs.mkdirSync(copy); fs.writeFileSync(path.join(copy, 'a.txt'), 'mine')
  const [cmd, args] = sandboxed(copy, [], ['/bin/sh', '-c', 'cat a.txt; read later; cat "$later" 2>&1'])
  const child = spawn(cmd, args, { cwd: copy }), other = workFolder(os.tmpdir()), theirs = path.join(other, 'b.txt')
  let out = ''; child.stdout.on('data', (d) => (out += d))
  fs.writeFileSync(theirs, 'theirs'); child.stdin.end(`${theirs}\n`)
  await new Promise((ok) => child.on('close', ok))
  const locks = (file) => lockedLater(copy).some((p) => path.matchesGlob(file, p.replaceAll('[!', '[^')))
  try {
    assert.match(out, /^mine/); assert.doesNotMatch(out, /theirs$/); assert.match(out, /not permitted/)
    assert.deepEqual([locks(path.join(copy, 'a.txt')), locks(theirs)], [false, true])
  } finally { for (const dir of [mine, other]) fs.rmSync(dir, { recursive: true }) }
})

test('needing a database is not a failure', () => {
  const said = [
    'psycopg.OperationalError: connection failed: connection to server at "127.0.0.1", port 5432 failed: Operation not permitted',
    'Error: connect EPERM 127.0.0.1:27017 - Local (0.0.0.0:0)', 'dial tcp [::1]:5432: connect: operation not permitted',
    "Can't connect to MySQL server on 'localhost' ([Errno 1] Operation not permitted)", 'Error: connect ECONNREFUSED 127.0.0.1:6379',
  ]
  for (const line of said) assert.equal(keptFrom(`some tests\n${line}\nmore`), 'a database', line)
  assert.equal(keptFrom('Error: connect EPERM 127.0.0.1:11434'), 'another program that runs on this computer')
  for (const line of ['AssertionError: 5432 != 5433', 'Error: EPERM: operation not permitted, open /x', 'Error: connect ECONNREFUSED 127.0.0.1:3000']) assert.equal(keptFrom(line), null, line)
  const r = readTests({ ok: false, code: 1, out: `${said[0]}\n3 passed, 2 failed`, err: '' })
  assert.deepEqual([r.test, r.testWhy], ['unchecked', 'they need a database']); assert.match(r.testOutput, /2 failed/)
  assert.equal(readTests({ ok: true, code: 0, out: said[0], err: '' }).test, 'passed')
})

test('a version that can’t start without its database says so', onMac, async () => {
  const dir = folder(), yours = await listen('127.0.0.1')
  try {
    fs.writeFileSync(path.join(dir, 'server.js'), `const net = require('net')
      net.connect(${yours.address().port}, '127.0.0.1').on('error', (e) => { console.error(e.message); process.exit(1) }).on('connect', () => require('http').createServer((q, r) => r.end('hi')).listen(process.env.PORT))`)
    await assert.rejects(openCopy(dir, { apart: true, limit: 15_000 }), (e) => e.needs === 'another program that runs on this computer')
    const open = await openCopy(dir, { limit: 15_000 }) // what you open yourself still can
    open.close()
  } finally { yours.close(); fs.rmSync(dir, { recursive: true }) }
})
