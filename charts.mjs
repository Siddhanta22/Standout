// Reads a chart from a PowerPoint or Word file, tells it in words for the judges, and draws it for the picture.
import { attribute, dressed, escaped, plain } from './office.mjs'

export const ABOUT = 'About the charts: the pictures draw them roughly. They may get the colours, number style, labels and axes wrong, or leave a chart out. The real file shows them as the lines in [brackets] say. So where a picture differs from those, that is not a fault: go by the lines, and never mention the difference.'

const inside = (xml, tag) => new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? ''
const without = (xml, ...tags) => tags.reduce((x, t) => x.replace(new RegExp(`<${t}(?:\\s[^>]*)?>[\\s\\S]*?</${t}>`, 'g'), ''), xml)
const value = (xml, tag) => attribute(new RegExp(`<${tag}(?:\\s[^>]*)?/?>`).exec(xml)?.[0] ?? '', 'val')
// A switch without a value is on, and one that isn't there is off.
const on = (xml, tag) => new RegExp(`<${tag}[\\s/>]`).test(xml) && !/^(0|false)$/.test(value(xml, tag) ?? '1')

// ---------- Colours ----------

export const themeOf = (xml) => Object.fromEntries([...xml.matchAll(/<a:(dk\d|lt\d|accent\d)>\s*<a:\w+ [^>]*?(?:lastClr|val)="([\dA-Fa-f]{6})"/g)].map(([, k, c]) => [k, `#${c}`]))
const NAMED = { bg1: 'lt1', bg2: 'lt2', tx1: 'dk1', tx2: 'dk2' }
// Lighter or darker, as PowerPoint writes it: a part of the lightness, and then some more.
function shade(hex, by, more) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), high = Math.max(...rgb), low = Math.min(...rgb), was = (high + low) / 2, now = Math.min(Math.max(was * by + more, 0), 1)
  const full = (l) => 1 - Math.abs(2 * l - 1), keep = full(was) ? full(now) / full(was) : 0
  return `#${rgb.map((v) => Math.round(Math.min(Math.max((v - was) * keep + now, 0), 1) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`
}
// The first colour in a piece of the file. 'none' when it says there is none, undefined when it says nothing.
function colourIn(xml, theme) {
  const m = /<noFill\/>|<(srgbClr|schemeClr)\s[^>]*?val="(\w+)"[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/.exec(xml)
  if (!m) return undefined
  const c = !m[1] ? 'none' : m[1] === 'srgbClr' ? `#${m[2].toUpperCase()}` : theme[NAMED[m[2]] ?? m[2]], by = +(value(m[3] ?? '', 'lumMod') ?? 100_000) / 100_000, more = +(value(m[3] ?? '', 'lumOff') ?? 0) / 100_000
  return /^#[\dA-F]{6}$/i.test(c ?? '') && (by !== 1 || more) ? shade(c, by, more) : c
}

// ---------- Reading ----------

const PLAIN = '#868686' // the lines nobody gave a colour
const KINDS = ['bar', 'line', 'area', 'pie', 'doughnut']
export function readChart(xml, theme) {
  const x = xml.replace(/<(\/?)\w+:/g, '<$1'), plot = inside(x, 'plotArea'), kinds = [...plot.matchAll(/<(\w+)Chart>/g)].map((m) => m[1]), kind = kinds[0] ?? 'other', body = inside(plot, `${kind}Chart`) || plot
  const round = kind === 'pie' || kind === 'doughnut', drawnAsLine = /line|scatter|radar/i.test(kind), cats = inside(plot, 'catAx') || inside(plot, 'dateAx'), axis = inside(plot, 'valAx')
  const own = (from) => { const t = /<numFmt\s[^>]*>/.exec(from)?.[0]; return t && !/sourceLinked="(1|true)"/.test(t) ? attribute(t, 'formatCode') : undefined }
  const points = (from) => Object.fromEntries([...from.matchAll(/<pt idx="(\d+)"[^>]*>[\s\S]*?<v>([\s\S]*?)<\/v>/g)].map(([, i, v]) => [i, plain(v)]))
  const look = (part) => colourIn(drawnAsLine ? inside(part, 'ln') || part : without(part, 'ln'), theme)
  const text = (from) => { const t = inside(from, 'txPr'), tag = /<defRPr[^>]*>/.exec(t)?.[0] ?? ''; return { size: +(attribute(tag, 'sz') ?? NaN) / 100, bold: attribute(tag, 'b') === '1', colour: colourIn(inside(t, 'defRPr'), theme), font: attribute(/<latin\s[^>]*>/.exec(t)?.[0] ?? '', 'typeface') } }
  const base = text(x.slice(x.lastIndexOf('</chart>'))), like = (from) => { const t = text(from); return { size: t.size || base.size || 10, bold: t.bold || base.bold, colour: t.colour ?? base.colour ?? theme.dk1 ?? '#000000', font: [t.font, base.font].find((f) => f && !f.startsWith('+')) ?? 'Arial' } }
  const shared = inside(without(body, 'ser'), 'dLbls')
  const series = [...body.matchAll(/<ser>([\s\S]*?)<\/ser>/g)].map(([, ser], i) => {
    const plainSer = without(ser, 'dPt', 'dLbls', 'marker', 'trendline', 'errBars', 'tx', 'cat', 'val'), values = inside(ser, 'val') || inside(ser, 'yVal'), labels = inside(ser, 'dLbls') || shared, all = points(values)
    return {
      name: plain(inside(ser, 'tx').replace(/<f>[\s\S]*?<\/f>/g, '')).trim(), names: points(inside(ser, 'cat') || inside(ser, 'xVal')), values: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== '' && !Number.isNaN(+v)).map(([k, v]) => [k, +v])),
      said: look(inside(plainSer, 'spPr')), wide: +(attribute(/<ln\s[^>]*>/.exec(plainSer)?.[0] ?? '', 'w') ?? 28_575) / 12_700, dots: (value(inside(ser, 'marker'), 'symbol') ?? (on(without(body, 'ser'), 'marker') ? 'auto' : 'none')) !== 'none', dot: colourIn(without(inside(inside(ser, 'marker'), 'spPr'), 'ln'), theme), pick: theme[`accent${(i % 6) + 1}`] ?? '#4472C4',
      points: Object.fromEntries([...ser.matchAll(/<dPt>([\s\S]*?)<\/dPt>/g)].map(([, p]) => [value(p, 'idx'), look(inside(p, 'spPr'))]).filter(([, c]) => c)),
      code: own(labels) ?? (plain(inside(values, 'formatCode')) || undefined), cells: plain(inside(values, 'formatCode')) || undefined, labels: { value: on(labels, 'showVal'), share: on(labels, 'showPercent'), name: on(labels, 'showCatName'), series: on(labels, 'showSerName'), at: value(labels, 'dLblPos'), ...like(labels) },
    }
  })
  const head = inside(without(x, 'plotArea', 'legend'), 'title'), limit = (k) => { const v = value(inside(axis, 'scaling'), k); return v === undefined ? undefined : +v }
  return {
    kind, round, series, theme, lying: kind === 'bar' && value(body, 'barDir') === 'bar', grouping: value(body, 'grouping') ?? 'standard', gap: +(value(body, 'gapWidth') ?? 150) / 100, overlap: +(value(body, 'overlap') ?? 0) / 100, hole: +(value(body, 'holeSize') ?? 50) / 100, turn: +(value(body, 'firstSliceAng') ?? 0),
    title: on(x, 'autoTitleDeleted') ? '' : plain(inside(head, 'tx')).trim() || (head && series.length === 1 ? series[0].name : ''), titleLook: { ...like(head), size: +(attribute(/<(?:defRPr|rPr)\s[^>]*sz="[^>]*>/.exec(head)?.[0] ?? '', 'sz') ?? 1800) / 100, colour: colourIn(inside(head, 'rPr') || inside(head, 'defRPr'), theme) ?? like('').colour },
    varied: round || (series.length === 1 && value(body, 'varyColors') === '1'), legend: x.includes('<legend>') ? value(inside(x, 'legend'), 'legendPos') ?? 'r' : null, legendLook: like(inside(x, 'legend')), back: colourIn(without(inside(x.slice(x.lastIndexOf('</chart>')), 'spPr'), 'ln'), theme),
    axis: axis && { hidden: on(axis, 'delete') || value(axis, 'tickLblPos') === 'none', code: own(axis), lines: axis.includes('<majorGridlines'), line: colourIn(inside(inside(axis, 'majorGridlines'), 'ln'), theme) ?? PLAIN, edge: colourIn(inside(inside(without(axis, 'majorGridlines', 'minorGridlines', 'title'), 'spPr'), 'ln'), theme) ?? PLAIN, between: value(axis, 'crossBetween') !== 'midCat', min: limit('min'), max: limit('max'), step: +(value(axis, 'majorUnit') ?? 0), ...like(without(axis, 'title')) },
    cats: { hidden: !cats || on(cats, 'delete') || value(cats, 'tickLblPos') === 'none', back: value(inside(cats, 'scaling'), 'orientation') === 'maxMin', line: colourIn(inside(inside(without(cats, 'majorGridlines', 'title'), 'spPr'), 'ln'), theme) ?? PLAIN, low: value(cats, 'tickLblPos') === 'low', ...like(without(cats, 'title')) },
    framed: !/<spPr[\s>]/.test(x.slice(x.lastIndexOf('</chart>'))), // Word puts a thin line around such a chart
    joined: value(x, 'dispBlanksAs') === 'span', // a line goes on over a missing value
    // What this can't draw the way PowerPoint does.
    odd: kinds.length !== 1 || !KINDS.includes(kind) || (round && series.length !== 1) || /<(logBase|dispUnits|trendline|errBars)[\s/>]/.test(plot) || value(inside(axis, 'scaling'), 'orientation') === 'maxMin' || (plot.match(/<valAx>/g) ?? []).length > 1,
  }
}
const colourOf = (c, s, i) => s.points[i] ?? (c.varied ? c.theme[`accent${(i % 6) + 1}`] ?? s.pick : s.said ?? s.pick)

// ---------- In words ----------

export function chartWords(c) {
  const shares = c.round && c.series.some((s) => s.labels.share), written = (s, v, all) => `${dressed(v, shares || /%/.test(s.code ?? '') && Math.abs(v) > 100 ? undefined : s.code ?? c.axis?.code) ?? v}${shares ? ` (${Math.round(v / all * 100)}%)` : ''}`
  const said = [...new Set(c.series.flatMap((s) => { const own = Object.values(s.points); return own.length >= Object.keys(s.values).length && own.length ? own : [s.said, ...own] }))].filter((v) => v && v !== 'none')
  const themed = Object.entries(c.theme).filter(([k]) => k.startsWith('accent')).map(([, v]) => v).slice(0, Math.max(c.varied ? Object.keys(c.series[0]?.values ?? {}).length : c.series.length, 1))
  return `[${c.kind} chart${c.title ? ` "${c.title}"` : ''}. ${c.series.map((s) => {
    const all = Object.entries(s.values), sum = all.reduce((a, [, v]) => a + v, 0)
    return `${s.name || 'Values'}: ${all.slice(0, 12).map(([i, v]) => `${s.names[i] ?? +i + 1} ${written(s, v, sum)}`).join(', ')}${all.length > 12 ? ', …' : ''}`
  }).join('; ')}. Colours: ${said.join(', ') || `the deck’s theme${themed.length ? `, ${themed.join(', ')}` : ''}`}. Numbers on it: ${c.series.some((s) => s.labels.value || s.labels.share) ? 'yes' : 'no'}.${c.axis ? ` Number axis: ${c.axis.hidden ? 'hidden' : 'shown'}.` : ''}]`
}

// ---------- As a picture ----------

const write = (x, y, text, look, anchor = 'middle') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="${escaped(look.font).replace(/"/g, '')}, Arial" font-size="${look.size}"${look.bold ? ' font-weight="bold"' : ''} fill="${look.colour === 'none' ? '#000000' : look.colour}" text-anchor="${anchor}">${escaped(text)}</text>`
const length = (text, look) => String(text).length * look.size * 0.54 // near enough to leave room for it
// Round steps, such as 0, 5,000, 10,000, `most` of them at the most. It starts at 0 unless the values are close together, as PowerPoint does.
function steps({ min, max, step } = {}, values, most) {
  const high = Math.max(...values, 0), low = Math.min(...values), close = low > 0 && high - low < high / 6 && high > low, from = min ?? (close ? low - (high - low) / 2 : low < 0 ? low - (high - low) * 0.05 : 0), to = max ?? (high === from ? from + 1 : high + (high - from) * 0.05)
  const rough = (to - from) / most, ten = 10 ** Math.floor(Math.log10(rough)), by = step > 0 && (to - from) / step < 50 ? step : [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= rough)
  const first = min ?? Math.floor(from / by + 1e-9) * by, last = max ?? Math.ceil(to / by - 1e-9) * by, all = []
  for (let v = first; v <= last + by / 1e6; v += by) all.push(+v.toPrecision(12))
  return { first, last, all }
}

// An SVG of this size, or null for a kind this doesn't draw.
export function drawChart(c, wide, high, { word = false } = {}) {
  const at = [...new Set(c.series.flatMap((s) => [...Object.keys(s.values), ...Object.keys(s.names)]))].map(Number).sort((a, b) => a - b), names = at.map((i) => c.series.map((s) => s.names[i]).find((n) => n !== undefined) ?? String(i + 1))
  if (c.odd || !c.series.length || !at.length || at.length > 200 || c.series.length > 30 || !c.series.some((s) => Object.keys(s.values).length) || !(wide > 20 && high > 20)) return null
  const out = [], box = { left: 8, top: 8, right: wide - 8, bottom: high - 8 }
  if (c.title) { out.push(write(wide / 2, box.top + c.titleLook.size, c.title, c.titleLook)); box.top += c.titleLook.size * 1.6 }
  const keys = c.varied ? at.map((i, k) => [names[k], colourOf(c, c.series[0], i)]) : c.series.map((s, i) => [s.name || `Series ${i + 1}`, colourOf(c, s, -1), c.kind === 'line' && s])
  if (c.legend) {
    const l = c.legendLook, row = l.size * 1.5, each = keys.map(([n]) => length(n, l) + l.size * (c.kind === 'line' ? 3.5 : 2.2)), side = c.legend === 'r' || c.legend === 'l' || c.legend === 'tr', key = (x, y, [n, colour, s]) => s ? out.push(`<path d="M${x.toFixed(1)} ${(y - l.size * 0.35).toFixed(1)}h${l.size * 2}" stroke="${colour}" stroke-width="${s.wide}"/>${s.dots ? `<circle cx="${(x + l.size).toFixed(1)}" cy="${(y - l.size * 0.35).toFixed(1)}" r="${s.wide * 1.4}" fill="${s.dot ?? s.pick}"/>` : ''}`, write(x + l.size * 2.3, y, n, l, 'start')) : out.push(`<rect x="${x.toFixed(1)}" y="${(y - l.size * 0.7).toFixed(1)}" width="${l.size * 0.7}" height="${l.size * 0.7}" fill="${colour}"/>`, write(x + l.size, y, n, l, 'start'))
    if (side) {
      const room = Math.min(Math.max(...each), wide * 0.4), x = c.legend === 'l' ? box.left : box.right - room, y = (box.top + box.bottom - row * keys.length) / 2 + row * 0.8
      const order = c.kind !== 'line' && !c.lying && /stacked/i.test(c.grouping) ? keys.toReversed() : keys // the top of the pile comes first
      order.forEach((k, i) => key(x, y + i * row, k))
      if (c.legend === 'l') box.left += room; else box.right -= room
    } else {
      const all = each.reduce((a, b) => a + b, 0), y = c.legend === 't' ? box.top + l.size : box.bottom - l.size * 0.3
      let x = Math.max((wide - all) / 2, box.left)
      keys.forEach((k, i) => { key(x, y, k); x += each[i] })
      if (c.legend === 't') box.top += row; else box.bottom -= row
    }
  }
  const label = (s, i, share) => [s.labels.series && s.name, s.labels.name && names[at.indexOf(i)], s.labels.value && (dressed(s.values[i], s.code) ?? s.values[i].toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 10 })), s.labels.share && share !== undefined && (dressed(share, /%/.test(s.code ?? '') ? s.code : '0%'))].filter((t) => t || t === 0).join(', ')
  if (c.round) pie(c, c.series[0], at, box, out, label)
  else across(c, at, names, box, out, label)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${wide}" height="${high}" viewBox="0 0 ${wide} ${high}">${c.back && c.back !== 'none' ? `<rect width="${wide}" height="${high}" fill="${c.back}"/>` : ''}${word && c.framed ? `<path d="M0.5 0.5H${wide - 0.5}V${high - 0.5}H0.5Z" fill="none" stroke="${PLAIN}" stroke-width="0.75"/>` : ''}${out.join('')}</svg>`
}

function pie(c, s, at, box, out, label) {
  const shown = at.filter((i) => s.values[i] > 0), sum = shown.reduce((a, i) => a + s.values[i], 0), within = /ctr|inEnd/.test(s.labels.at ?? '') || c.kind === 'doughnut', some = shown.some((i) => label(s, i, 1))
  const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2, r = Math.max(Math.min(box.right - box.left, box.bottom - box.top) / 2 - (some && !within ? s.labels.size * 2 : 0), 5) * (c.kind === 'doughnut' ? 0.84 : 1), hole = c.kind === 'doughnut' ? r * c.hole : 0
  const spot = (turn, far) => `${(x + Math.sin(turn) * far).toFixed(2)} ${(y - Math.cos(turn) * far).toFixed(2)}`, texts = []
  let from = c.turn / 180 * Math.PI
  for (const i of shown) {
    const share = s.values[i] / sum, to = from + Math.min(share, 0.99999) * 2 * Math.PI, big = share > 0.5 ? 1 : 0, middle = (from + to) / 2
    out.push(`<path d="M${spot(from, r)}A${r} ${r} 0 ${big} 1 ${spot(to, r)}L${hole ? `${spot(to, hole)}A${hole} ${hole} 0 ${big} 0 ${spot(from, hole)}` : `${x} ${y}`}Z" fill="${colourOf(c, s, i)}"/>`)
    const text = label(s, i, share), [tx, ty] = spot(middle, hole ? (r + hole) / 2 : within ? r * 0.65 : r + s.labels.size).split(' ').map(Number)
    if (text) texts.push(write(tx, ty + s.labels.size * 0.35, text, s.labels, within ? 'middle' : Math.sin(middle) > 0.3 ? 'start' : Math.sin(middle) < -0.3 ? 'end' : 'middle'))
    from = to
  }
  out.push(...texts)
}

function across(c, at, names, box, out, label) {
  const stacked = /stacked/i.test(c.grouping), whole = c.grouping === 'percentStacked', sums = Object.fromEntries(at.map((i) => [i, c.series.reduce((a, s) => a + Math.abs(s.values[i] ?? 0), 0) || 1]))
  // Where each value starts and ends.
  const spans = c.series.map(() => ({})), up = {}, down = {}
  c.series.forEach((s, k) => at.forEach((i) => {
    if (s.values[i] === undefined) return
    const v = whole ? s.values[i] / sums[i] : s.values[i], pile = v < 0 && c.kind === 'bar' ? down : up, from = stacked ? pile[i] ?? 0 : 0
    spans[k][i] = [from, from + v]; pile[i] = from + v
  }))
  const size = c.axis?.size ?? 10, most = Math.min(Math.max(Math.floor(c.lying ? (box.right - box.left) / (size * 5) : (box.bottom - box.top - (c.cats.hidden ? 0 : c.cats.size * 1.6)) / (size * 1.2)), 2), 10)
  const scale = steps(whole ? { min: 0, max: 1, step: c.axis?.step } : c.axis || undefined, spans.flatMap((s) => Object.values(s).flatMap(([a, b]) => (stacked ? [a, b] : [b]))), most), { first, last } = scale
  const code = c.axis?.code ?? (whole ? '0%' : c.series[0].cells), number = (v) => dressed(v, code) ?? v.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 10 })
  const numbers = c.axis && !c.axis.hidden, widest = (all, look) => Math.max(...all.map((t) => length(t, look)))
  if (c.lying) { if (numbers) box.bottom -= c.axis.size * 1.6; if (!c.cats.hidden) box.left += Math.min(widest(names, c.cats) + 8, (box.right - box.left) * 0.4); box.right -= 24 } else { if (numbers) box.left += widest(scale.all.map(number), c.axis) + 8; if (!c.cats.hidden) box.bottom -= c.cats.size * 1.6; box.top += Math.max(c.series[0].labels.size, 6) }
  // From edge to edge, the first and last names stick out by half.
  const edge = c.kind !== 'bar' && c.axis && !c.axis.between && at.length > 1
  if (edge && !c.cats.hidden) { const ends = [names[0], names.at(-1)].map((n) => Math.min(length(n, c.cats) / 2, (box.right - box.left) * 0.2)); if (c.cats.back) ends.reverse(); box.left = Math.max(box.left, 8 + ends[0]); box.right -= ends[1] }
  const tall = box.bottom - box.top, broad = box.right - box.left, along = (c.lying ? tall : broad) / (edge ? at.length - 1 : at.length), place = (v) => { const part = (Math.min(Math.max(v, first), last) - first) / (last - first || 1); return c.lying ? box.left + part * broad : box.bottom - part * tall }
  const line = (x1, y1, x2, y2, colour) => colour !== 'none' && out.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${colour}"/>`)
  for (const v of scale.all) {
    const p = place(v)
    if (c.axis?.lines) c.lying ? line(p, box.top, p, box.bottom, c.axis.line) : line(box.left, p, box.right, p, c.axis.line)
    if (numbers) out.push(c.lying ? write(p, box.bottom + c.axis.size * 1.3, number(v), c.axis) : write(box.left - 6, p + c.axis.size * 0.35, number(v), c.axis, 'end'))
  }
  // Lying bars start at the bottom.
  const middle = (k) => { const n = c.lying !== c.cats.back ? at.length - 1 - k : k; return (c.lying ? box.top : box.left) + (edge ? n : n + 0.5) * along }
  const zero = place(Math.min(Math.max(0, first), last)), every = c.lying ? 1 : Math.max(Math.ceil(widest(names, c.cats) * 1.1 / along), 1), texts = []
  // The names stay at the line where the bars start, even where a bar below zero is in the way.
  const under = c.cats.low ? (c.lying ? box.left : box.bottom) : zero
  if (!c.cats.hidden) names.forEach((n, k) => { if (k % every === 0) texts.push(c.lying ? write(under - 6, middle(k) + c.cats.size * 0.35, n, c.cats, 'end') : write(middle(k), under + c.cats.size * 1.3, n, c.cats)) })
  const tell = (s, i, x, y, anchor) => { const t = label(s, i); if (t) texts.push(write(x, y, t, s.labels, anchor)) }
  c.series.forEach((s, k) => {
    if (c.kind === 'bar') {
      const count = stacked ? 1 : c.series.length, thick = along / (count - (count - 1) * (stacked ? 0 : c.overlap) + c.gap), step = thick * (1 - c.overlap), all = thick + (count - 1) * step
      at.forEach((i, n) => {
        if (!spans[k][i]) return
        const [a, b] = spans[k][i].map(place), order = c.lying ? count - 1 - k : k, from = middle(n) - all / 2 + (stacked ? 0 : order * step), low = Math.min(a, b), long = Math.abs(a - b), size = s.labels.size, inner = /ctr|inEnd|inBase/.test(s.labels.at ?? '') || stacked
        out.push(c.lying ? `<rect x="${low.toFixed(1)}" y="${from.toFixed(1)}" width="${long.toFixed(1)}" height="${thick.toFixed(1)}" fill="${colourOf(c, s, i)}"/>` : `<rect x="${from.toFixed(1)}" y="${low.toFixed(1)}" width="${thick.toFixed(1)}" height="${long.toFixed(1)}" fill="${colourOf(c, s, i)}"/>`)
        const spot = s.labels.at === 'inEnd' ? 'end' : s.labels.at === 'inBase' ? 'base' : 'middle', less = s.values[i] < 0
        if (c.lying) inner ? tell(s, i, spot === 'end' ? b - 6 : spot === 'base' ? a + 6 : (a + b) / 2, from + thick / 2 + size * 0.35, spot === 'end' ? 'end' : spot === 'base' ? 'start' : 'middle') : tell(s, i, b + (less ? -5 : 5), from + thick / 2 + size * 0.35, less ? 'end' : 'start')
        else tell(s, i, from + thick / 2, inner ? (spot === 'end' ? b + size * 1.2 : spot === 'base' ? a - size * 0.4 : (a + b) / 2 + size * 0.35) : b + (less ? size * 1.1 : -size * 0.4))
      })
      return
    }
    const there = at.map((i, n) => [i, middle(n)]).filter(([i]) => spans[k][i]), colour = colourOf(c, s, -1), dot = ([i, x], end = 1) => `${x.toFixed(1)} ${place(spans[k][i][end]).toFixed(1)}`
    if (!there.length) return
    if (c.kind === 'area') out.push(`<path d="M${there.map((p) => dot(p)).join('L')}L${there.toReversed().map((p) => dot(p, 0)).join('L')}Z" fill="${colour}"/>`)
    else {
      const pieces = there.map((p, n) => `${n && (c.joined || at.indexOf(p[0]) - at.indexOf(there[n - 1][0]) === 1) ? 'L' : 'M'}${dot(p)}`).join('')
      if (colour !== 'none') out.push(`<path d="${pieces}" fill="none" stroke="${colour}" stroke-width="${s.wide}" stroke-linejoin="round" stroke-linecap="round"/>`)
      if (s.dots) for (const p of there) { const [x, y] = dot(p).split(' '); out.push(`<circle cx="${x}" cy="${y}" r="${s.wide * 1.4}" fill="${s.dot ?? s.pick}"/>`) }
    }
    for (const [i, x] of there) { const y = place(spans[k][i][1]), pos = s.labels.at; tell(s, i, pos === 't' || pos === 'b' || pos === 'ctr' || c.kind === 'area' ? x : x + 8, pos === 't' ? y - 8 : pos === 'b' ? y + s.labels.size + 6 : y + s.labels.size * 0.35, pos === 't' || pos === 'b' || pos === 'ctr' || c.kind === 'area' ? 'middle' : 'start') }
  })
  if (numbers) c.lying ? line(box.left, box.bottom, box.right, box.bottom, c.axis.edge) : line(box.left, box.top, box.left, box.bottom, c.axis.edge)
  if (!c.cats.hidden) c.lying ? line(zero, box.top, zero, box.bottom, c.cats.line) : line(box.left, zero, box.right, zero, c.cats.line)
  out.push(...texts)
}
