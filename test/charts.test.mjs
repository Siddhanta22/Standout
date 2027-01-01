import test from 'node:test'
import assert from 'node:assert/strict'
import { chartWords, drawChart, readChart, themeOf } from '../charts.mjs'

const theme = themeOf(['dk1', 'lt1', 'accent1', 'accent2', 'accent3'].map((n, i) => `<a:${n}><a:srgbClr val="${['112233', 'FFFFFF', '1B6B52', 'CE692F', 'EDA84C'][i]}"/></a:${n}>`).join(''))
const points = (all) => all.map((v, i) => (v === null ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join('')
const ser = (name, values, { more = '', code = 'General', names = ['Sep', 'Oct', 'Nov'] } = {}) => `<c:ser><c:tx><c:strRef><c:f>S!$B$1</c:f><c:strCache><c:pt idx="0"><c:v>${name}</c:v></c:pt></c:strCache></c:strRef></c:tx>${more}<c:cat>${points(names)}</c:cat><c:val><c:numCache><c:formatCode>${code}</c:formatCode>${points(values)}</c:numCache></c:val></c:ser>`
const axes = (val = '', cat = '') => `<c:catAx><c:delete val="0"/>${cat}</c:catAx><c:valAx><c:delete val="0"/>${val}</c:valAx>`
const chart = (kind, inner, rest = axes(), legend = '') => `<c:chartSpace><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:${kind}Chart>${inner}</c:${kind}Chart>${rest}</c:plotArea>${legend}</c:chart></c:chartSpace>`
const fill = (c) => `<c:spPr><a:solidFill>${c}</a:solidFill></c:spPr>`, labels = (what, more = '') => `<c:dLbls>${more}<c:${what} val="1"/></c:dLbls>`
const draw = (xml) => drawChart(readChart(xml, theme), 400, 240)
const bars = (svg) => [...svg.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)" fill="(#\w+)"/g)].map(([, x, y, w, h, colour]) => ({ x: +x, y: +y, w: +w, h: +h, colour }))
const said = (svg) => [...svg.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1])
export const SAMPLES = {
  lying: chart('bar', `<c:barDir val="bar"/><c:grouping val="clustered"/>${ser('Loaves', [30, 20, 10])}${labels('showVal')}`),
  stacked: chart('bar', `<c:grouping val="stacked"/><c:overlap val="100"/>${ser('A', [10, 20, 30])}${ser('B', [30, 20, 10])}${labels('showVal')}`, axes(), '<c:legend><c:legendPos val="r"/></c:legend>'),
  whole: chart('bar', `<c:grouping val="percentStacked"/><c:overlap val="100"/>${ser('A', [10, 20, 30])}${ser('B', [30, 20, 10])}`),
  below: chart('bar', `<c:grouping val="clustered"/>${ser('Change', [5, -3, 2])}${labels('showVal')}`),
  ring: chart('doughnut', `<c:holeSize val="60"/>${ser('Share', [50, 25, 25])}${labels('showPercent')}`, '', '<c:legend><c:legendPos val="l"/></c:legend>'),
  area: chart('area', `<c:grouping val="standard"/>${ser('A', [5, 9, 7])}`, axes('<c:majorGridlines/>')),
  gap: chart('line', `${ser('A', [5, null, 7])}${ser('B', [100, 120, 90])}`),
}

test('bars are as tall as their values, in the colours the file sets', () => {
  const own = (i, c) => `<c:dPt><c:idx val="${i}"/>${fill(`<a:srgbClr val="${c}"/>`)}</c:dPt>`
  const b = bars(draw(chart('bar', ser('Takings', [10, 20, 40], { more: fill('<a:schemeClr val="accent2"/>') + own(1, 'EDA84C') }))))
  assert.deepEqual(b.map((x) => x.colour), ['#CE692F', '#EDA84C', '#CE692F'])
  assert.ok(Math.abs(b[1].h / b[0].h - 2) < 0.02 && Math.abs(b[2].h / b[0].h - 4) < 0.02)
  assert.ok(b[0].x < b[1].x && b[1].x < b[2].x)
})

test('numbers are written the way the file says, and a hidden axis stays away', () => {
  const xml = (hidden) => chart('bar', `${ser('Takings', [9450, 10720, 12310])}${labels('showVal', '<c:numFmt formatCode="&quot;$&quot;#,##0" sourceLinked="0"/>')}`, `<c:catAx/><c:valAx><c:delete val="${hidden}"/></c:valAx>`)
  assert.deepEqual(said(draw(xml(1))).filter((t) => /\d/.test(t)), ['$9,450', '$10,720', '$12,310'])
  assert.ok(said(draw(xml(0))).includes('0'))
})

test('lying, stacked, whole and negative bars go where they belong', () => {
  const lying = bars(draw(SAMPLES.lying))
  assert.ok(lying[0].y > lying[2].y && lying[0].w > lying[2].w) // the first one is at the bottom
  const stacked = bars(draw(SAMPLES.stacked)).filter((b) => b.w > 10), [a, b] = [stacked[0], stacked[3]]
  assert.ok(a.x === b.x && Math.abs(b.y + b.h - a.y) < 0.2) // the second one stands on the first
  const whole = bars(draw(SAMPLES.whole)), tall = [0, 1, 2].map((i) => whole[i].h + whole[i + 3].h)
  assert.ok(tall.every((h) => Math.abs(h - tall[0]) < 0.3))
  const [up, down] = bars(draw(SAMPLES.below))
  assert.ok(Math.abs(up.y + up.h - down.y) < 0.2) // one goes up from the line, the other down
})

test('a line stops where a value is missing, unless the file joins it up', () => {
  const broken = draw(SAMPLES.gap), whole = draw(SAMPLES.gap.replace('</c:plotArea>', '</c:plotArea><c:dispBlanksAs val="span"/>')), starts = (svg) => /<path d="([^"]+)"/.exec(svg)[1].match(/M/g).length
  assert.deepEqual([starts(broken), starts(whole)], [2, 1])
})

test('a pie has a slice for every value, and its words give the value and the share', () => {
  const c = readChart(chart('pie', `${ser('Takings', [50, 25, 25])}${labels('showPercent', '<c:numFmt formatCode="0%" sourceLinked="0"/>')}`, ''), theme), svg = drawChart(c, 400, 240)
  assert.deepEqual([...svg.matchAll(/<path [^>]*fill="(#\w+)"/g)].map((m) => m[1]), ['#1B6B52', '#CE692F', '#EDA84C'])
  assert.deepEqual(said(svg), ['50%', '25%', '25%'])
  assert.match(chartWords(c), /Sep 50 \(50%\), Oct 25 \(25%\)/); assert.match(chartWords(c), /numbers on it: yes/i)
  assert.equal(draw(chart('pie', ser('All', [7, 0, 0]), '')).match(/<path/g).length, 1) // all of it, and still there
})

// The next ones are what PowerPoint and Word themselves do with such a chart.
const large = (xml, more) => drawChart(readChart(xml, theme), 787, 425, more), levels = (svg) => said(svg).filter((t) => /^-?\d+%?$/.test(t))
test('the steps of the axis are as fine as in PowerPoint', () => {
  assert.deepEqual(levels(large(chart('bar', `<c:grouping val="stacked"/>${ser('A', [30, 20, 10])}${ser('B', [10, 20, 30])}`))), ['0', '5', '10', '15', '20', '25', '30', '35', '40', '45'])
  assert.deepEqual(levels(large(chart('bar', ser('Change', [5, -3, 2])))), ['-4', '-3', '-2', '-1', '0', '1', '2', '3', '4', '5', '6'])
  assert.equal(levels(large(SAMPLES.whole)).length, 11)
})

test('names stay at the zero line, or at the bottom when the file says so', () => {
  const at = (svg, t) => +new RegExp(`y="([\\d.]+)"[^>]*>${t}<`).exec(svg)[1], low = SAMPLES.below.replace('<c:catAx><c:delete val="0"/>', '<c:catAx><c:delete val="0"/><c:tickLblPos val="low"/>')
  assert.ok(at(large(SAMPLES.below), 'Oct') < at(large(SAMPLES.below), '-2') && at(large(low), 'Oct') > at(large(low), '-4'))
})

test('the key of a pile reads from the top, an area can reach the edges, and dots have their own colour', () => {
  const key = (svg) => said(svg).filter((t) => t === 'A' || t === 'B')
  assert.deepEqual(key(large(SAMPLES.stacked)), ['B', 'A'])
  const left = (svg) => +/<path d="M([\d.]+)/.exec(svg)[1], edge = axes('<c:crossBetween val="midCat"/>')
  assert.ok(left(large(chart('area', ser('A', [5, 9, 7]), edge))) < left(large(chart('area', ser('A', [5, 9, 7])))) - 50)
  const line = (more) => large(chart('line', `${ser('A', [5, 9, 7], { more: `<c:spPr><a:ln w="38100"><a:solidFill><a:srgbClr val="A43D24"/></a:solidFill></a:ln></c:spPr>${more}` })}`))
  assert.match(line('<c:marker><c:symbol val="circle"/></c:marker>'), /<circle[^>]*fill="#1B6B52"/); assert.doesNotMatch(line(''), /<circle/)
})

test('a long name at the edge of an area is not cut off', () => {
  const svg = large(chart('area', ser('A', [5, 9, 7]).replaceAll('Nov', 'November'), axes('<c:crossBetween val="midCat"/>'))), x = +/x="([\d.]+)"[^>]*>November</.exec(svg)[1]
  assert.ok(x + 8 * 10 * 0.54 / 2 <= 787, x)
})

test('Word puts a thin line around a chart that says nothing about it', () => {
  const frame = /<path d="M0\.5 0\.5H/
  assert.match(large(SAMPLES.lying, { word: true }), frame); assert.doesNotMatch(large(SAMPLES.lying), frame)
  assert.doesNotMatch(large(SAMPLES.lying.replace('</c:chartSpace>', '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>'), { word: true }), frame)
})

test('a lighter shade of a theme colour is worked out', () => {
  const [b] = bars(draw(chart('bar', ser('A', [1], { more: fill('<a:schemeClr val="tx1"><a:lumMod val="50000"/><a:lumOff val="50000"/></a:schemeClr>') }))))
  assert.equal(b.colour, '#5991C8') // #112233 is hsl(210, 50%, 13.3%), and half of that and 50 more makes hsl(210, 50%, 56.7%)
})

test('a kind it can’t draw properly is left to macOS, and text in a file can’t become part of the picture', () => {
  for (const xml of [chart('scatter', ser('A', [1, 2, 3])), chart('bar', ser('A', [1, 2, 3]), `<c:lineChart>${ser('B', [1])}</c:lineChart>${axes()}`), chart('bar', ser('A', [1, 2]), axes('<c:scaling><c:logBase val="10"/></c:scaling>')), chart('bar', ''), chart('bar', ser('A', ['x', 'y', 'z'])), '']) assert.equal(draw(xml), null)
  const svg = draw(chart('bar', ser('&lt;script&gt;&amp;', [1, 2, 3], { names: ['&lt;b&gt;', 'b', 'c'] }), axes(), '<c:legend><c:legendPos val="b"/></c:legend>'))
  assert.doesNotMatch(svg, /<script|<b>/); assert.ok(said(svg).includes('&lt;script&gt;&amp;'))
})

test('every sample is drawn without a broken number in it', () => {
  for (const [name, xml] of Object.entries(SAMPLES)) { const svg = draw(xml); assert.ok(svg, name); assert.doesNotMatch(svg, /NaN|undefined|Infinity/, name) }
})
