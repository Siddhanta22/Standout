// Turns the files a version made into something judges can read and a person can see: Word, Excel, PowerPoint, PDFs,
// pictures and a few more. The files themselves are never changed. macOS does the converting, and the hidden browser the pictures.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { readPdf } from './attached.mjs'
import { openBrowser } from './browser.mjs'
import { BUILT_IN, attribute, dressed, escaped, plain } from './office.mjs'
import { ABOUT, chartWords, drawChart, readChart, themeOf } from './charts.mjs'
import { copyFolder } from './system.mjs'

export { dressed }
const MOST_PICTURES = 16, MOST_PER_FILE = 4, MOST_WORDS = 5_000_000, MOST_INLINE = 60_000, TALLEST = 1600
export const RESULTS = 'both-results', READABLE = 'both-readable' // removed or thrown away afterwards, never part of a version

const ext = (file) => path.extname(file).slice(1).toLowerCase()
const is = (list) => (file) => list.split(' ').includes(ext(file))
const picture = is('png jpg jpeg gif webp svg heic tif tiff bmp')
const document = is('docx doc rtf odt xlsx xls pptx ppt pdf csv tsv pages numbers key epub')
// Text to Git, but a person sees something else in it.
const drawn = is('csv tsv rtf svg')
// Parts of something bigger. They can't be shown, and no result hangs on them.
const support = (file) => is('ttf otf woff woff2 eot ico icns pyc wasm so dylib o a class jar node bin map lock')(file) || /(^|\/)\.DS_Store$/.test(file)
// What a click may open. Never anything that would run.
export const canOpen = (file) => picture(file) || document(file)

const run = (cmd, args, options = {}) => new Promise((ok, no) => execFile(cmd, args, { timeout: 30_000, maxBuffer: 50 << 20, ...options }, (e, out) => (e ? no(e) : ok(out))))

const inOrder = (a, b) => a.localeCompare(b, 'en', { numeric: true })
const partsOf = async (file) => (await run('/usr/bin/unzip', ['-Z1', file])).split('\n').filter(Boolean)
const part = (file, name) => run('/usr/bin/unzip', ['-p', file, name.replace(/[[\]*?\\]/g, '\\$&')])

// ---------- Spreadsheets ----------

const column = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)
const lettersOf = (n) => (n ? lettersOf(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26)) : '')

// Excel works a formula out when it opens the file, so one an agent just wrote has no result yet, and looks like a 0.
// This does the common ones. Undefined for anything else, and then only the formula is shown.
const DIVIDED = '#DIV/0!', WRONG = '#VALUE!', isError = (v) => v === DIVIDED || v === WRONG
const numbers = (all) => all.filter((v) => typeof v === 'number'), add = (all) => numbers(all).reduce((a, b) => a + b, 0)
const round = (how) => ([v, places = 0]) => { const by = 10 ** places; return Math.sign(v) * how(+(Math.abs(v) * by).toPrecision(14)) / by }
const meets = (v, rule) => { const [, how, to] = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(String(rule)), n = to.trim() !== '' && !Number.isNaN(+to); return COMPARE[how ?? '='](n ? (typeof v === 'number' ? v : NaN) : String(v ?? '').toLowerCase(), n ? +to : to.toLowerCase()) }
const COMPARE = { '=': (a, b) => a === b, '<>': (a, b) => a !== b, '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b }
const DOES = { // each gets every value it was given, and `parts`: the same, one list for each argument
  SUM: add, COUNT: (x) => numbers(x).length, COUNTA: (x) => x.filter((v) => v !== undefined).length, AVERAGE: (x) => (numbers(x).length ? add(x) / numbers(x).length : DIVIDED),
  MIN: (x) => Math.min(...(numbers(x).length ? numbers(x) : [0])), MAX: (x) => Math.max(...(numbers(x).length ? numbers(x) : [0])),
  ROUND: round(Math.round), ROUNDUP: round(Math.ceil), ROUNDDOWN: round(Math.floor), ABS: ([v]) => Math.abs(v),
  AND: (x) => x.every(Boolean), OR: (x) => x.some(Boolean), NOT: ([v]) => !v, ISNUMBER: ([v]) => typeof v === 'number', ISBLANK: ([v]) => v === undefined,
  SUMPRODUCT: (_, parts) => parts[0].reduce((sum, _, i) => sum + parts.reduce((v, p) => v * (typeof p[i] === 'number' ? p[i] : 0), 1), 0),
  COUNTIF: (_, [cells, [rule]]) => cells.filter((v) => meets(v, rule)).length, SUMIF: (_, [cells, [rule], from = cells]) => add(from.filter((_, i) => meets(cells[i], rule))),
}
export function workOut(formula, valueAt, sheet) {
  const tokens = formula.match(/"(?:[^"]|"")*"|'[^']+'!|[A-Za-z_][\w.]*!|\$?[A-Z]{1,3}\$?\d+(?![\w(])|[A-Z]+(?=\()|TRUE|FALSE|\d+(?:\.\d+)?|<=|>=|<>|\S/g) ?? []
  let i = 0
  const fail = () => { throw new Error() }, take = (t) => (tokens[i] === t ? ++i : fail())
  const at = () => /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(tokens[i++] ?? '')?.slice(1) ?? fail()
  const cells = () => { // one, or a range
    let on = sheet
    if (tokens[i]?.endsWith('!')) on = tokens[i++].slice(0, -1).replace(/^'|'$/g, '')
    const known = (ref) => { const v = valueAt(on, ref); return Number.isNaN(v) ? fail() : v }, [c, r] = at()
    if (tokens[i] !== ':') return [known(`${c}${r}`)]
    i++
    const [c2, r2] = at(), all = []
    if ((column(c2) - column(c) + 1) * (r2 - r + 1) > 100_000) fail()
    for (let y = +r; y <= +r2; y++) for (let x = column(c); x <= column(c2); x++) all.push(known(`${lettersOf(x)}${y}`))
    return all
  }
  const isCell = () => /!$|^\$?[A-Z]{1,3}\$?\d+$/.test(tokens[i] ?? '')
  const maths = (does) => (a, b) => { const e = [a, b].find(isError); if (e) return e; const [x, y] = [a, b].map((v) => (v === undefined ? 0 : +v)); return Number.isNaN(x) || Number.isNaN(y) || a === '' || b === '' ? WRONG : does(x, y) }
  const argument = () => { // a whole range only when it stands alone
    if (isCell()) { const start = i, all = cells(); if ([',', ')'].includes(tokens[i])) return all; i = start }
    return [compare()]
  }
  const single = () => {
    const t = tokens[i++]
    let v
    if (t === '-') return maths((a, b) => a - b)(0, single())
    if (t === '+') return single()
    if (t === '(') { v = compare(); take(')') }
    else if (t?.startsWith('"')) v = t.slice(1, -1).replaceAll('""', '"')
    else if (t === 'TRUE' || t === 'FALSE') v = t === 'TRUE'
    else if (/^\d/.test(t ?? '')) v = +t
    else if (tokens[--i] && isCell()) { const all = cells(); v = all.length === 1 ? all[0] : fail() }
    else if (tokens[i + 1] === '(' && (Object.hasOwn(DOES, t) || t === 'IF' || t === 'IFERROR')) {
      i += 2
      const parts = []
      if (tokens[i] !== ')') do parts.push(argument()); while (tokens[i] === ',' && ++i)
      take(')')
      const all = parts.flat(), error = all.find(isError)
      if (t === 'IF') v = isError(all[0]) ? all[0] : all[0] ? all[1] : all.length > 2 ? all[2] : false
      else if (t === 'IFERROR') v = isError(all[0]) ? all[1] : all[0]
      else v = t === 'ISNUMBER' ? DOES[t](all) : error ?? DOES[t](all, parts)
    } else fail()
    while (tokens[i] === '%') { i++; v = maths((a, b) => a / b)(v, 100) }
    return v
  }
  const chain = (next, does) => () => { let v = next(); while (Object.hasOwn(does, tokens[i] ?? '')) v = does[tokens[i++]](v, next()); return v }
  const power = chain(single, { '^': maths((a, b) => a ** b) }), product = chain(power, { '*': maths((a, b) => a * b), '/': maths((a, b) => (b ? a / b : DIVIDED)) }), sum = chain(product, { '+': maths((a, b) => a + b), '-': maths((a, b) => a - b) })
  const joined = chain(sum, { '&': (a, b) => [a, b].find(isError) ?? `${a ?? ''}${b ?? ''}` }), like = (a, b) => (a === undefined ? (typeof b === 'string' ? '' : 0) : typeof a === 'string' ? a.toLowerCase() : a)
  const compare = chain(joined, Object.fromEntries(Object.entries(COMPARE).map(([k, does]) => [k, (a, b) => [a, b].find(isError) ?? does(like(a, b), like(b, a))])))
  try {
    const v = compare()
    if (i !== tokens.length) return undefined
    if (typeof v === 'number') return Number.isFinite(v) ? +v.toPrecision(12) : undefined
    return typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v ?? 0
  } catch { return undefined }
}


async function readSheets(file) {
  const parts = await partsOf(file), get = async (name) => (parts.includes(name) ? part(file, name) : '')
  const bare = async (name) => { const xml = await get(name); return /<\w+:(workbook|sst|styleSheet)[\s>]/.test(xml) ? xml.replace(/<(\/?)\w+:/g, '<$1') : xml }
  const [book, links, strings, styles] = await Promise.all(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml'].map(bare))
  const shared = [...strings.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => plain(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '')))
  const own = Object.fromEntries([...styles.matchAll(/<numFmt\s[^>]*>/g)].map(([t]) => [attribute(t, 'numFmtId'), attribute(t, 'formatCode')]))
  const ids = [...(/<cellXfs[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? '').matchAll(/<xf\s[^>]*>/g)].map(([t]) => attribute(t, 'numFmtId')), dates = ids.map((id) => (id >= 14 && id <= 17) || id === '22' || /[dy]/i.test((own[id] ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')))
  const target = Object.fromEntries([...links.matchAll(/<Relationship\s[^>]*>/g)].map(([t]) => [attribute(t, 'Id'), attribute(t, 'Target').replace(/^\/?(xl\/)?/, 'xl/')]))
  const sheets = await Promise.all([...book.matchAll(/<sheet\s[^>]*>/g)].map(async ([t]) => ({ name: attribute(t, 'name'), hidden: /hidden/i.test(attribute(t, 'state') ?? ''), part: target[attribute(t, 'r:id')], cells: new Map() })))
  for (const s of sheets) {
    s.xml = await get(s.part)
    if (s.xml && !/<\/(\w+:)?worksheet>\s*$/.test(s.xml.slice(-200))) throw new Error('cut short')
    if (/<\w+:worksheet[\s>]/.test(s.xml)) { s.xml = s.xml.replace(/<(\/?)\w+:/g, '<$1'); s.prefixed = true } // some programs write it that way
    for (const [whole, tag, inside = ''] of s.xml.matchAll(/<c(\s[^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const at = attribute(tag, 'r'), type = attribute(tag, 't'), raw = /<v[^>]*>([\s\S]*?)<\/v>/.exec(inside)?.[1], formula = /<f[^>]*>([\s\S]+?)<\/f>/.exec(inside)?.[1]
      const value = type === 'inlineStr' ? plain(inside) : raw === undefined || raw === '' ? undefined : type === 's' ? shared[+raw] : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE') : ['str', 'e', 'd'].includes(type) ? plain(raw) : +raw
      if (at && (formula || value !== undefined)) s.cells.set(at, { whole, tag, value, formula: formula && plain(formula), date: dates[+(attribute(tag, 's') ?? 0)], format: own[ids[+(attribute(tag, 's') ?? 0)]] ?? BUILT_IN[ids[+(attribute(tag, 's') ?? 0)]] })
    }
  }
  const byName = Object.fromEntries(sheets.map((s) => [s.name, s])), busy = new Set()
  const valueAt = (name, at) => {
    const c = byName[name]?.cells.get(at)
    if (!c || c.value !== undefined || !c.formula || c.tried) return c?.formula && c.value === undefined ? NaN : c?.value
    if (busy.has(c) || busy.size > 500) return NaN // goes round in a circle, or on for ever
    busy.add(c); c.value = workOut(c.formula, valueAt, name); busy.delete(c)
    c[c.value === undefined ? 'tried' : 'ours'] = true
    return c.value ?? NaN
  }
  for (const s of sheets) for (const at of s.cells.keys()) valueAt(s.name, at)
  const charts = await Promise.all(parts.filter((p) => /^xl\/charts\/chart\d*\.xml$/.test(p)).sort(inOrder).map(async (p) => {
    const xml = await part(file, p), title = plain(/<(?:c:)?title>[\s\S]*?<\/(?:c:)?title>/.exec(xml)?.[0] ?? '').trim(), from = [...new Set([...xml.matchAll(/<(?:c:)?f>([^<]*)</g)].map((m) => plain(m[1])))]
    return `${/<(?:c:)?(\w+)Chart>/.exec(xml)?.[1] ?? 'other'} chart${title ? ` "${title}"` : ''} of ${from.join(', ') || 'nothing'}`
  }))
  return { sheets, charts, styles }
}
const looksLike = (c) => { const shown = dressed(c.value, c.format); return shown === undefined || shown === String(c.value) ? '' : ` (shown as ${shown})` }
const shownIn = (c) => (c.date && typeof c.value === 'number' ? new Date(Math.round((c.value - 25569) * 86_400_000)).toISOString().replace(/T00:00.*|:\d\d\.\d+Z$/, '').replace('T', ' ') : `${c.value}${looksLike(c)}`)
const sheetWords = ({ sheets, charts }) => `${sheets.map((s) => {
  const rows = Object.groupBy([...s.cells], ([at]) => /\d+/.exec(at)[0])
  return `Sheet "${s.name}"${s.hidden ? ' (hidden)' : ''}\n${Object.values(rows).map((row) => row.map(([at, c]) => `${at}: ${c.formula ? `=${c.formula}${c.value === undefined ? '' : ` → ${shownIn(c)}`}` : shownIn(c)}`).join(' | ')).join('\n') || '(empty)'}`
}).join('\n\n')}${charts.length ? `\n\nCharts:\n${charts.join('\n')}\nExcel draws them when the file opens. Empty space where one belongs in a picture is no mistake.` : ''}`
// A copy whose formulas have their results filled in, only for its picture.
async function filledIn(file, { sheets, styles }, dir) {
  const quoted = styles.replace(/formatCode="([^"]*)"/g, (_, code) => `formatCode="${code.split(/(&quot;.*?&quot;|\[[^\]]*\])/).map((p, i) => (i % 2 ? p : p.replace(/[£€¥₹₩₽]/g, '&quot;$&&quot;'))).join('')}"`) // or macOS leaves the sign out
  const changed = sheets.filter((s) => !s.prefixed && [...s.cells.values()].some((c) => c.ours || c.tried))
  if (!changed.length && quoted === styles) return file
  const copy = path.join(dir, path.basename(file)), parts = path.join(dir, 'parts')
  fs.copyFileSync(file, copy)
  if (quoted !== styles) { fs.mkdirSync(path.join(parts, 'xl'), { recursive: true }); fs.writeFileSync(path.join(parts, 'xl/styles.xml'), quoted) }
  for (const s of changed) {
    const to = path.resolve(parts, s.part), cells = new Map([...s.cells.values()].filter((c) => c.ours || c.tried).map((c) => [c.whole, c]))
    if (!to.startsWith(parts + path.sep)) throw new Error('outside')
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.writeFileSync(to, s.xml.replace(/<c(\s[^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (whole) => {
      const c = cells.get(whole), tag = c?.tag.replace(/\st="[^"]*"/, '')
      return !c ? whole : c.ours && typeof c.value === 'number' ? `<c${tag}><v>${c.value}</v></c>` : `<c${tag} t="inlineStr"><is><t>${c.ours ? escaped(c.value) : '=…'}</t></is></c>`
    }))
  }
  await run('/usr/bin/zip', ['-q', copy, ...changed.map((s) => s.part), ...(quoted === styles ? [] : ['xl/styles.xml'])], { cwd: parts })
  return copy
}

// ---------- Words ----------

const paragraphs = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}:p[ >][\\s\\S]*?</${tag}:p>`, 'g'))].map(([p]) => plain(p.replace(new RegExp(`<${tag}:(br|tab)[^>]*/>`, 'g'), ' '))).filter((t) => t.trim()).join('\n')
async function wordWords(file) {
  const body = await run('/usr/bin/textutil', ['-convert', 'txt', '-stdout', file])
  if (ext(file) !== 'docx') return body
  const parts = await partsOf(file), more = []
  for (const p of parts.filter((x) => /^word\/(header|footer|footnotes|comments)\d*\.xml$/.test(x)).sort(inOrder)) { const text = paragraphs(await part(file, p), 'w'); if (text) more.push(`${/(\w+?)\d*\.xml$/.exec(p)[1]}: ${text}`) }
  const charts = await chartsInWord(file, parts).then((all) => all.map((c) => chartWords(c.chart))).catch(() => [])
  return [body.trim(), ...new Set(more), ...(charts.length ? [`Charts in it, in order:\n${charts.join('\n')}`, ABOUT] : [])].join('\n\n')
}
// The charts of a Word file in the order they come, each with its size.
async function chartsInWord(file, parts) {
  if (!parts.some((p) => /^word\/charts\/chart\d*\.xml$/.test(p)) || !parts.includes('word/_rels/document.xml.rels')) return []
  const [body, links, theme] = [await part(file, 'word/document.xml'), targetsIn(await part(file, 'word/_rels/document.xml.rels'), 'word'), await themeIn(file, parts)]
  const found = [...body.matchAll(/<w:drawing>[\s\S]*?<\/w:drawing>/g)].map(([d]) => ({ at: links[/<c:chart\s[^>]*r:id="([^"]+)"/.exec(d)?.[1]], size: /<wp:extent\s[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(d)?.slice(1).map((v) => Math.round(v / 12_700)) })).filter((c) => parts.includes(c.at))
  return Promise.all(found.map(async (c) => ({ chart: readChart(await part(file, c.at), theme), size: c.size ?? [0, 0] })))
}
// macOS leaves only an empty box where a chart belongs. They are put back when there is one box for each.
async function chartsBack(file, made, page) {
  const charts = await chartsInWord(file, await partsOf(file)), empty = /<div style="border:1px solid transparent;"><span>\s*<\/span><\/div>/g, html = fs.readFileSync(page, 'utf8')
  if (!charts.length || html.match(empty)?.length !== charts.length) return
  let n = 0
  fs.writeFileSync(page, html.replace(empty, (box) => {
    const { chart, size: [w, h] } = charts[n++], svg = drawChart(chart, w, h, { word: true }), name = `chart${n}.svg`
    if (!svg) return box
    fs.writeFileSync(path.join(made, name), svg)
    return `<div><img src="${name}" style="max-width:100%"></div>`
  }))
}
// What each link in a file leads to.
const targetsIn = (xml, top) => Object.fromEntries([...xml.matchAll(/<Relationship\s[^>]*>/g)].map(([t]) => [attribute(t, 'Id'), attribute(t, 'Target').replace(/^.*?(?=(slides|charts)\/)/, `${top}/`)]))
const themeIn = async (file, parts) => { const first = parts.filter((p) => /^(ppt|word)\/theme\/theme\d+\.xml$/.test(p)).sort(inOrder)[0]; return themeOf(first ? await part(file, first) : '') }
async function slideWords(file) {
  const parts = await partsOf(file), slides = parts.filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p)).sort(inOrder)
  if (!slides.length) throw new Error('no slides')
  const theme = await themeIn(file, parts)
  const words = await Promise.all(slides.map(async (p, i) => {
    const links = parts.includes(p.replace('slides/', 'slides/_rels/') + '.rels') ? await part(file, p.replace('slides/', 'slides/_rels/') + '.rels') : '', notes = /notesSlides\/(notesSlide\d+\.xml)/.exec(links)?.[1]
    const said = notes && parts.includes(`ppt/notesSlides/${notes}`) ? paragraphs(await part(file, `ppt/notesSlides/${notes}`), 'a') : ''
    const charts = await Promise.all([...new Set([...links.matchAll(/charts\/(chart\d*\.xml)"/g)].map((m) => `ppt/charts/${m[1]}`))].filter((c) => parts.includes(c)).map(async (c) => chartWords(readChart(await part(file, c), theme))))
    return `Slide ${i + 1}\n${paragraphs(await part(file, p), 'a') || '(no words)'}${charts.map((c) => `\n${c}`).join('')}${said ? `\nNotes: ${said}` : ''}`
  }))
  return [...words, ...(words.some((w) => /^\[\w+ chart/m.test(w)) ? [ABOUT] : [])].join('\n\n')
}
async function bookWords(file) {
  const pages = (await partsOf(file)).filter((p) => /\.x?html?$/i.test(p)).slice(0, 200)
  return (await Promise.all(pages.map((p) => part(file, p)))).map((x) => plain(x.replace(/<head[\s\S]*?<\/head>/i, '').replace(/<\/(p|h\d|li|div)>/g, '\n')).trim()).join('\n\n')
}

// ---------- Pictures ----------

// Saves what the hidden browser shows of one address, in pieces if it's long. The first piece is also what the person sees.
async function photograph(browser, url, to, from, room, least) {
  const size = async (width) => { await browser.send('Emulation.setDeviceMetricsOverride', { width, height: Math.round(width * 0.704), deviceScaleFactor: 2, mobile: false }); return (await browser.send('Page.getLayoutMetrics')).cssContentSize }
  await size(least)
  await browser.go(url, 150) // a finished page on this computer, with nothing left to load
  const { width: wide } = await size(least), width = Math.min(Math.max(Math.ceil(wide), least), 2400), { height } = await size(width), names = []
  for (let y = 0; y < height && names.length < room; y += TALLEST) {
    const { data } = await browser.send('Page.captureScreenshot', { captureBeyondViewport: true, clip: { x: 0, y, width, height: Math.min(TALLEST, Math.max(height - y, 1)), scale: 1 } })
    names.push(`${to}-${from + names.length}.png`)
    fs.writeFileSync(names.at(-1), Buffer.from(data, 'base64'))
  }
  return { names, all: names.length * TALLEST >= height && wide <= width }
}
// macOS leaves out much of how a Word file looks: borders, page colour, cell spacing, and a price pushed to the right by dots.
// This puts back what the file says, so no version is judged on something only the preview got wrong. Sizes are in points, which it draws as pixels.
const twips = (tag, name = 'w') => { const n = new RegExp(`\\sw:${name}="(-?[\\d.]+)"`).exec(tag ?? '')?.[1]; return n === undefined ? undefined : n / 20 }
const inside = (xml, name) => new RegExp(`<w:${name}(?:\\s[^>]*)?>([\\s\\S]*?)</w:${name}>`).exec(xml ?? '')?.[1]
const tagOf = (xml, name) => new RegExp(`<w:${name}(?=[\\s/>])[^>]*>`).exec(xml ?? '')?.[0]
const colourOf = (tag, name = 'color', or = '#000') => { const c = new RegExp(`\\sw:${name}="([0-9A-Fa-f]{6})"`).exec(tag ?? '')?.[1]; return c ? `#${c}` : or }
const lineOf = (tag) => {
  const kind = /\sw:val="(\w+)"/.exec(tag ?? '')?.[1], wide = (/\sw:sz="(\d+)"/.exec(tag ?? '')?.[1] ?? 4) / 8
  if (!kind || kind === 'none' || kind === 'nil') return kind && 'none'
  return kind === 'double' ? `${Math.max(wide * 3, 3)}px double ${colourOf(tag)}` : `${Math.max(wide, 0.5)}px ${kind.startsWith('dot') ? 'dotted' : /dash/i.test(kind) ? 'dashed' : 'solid'} ${colourOf(tag)}`
}
const SIDES = [['top'], ['bottom'], ['left', 'start'], ['right', 'end']]
const edges = (xml, use) => SIDES.map(([side, other]) => use(side, tagOf(xml, side) ?? (other && tagOf(xml, other)))).join('')
const GAP = /<span style="padding-left:[\d.]+;">\u200b?<\/span>/
const styled = (tag, css) => (!css ? tag : / style="/.test(tag) ? tag.replace(/ style="/, () => ` style="${css}`) : tag.replace(/>$/, () => ` style="${css}">`))
const bare = (text) => text.replace(/[\s\u200b\u00a0]+/g, '')

async function dressWord(file, page) {
  const body = await part(file, 'word/document.xml'), styles = (await partsOf(file)).includes('word/styles.xml') ? await part(file, 'word/styles.xml') : ''
  const styleOf = Object.fromEntries([...styles.matchAll(/<w:style\s[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)].map(([, id, s]) => [id, s]))
  const chain = (id, seen = []) => (styleOf[id] && !seen.includes(id) ? styleOf[id] + chain(/<w:basedOn w:val="([^"]+)"/.exec(styleOf[id])?.[1], [...seen, id]) : '') // its own style first, then the one that's based on
  let html = fs.readFileSync(page, 'utf8')

  // Paragraphs, found again by their words, in order.
  const lines = new Map()
  for (const [p] of body.matchAll(/<w:p(?=[ >])[^>]*>(?:(?!<w:p[ >])[\s\S])*?<\/w:p>/g)) {
    const own = p + chain(/<w:pStyle w:val="([^"]+)"/.exec(p)?.[1]), key = bare(plain(p)), border = inside(own, 'pBdr'), runs = [...p.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)].map((m) => m[0])
    const stop = /<w:tab\s[^>]*w:val="(?:right|end)"[^>]*>/.exec(own)?.[0], gaps = [...new Set(runs.filter((r) => /<w:t[ >]/.test(r)).map((r) => twips(tagOf(inside(r, 'rPr'), 'spacing'), 'val') ?? 0))]
    const css = (border ? edges(border, (side, tag) => { const line = lineOf(tag); return line && line !== 'none' ? `border-${side}:${line};padding-${side}:${/\sw:space="(\d+)"/.exec(tag)?.[1] ?? 0}px;` : '' }) : '') + (gaps.length === 1 && gaps[0] ? `letter-spacing:${gaps[0]}px;` : '')
    const leader = /leader="(\w+)"/.exec(stop ?? '')?.[1], tab = runs.find((r) => r.includes('<w:tab/>'))
    if (key) lines.set(key, [...(lines.get(key) ?? []), { css, dots: stop && tab && `${/dot/i.test(leader) ? 'dotted' : leader && leader !== 'none' ? 'solid' : 'none'} ${colourOf(tagOf(tab, 'color'), 'val', '#666')}` }])
  }
  html = html.replace(/(<p(?: [^>]*)?>)((?:(?!<\/p>)[\s\S])*)<\/p>/g, (whole, tag, within) => {
    const same = lines.get(bare(plain(within))), line = same?.length > 1 ? same.shift() : same?.[0]
    if (!line) return whole
    const pushed = line.dots && within.split(new RegExp(GAP, 'g')).length === 2
    return `${styled(tag, line.css + (pushed ? 'display:flex;align-items:baseline;' : ''))}${pushed ? within.replace(GAP, () => `<span style="flex:1;margin:0 2px;border-bottom:2px ${line.dots}"></span>`) : within}</p>`
  })

  // Tables, only when every cell can be matched. Merged or nested ones stay as macOS drew them.
  const tables = [...body.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>/g)].map(([, t]) => ({ look: inside(t, 'tblPr') ?? '', rows: [...t.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map(([r]) => ({ high: tagOf(r, 'trHeight'), cells: r.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? [] })) }))
  const cells = tables.flatMap((t) => t.rows.flatMap((r) => r.cells.map((c) => ({ c, r, t }))))
  if (html.split('<table').length - 1 === tables.length) {
    let n = 0
    html = html.replace(/<table[^>]*>/g, (tag) => (/<w:jc w:val="center"/.test(tables[n++].look) ? tag.replace(/margin-left:[^;"]*;?/, 'margin-left:auto;margin-right:auto;') : tag))
  }
  if (cells.length && html.split('<td').length - 1 === cells.length) {
    let n = 0
    html = html.replace(/(<td[^>]*>)(<div style=")(max-width:[\d.]+px;)?/g, (whole, td, div, most = '') => {
      const { c, r, t } = cells[n++], own = inside(c, 'tcMar'), all = inside(t.look, 'tblCellMar') ?? inside(chain(/<w:tblStyle w:val="([^"]+)"/.exec(t.look)?.[1]), 'tblCellMar'), pads = {}
      const pad = edges('', (side) => { const other = { left: 'start', right: 'end' }[side], from = (xml) => twips(tagOf(xml, side) ?? tagOf(xml, other ?? side)); pads[side] = from(own) ?? from(all) ?? (other ? 5.4 : 0); return `padding-${side}:${pads[side]}px;` })
      const set = tagOf(c, 'tcW'), wide = /w:type="dxa"/.test(set ?? '') ? twips(set) - pads.left - pads.right : 0, high = twips(r.high, 'val'), border = inside(c, 'tcBorders')
      return `${styled(td, pad + (high ? `height:${high}px;` : '') + (border ? edges(border, (side, tag) => { const line = lineOf(tag); return line ? `border-${side}:${line};` : '' }) : ''))}${div}${wide > 0 ? `width:${wide}px;max-width:${wide}px;` : most && `width:${most.slice(10)}${most}`}`
    })
  }

  // The page itself: its size, colour and border.
  const about = body.slice(body.lastIndexOf('<w:sectPr')), high = twips(tagOf(about, 'pgSz'), 'h'), wide = twips(tagOf(about, 'pgSz')), frame = tagOf(about, 'pgBorders') && inside(about, 'pgBorders'), paper = tagOf(body, 'background')
  if (high && wide) {
    const near = /offsetFrom="page"/.test(tagOf(about, 'pgBorders') ?? ''), margin = tagOf(about, 'pgMar')
    const place = frame ? edges(frame, (side, tag) => { const space = +(/\sw:space="(\d+)"/.exec(tag ?? '')?.[1] ?? 0); return `${side}:${near ? space : Math.max((twips(margin, side) ?? 0) - space, 0)}px;${lineOf(tag) ? `border-${side}:${lineOf(tag)};` : ''}` }) : ''
    html = html.replace(/(<body[^>]*>)\s*(<div[^>]*>)/, (_, start, div) => `${styled(start, 'margin:0;')}${styled(div, `box-sizing:border-box;width:${wide}px;min-height:${high}px;${paper ? `background:${colourOf(paper, 'color', '#fff')};` : ''}`)}${place ? `<i style="position:absolute;pointer-events:none;${place}"></i>` : ''}`)
  }
  fs.writeFileSync(page, html)
}

// Fonts that come with Office. A browser has none of them, and another font takes more or less room, so lines break in the wrong places.
const OFFICE_FONTS = ['Word', 'PowerPoint', 'Excel'].map((a) => `/Applications/Microsoft ${a}.app/Contents/Resources/DFonts`)
const fonts = () => {
  const from = OFFICE_FONTS.find((d) => fs.existsSync(path.join(d, 'Calibri.ttf')))
  return `<style>${[['Aptos', ['Aptos', 'Aptos-Italic', 'Aptos-Bold', 'Aptos-Bold-Italic'], 'Arial', 98], ['Calibri', ['Calibri', 'Calibrii', 'Calibrib', 'Calibriz'], 'Arial', 91], ['Cambria', ['Cambria.ttc', 'Cambriai', 'Cambriab', 'Cambriaz'], 'Georgia', 94]].flatMap(([name, files, other, size]) => files.map((f, i) => {
    const file = from && path.join(from, f.includes('.') ? f : `${f}.ttf`), found = file && fs.existsSync(file)
    return `@font-face{font-family:${name};font-style:${i % 2 ? 'italic' : 'normal'};font-weight:${i > 1 ? 700 : 400};src:${found ? `url("${pathToFileURL(file).href}")` : `local("${other}${['', ' Italic', ' Bold', ' Bold Italic'][i]}");size-adjust:${size}%`}}`
  })).join('')}</style>`
}

// Drawing several slides at once, macOS sometimes puts a shape from one slide on another, and a judge would blame the maker for it.
// So each slide is drawn alone, in a copy that shows only that one, and they're put back together on one page.
const MOST_SLIDES = 12
async function slidePages(file, dir) {
  const book = await part(file, 'ppt/presentation.xml'), list = /(<p:sldIdLst>)([\s\S]*?)(<\/p:sldIdLst>)/.exec(book), slides = list?.[2].match(/<p:sldId\s[^>]*?(?:\/>|>[\s\S]*?<\/p:sldId>)/g) ?? []
  if (slides.length < 2) return null
  const [, wide, high] = /<p:sldSz\b(?=[^>]*\scx="(\d+)")(?=[^>]*\scy="(\d+)")/.exec(book) ?? [0, 16, 9], first = slides.slice(0, MOST_SLIDES), pages = []
  for (let i = 0; i < first.length; i += 3) {
    const some = await Promise.all(first.slice(i, i + 3).map(async (slide, k) => {
      const own = path.join(dir, `slide${i + k}`), copy = path.join(own, 'it.pptx')
      fs.mkdirSync(path.join(own, 'ppt'), { recursive: true })
      fs.copyFileSync(file, copy)
      fs.writeFileSync(path.join(own, 'ppt/presentation.xml'), book.replace(list[0], () => list[1] + slide + list[3]))
      await run('/usr/bin/zip', ['-q', copy, 'ppt/presentation.xml'], { cwd: own })
      return (await previewPages(copy, own).catch(() => []))[0] ?? null
    }))
    pages.push(...some)
    if (!pages.some(Boolean)) throw new Error('its slides couldn’t be drawn') // then the rest won't be either
  }
  const missing = pages.flatMap((p, i) => (p ? [] : [i + 1]))
  const page = path.join(dir, 'slides.html')
  // Each keeps its own styles. No doctype, because macOS writes sizes without units, and no embedded pages, which a hidden browser leaves blank.
  fs.writeFileSync(page, `<meta charset="utf-8">${fonts()}<body style="margin:0;background:#aab0bb">${pages.map((p, i) => {
    const tall = Math.round(960 * high / wide) + 10
    if (!p) return `<div style="width:976px;height:${tall}px;text-align:center;color:#333;font:24px/${tall}px Arial">Slide ${i + 1} isn’t shown here</div>` // in its place, so the order stays clear
    const html = fs.readFileSync(p, 'utf8'), at = `${pathToFileURL(path.dirname(p)).href}/`
    return `<div style="position:relative;overflow:hidden;width:976px;height:${tall}px"><template shadowrootmode="open"><style>div.slide{background:#fff}</style>${html.replace(/(<img\s[^>]*?src=")(?=Attachment)/g, (tag) => tag + at)}</template></div>`
  }).join('')}`)
  return { pages: [page], all: slides.length <= MOST_SLIDES && !missing.length, missing }
}

// On a busy computer, macOS sometimes never answers the tool that draws these. Drawn again, it nearly always does. The last time it
// gets long enough for a very big file.
async function draw(file, dir, made) {
  const limits = process.env.DRAW_FOR ? Array(4).fill(+process.env.DRAW_FOR) : [8000, 8000, 8000, 30_000] // the other one is for the tests
  for (const [i, timeout] of limits.entries()) {
    try { return await run(process.env.DRAW_WITH || '/usr/bin/qlmanage', ['-p', '-o', dir, file], { timeout, killSignal: 'SIGKILL' }) } catch (e) { if (!e.killed || i === limits.length - 1) throw e }
    fs.rmSync(made, { recursive: true, force: true }) // what it left half done
  }
}

// macOS draws a chart in the wrong colours, without its number style, and a pie as one dark circle. So the usual kinds are drawn here
// from the file, in the same place on the slide.
async function ownCharts(file, made, page) {
  const parts = await partsOf(file), html = fs.readFileSync(page, 'utf8'), drawnByMac = /<img src="Attachment\d+\.pdf"/
  if (!drawnByMac.test(html)) return
  const [book, links, theme] = [await part(file, 'ppt/presentation.xml'), await part(file, 'ppt/_rels/presentation.xml.rels'), await themeIn(file, parts)]
  const targets = (xml) => targetsIn(xml, 'ppt'), slides = targets(links)
  const wide = +(/<p:sldSz\b[^>]*\scx="(\d+)"/.exec(book)?.[1] ?? 0), scale = 960 / wide, order = [...(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/.exec(book)?.[0] ?? '').matchAll(/\sr:id="([^"]+)"/g)].map((m) => slides[m[1]])
  const [head, ...pages] = html.split(/(?=<div class="slide")/)
  if (!wide || pages.length !== order.length) return
  let n = 0
  const fixed = await Promise.all(pages.map(async (own, i) => {
    if (!drawnByMac.test(own)) return own
    const charts = targets(await part(file, order[i].replace('slides/', 'slides/_rels/') + '.rels')), xml = await part(file, order[i])
    const frames = [...xml.matchAll(/<p:graphicFrame[\s>][\s\S]*?<\/p:graphicFrame>/g)].map(([f]) => {
      const [, x, y] = /<a:off x="(-?\d+)" y="(-?\d+)"/.exec(f) ?? [], [, w, h] = /<a:ext cx="(\d+)" cy="(\d+)"/.exec(f) ?? [], id = /<c:chart\s[^>]*r:id="([^"]+)"/.exec(f)?.[1]
      return { at: [y, x, w, h].map((v) => v * scale), chart: charts[id] }
    }).filter((f) => parts.includes(f.chart))
    for (const [tag, style] of own.matchAll(/<img src="Attachment\d+\.pdf" style="([^"]*)"[^>]*>/g)) {
      const at = ['top', 'left', 'width', 'height'].map((k) => parseFloat(new RegExp(`(?:^|[\\s;])${k}:\\s*(-?[\\d.]+)`).exec(style)?.[1])), frame = frames.find((f) => f.at.every((v, k) => Math.abs(v - at[k]) < 2))
      const svg = frame && drawChart(readChart(await part(file, frame.chart), theme), Math.round(frame.at[2]), Math.round(frame.at[3]))
      if (svg) { const name = `Attachment-chart${n++}.svg`; fs.writeFileSync(path.join(made, name), svg); own = own.replace(tag, tag.replace(/Attachment\d+\.pdf/, name)) }
    }
    return own
  }))
  fs.writeFileSync(page, head + fixed.join(''))
}

// The pages macOS draws for a preview, one for each sheet.
async function previewPages(file, dir) {
  const made = path.join(dir, `${path.basename(file)}.qlpreview`), first = path.join(made, 'Preview.html')
  await draw(file, dir, made)
  if (!fs.existsSync(first)) return []
  if (ext(file) === 'docx') await chartsBack(file, made, first).catch(() => {})
  if (ext(file) === 'docx') await dressWord(file, first).catch(() => {}) // then it only looks a little plainer
  for (const f of fs.readdirSync(made).filter((n) => n.endsWith('.html'))) fs.appendFileSync(path.join(made, f), fonts())
  if (ext(file) === 'pptx') await ownCharts(file, made, first).catch(() => {}) // then they look the way macOS draws them
  for (const f of fs.readdirSync(made).filter((n) => n.endsWith('.pdf'))) { // charts, which a browser doesn't show inside a page
    await run('/usr/bin/sips', ['-s', 'format', 'png', path.join(made, f), '--out', path.join(made, `${f}.png`)]).catch(() => {})
    if (fs.existsSync(path.join(made, `${f}.png`))) for (const page of fs.readdirSync(made).filter((n) => n.endsWith('.html'))) fs.writeFileSync(path.join(made, page), fs.readFileSync(path.join(made, page), 'utf8').replaceAll(`"${f}"`, `"${f}.png"`))
  }
  const sheets = [...fs.readFileSync(first, 'utf8').matchAll(/<a href="(Attachment\d+\.html)"/g)].map((m) => path.join(made, m[1]))
  return sheets.length ? sheets : [first]
}

// ---------- One file, and all of them ----------

// { words, pictures, all, missing }: its text, its pictures (saved as `to`-1.png and so on), and whether those show all of it. Null if it can't be read.
async function readFile(file, to, room, withBrowser) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `standout-cache-${process.pid}-`)), kind = ext(file)
  try {
    if (picture(file)) {
      const out = `${to}-1.png`
      if (!room) return { words: '', pictures: [], all: false }
      if (kind === 'svg') { // as a picture, so nothing in it can run
        const page = path.join(dir, 'page.html')
        fs.copyFileSync(file, path.join(dir, 'it.svg'))
        fs.writeFileSync(page, '<body style="margin:0;background:#fff"><img src="it.svg" style="display:block;width:100%;max-height:100vh;object-fit:contain">')
        const { names } = await withBrowser((browser) => photograph(browser, pathToFileURL(page).href, to, 1, 1, 640))
        return { words: '', pictures: names, all: true }
      }
      await run('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '1600', file, '--out', out])
      return fs.existsSync(out) ? { words: '', pictures: [out], all: true } : null
    }
    if (kind === 'pdf') {
      const pages = readPdf(file, to, Math.min(room, MOST_PER_FILE)), words = fs.existsSync(`${to}.txt`) ? fs.readFileSync(`${to}.txt`, 'utf8') : ''
      fs.rmSync(`${to}.txt`, { force: true })
      const pictures = Array.from({ length: MOST_PER_FILE }, (_, i) => `${to}-page-${i + 1}.png`).filter((f) => fs.existsSync(f)).map((f, i) => { fs.renameSync(f, `${to}-${i + 1}.png`); return `${to}-${i + 1}.png` })
      return words.trim() || pictures.length ? { words, pictures, all: pictures.length >= pages } : null
    }
    if (/^SQLite format 3/.test(fs.readFileSync(file).subarray(0, 16).toString('latin1'))) return { words: await run('/usr/bin/sqlite3', ['-readonly', file, '.dump']), pictures: [], all: true }
    if (kind === 'zip') return { words: `It holds:\n${(await partsOf(file)).join('\n')}`, pictures: [], all: true }
    if (!document(file) || ['pages', 'numbers', 'key'].includes(kind)) return null // only a small picture of the first page can be had, and that isn't all of it
    const sheets = kind === 'xlsx' ? await readSheets(file) : null
    let words = sheets ? sheetWords(sheets) : kind === 'pptx' ? await slideWords(file) : ['docx', 'doc', 'rtf', 'odt'].includes(kind) ? await wordWords(file) : kind === 'epub' ? await bookWords(file) : ''
    const pictures = []
    let all = true, missing = []
    if (room) try {
      const start = drawn(file) && fs.statSync(file).size > 500_000 // a long table takes macOS very long, and only its start is pictured
      if (start) fs.writeFileSync(path.join(dir, path.basename(file)), fs.readFileSync(file, 'utf8').slice(0, 200_000).replace(/\n[^\n]*$/, '\n'))
      if (start) all = false
      const deck = kind === 'pptx' ? await slidePages(file, dir) : null
      if (deck) ({ all, missing } = deck)
      const pages = deck?.pages ?? await previewPages(sheets ? await filledIn(file, sheets, dir) : start ? path.join(dir, path.basename(file)) : file, dir)
      for (const page of pages) {
        const left = Math.min(room, MOST_PER_FILE) - pictures.length
        if (!left) { all = false; break }
        const shot = await withBrowser(async (browser) => {
          const shot = await photograph(browser, pathToFileURL(page).href, to, pictures.length + 1, left, ['xlsx', 'xls', 'csv', 'tsv'].includes(kind) ? 340 : deck ? 976 : 520)
          return { ...shot, text: !words && !drawn(file) ? (await browser.send('Runtime.evaluate', { expression: 'document.body.innerText', returnByValue: true })).result.value ?? '' : '' }
        })
        pictures.push(...shot.names); all &&= shot.all
        words ||= shot.text
      }
    } catch (e) { console.log(`  (no picture of ${path.basename(file)}: ${e.message})`) }
    return words.trim() || pictures.length ? { words, pictures, all: all && pictures.length > 0, ...(pictures.length && missing.length && { missing }) } : null
  } catch { return null } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) }
}

// A real file in the version itself, never where a link leads, whether that's the file or a folder on the way.
const regular = (file, copy) => { try { return fs.lstatSync(file).isFile() && fs.realpathSync(file).startsWith(fs.realpathSync(copy) + path.sep) } catch { return false } }
// Reads every file in `files` that a text comparison can't show. What it finds goes in `out`.
// `open` opens the hidden browser.
// `hasPage` says that the version is a page, which can be seen running, so no judgement hangs on a sound or a font. A document always counts.
export async function readMade(copy, files, out, { hasPage = false, from = 1, open = () => openBrowser({ limit: 180_000, step: 20_000 }) } = {}) {
  const which = files.filter((f) => (f.add === null || drawn(f.path)) && regular(path.join(copy, f.path), copy)).map((f) => f.path)
    .sort((a, b) => document(b) - document(a) || a.split('/').length - b.split('/').length || inOrder(a, b)), made = []
  if (!which.length) return made
  fs.mkdirSync(out, { recursive: true })
  let browser, room = MOST_PICTURES, mayOpen = 4
  const close = async () => { const old = browser; browser = undefined; await old?.close() }
  // One browser does all the files. If it gets stuck, a new one tries again, once for each page.
  const withBrowser = async (use) => {
    for (let again = false; ; again = true) {
      try {
        if (!browser && mayOpen-- <= 0) throw new Error('the browser keeps getting stuck')
        browser ??= await open()
        if (!browser) throw new Error('no browser')
        return await use(browser)
      } catch (e) {
        await close()
        fs.appendFileSync(path.join(out, 'browser.txt'), `${new Date().toISOString()} ${e.message}, ${Math.round(os.freemem() / 2 ** 20)} MB free, load ${os.loadavg()[0].toFixed(1)}\n`) // to find out why, if it ever happens again
        if (again || mayOpen <= 0) throw e
      }
    }
  }
  try {
    for (const [i, file] of which.entries()) {
      const r = support(file) ? null : await readFile(path.join(copy, file), path.join(out, String(from + i)), room, withBrowser)
      if (!r) { made.push({ path: file, unread: !support(file) && (document(file) || !hasPage) }); continue }
      room -= r.pictures.length
      const words = r.words.trim()
      if (words) fs.writeFileSync(path.join(out, `${from + i}.txt`), words.slice(0, MOST_WORDS))
      made.push({ path: file, ...(words && { words: `${from + i}.txt` }), pictures: r.pictures.map((f) => path.basename(f)), all: r.all && words.length <= MOST_WORDS, ...(r.missing && { missing: r.missing }) })
    }
  } finally { await close() }
  return made
}
export const unreadIn = (made = []) => made.filter((m) => m.unread).map((m) => m.path)

// The words of the documents a project already had, because judges can't open those either.
export async function readProject(copy, files, to) {
  let left = 20
  for (const f of files.filter((n) => document(n) && !drawn(n))) {
    const file = path.join(copy, f)
    if (!left || !regular(file, copy) || fs.statSync(file).size > 10 << 20) continue
    left--
    const r = await readFile(file, path.join(to, `${flat(f)}-picture`), 0, null)
    if (r?.words.trim()) { fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, `${flat(f)}.txt`), r.words.slice(0, MOST_WORDS)) }
  }
}
const flat = (file) => file.replaceAll('/', '__')

// Puts what was read of one version where a judge can open it, without a hint of whose it is. Returns the pictures.
export function lay(made = [], from, to) {
  const pictures = []
  if (made.some((m) => m.words || m.pictures?.length)) fs.mkdirSync(to, { recursive: true })
  for (const m of made) {
    if (m.words) fs.copyFileSync(path.join(from, m.words), path.join(to, `${flat(m.path)}.txt`))
    m.pictures?.forEach((p, i) => { const file = path.join(to, `${flat(m.path)}-${i + 1}.png`); fs.copyFileSync(path.join(from, p), file); pictures.push(file) })
  }
  return pictures
}
// The same for the words of a judge: what is in every one of those files. `folder` is where `lay` put them.
export function tellMade(made = [], from, folder) {
  let left = MOST_INLINE
  return made.map((m) => {
    if (!m.words && !m.pictures?.length) return `- ${m.path}: nobody could look inside this file. Say nothing about what is in it.`
    const text = m.words ? fs.readFileSync(path.join(from, m.words), 'utf8') : '', shown = text.slice(0, left)
    left -= shown.length
    const seen = m.pictures?.length ? ` How it looks: ${m.pictures.map((_, i) => `${folder}/${flat(m.path)}-${i + 1}.png`).join(', ')}${m.all ? '' : ', which show only part of it'}.${m.missing ? ` Slide${m.missing.length > 1 ? 's' : ''} ${m.missing.join(', ')} couldn’t be drawn here. That is not a fault of the file, so judge ${m.missing.length > 1 ? 'those' : 'that one'} by the words alone.` : ''}` : ' There is no picture of it, so say nothing about how it looks.'
    const cut = text.length >= MOST_WORDS ? ' Only the first part of its words could be kept.' : ''
    return `- ${m.path}${m.byMaker ? ' (from a readable copy its maker made)' : ''}:${seen}${cut}${text ? `\n<file name="${m.path}">\n${shown}${shown.length < text.length ? `\n… The rest is in ${folder}/${flat(m.path)}.txt. Read it.` : ''}\n</file>` : ''}`
  }).join('\n')
}

// ---------- When a file can't be read ----------

export const readablePrompt = (files) => `You made ${files.length === 1 ? 'this file' : 'these files'} in the current folder: ${files.join(', ')}.

Someone has to look at ${files.length === 1 ? 'it' : 'each of them'}, but can't open that kind of file. Save a copy they can read in a new folder called ${READABLE}. Name it after the file and add .pdf, .png or .txt, whichever shows it best: ${files.map((f) => `${READABLE}/${flat(f)}.pdf`).join(', ')}, for example. The copy has to show everything that is in the file, exactly as it is, mistakes included. Make it from the file itself, and add nothing. If you can't, make no copy. Don't change anything else.`

// Reads the copies its maker made. A file without one stays unread.
export async function readCopies(folder, made, out) {
  const dir = path.join(folder, READABLE), there = fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ? fs.readdirSync(dir).sort(inOrder) : []
  let from = made.length + 1
  for (const m of made.filter((x) => x.unread)) {
    const own = there.find((f) => f.startsWith(`${flat(m.path)}.`) && /\.(pdf|png|jpe?g|txt|md|csv)$/i.test(f) && regular(path.join(dir, f), dir))
    if (!own) continue
    if (/\.(txt|md|csv)$/i.test(own)) {
      const words = fs.readFileSync(path.join(dir, own), 'utf8').trim()
      if (!words) continue
      fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, `${from}.txt`), words.slice(0, MOST_WORDS))
      Object.assign(m, { unread: false, byMaker: true, words: `${from++}.txt`, pictures: [], all: true })
    } else {
      const [r] = await readMade(dir, [{ path: own, add: null }], out, { from: from++ })
      if (r && !r.unread) Object.assign(m, { ...r, path: m.path, unread: false, byMaker: true })
    }
  }
  return made
}

// ---------- For the person ----------

// What the card shows: the main file, how many there are, and the picture of it. Null if there is none to open, or if the
// result is a page: then that's what to look at. `changed` is every file it changed.
const forPage = is('html htm css scss sass less js mjs cjs jsx ts tsx vue svelte astro php erb ejs hbs')
export function toShow(made = [], changed = [], hasPage = false, request = '') {
  const files = made.filter((m) => canOpen(m.path))
  if (!files.length || (hasPage && (changed.some(forPage) || !files.some((m) => document(m.path))))) return null
  const said = request.toLowerCase().split(/[^\p{L}\p{N}]+/u), named = (m) => path.basename(m.path, path.extname(m.path)).toLowerCase().split(/[^\p{L}\p{N}]+/u).every((w) => said.includes(w))
  const byName = files.filter(named).sort((a, b) => path.basename(b.path).length - path.basename(a.path).length) // "a menu" means menu.docx, not a.docx
  const main = byName.find((m) => document(m.path)) ?? files.find((m) => document(m.path)) ?? byName[0] ?? files[0]
  return { name: path.basename(main.path), path: main.path, more: files.length - 1, picture: (!main.byMaker && main.pictures?.[0]) || null }
}
// A spare copy to open, so typing in it by accident can't change the version. Returns the file, or the folder if there are more.
export function spareCopy(copy, paths) {
  const files = paths.filter((f) => canOpen(f) && regular(path.join(copy, f), copy))
  if (!files.length) return null
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `standout-open-${process.pid}-`))
  for (const f of files) { const to = path.join(dir, f); fs.mkdirSync(path.dirname(to), { recursive: true }); copyFolder(path.join(copy, f), to) }
  return files.length === 1 ? path.join(dir, files[0]) : dir
}
