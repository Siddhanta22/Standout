// The gate everything a build runs has to go through.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { openGate, packageSites } from '../gate.mjs'
import { SYSTEM, cleanEnv, sandboxed } from '../system.mjs'

const onMac = { skip: SYSTEM !== 'mac' }
const ask = (port, site) => new Promise((ok) => { const c = net.connect(port, '127.0.0.1', () => c.write(`CONNECT ${site} HTTP/1.1\r\nHost: ${site}\r\n\r\n`)); c.once('data', (d) => { ok(+String(d).split(' ')[1]); c.destroy() }) })

test('the gate only lets package sites and the ones you allowed through, and remembers the others', async () => {
  const gate = await openGate(['api.mine.example'])
  try {
    assert.deepEqual(await Promise.all(['evil.example:443', 'registry.npmjs.org:22', 'registry.npmjs.org.evil.example:443', 'localhost:5432', 'telemetry.tool.example:443'].map((s) => ask(gate.port, s))), [403, 403, 403, 403, 403])
    gate.during('app'); await ask(gate.port, 'api.weather.example:443')
    assert.deepEqual(gate.refusedDuring('app'), ['api.weather.example'])
    assert.deepEqual(gate.refusedDuring('install').toSorted(), ['evil.example', 'registry.npmjs.org', 'registry.npmjs.org.evil.example']) // not your own computer, and not what counts users
    assert.ok(gate.sites.includes('api.mine.example') && packageSites(['api.mine.example']).includes('api.mine.example'))
  } finally { gate.close() }
})

test('a program behind the gate has no other way out, and can still use what it starts itself', onMac, async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'standout-gate-'))), yours = await new Promise((ok) => { const s = net.createServer((c) => c.end()).listen(0, '127.0.0.1', () => ok(s)) }), gate = await openGate()
  fs.writeFileSync(path.join(dir, 'try.mjs'), `import net from 'node:net'; import http from 'node:http'; import dns from 'node:dns'
    const to = (port, host) => new Promise((ok) => net.connect(port, host).on('connect', () => ok('reached')).on('error', (e) => ok(e.code)))
    const own = http.createServer((q, r) => r.end('hi')); await new Promise((ok) => own.listen(0, ok))
    const file = process.env.TMPDIR + '/g' + process.pid; const local = net.createServer((c) => c.end()); await new Promise((ok) => local.listen(file, ok))
    console.log([await to(443, '1.1.1.1'), await to(${yours.address().port}, '127.0.0.1'), await to(${gate.port}, '127.0.0.1'), await fetch('http://localhost:' + own.address().port).then((r) => r.text()), await to(file),
      await new Promise((ok) => dns.lookup('example.com', (e) => ok(e ? 'no name' : 'name'))), await fetch('https://evil.example').then(() => 'reached', () => 'refused')].join(' ')); process.exit()`)
  const run = (options) => new Promise((ok) => { let out = ''; const [c, a] = sandboxed(dir, [], [process.execPath, 'try.mjs'], { internet: gate, ...options }), p = spawn(c, a, { cwd: dir, env: { ...cleanEnv(), ...gate.env() } }); for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (out += d)); p.on('close', () => ok(out.trim())) })
  try {
    assert.equal(await run({ localhost: true, apart: true }), 'EPERM EPERM reached hi reached no name refused')
    assert.deepEqual(gate.refusedDuring('install'), ['evil.example'])
  } finally { gate.close(); yours.close(); fs.rmSync(dir, { recursive: true }) }
})
