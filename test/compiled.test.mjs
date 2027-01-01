// Starting Go and Rust web apps. Pretend compilers stand in for the real ones, so nothing has to be installed.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { howItRuns } from '../compiled.mjs'
import { canStart, isPage, openCopy } from '../open.mjs'

function folder(files) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'compiled-'))
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text) }
  return dir
}
const MOD = 'module example.com/shop\n\ngo 1.27\n', MAIN = 'package main\n\nfunc main() {}\n'
const SERVES = 'package main\n\nimport "net/http"\n\nfunc main() { http.ListenAndServe(":8080", nil) }\n'
const runs = (files) => howItRuns(folder(files))

test('knows which Go projects are web apps, and what to build', () => {
  assert.equal(runs({ 'go.mod': MOD, 'main.go': SERVES })?.what, '.')
  assert.equal(runs({ 'go.mod': MOD, 'main.go': MAIN }), null) // a program for the terminal
  assert.equal(runs({ 'go.mod': MOD, 'main.go': MAIN, 'main_test.go': SERVES }), null)
  assert.equal(runs({ 'go.mod': MOD, 'main.go': MAIN, 'examples/web/main.go': SERVES, 'vendor/x/main.go': SERVES }), null)
  assert.equal(runs({ 'go.mod': MOD, 'shop.go': 'package shop\n\nfunc Run() { http.ListenAndServe(":1", nil) }\n' }), null) // nothing to run
  assert.equal(runs({ 'go.mod': MOD, 'cmd/import/main.go': MAIN, 'cmd/shop/main.go': SERVES })?.what, './cmd/shop')
  assert.equal(runs({ 'go.mod': MOD, 'cmd/import/main.go': MAIN, 'cmd/server/main.go': MAIN, 'internal/web/web.go': 'package web\n\nfunc Run() { s := &http.Server{}; s.ListenAndServe() }\n' })?.what, './cmd/server')
  assert.equal(runs({ 'go.mod': MOD, 'cmd/one/main.go': MAIN, 'cmd/two/main.go': MAIN, 'web/web.go': 'package web\n\nfunc Run() { http.ListenAndServe(":1", nil) }\n' }), null) // no telling which
  assert.equal(runs({ 'go.mod': MOD, 'main.go': 'package main\n\nfunc main() {\n\tadd("/files/*")\n\thttp.ListenAndServe(":1", nil)\n\tadd("*/*")\n}\n' })?.what, '.') // not a comment
  for (const line of ['gin.Default().Run()', 'e := echo.New(); e.Start(":1")', 'app := fiber.New(); app.Listen(":3000")']) {
    const from = { gin: 'github.com/gin-gonic/gin', echo: 'github.com/labstack/echo/v4', fiber: 'github.com/gofiber/fiber/v2' }[/gin|echo|fiber/.exec(line)[0]]
    assert.equal(runs({ 'go.mod': MOD, 'main.go': `package main\n\nimport "${from}"\n\nfunc main() { ${line} }\n` })?.what, '.', line)
  }
})

const cargo = (name, more = '') => `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2024"\n${more}`
const AXUM = '\n[dependencies]\naxum = "0.8"\n', EMPTY = 'fn main() {}\n', SERVE = 'async fn main() { axum::serve(listener, app).await.unwrap(); }\n'

test('knows which Rust projects are web apps, and what to run', () => {
  const what = (files) => runs(files)?.what ?? null
  assert.deepEqual(what({ 'Cargo.toml': cargo('shop', AXUM), 'src/main.rs': SERVE }), [])
  assert.deepEqual(what({ 'Cargo.toml': cargo('shop', AXUM).replaceAll('\n', '\r\n'), 'src/main.rs': SERVE }), [])
  assert.equal(what({ 'Cargo.toml': cargo('shop', '\n[dependencies]\nserde = "1"\n'), 'src/main.rs': EMPTY }), null) // a program for the terminal
  assert.equal(what({ 'Cargo.toml': cargo('shop', AXUM), 'src/lib.rs': SERVE }), null) // nothing to run
  assert.equal(what({ 'Cargo.toml': cargo('shop', AXUM), 'src/main.rs': EMPTY, 'examples/web.rs': SERVE, 'tests/web.rs': SERVE }), null)
  assert.deepEqual(what({ 'Cargo.toml': cargo('shop'), 'src/main.rs': 'fn main() { TcpListener::bind("127.0.0.1:80"); s.write_all(b"HTTP/1.1 200 OK") }' }), []) // without any package
  assert.deepEqual(what({ 'Cargo.toml': cargo('shop', AXUM), 'src/main.rs': SERVE, 'src/bin/import.rs': EMPTY }), ['--bin', 'shop'])
  assert.deepEqual(what({ 'Cargo.toml': cargo('shop', `default-run = "shop"\n${AXUM}`), 'src/main.rs': SERVE, 'src/bin/import.rs': EMPTY }), [])
  assert.deepEqual(what({ 'Cargo.toml': cargo('shop', `${AXUM}\n[[bin]]\nname = "front"\npath = "src/main.rs"\n\n[[bin]]\nname = "import"\npath = "src/import.rs"\n`), 'src/main.rs': SERVE, 'src/import.rs': EMPTY }), ['--bin', 'front'])
  const WS = '[workspace]\nmembers = ["crates/*"]\n'
  assert.deepEqual(what({ 'Cargo.toml': WS, 'crates/web/Cargo.toml': cargo('shop-web', AXUM), 'crates/web/src/main.rs': SERVE, 'crates/tool/Cargo.toml': cargo('tool'), 'crates/tool/src/main.rs': EMPTY }), ['--manifest-path', 'crates/web/Cargo.toml'])
  assert.deepEqual(what({ 'Cargo.toml': WS, 'crates/web/Cargo.toml': cargo('web', AXUM), 'crates/web/src/lib.rs': SERVE, 'crates/shop/Cargo.toml': cargo('shop'), 'crates/shop/src/main.rs': EMPTY }), ['--manifest-path', 'crates/shop/Cargo.toml'])
  for (const [name, code] of [['actix-web', 'HttpServer::new(|| App::new())'], ['rocket', '#[launch]\nfn rocket() -> _ { rocket::build() }'], ['warp', 'warp::serve(routes).run(at).await'], ['tiny_http', 'Server::http("0.0.0.0:80")']])
    assert.deepEqual(what({ 'Cargo.toml': cargo('shop', `\n[dependencies]\n${name} = "1"\n`), 'src/main.rs': code }), [], name)
  assert.deepEqual(what({ 'Cargo.toml': cargo('tool'), 'src/main.rs': EMPTY, 'server/Cargo.toml': cargo('server', AXUM), 'server/src/main.rs': SERVE }), ['--manifest-path', 'server/Cargo.toml']) // not part of the other
})

// A pretend Go and Cargo. What they build is app.js, and they say or fail what the project's `says` file holds.
const tools = folder({
  go: '#!/bin/sh\n[ -f says ] && { cat says >&2; exit 1; }\n[ "$GOPATH" ] && [ "$1 $2 $4" = "build -o ." ] || exit 9\nprintf \'#!/bin/sh\\nexec node app.js\\n\' > "$3"; chmod +x "$3"\n',
  cargo: '#!/bin/sh\n[ -f says ] && { cat says >&2; exit 1; }\n[ "$CARGO_HOME" ] || exit 9\n[ "$1" = build ] && { touch "$CARGO_TARGET_DIR.built"; exit; }\n[ -f "$CARGO_TARGET_DIR.built" ] && [ "$*" = "run --quiet" ] && exec node app.js\n',
})
for (const f of ['go', 'cargo']) fs.chmodSync(path.join(tools, f), 0o755)
const withTools = async (use, at = `${tools}:${process.env.PATH}`) => { const old = process.env.PATH; process.env.PATH = at; try { return await use() } finally { process.env.PATH = old } }
const GOES = { 'go.mod': MOD, 'main.go': SERVES }, RUSTS = { 'Cargo.toml': cargo('shop', AXUM), 'src/main.rs': SERVE }
const PAGE = (port) => `require('http').createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('hi ' + process.env.HOST) }).listen(${port}, '127.0.0.1')`
const opened = (files, options) => withTools(() => openCopy(folder(files), { limit: 15_000, ...options }))
const text = async (app) => { try { return await (await fetch(app.url)).text() } finally { app.close() } }

test('a Go or Rust web app opens, also on a port of its own that it doesn’t mention', async () => {
  for (const files of [GOES, RUSTS]) {
    assert.ok(canStart(folder(files)) && !isPage(folder({ ...files, 'index.html': 'hi' })))
    assert.equal(await text(await opened({ ...files, 'app.js': PAGE('process.env.PORT') })), 'hi 127.0.0.1')
    if (process.platform === 'darwin') assert.equal(await text(await opened({ ...files, 'app.js': PAGE(0) })), 'hi 127.0.0.1')
  }
  assert.ok(!canStart(folder({ 'go.mod': MOD, 'main.go': MAIN })))
})

test('one that can’t be built says why, in the compiler’s words', async () => {
  const GO = '# example.com/shop\n./main.go:5:15: undefined: nope\n', RUST = '   Compiling my-error v1.0.0\nwarning: unused\nerror[E0425]: cannot find value `nope` in this scope\n --> src/main.rs:3:5\nerror: could not compile `shop`\n'
  await assert.rejects(opened({ ...GOES, says: GO }), (e) => e.message === 'It couldn’t start. ./main.go:5:15: undefined: nope' && /nope/.test(e.crash) && !e.needs)
  await assert.rejects(opened({ ...RUSTS, says: RUST }), (e) => e.crash === 'error[E0425]: cannot find value `nope` in this scope (src/main.rs:3:5)')
})

test('what isn’t the version’s fault is never held against it', async () => {
  const none = (files) => withTools(() => openCopy(folder(files), {}), '/usr/bin:/bin')
  await assert.rejects(none(GOES), (e) => e.needs === 'Go, which isn’t installed on this computer' && e.crash === undefined)
  await assert.rejects(none(RUSTS), (e) => e.needs === 'Rust, which isn’t installed on this computer')
  const fine = (said, message) => assert.rejects(opened({ ...GOES, says: said }), (e) => e.crash === undefined && message.test(e.message) && !/couldn’t start/.test(e.message), said)
  await fine('go: github.com/x/y@v1.0.0: Get "https://proxy.golang.org/x": dial tcp: lookup proxy.golang.org: no such host', /packages that aren’t installed/)
  await fine('main.go:4:2: no required module provides package github.com/x/y; to add it:', /packages that aren’t installed/) // nothing may be installed here
  await fine('go: go.mod requires go >= 1.99 (running go 1.27.5; GOTOOLCHAIN=local)', /newer version of Go/)
  await assert.rejects(opened({ ...RUSTS, says: 'error: rustup could not choose a version of cargo to run' }), (e) => /Rust, which isn’t installed/.test(e.needs))
  const ends = (line) => opened({ ...GOES, 'app.js': line })
  await assert.rejects(ends('console.log("Usage: shop serve [flags]"); process.exit(2)'), (e) => e.crash === undefined && /command/.test(e.message))
  await assert.rejects(ends('console.error("panic: no such table"); process.exit(2)'), (e) => e.crash === 'panic: no such table')
  await assert.rejects(ends('console.log("dial tcp 127.0.0.1:5432: connect: operation not permitted")'), (e) => e.crash === undefined && /stopped right after/.test(e.message) && /5432/.test(e.said)) // so it can get a database
  const panics = "thread 'main' (123) panicked at src/main.rs:1:9:\nno settings file: No such file\nnote: run with `RUST_BACKTRACE=1` environment variable to display a backtrace\n"
  await assert.rejects(opened({ ...RUSTS, 'app.js': `console.error(${JSON.stringify(panics)}); process.exit(101)` }), (e) => e.crash === 'no settings file: No such file (src/main.rs:1:9)')
})
