// Which packages came with a change, and whether they are safe to use: not known to be harmful, and not out for less than a day.
// Only the names and versions of new packages leave this computer, to the public list at osv.dev and the package sites themselves.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { notInstalled } from './open.mjs'
import { workFolder } from './system.mjs'

const read = (file) => { try { return fs.readFileSync(file, 'utf8') } catch { return '' } }
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] } }
const plain = (name) => name.toLowerCase().replace(/[-_.]+/g, '-') // Python says these are the same name
const unique = (all, by) => [...new Map(all.map((p) => [by(p), p])).values()]
export const idOf = (p) => `${p.system}:${p.name}@${p.version}`

// ---------- What is there ----------

const SKIP = new Set(['.git', '__pycache__'])
// Every file of a project that says something about packages, without going into installed ones.
function* projectFiles(dir, deep = 0) {
  for (const f of list(dir)) {
    const at = path.join(dir, f.name)
    if (f.isFile()) yield at
    else if (f.isDirectory() && deep < 6 && !SKIP.has(f.name) && f.name !== 'node_modules' && f.name !== 'site-packages' && !(f.name === 'target' && fs.existsSync(path.join(at, 'CACHEDIR.TAG')))) yield* projectFiles(at, deep + 1)
  }
}
function* modules(dir) { // also what is inside other packages, and how pnpm keeps them
  for (const f of list(dir)) {
    const at = path.join(dir, f.name)
    if (f.name === '.pnpm') { for (const p of list(at)) yield* modules(path.join(at, p.name, 'node_modules')); continue }
    if (!f.isDirectory() || f.name.startsWith('.')) continue
    for (const p of f.name.startsWith('@') ? list(at).filter((x) => x.isDirectory()).map((x) => path.join(at, x.name)) : [at]) {
      const { name, version } = readJson(path.join(p, 'package.json')) ?? {}
      if (name && version) yield { system: 'npm', name, version }
      yield* modules(path.join(p, 'node_modules'))
    }
  }
}
const fromNpmLock = (file) => Object.entries(readJson(file)?.packages ?? {}).filter(([at, p]) => at.includes('node_modules/') && p.version && !p.link).map(([at, p]) => ({ system: 'npm', name: p.name ?? at.split('node_modules/').at(-1), version: p.version }))
const fromToml = (text) => [...text.matchAll(/\[\[package\]\]\s*\nname = "([^"]+)"\s*\nversion = "([^"]+)"(?:\s*\nsource = \{ (\w+))?/g)].filter((m) => !['virtual', 'editable', 'directory'].includes(m[3])).map((m) => ({ system: 'PyPI', name: plain(m[1]), version: m[2] }))
const fromCargo = (text) => [...text.matchAll(/\[\[package\]\]\s*\nname = "([^"]+)"\s*\nversion = "([^"]+)"\s*\nsource = "(?:registry|sparse)\+/g)].map((m) => ({ system: 'crates.io', name: m[1], version: m[2] })) // the others are parts of the project
// A version that was replaced can stay in go.sum, so go.mod says which one counts.
function fromGo(text, mod) {
  const uses = new Map([...mod.replace(NOT_ASKED, '').matchAll(/^(?:require\s+|\s+)(\S+)\s+(v\S+)/gm)].map((m) => [m[1], m[2]]))
  return [...text.matchAll(/^(\S+) (v[^\s/]+) h1:/gm)].filter((m) => (uses.get(m[1]) ?? m[2]) === m[2]).map((m) => ({ system: 'Go', name: m[1], version: m[2] }))
}
const NOT_ASKED = /^(replace|exclude|tool|ignore)\s*\([\s\S]*?^\)/gm
const fromGems = (text) => [...(/^GEM\n([\s\S]*?)(?=^\S)/m.exec(`${text}\nEND`)?.[1] ?? '').matchAll(/^ {4}([\w.-]+) \(([^)\s]+)\)$/gm)].map((m) => ({ system: 'RubyGems', name: m[1], version: m[2].replace(/-(universal|arm64|aarch64|x86_64|x64|x86|java).*$/, '') }))
const fromAssets = (file) => Object.entries(readJson(file)?.libraries ?? {}).filter(([, l]) => l.type === 'package').map(([id]) => ({ system: 'NuGet', name: id.split('/')[0], version: id.split('/')[1] }))

// Everything installed in a project or fixed in its lock files, with exact versions.
export function packagesIn(dir) {
  const all = []
  for (const file of projectFiles(dir)) {
    const name = path.basename(file)
    if (name === 'package-lock.json') all.push(...fromNpmLock(file))
    else if (name === 'package.json') all.push(...modules(path.join(path.dirname(file), 'node_modules')))
    else if (name === 'uv.lock' || name === 'poetry.lock') all.push(...fromToml(read(file)))
    else if (name === 'Gemfile.lock') all.push(...fromGems(read(file)))
    else if (name === 'Cargo.lock') all.push(...fromCargo(read(file)))
    else if (name === 'go.sum') all.push(...fromGo(read(file), read(path.join(path.dirname(file), 'go.mod'))))
    else if (name === 'project.assets.json') all.push(...fromAssets(file))
    else if (/^requirements.*\.txt$/.test(name)) for (const [, n, v] of read(file).matchAll(/^\s*([\w.-]+)(?:\[[^\]]*\])?\s*==\s*([\w.!+-]+)/gm)) all.push({ system: 'PyPI', name: plain(n), version: v })
    else if (name === 'pyvenv.cfg') for (const lib of list(path.join(path.dirname(file), 'lib'))) for (const d of list(path.join(path.dirname(file), 'lib', lib.name, 'site-packages'))) {
      const m = /^(.+)-([^-]+)\.dist-info$/.exec(d.name)
      if (m && !['pip', 'setuptools', 'wheel'].includes(m[1])) all.push({ system: 'PyPI', name: plain(m[1]), version: m[2] })
    }
  }
  return unique(all, idOf)
}

// Copies of other people's packages that a project keeps, not what it asks for.
const kept = (file) => file.split(path.sep).includes('vendor')
// What a Go or Rust project lists itself, without what those packages need in turn or parts of the project.
const asksGo = (text) => [...text.replace(NOT_ASKED, '').matchAll(/^(?:require\s+|\s+)([\w.-]+\.[\w-]+\/\S+)\s+v\S+\s*(?!.*\/\/ indirect)/gm)].map((m) => m[1]).filter((n) => !new RegExp(`^(?:replace\\s+|\\s+)${n.replace(/[.+]/g, '\\$&')}(\\s+v\\S+)?\\s*=>\\s*\\.`, 'm').test(text))
function asksCargo(text) {
  const all = []
  let inList = false, own = null // own: a package with a table to itself, such as [dependencies.serde]
  const add = (name, about) => { if (!/\b(path|git|workspace)\s*=/.test(about)) all.push(/\bpackage\s*=\s*"([^"]+)"/.exec(about)?.[1] ?? name) }
  for (const line of [...text.replaceAll('\r\n', '\n').replace(/^\s*#.*$/gm, '').split('\n'), '[end]']) {
    const table = /^\s*\[+\s*([^\]]+(?:\][^\]]+)*?)\s*\]+/.exec(line)?.[1]
    if (table) {
      if (own) add(own.name, own.about)
      const m = /(?:^|\.)(?:dev-|build-)?dependencies(?:\."?([\w-]+)"?)?$/.exec(table)
      inList = !!m && !m[1]; own = m?.[1] ? { name: m[1], about: '' } : null
    } else if (own) own.about += `${line}\n`
    else if (inList) { const m = /^\s*"?([\w-]+)"?\s*(\.\s*workspace\s*=|=)(.*)$/.exec(line); if (m && m[2] === '=') add(m[1], m[3]) }
  }
  return all
}

// The ones a project asks for itself, by name. That's what you'd call the packages it added.
export function listed(dir) {
  const all = []
  const add = (system, name) => all.push({ system, name: system === 'PyPI' ? plain(name) : name })
  const python = (text) => { for (const line of text.split('\n')) { const m = /^\s*([A-Za-z0-9][\w.-]*)\s*(\[|[=<>!~;@#]|$)/.exec(line); if (m) add('PyPI', m[1]) } }
  for (const file of projectFiles(dir)) {
    const name = path.basename(file)
    if (name === 'package.json') { const p = readJson(file); for (const n of Object.keys({ ...p?.dependencies, ...p?.devDependencies })) add('npm', n) }
    else if (/^requirements.*\.txt$/.test(name)) python(read(file))
    else if (name === 'pyproject.toml') { for (const m of read(file).matchAll(/^\s*(?:dependencies|dev|test)\s*=\s*\[([\s\S]*?)\]\s*$/gm)) python([...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]).join('\n')) }
    else if (name === 'Gemfile') for (const m of read(file).matchAll(/^\s*gem\s*\(?\s*['"]([^'"]+)/gm)) add('RubyGems', m[1])
    else if (name === 'go.mod' && !kept(file)) asksGo(read(file)).forEach((n) => add('Go', n))
    else if (name === 'Cargo.toml' && !kept(file)) asksCargo(read(file)).forEach((n) => add('crates.io', n))
    else if (/\.(cs|fs|vb)proj$/.test(name)) for (const m of read(file).matchAll(/<PackageReference\s[^>]*Include="([^"]+)"/g)) add('NuGet', m[1])
  }
  return unique(all, (p) => `${p.system}:${p.name}`)
}

const less = (all, some, by) => { const had = new Set(some.map(by)); return all.filter((p) => !had.has(by(p))) }
export const newIn = (dir, before) => less(packagesIn(dir), packagesIn(before), idOf)
export const newlyListed = (dir, before) => less(listed(dir), listed(before), (p) => `${p.system}:${p.name}`)

// What a project asks for but didn't install, worked out without installing or running any of it. `go` runs a command in a folder.
const LISTS = /^(package\.json|package-lock\.json|requirements.*\.txt|Gemfile(\.lock)?|.*\.(cs|fs|vb)proj|nuget\.config|Directory\..*\.props|global\.json)$/i
// Go works it out from the code itself, and Rust only wants to see that there are code files. Each in its topmost folders.
const CODE = { Go: { list: 'go.mod', files: /^go\.(mod|sum)$|\.go$/, command: ['go', 'mod', 'tidy', '-e'] }, 'crates.io': { list: 'Cargo.toml', files: /^Cargo\.(toml|lock)$|\.rs$/, command: ['cargo', 'generate-lockfile'] } }
function bringCode(copy, dir, { list: top, files }) {
  const all = [...projectFiles(copy)].filter((f) => files.test(path.basename(f)) && !kept(path.relative(copy, f))).map((f) => path.relative(copy, f))
  for (const f of all) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); if (f.endsWith('.rs')) fs.writeFileSync(path.join(dir, f), ''); else fs.copyFileSync(path.join(copy, f), path.join(dir, f)) }
  const folders = all.filter((f) => path.basename(f) === top).map((f) => path.dirname(f))
  return folders.filter((d) => !folders.some((o) => o !== d && (o === '.' || d.startsWith(o + path.sep)))).map((d) => path.join(dir, d))
}
const fromHere = (spec) => /^(file|link|workspace|portal):/.test(spec) // a part of the project itself
// The npm packages a project asks for that aren't installed and come from somewhere else.
export const stillToCome = (dir) => { const p = readJson(path.join(dir, 'package.json')), all = { ...p?.devDependencies, ...p?.dependencies }; return notInstalled(dir).filter((n) => !fromHere(all[n])) }
export async function workOut(copy, go, only = null) {
  const has = packagesIn(copy), lacks = (system) => (!only || only === system) && listed(copy).some((p) => p.system === system && !has.some((q) => q.system === system && q.name === p.name)), python = lacks('PyPI') && fs.existsSync(path.join(copy, 'requirements.txt'))
  const commands = [stillToCome(copy).length && ['npm', 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], python && ['python3', '-m', 'pip', 'install', '--dry-run', '--quiet', '--ignore-installed', '--only-binary=:all:', '--report', 'found.json', '-r', 'requirements.txt'],
    lacks('RubyGems') && ['bundle', 'lock'], lacks('NuGet') && ['dotnet', 'restore']].filter(Boolean), code = Object.keys(CODE).filter(lacks)
  if (!commands.length && !code.length) return []
  const folder = workFolder(os.tmpdir()), dir = path.join(folder, 'lists')
  try {
    fs.mkdirSync(dir)
    for (const f of list(copy).filter((f) => f.isFile() && LISTS.test(f.name))) fs.copyFileSync(path.join(copy, f.name), path.join(dir, f.name))
    const p = readJson(path.join(dir, 'package.json'))
    for (const part of ['dependencies', 'devDependencies', 'optionalDependencies']) for (const [n, spec] of Object.entries(p?.[part] ?? {})) if (fromHere(spec)) delete p[part][n]
    if (p) fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(p))
    const more = code.flatMap((system) => bringCode(copy, dir, CODE[system]).map((d) => [d, CODE[system].command]))
    await Promise.all([...commands.map((command) => [dir, command]), ...more].map(([d, command]) => go(d, command)))
    const found = (python && readJson(path.join(dir, 'found.json'))?.install) || []
    return [...packagesIn(dir), ...found.map((x) => ({ system: 'PyPI', name: plain(x.metadata.name), version: x.metadata.version }))]
  } finally { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 }) }
}

// ---------- Whether they are safe ----------

const PLACES = { osv: 'https://api.osv.dev', npm: 'https://registry.npmjs.org', pypi: 'https://pypi.org', gems: 'https://rubygems.org', nuget: 'https://api.nuget.org', go: 'https://proxy.golang.org', crates: 'https://index.crates.io' }
const place = (which) => (process.env.PACKAGE_INFO ? `${process.env.PACKAGE_INFO}/${which}` : PLACES[which]) // a pretend one for the tests
async function get(url, body, as = 'json') {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000), ...(body && { method: 'POST', body: JSON.stringify(body) }) })
  if (r.status === 404 || r.status === 410) return null
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`)
  return r[as]()
}

// Most entries on the list are ordinary weaknesses. These are the ones about packages made to do harm, or taken over for it.
// Not every one is marked the same way, so what it says counts too.
const MADE_TO_HARM = /\b(embedded malicious|malware|backdoor(ed)?|crypto ?miner|credential stealer|account (takeover|compromise)|contain(s|ed) malicious|malicious (code (in|was)|versions?\b|releases?\b)|is malicious\b)/i
export const isHarmful = (v) => v.id.startsWith('MAL-') || (v.database_specific?.cwe_ids ?? []).includes('CWE-506') || MADE_TO_HARM.test(v.summary || (v.details ?? '').slice(0, 300))

const entries = new Map()
const entry = (id) => entries.get(id) ?? entries.set(id, get(`${place('osv')}/v1/vulns/${encodeURIComponent(id)}`)).get(id)
async function harmful(all) {
  const found = []
  for (let i = 0; i < all.length; i += 500) {
    const some = all.slice(i, i + 500), { results = [] } = await get(`${place('osv')}/v1/querybatch`, { queries: some.map((p) => ({ package: { ecosystem: p.system, name: p.name }, version: p.version })) })
    if (results.length !== some.length) throw new Error('the list of harmful packages gave an answer that doesn’t fit')
    await Promise.all(results.map(async ({ vulns = [] }, k) => {
      if (vulns.some((v) => v.id.startsWith('MAL-')) || (await Promise.all(vulns.map((v) => entry(v.id)))).some((v) => v && isHarmful(v))) found.push(some[k])
    }))
  }
  return found
}

const newestFirst = (a, b) => b.localeCompare(a, 'en', { numeric: true })
// When each version came out, as [version, time]. Go tells it one version at a time, so only the newest are asked about, and only when that matters.
const TIMES = {
  Go: async (name, version) => {
    const at = `${place('go')}/${name.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`)}/@v`, when = async (v) => [v, (await get(`${at}/${v.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`)}.info`))?.Time]
    const its = await when(version)
    if (!its[1] || Date.parse(its[1]) < Date.now() - DAY) return [its]
    const others = ((await get(`${at}/list`, null, 'text')) ?? '').split('\n').filter((v) => /^v[\d.]+(\+incompatible)?$/.test(v) && v !== version && newestFirst(v, version) > 0).toSorted(newestFirst).slice(0, 10)
    return [its, ...(await Promise.all(others.map(when))).filter(([, t]) => t)]
  },
  'crates.io': async (name) => {
    const n = name.toLowerCase(), folder = n.length < 3 ? n.length : n.length === 3 ? `3/${n[0]}` : `${n.slice(0, 2)}/${n.slice(2, 4)}`
    return ((await get(`${place('crates')}/${folder}/${n}`, null, 'text')) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((v) => !v.yanked && v.pubtime).map((v) => [v.vers, v.pubtime])
  },
  npm: async (name) => Object.entries((await get(`${place('npm')}/${name.replace('/', '%2f')}`))?.time ?? {}).filter(([v]) => /^\d/.test(v)),
  PyPI: async (name) => Object.entries((await get(`${place('pypi')}/pypi/${name}/json`))?.releases ?? {}).flatMap(([v, files]) => (files[0] ? [[v, files[0].upload_time_iso_8601]] : [])),
  RubyGems: async (name) => ((await get(`${place('gems')}/api/v1/versions/${name}.json`)) ?? []).map((v) => [v.number, v.created_at]),
  NuGet: async (name) => {
    const pages = (await get(`${place('nuget')}/v3/registration5-semver1/${name.toLowerCase()}/index.json`))?.items ?? []
    return (await Promise.all(pages.map(async (p) => p.items ?? (await get(p['@id'])).items))).flat().map((x) => [x.catalogEntry.version, x.catalogEntry.published])
  },
}
const DAY = 86_400_000
async function tooNew(p) {
  const times = (await TIMES[p.system](p.name, p.version)).map(([v, t]) => [v, Date.parse(t)]), day = Date.now() - DAY
  const out = times.find(([v]) => v === p.version)?.[1]
  if (!out || out < day) return null
  const older = times.filter(([v, t]) => t < day && !/[a-z]/i.test(v.replace(/^v|\+incompatible$/g, ''))).toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? null
  return { ...p, why: older ? 'new' : 'brandnew', older, out }
}

// What is wrong with these, as { system, name, version, why: 'harmful' | 'new' | 'brandnew', older, out }. `direct` are the ones the
// project asks for itself: npm already skips new versions of the rest. Cargo only does when it's recent, and Go never does. `fine` are the ones you said yes to.
export async function problems(all, direct = [], fine = []) {
  if (!all.length) return []
  const asks = new Set(direct.map((p) => `${p.system}:${p.name}`)), look = all.filter((p) => !fine.includes(idOf(p)) && (p.system !== 'npm' || asks.has(`npm:${p.name}`))).toSorted((a, b) => asks.has(`${b.system}:${b.name}`) - asks.has(`${a.system}:${a.name}`))
  const [bad, fresh] = await Promise.all([harmful(all), Promise.all(look.slice(0, 200).map(tooNew))])
  return [...bad.map((p) => ({ ...p, why: 'harmful' })), ...fresh.filter((p) => p && !bad.some((b) => idOf(b) === idOf(p)))]
}

// ---------- What you're asked ----------

const spoken = (p) => (p.why === 'harmful' ? `${p.name} is on a public list of harmful packages` : `${p.name} ${p.version} came out less than a day ago${p.older ? '' : ', and there is no older version'}`)
// Why a version is left out when another one does without.
export const leftFor = (p) => `it needs ${p.name}, which ${p.why === 'harmful' ? 'is known to be harmful' : 'only came out today'}`

// `how` is 'another' or 'without' once you've said so.
export const swapPrompt = (task, wrong, how) => `You just built this in the current folder:

${task}

These packages in it can’t stay:
${wrong.map((p) => `- ${spoken(p)}.${p.older ? ` Use ${p.older}, the version before it, or an even older one.` : ''}`).join('\n')}

${how === 'without' ? 'Take them out, together with the part that can’t work without them, so that everything else does.' : 'Change what you built so it no longer needs them. Use another well-known package that does the same, or write that part yourself if it’s small. If that really can’t be done, leave everything as it is and say so.'} Take every trace of them out: the code, the lists of packages, the lock files and what is installed here. Don’t install any of them again, also not another version of one that is harmful. Change nothing else. Same rules as before: only change files in this folder, and don’t mention yourself or any AI tool.

Your final message replaces the one you ended with, and it is the only one the person reads. So cover the whole job, and don’t mention these packages: the person is told about them separately.`

export const whySchema = { type: 'object', additionalProperties: false, required: ['why', 'part'], properties: { why: { type: 'string' }, part: { type: 'string' } } }
// An app stops at the first website it can't reach, so the others it uses of the same owner are asked about in one go.
const owner = (site) => site.split('.').slice(/\.\w{2,3}\.\w{2}$/.test(site) ? -3 : -2).join('.')
export const withRelated = (sites, diff) => { const used = linesWith(diff, 'https://', 1000).flatMap((l) => [...l.matchAll(/(?<!href=["'`{]*)https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((m) => m[1].toLowerCase())); return [...new Set([...sites, ...used.filter((u) => sites.some((s) => owner(s) === owner(u)))])] }
export const whyPrompt = (what, request, lines) => `Someone asked for this:

<request>
${request}
</request>

What was built uses ${what}. These lines mention it:
<code>
${lines.join('\n')}
</code>

Don’t use any tools. Reply with:
- why: one short sentence that starts with "It", saying what it is used for, in words for someone who doesn’t code, such as "It gets the weather for the pickup day from there."
- part: what the app would be missing without it, in one to four words that fit after "Go on without", such as "PDF receipts".
Leave either empty if you can’t tell.`
export const readWhy = (a) => { const line = (s, max) => (typeof s === 'string' && s.trim().length <= max ? s.trim() : ''); return { why: line(a?.why, 160), part: line(a?.part, 40).replace(/[.]$/, '') } }
// The lines a change added that mention something.
export const linesWith = (diff, text, most = 25) => diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++') && l.includes(text)).slice(0, most).map((l) => l.slice(1, 300))
