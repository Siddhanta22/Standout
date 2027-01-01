// Finding the packages that came with a change, and the ones among them you shouldn't have.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { isHarmful, listed, newIn, newlyListed, packagesIn, problems, withRelated, workOut } from '../guard.mjs'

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

const GO = { 'go.mod': 'module example.com/shop\n\ngo 1.27\n\nrequire (\n\tgithub.com/Masterminds/semver/v3 v3.3.0\n\texample.com/own v0.0.0\n\tgolang.org/x/net v0.25.0 // indirect\n)\n\nrequire gopkg.in/yaml.v3 v3.0.1\n\nreplace example.com/own => ./own\n\nexclude (\n\tgithub.com/not/used v1.0.0\n)\n',
  'main.go': 'package main\n', 'go.sum': 'github.com/Masterminds/semver/v3 v3.3.0 h1:a=\ngithub.com/Masterminds/semver/v3 v3.3.0/go.mod h1:b=\ngolang.org/x/net v0.25.0 h1:c=\ngolang.org/x/text v0.15.0/go.mod h1:d=\n' }
const RUST = { 'Cargo.toml': `[package]\nname = "shop"\n\n[dependencies] # what it needs\nserde = { version = "1", features = ["derive"] }\nown = { path = "own" }\nshared.workspace = true\njson = { package = "serde_json", version = "1" }\n# old = "1"\n\n[dependencies.tokio]\nversion = "1"\n\n[dependencies.near]\npath = "../near"\n\n[target.'cfg(unix)'.dev-dependencies]\nlibc = "0.2"\n\n[features]\nextra = []\n`, 'src/main.rs': 'fn main() {}',
  'Cargo.lock': 'version = 4\n\n[[package]]\nname = "serde"\nversion = "1.0.230"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "x"\n\n[[package]]\nname = "shop"\nversion = "0.1.0"\ndependencies = [\n "serde",\n]\n' }
test('finds what a Go and a Rust project use and ask for, without its own parts and kept copies', () => {
  const go = folder({ ...GO, 'vendor/github.com/a/b/go.mod': 'module github.com/a/b\nrequire github.com/c/d v1.0.0\n' }), rust = folder({ ...RUST, 'target/CACHEDIR.TAG': '', 'target/package/Cargo.toml': '[dependencies]\nmade = "1"\n', 'vendor/libc/Cargo.toml': '[dependencies]\ninner = "1"\n' })
  assert.deepEqual([ids(packagesIn(go)), listed(go).map((p) => p.name)], [['github.com/Masterminds/semver/v3@v3.3.0', 'golang.org/x/net@v0.25.0'], ['github.com/Masterminds/semver/v3', 'gopkg.in/yaml.v3']])
  const moved = folder({ 'go.mod': GO['go.mod'], 'go.sum': `${GO['go.sum']}github.com/Masterminds/semver/v3 v3.4.0 h1:n=\n` })
  assert.deepEqual(ids(packagesIn(moved)), ids(packagesIn(go))) // it went back to 3.3.0
  assert.deepEqual(listed(folder({ 'Cargo.toml': RUST['Cargo.toml'].replaceAll('\n', '\r\n') })), listed(rust))
  assert.deepEqual([ids(packagesIn(rust)), listed(rust).map((p) => p.name)], [['serde@1.0.230'], ['serde', 'serde_json', 'tokio', 'libc']])
})

test('works out what Go and Rust would install in a folder of its own, and only when something is missing', async () => {
  const copy = folder({ 'go.mod': GO['go.mod'], 'main.go': GO['main.go'], 'tools/go.mod': 'module x\n', 'core/Cargo.toml': RUST['Cargo.toml'], 'core/src/main.rs': 'secret', 'core/own/Cargo.toml': '[package]\nname = "own"\n', 'core/own/src/lib.rs': '', 'app.env': 'KEY' }), ran = []
  const found = await workOut(copy, async (dir, command) => {
    assert.ok(!dir.startsWith(copy))
    ran.push([command.join(' '), fs.readdirSync(dir).toSorted().join(' ')])
    if (command[0] === 'go') return fs.writeFileSync(path.join(dir, 'go.sum'), GO['go.sum'])
    assert.equal(fs.readFileSync(path.join(dir, 'src/main.rs'), 'utf8'), '') // Rust doesn't need to see your code
    fs.writeFileSync(path.join(dir, 'Cargo.lock'), RUST['Cargo.lock'])
  })
  assert.deepEqual(ran.toSorted(), [['cargo generate-lockfile', 'Cargo.toml own src'], ['go mod tidy -e', 'core go.mod main.go tools']])
  assert.deepEqual(ids(found), ['github.com/Masterminds/semver/v3@v3.3.0', 'golang.org/x/net@v0.25.0', 'serde@1.0.230'])
  assert.deepEqual(await workOut(copy, () => assert.fail('only npm was asked about'), 'npm'), [])
  const done = folder({ ...GO, 'go.sum': `${GO['go.sum']}gopkg.in/yaml.v3 v3.0.1 h1:z=\n` })
  assert.deepEqual(await workOut(done, () => assert.fail('nothing is missing')), [])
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
    const text = { '/go/github.com/!big/x/@v/list': 'v1.9.0\nv1.10.0\nv2.0.0-rc.1\nv1.11.0\n', '/crates/se/rd/serde': ['1.0.1', '1.0.2', '1.0.3'].map((vers, i) => JSON.stringify({ vers, yanked: i === 1, pubtime: at([90, 40, 2][i]) })).join('\n'), '/go/example.com/inc/@v/list': 'v28.0.1+incompatible\nv28.0.0+incompatible\n', '/crates/in/ne/inner': JSON.stringify({ vers: '1.0.0', yanked: false, pubtime: at(1) }), '/crates/3/a/abc': JSON.stringify({ vers: '0.1.0', yanked: false, pubtime: at(3) }) }[q.url]
    if (text) return r.end(text)
    const time = { '/go/github.com/!big/x/@v/v1.11.0.info': 2, '/go/github.com/!big/x/@v/v1.10.0.info': 60, '/go/github.com/!big/x/@v/v1.9.0.info': 900, '/go/example.com/old/@v/v1.0.0.info': 900, '/go/example.com/inc/@v/v28.0.1+incompatible.info': 1, '/go/example.com/inc/@v/v28.0.0+incompatible.info': 99, '/go/example.com/deep/@v/v0.0.0-20261231-ab.info': 1 }[q.url]
    if (time) return say({ Time: at(time) })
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
    const built = [p('github.com/Big/x', 'v1.11.0', 'Go'), p('example.com/old', 'v1.0.0', 'Go'), p('example.com/deep', 'v0.0.0-20261231-ab', 'Go'), p('serde', '1.0.3', 'crates.io'), p('abc', '0.1.0', 'crates.io'), p('inner', '1.0.0', 'crates.io'), p('example.com/inc', 'v28.0.1+incompatible', 'Go')]
    assert.deepEqual((await problems(built, built.slice(3, 5))).map((x) => [x.name, x.why, x.older]).toSorted(), [['abc', 'brandnew', null], ['example.com/deep', 'brandnew', null], ['example.com/inc', 'new', 'v28.0.0+incompatible'], ['github.com/Big/x', 'new', 'v1.10.0'], ['inner', 'brandnew', null], ['serde', 'new', '1.0.1']]) // also the ones nobody asked for by name
    assert.ok(!asked.includes('/go/example.com/old/@v/list'))
    assert.deepEqual((await problems([p('baby', '0.0.1'), p('evil', '1.0.0')], [p('baby'), p('evil')], ['npm:baby@0.0.1', 'npm:evil@1.0.0'])).map((x) => x.name), ['evil']) // a yes never covers a harmful one
  } finally { delete process.env.PACKAGE_INFO; server.close() }
})

test('asks about every website of the same owner at once, and no others', () => {
  const diff = "+++ b/a.js\n+fetch('https://geo.weather.com/v1')\n+fetch(`https://API.weather.com/now?x=${x}`)\n+<a href=\"https://example.org\"><a href=\"https://www.weather.com/about\">\n-fetch('https://old.weather.com')\n+fetch('https://maps.shop.co.uk')\n+fetch('https://other.co.uk')"
  assert.deepEqual(withRelated(['geo.weather.com'], diff), ['geo.weather.com', 'api.weather.com'])
  assert.deepEqual(withRelated(['shop.co.uk'], diff), ['shop.co.uk', 'maps.shop.co.uk'])
})
