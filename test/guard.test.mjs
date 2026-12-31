// Finding the packages that came with a change, and the ones among them you shouldn't have.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { isHarmful, listed, newIn, newlyListed, packagesIn, problems, withRelated } from '../guard.mjs'

const folder = (files) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'standout-guard-')); for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), typeof text === 'string' ? text : JSON.stringify(text)) } return d }
const ids = (all) => all.map((p) => `${p.name}@${p.version}`).toSorted()

test('finds what each language installed, and only what is new', () => {
  const before = folder({ 'package.json': { dependencies: { old: '1' } }, 'node_modules/old/package.json': { name: 'old', version: '1.0.0' } })
  const js = folder({ 'package.json': { dependencies: { old: '1', '@a/b': '2' }, devDependencies: { c: '3' } }, 'node_modules/old/package.json': { name: 'old', version: '1.0.0' }, 'node_modules/@a/b/package.json': { name: '@a/b', version: '2.0.0' }, 'node_modules/@a/b/node_modules/deep/package.json': { name: 'deep', version: '4.0.0' }, 'node_modules/.pnpm/c@3/node_modules/c/package.json': { name: 'c', version: '3.0.0' } })
  assert.deepEqual([ids(newIn(js, before)), newlyListed(js, before).map((p) => p.name)], [['@a/b@2.0.0', 'c@3.0.0', 'deep@4.0.0'], ['@a/b', 'c']])
  assert.deepEqual(ids(packagesIn(folder({ 'web/package-lock.json': { packages: { '': { version: '9' }, 'node_modules/x': { version: '1.2.3' }, 'node_modules/x/node_modules/@y/z': { version: '2.0.0' } } } }))), ['@y/z@2.0.0', 'x@1.2.3'])
  const py = folder({ 'requirements.txt': 'Flask==3.0.0  # web\nrequests>=2\n-r other.txt\n', 'env/pyvenv.cfg': '', 'env/lib/python3.12/site-packages/typing_extensions-4.1.dist-info/METADATA': '', 'env/lib/python3.12/site-packages/pip-26.0.dist-info/METADATA': '', 'uv.lock': '[[package]]\nname = "idna"\nversion = "3.7"\nsource = { registry = "x" }\n\n[[package]]\nname = "mine"\nversion = "0.1"\nsource = { virtual = "." }\n' })
  assert.deepEqual([ids(packagesIn(py)), listed(py).map((p) => p.name)], [['flask@3.0.0', 'idna@3.7', 'typing-extensions@4.1'], ['flask', 'requests']])
  assert.deepEqual(listed(folder({ 'pyproject.toml': '[project]\nname = "x"\ndependencies = [\n  "Django>=5",\n  "httpx[http2]",\n]\n' })).map((p) => p.name), ['django', 'httpx'])
  const rb = folder({ Gemfile: "source 'https://rubygems.org'\ngem 'rack', '~> 3'\n", 'Gemfile.lock': 'GEM\n  remote: https://rubygems.org/\n  specs:\n    nokogiri (1.18.0-arm64-darwin)\n      racc (~> 1.4)\n    rack (3.2.9)\n\nPLATFORMS\n  ruby\n\nDEPENDENCIES\n  rack (~> 3)\n' })
  assert.deepEqual([ids(packagesIn(rb)), listed(rb).map((p) => p.name)], [['nokogiri@1.18.0', 'rack@3.2.9'], ['rack']])
  const net = folder({ 'App/App.csproj': '<Project><ItemGroup><PackageReference Include="Humanizer" Version="2.14.1" /></ItemGroup></Project>', 'App/obj/project.assets.json': { libraries: { 'Humanizer/2.14.1': { type: 'package' }, 'Shared/1.0.0': { type: 'project' } } } })
  assert.deepEqual([ids(packagesIn(net)), listed(net).map((p) => p.name)], [['Humanizer@2.14.1'], ['Humanizer']])
})

test('tells packages made to do harm from ordinary weaknesses', () => {
  for (const v of [{ id: 'MAL-2025-1' }, { id: 'GHSA-1', database_specific: { cwe_ids: ['CWE-506'] } }, { id: 'GHSA-2', summary: 'Embedded Malicious Code in ctx' }, { id: 'PYSEC-3', details: 'A number of releases of ultralytics contained malicious crypto miner software' }, { id: 'PYSEC-4', details: 'The project was taken over via user account compromise' }]) assert.ok(isHarmful(v), v.id)
  for (const v of [{ id: 'GHSA-5', summary: 'express vulnerable to XSS via response.redirect()' }, { id: 'GHSA-6', summary: 'Denial of service through malicious input', database_specific: { cwe_ids: ['CWE-1333'] } }, { id: 'PYSEC-7', details: 'A specially crafted, malicious package name could overwrite files' }]) assert.ok(!isHarmful(v), v.id)
})

test('names the harmful ones and the ones that came out today, with the version to use instead', async () => {
  const now = Date.now(), at = (hours) => new Date(now - hours * 3_600_000).toISOString(), asked = []
  const server = http.createServer(async (q, r) => {
    let body = ''; for await (const d of q) body += d
    asked.push(q.url)
    const say = (x) => r.writeHead(x ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(x))
    if (q.url === '/osv/v1/querybatch') return say({ results: JSON.parse(body).queries.map((x) => ({ evil: { vulns: [{ id: 'MAL-1' }] }, weak: { vulns: [{ id: 'GHSA-w' }] } })[x.package.name] ?? {}) })
    if (q.url === '/osv/v1/vulns/GHSA-w') return say({ id: 'GHSA-w', summary: 'Slow regular expression' })
    say({ '/npm/evil': { time: { created: at(900), '1.0.0': at(900) } }, '/npm/@a%2fb': { time: { '1.0.0': at(900), '1.1.0-beta': at(30), '1.1.0': at(3) } }, '/npm/baby': { time: { '0.0.1': at(5) } }, '/npm/weak': { time: { '1.0.0': at(900) } }, '/pypi/pypi/fresh/json': { releases: { '1.0': [{ upload_time_iso_8601: at(50) }], '2.0': [{ upload_time_iso_8601: at(1) }], '1.5': [] } } }[q.url])
  }).listen(0, '127.0.0.1')
  await new Promise((ok) => server.once('listening', ok))
  process.env.PACKAGE_INFO = `http://127.0.0.1:${server.address().port}`
  try {
    const p = (name, version, system = 'npm') => ({ system, name, version }), all = [p('evil', '1.0.0'), p('@a/b', '1.1.0'), p('baby', '0.0.1'), p('weak', '1.0.0'), p('deep', '1.0.0'), p('fresh', '2.0', 'PyPI')]
    const found = await problems(all, all.filter((x) => x.name !== 'deep'))
    assert.deepEqual(found.map((x) => [x.name, x.why, x.older]).toSorted(), [['@a/b', 'new', '1.0.0'], ['baby', 'brandnew', null], ['evil', 'harmful', undefined], ['fresh', 'new', '1.0']])
    assert.ok(!asked.includes('/npm/deep'))
    assert.deepEqual((await problems([p('baby', '0.0.1'), p('evil', '1.0.0')], [p('baby'), p('evil')], ['npm:baby@0.0.1', 'npm:evil@1.0.0'])).map((x) => x.name), ['evil']) // a yes never covers a harmful one
  } finally { delete process.env.PACKAGE_INFO; server.close() }
})

test('asks about every website of the same owner at once, and no others', () => {
  const diff = "+++ b/a.js\n+fetch('https://geo.weather.com/v1')\n+fetch(`https://API.weather.com/now?x=${x}`)\n+<a href=\"https://example.org\"><a href=\"https://www.weather.com/about\">\n-fetch('https://old.weather.com')\n+fetch('https://maps.shop.co.uk')\n+fetch('https://other.co.uk')"
  assert.deepEqual(withRelated(['geo.weather.com'], diff), ['geo.weather.com', 'api.weather.com'])
  assert.deepEqual(withRelated(['shop.co.uk'], diff), ['shop.co.uk', 'maps.shop.co.uk'])
})
