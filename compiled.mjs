// Web apps in Go and Rust: which part of a project is one, how it is built and started, and what its compiler says when it can't be.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { withoutPackages } from './testing.mjs'

const read = (file) => { try { return fs.statSync(file).size < 400_000 ? fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : '' } catch { return '' } }
// Not what the project itself runs: tests, examples, other people's code and what was built before.
const ASIDE = /^([._].*|vendor|testdata|tests?|examples?|benches|node_modules|target|docs?)$/
const MOST = 2000
function files(dir, kind, { stop = null } = {}) { // `stop` marks a folder that is a project of its own
  const all = []
  const walk = (at, deep) => {
    let here
    try { here = fs.readdirSync(path.join(dir, at), { withFileTypes: true }) } catch { return }
    if (at && stop && here.some((f) => f.name === stop)) return
    for (const f of here) if (all.length < MOST) { if (f.isFile() && kind.test(f.name)) all.push(path.join(at, f.name)); else if (f.isDirectory() && deep < 8 && !ASIDE.test(f.name)) walk(path.join(at, f.name), deep + 1) }
  }
  walk('', 0)
  return all
}
const withoutNotes = (text) => text.replace(/^\s*\/\/.*$/gm, '').replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1') // a route can have /* in it too

// Of several programs, the one that is the website: by its own code, or else by its name. Null if there's no telling.
const SITE = /^(web|www|site|server|serve|api|app|http|httpd)$|[-_](web|server|api|app)$/i
function theSite(programs) {
  const own = programs.filter((p) => p.serves), among = own.length ? own : programs
  return among.length === 1 ? among[0] : among.find((p) => SITE.test(p.name)) ?? null
}

// ---------- Go ----------

const GO_KITS = /"(github\.com\/(gin-gonic\/gin|labstack\/echo|gofiber\/fiber|kataras\/iris|beego\/beego|cloudwego\/hertz|go-fuego\/fuego|valyala\/fasthttp|gobuffalo\/buffalo)|goji\.io)\b/
const goServes = (code) => /\b(ListenAndServe(TLS)?|http\.Serve(TLS)?)\(/.test(code) || (/"net\/http"/.test(code) && /\.Serve\(/.test(code)) || (GO_KITS.test(code) && /\.(Run|RunTLS|Start|StartServer|Listen|Serve|Spin)\(/.test(code))
function inGo(dir) {
  if (!fs.existsSync(path.join(dir, 'go.mod'))) return null
  const code = files(dir, /(?<!_test)\.go$/, { stop: 'go.mod' }).map((f) => ({ f, text: read(path.join(dir, f)) })).filter(({ text }) => !/^\/\/go:build ignore\b/m.test(text)).map(({ f, text }) => ({ at: path.dirname(f), text: withoutNotes(text) }))
  if (!code.some((c) => goServes(c.text))) return null
  const at = [...new Set(code.filter((c) => /^\s*package main\b/.test(c.text) && /^func main\(\)/m.test(c.text)).map((c) => c.at))]
  const it = theSite(at.map((d) => ({ at: d, name: path.basename(d), serves: code.some((c) => c.at === d && goServes(c.text)) })))
  if (!it) return null
  const what = it.at === '.' ? '.' : `./${it.at}`
  return { language: 'Go', tool: 'go', what, build: (out) => ['go', 'build', '-o', out, what], run: (out) => [out] }
}

// ---------- Rust ----------

const RUST_KITS = /^\s*"?(axum|actix-web|rocket|warp|poem|salvo|tide|tiny_http|rouille|hyper|hyper-util|leptos|dioxus)"?\s*[.=]|dependencies\.(axum|actix-web|rocket|warp|poem|salvo|tide|hyper)\]/m
const SERVING = /\bserve(_connection)?\(|HttpServer::new|rocket::build|#\[(\w+::)?launch\]|Server::(http|bind|new)\(|start_server\(|\.listen\(/
const parts = (text) => text.split(/^(?=\s*\[)/m) // a Cargo.toml by its tables
const value = (part, key) => new RegExp(`^\\s*${key}\\s*=\\s*"([^"]+)"`, 'm').exec(part ?? '')?.[1]
function inRust(dir) {
  if (!fs.existsSync(path.join(dir, 'Cargo.toml'))) return null
  const lists = files(dir, /^Cargo\.toml$/).map((f) => ({ at: path.dirname(f), text: read(path.join(dir, f)) })), kit = lists.some((l) => RUST_KITS.test(l.text))
  const code = new Map(files(dir, /\.rs$/).map((f) => [f, withoutNotes(read(path.join(dir, f)))]))
  const serves = (text) => (kit && SERVING.test(text)) || (/TcpListener::bind/.test(text) && /HTTP\/1\.1/.test(text))
  if (![...code.values()].some(serves)) return null
  const programs = lists.flatMap(({ at, text }) => {
    const all = parts(text), pack = all.find((p) => /^\s*\[package\]/.test(p)), name = value(pack, 'name')
    if (!name) return []
    const named = all.filter((p) => /^\s*\[\[bin\]\]/.test(p)).map((p) => ({ name: value(p, 'name'), file: path.join(at, value(p, 'path') ?? `src/bin/${value(p, 'name')}.rs`) }))
    const found = [...code.keys()].flatMap((f) => {
      const inside = path.relative(at, f), own = /^src\/bin\/([^/]+?)(?:\.rs|\/main\.rs)$/.exec(inside)?.[1]
      return inside === path.join('src', 'main.rs') ? [{ name, file: f }] : own ? [{ name: own, file: f }] : []
    })
    const bins = [...named, ...found.filter((b) => !named.some((n) => n.file === b.file || n.name === b.name))], first = value(pack, 'default-run')
    return (bins.some((b) => b.name === first) ? bins.filter((b) => b.name === first) : bins).map((b) => ({ name: b.name, serves: serves(code.get(b.file) ?? ''), what: [...(at === '.' ? [] : ['--manifest-path', path.join(at, 'Cargo.toml')]), ...(bins.length > 1 && !first ? ['--bin', b.name] : [])] }))
  })
  const it = theSite(programs)
  return it && { language: 'Rust', tool: 'cargo', what: it.what, build: () => ['cargo', 'build', ...it.what], run: () => ['cargo', 'run', '--quiet', ...it.what] }
}

// ---------- Either ----------

export const howItRuns = (dir) => inGo(dir) ?? inRust(dir)

// What kept it from being built: { crash } is for its maker to fix, { needs } is missing on this computer, and { packages } couldn't be downloaded.
const OLD = /requires go >= |requires rustc \d|is not supported by the following package|requires a (newer )?(nightly )?version of Cargo/i
const BLOCKED = /\b(403 )?Forbidden\b|CONNECT tunnel failed|response 403/i
export function whyNotBuilt({ language }, said, online) {
  if (/rustup could not choose|no default toolchain|no (such )?command.*\b(go|cargo)\b|execvp\(\) of/i.test(said)) return { needs: `${language}, which isn’t installed on this computer` }
  if (OLD.test(said)) return { needs: `a newer version of ${language} than the one on this computer` }
  if (withoutPackages(said, online) || BLOCKED.test(said)) return { packages: true }
  const lines = said.split('\n').map((l) => l.trim()), at = lines.findIndex((l) => /^error(\[\w+\])?:|\.go:\d+(:\d+)?: |^go: /.test(l) && !/^go: (downloading|finding)/.test(l))
  const where = /^--> (\S+)/.exec(lines[at + 1] ?? '')?.[1]
  return { crash: `${lines[at] ?? lines.findLast(Boolean) ?? ''}${where ? ` (${where})` : ''}`.slice(0, 240) }
}

// What it said when it stopped by itself, if it was one of these. Rust ends with a tip that says nothing.
export const lastCry = (said) => {
  const [, where, what] = /panicked at (\S+?):?\n(.+)/.exec(said) ?? []
  return (what ? `${what} (${where})` : /^panic: .+/m.exec(said)?.[0])?.slice(0, 240)
}

// The ports that a program and what it started listen on. Many of these pick one themselves and never say so. Null if that can't be seen.
export const listensOn = (group) => new Promise((ok) => {
  execFile('/usr/sbin/lsof', ['-nP', '-a', '-g', String(group), '-iTCP', '-sTCP:LISTEN', '-Fn'], { timeout: 5000 }, (e, out) => ok(e?.code === 'ENOENT' ? null : [...new Set([...(out ?? '').matchAll(/^n.*:(\d+)$/gm)].map((m) => +m[1]))]))
})
