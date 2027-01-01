import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openBrowser } from '../browser.mjs'
import { canOpen, dressed, lay, readCopies, readMade, readProject, spareCopy, tellMade, toShow, unreadIn, workOut } from '../reading.mjs'
import { SYSTEM, findBrowser } from '../system.mjs'

const mac = { skip: SYSTEM !== 'mac' || !findBrowser() }
const folder = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'both-read-')))
const put = (dir, files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text) } }
const zipped = (dir, name, parts) => { const from = folder(); put(from, parts); execFileSync('/usr/bin/zip', ['-qr', path.join(dir, name), '.'], { cwd: from }) }
const binary = (...paths) => paths.map((p) => ({ path: p, add: null }))
const word = (dir, name, html) => { const from = path.join(folder(), 'a.html'); fs.writeFileSync(from, html); execFileSync('/usr/bin/textutil', ['-convert', 'docx', from, '-output', path.join(dir, name)]) }

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACK = 'http://schemas.openxmlformats.org/package/2006'
const sheet = (cells) => `<worksheet ${NS}><sheetData>${Object.entries(cells).map(([r, row]) => `<row r="${r}">${row}</row>`).join('')}</sheetData></worksheet>`
const workbook = (dir, name) => zipped(dir, name, {
  '[Content_Types].xml': `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`,
  '_rels/.rels': `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<workbook ${NS}><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/><sheet name="Notes &amp; more" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/worksheet" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  'xl/sharedStrings.xml': `<sst ${NS}><si><t>Lemon &amp; lime</t></si></sst>`,
  'xl/worksheets/sheet1.xml': sheet({ 1: '<c r="A1" t="s"><v>0</v></c><c r="B1"><v>8</v></c><c r="C1"><v>20</v></c><c r="D1"><f>C1-B1</f></c>', 2: '<c r="D2"><f>SUM(D1:D1)*2</f><v></v></c><c r="E2"><f>TODAY()</f></c>' }),
  'xl/worksheets/sheet2.xml': sheet({ 1: '<c r="A1"><f>Prices!D2</f></c>' }),
})

test('formulas nobody has worked out yet: the simple ones are done, the rest are left alone', () => {
  const cells = { A1: 2, A2: 3, A3: 'three', B1: 10 }, at = (_, c) => cells[c], does = (f) => workOut(f, at, 'S')
  assert.deepEqual(['A1+A2*B1', '(A1+A2)*B1', 'SUM(A1:A3)', 'AVERAGE(A1:A2)', 'MAX(A1:A2,7)', 'ROUND(B1/A2,2)', 'A1*50%', "SUM('My sheet'!A1:A2)", 'B1-A1-A2', '0.1+0.2', 'ROUNDUP(B1/A2,1)', '-A1+B1', 'C9+1'].map(does), [32, 50, 5, 2.5, 7, 3.33, 1, 5, 5, 0.3, 3.4, 8, 1])
  assert.deepEqual(['IF(A1>1,"good","bad")', 'IF(ISNUMBER(A3),1,"")', 'A1/0', 'IFERROR(A1/0,"-")', 'A3+1', 'A3&" cakes"', 'COUNTIF(A1:A3,">2")', 'SUMIF(A1:A3,"three",B1:B3)', 'SUMPRODUCT(A1:A2,A1:A2)', 'A3="THREE"', 'IF(A1=0,0,B1/A1)'].map(does), ['good', '', '#DIV/0!', '-', '#VALUE!', 'three cakes', 1, 0, 13, 'TRUE', 5])
  assert.deepEqual(['TODAY()', 'A1+', 'NOPE', 'VLOOKUP(A1,A1:B1,2)', 'A1/(1-\\$A\\$2)'].map(does), Array(5).fill(undefined))
})

test('numbers are told the way they look', () => {
  assert.deepEqual([[22.5, '£#,##0.00'], [1234.5, '"$"#,##0'], [0.6, '0%'], [-1.5, '+#,##0.00;-#,##0.00;0.00'], [0.5, '+#,##0.00;-#,##0.00;0.00'], [-3, '#,##0.00'], [9, '[$€-407]0.00'], [9, 'General'], [9, 'dd/mm'], [9, '# ?/?']].map(([v, f]) => dressed(v, f)), ['£22.50', '$1,235', '60%', '-1.50', '+0.50', '-3.00', '€9.00', undefined, undefined, undefined])
})

test('a spreadsheet: every sheet, with formulas and what they come to, and the file itself unchanged', mac, async () => {
  const dir = folder(), out = folder()
  workbook(dir, 'prices.xlsx')
  const before = fs.readFileSync(path.join(dir, 'prices.xlsx')), [m] = await readMade(dir, binary('prices.xlsx'), out)
  assert.equal(fs.readFileSync(path.join(out, m.words), 'utf8'), 'Sheet "Prices"\nA1: Lemon & lime | B1: 8 | C1: 20 | D1: =C1-B1 → 12\nD2: =SUM(D1:D1)*2 → 24 | E2: =TODAY()\n\nSheet "Notes & more" (hidden)\nA1: =Prices!D2 → 24')
  assert.ok(m.pictures.length >= 1 && m.all)
  assert.deepEqual(fs.readFileSync(path.join(dir, 'prices.xlsx')), before)
  assert.deepEqual(fs.readdirSync(dir), ['prices.xlsx'])
})

test('Word files, PDFs, drawings and pictures are read, and a link to somewhere else never is', mac, async () => {
  const dir = folder(), out = folder()
  word(dir, 'menu.docx', '<h1>Cake menu</h1><p>Carrot $22</p>')
  fs.copyFileSync(path.join(import.meta.dirname, 'menu.pdf'), path.join(dir, 'old.pdf'))
  put(dir, { 'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><circle r="4"/></svg>', 'broken.docx': 'not a real one' })
  fs.symlinkSync(path.join(dir, 'menu.docx'), path.join(dir, 'link.docx'))
  const made = await readMade(dir, [...binary('menu.docx', 'old.pdf', 'broken.docx', 'link.docx'), { path: 'logo.svg', add: 1 }, { path: 'app.py', add: 3 }], out), by = Object.fromEntries(made.map((m) => [m.path, m]))
  assert.deepEqual(Object.keys(by).sort(), ['broken.docx', 'logo.svg', 'menu.docx', 'old.pdf'])
  assert.match(fs.readFileSync(path.join(out, by['menu.docx'].words), 'utf8'), /Cake menu\s+Carrot \$22/)
  assert.match(fs.readFileSync(path.join(out, by['old.pdf'].words), 'utf8'), /Rye loaf \$9/)
  assert.deepEqual([by['menu.docx'].pictures.length, by['old.pdf'].pictures.length, by['logo.svg'].pictures.length, unreadIn(made)], [1, 2, 1, ['broken.docx']])
  const to = path.join(folder(), 'A')
  assert.equal(lay(made, out, to).length, 4)
  assert.ok(fs.existsSync(path.join(to, 'menu.docx.txt')) && fs.existsSync(path.join(to, 'old.pdf-2.png')))
  const told = tellMade(made, out, 'both-results/A')
  assert.match(told, /Carrot \$22/); assert.match(told, /both-results\/A\/old\.pdf-2\.png/); assert.match(told, /broken\.docx: nobody could look inside/)
})

test('a link to a folder somewhere else is never followed, for reading or opening', async () => {
  const dir = folder(), private_ = folder()
  put(private_, { 'secret.csv': 'a,b' })
  fs.symlinkSync(private_, path.join(dir, 'out'))
  assert.deepEqual(await readMade(dir, binary('out/secret.csv'), folder()), [])
  assert.equal(spareCopy(dir, ['out/secret.csv']), null)
})

test('a broken file is unread rather than half read, and other ways of writing a sheet work', mac, async () => {
  const dir = folder(), out = folder(), parts = (sheetXml, p = '') => ({ 'xl/workbook.xml': `<${p}workbook ${NS}><${p}sheets><${p}sheet name="S" r:id="a"/></${p}sheets></${p}workbook>`, 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/></Relationships>', 'xl/worksheets/sheet1.xml': sheetXml })
  zipped(dir, 'cut.xlsx', parts('<worksheet><sheetData><row><c r="A1"><v>1</v></c><c r="A2"'))
  zipped(dir, 'x.xlsx', parts('<x:worksheet><x:sheetData><x:row><x:c r="A1"><x:v>7</x:v></x:c></x:row></x:sheetData></x:worksheet>', 'x:'))
  put(dir, { 'zero.docx': '', 'long.csv': `a,b\n${'cake,1\n'.repeat(200_000)}` })
  const by = Object.fromEntries((await readMade(dir, binary('cut.xlsx', 'x.xlsx', 'zero.docx', 'long.csv'), out)).map((m) => [m.path, m]))
  assert.deepEqual([by['cut.xlsx'].unread, by['zero.docx'].unread, by['long.csv'].all], [true, true, false])
  assert.match(fs.readFileSync(path.join(out, by['x.xlsx'].words), 'utf8'), /A1: 7/)
})

test('text too long for a judge’s message says where the rest is', () => {
  const out = folder()
  fs.writeFileSync(path.join(out, '1.txt'), 'x'.repeat(70_000))
  assert.match(tellMade([{ path: 'a/long.docx', words: '1.txt', pictures: [], all: false }], out, 'both-results/B'), /The rest is in both-results\/B\/a__long\.docx\.txt\. Read it\./)
})

test('a document nobody can read always counts, but a sound in a page doesn’t', async () => {
  const dir = folder()
  put(dir, { 'poster.pages': 'x', 'ding.mp3': 'x', 'a.woff2': 'x' })
  const files = binary('poster.pages', 'ding.mp3', 'a.woff2')
  assert.deepEqual(unreadIn(await readMade(dir, files, folder())), ['poster.pages', 'ding.mp3'])
  assert.deepEqual(unreadIn(await readMade(dir, files, folder(), { hasPage: true })), ['poster.pages'])
})

test('a readable copy from its maker stands in for the file, and only for that one', async () => {
  const dir = folder(), out = folder(), made = [{ path: 'a/poster.pages', unread: true }, { path: 'b.key', unread: true }]
  assert.deepEqual(unreadIn(await readCopies(dir, structuredClone(made), out)), ['a/poster.pages', 'b.key'])
  put(dir, { 'both-readable/a__poster.pages.txt': 'Sale today', 'both-readable/other.txt': 'no' })
  await readCopies(dir, made, out)
  assert.deepEqual(unreadIn(made), ['b.key'])
  assert.match(tellMade(made, out, 'x'), /poster\.pages \(from a readable copy its maker made\)[\s\S]*Sale today/)
})

test('a price list in Word keeps its prices on the right, and its table as wide as in Word', mac, async () => {
  const dir = folder(), out = folder(), row = (tabs, a, b) => `<w:p><w:pPr>${tabs}</w:pPr><w:r><w:t>${a}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>${b}</w:t></w:r></w:p>`, W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
  const make = (name, tabs, body = row(tabs, 'Carrot &amp; nut', '$22')) => zipped(dir, name, {
    '[Content_Types].xml': `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `<w:document ${W}><w:body>${body}</w:body></w:document>` })
  make('right.docx', '<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9000"/></w:tabs>'); make('plain.docx', '')
  const table = (wide) => `<w:tbl><w:tblPr><w:tblW w:w="${wide * 2}" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="${wide}"/><w:gridCol w:w="${wide}"/></w:tblGrid><w:tr>${['Carrot', '$22'].map((t) => `<w:tc><w:tcPr><w:tcW w:w="${wide}" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr></w:tbl><w:p/>`
  make('table-a.docx', '', table(2000)); make('table-b.docx', '', table(4500))
  const made = await readMade(dir, binary('plain.docx', 'right.docx', 'table-a.docx', 'table-b.docx'), out), sizes = made.map((m) => fs.readFileSync(path.join(out, m.pictures[0])))
  assert.deepEqual(made.map((m) => m.pictures.length), [1, 1, 1, 1])
  assert.notDeepEqual(sizes[0], sizes[1])
  assert.notDeepEqual(sizes[2], sizes[3])
})

test('a Word page keeps its size, colour, border and cell spacing', mac, async () => {
  const dir = folder(), out = folder(), W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', side = (s) => `<w:${s} w:val="single" w:sz="48" w:space="24" w:color="FF0000"/>`
  const make = (name, before, frame) => zipped(dir, name, {
    '[Content_Types].xml': `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `<w:document ${W}>${before}<w:body><w:p><w:r><w:t>Cakes</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>${frame}</w:sectPr></w:body></w:document>` })
  make('plain.docx', '', ''); make('dressed.docx', '<w:background w:color="00FF00"/>', `<w:pgBorders w:offsetFrom="page">${['top', 'left', 'bottom', 'right'].map(side).join('')}</w:pgBorders>`)
  const made = await readMade(dir, binary('dressed.docx', 'plain.docx'), out), png = (m) => path.join(out, m.pictures[0])
  // The colour of one spot, in points from the top left, by cutting the picture down to it.
  const spot = (m, x, y) => { const bmp = path.join(folder(), 'a.bmp'); execFileSync('/usr/bin/sips', ['-s', 'format', 'bmp', '-c', '1', '1', '--cropOffset', String(y * 2), String(x * 2), png(m), '--out', bmp], { stdio: 'ignore' }); const b = fs.readFileSync(bmp), at = b.readUInt32LE(10); return [b[at + 2], b[at + 1], b[at]].map((v) => (v > 200 ? 1 : v < 90 ? 0 : -1)).join('') }
  for (const m of made) assert.deepEqual([16, 20].map((i) => fs.readFileSync(png(m)).readUInt32BE(i)), [1224, 1584]) // a whole Letter page
  const [dressed, plain] = made[0].path === 'dressed.docx' ? made : made.toReversed()
  assert.deepEqual([spot(dressed, 10, 400), spot(dressed, 27, 400), spot(plain, 10, 400), spot(plain, 27, 400)], ['010', '100', '111', '111'])
})

// A small PowerPoint file with a page and some words on every slide.
function deckIn(dir) {
  const NAMES = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"', type = 'application/vnd.openxmlformats-officedocument.presentationml'
  const rel = (id, kind, to) => `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${to}"/>`, EMPTY = '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>'
  return (name, count, more = {}) => zipped(dir, name, {
    '[Content_Types].xml': `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/><Override PartName="/ppt/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/ppt/presentation.xml" ContentType="${type}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${type}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${type}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${Array.from({ length: count }, (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${type}.slide+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
    'ppt/presentation.xml': `<p:presentation ${NAMES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="m"/></p:sldMasterIdLst><p:sldIdLst>${Array.from({ length: count }, (_, i) => `<p:sldId id="${256 + i}" r:id="r${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `<Relationships xmlns="${PACK}/relationships">${Array.from({ length: count }, (_, i) => `<Relationship Id="r${i + 1}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}${rel('m', 'slideMaster', 'slideMasters/slideMaster1.xml')}</Relationships>`,
    'ppt/slideMasters/slideMaster1.xml': `<p:sldMaster ${NAMES}>${EMPTY}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="l"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': `<Relationships xmlns="${PACK}/relationships">${rel('l', 'slideLayout', '../slideLayouts/slideLayout1.xml')}${rel('t', 'theme', '../theme/theme1.xml')}</Relationships>`,
    'ppt/slideLayouts/slideLayout1.xml': `<p:sldLayout ${NAMES}>${EMPTY}</p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': `<Relationships xmlns="${PACK}/relationships">${rel('m', 'slideMaster', '../slideMasters/slideMaster1.xml')}</Relationships>`,
    'ppt/theme/theme1.xml': `<a:theme ${NAMES} name="T"><a:themeElements><a:clrScheme name="T">${['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((c) => `<a:${c}><a:srgbClr val="${c.startsWith('lt') ? 'FFFFFF' : '000000'}"/></a:${c}>`).join('')}</a:clrScheme><a:fontScheme name="T"><a:majorFont><a:latin typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="T"/></a:themeElements></a:theme>`,
    ...Object.fromEntries(Array.from({ length: count }, (_, i) => [`ppt/slides/_rels/slide${i + 1}.xml.rels`, `<Relationships xmlns="${PACK}/relationships">${rel('l', 'slideLayout', '../slideLayouts/slideLayout1.xml')}</Relationships>`])),
    ...Object.fromEntries(Array.from({ length: count }, (_, i) => [`ppt/slides/slide${i + 1}.xml`, `<p:sld ${NAMES}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="900000" y="900000"/><a:ext cx="6000000" cy="2000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="8E2C48"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>Cake ${i + 1}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`])), ...more })
}

test('a chart on a slide comes with its real colours and number style', mac, async () => {
  const dir = folder(), out = folder(), deck = deckIn(dir), fill = (c) => `<c:spPr><a:solidFill>${c}</a:solidFill><a:ln><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr>`
  const link = (n) => `<Relationships xmlns="${PACK}/relationships"><Relationship Id="l" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="c" Type="${REL}/chart" Target="../charts/chart${n}.xml"/></Relationships>`
  const list = (tag, all, code) => `<c:${tag}><c:numRef><c:f>S!A1</c:f><c:numCache>${code ? `<c:formatCode>${code}</c:formatCode>` : ''}${all.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:${tag}>`
  const chart = (inside, axis) => `<c:chartSpace xmlns:c="urn:c" xmlns:a="urn:a"><c:chart><c:plotArea>${inside}<c:valAx>${axis}</c:valAx></c:plotArea></c:chart></c:chartSpace>`
  deck('autumn.pptx', 3, {
    'ppt/slides/_rels/slide2.xml.rels': link(1), 'ppt/slides/_rels/slide3.xml.rels': link(2),
    'ppt/charts/chart1.xml': chart(`<c:barChart><c:ser><c:tx><c:v>Takings</c:v></c:tx><c:dPt><c:idx val="0"/>${fill('<a:srgbClr val="EDA84C"/>')}</c:dPt><c:dPt><c:idx val="1"/>${fill('<a:srgbClr val="CE692F"/>')}</c:dPt>${list('cat', ['September', 'October'])}${list('val', [9450, 10720], 'General')}</c:ser><c:dLbls><c:numFmt formatCode="&quot;$&quot;#,##0" sourceLinked="0"/><c:showVal val="1"/></c:dLbls></c:barChart>`, '<c:delete/>'),
    'ppt/charts/chart2.xml': chart(`<c:lineChart><c:ser><c:tx><c:v>Share</c:v></c:tx>${list('cat', ['May'])}${list('val', [0.38], '0%')}</c:ser></c:lineChart>`, '<c:delete val="0"/><c:numFmt formatCode="General" sourceLinked="1"/>'),
  })
  const [m] = await readMade(dir, binary('autumn.pptx'), out), words = fs.readFileSync(path.join(out, m.words), 'utf8'), [one, two, three] = words.split(/Slide \d\n/).slice(1)
  assert.doesNotMatch(one, /chart/i)
  assert.match(two, /bar chart.*Takings: September \$9,450, October \$10,720/)
  assert.match(two, /#EDA84C, #CE692F/); assert.doesNotMatch(two, /#FFFFFF/) // not the line around them
  assert.match(two, /numbers on it: yes.*number axis: hidden/i)
  assert.match(three, /line chart.*Share: May 38%/); assert.match(three, /colours: the deck’s theme, #000000/i); assert.match(three, /numbers on it: no.*number axis: shown/i)
  assert.match(tellMade([m], out, 'files'), /charts.*not a fault/is)
  deck('plain.pptx', 1)
  const [plain] = await readMade(dir, binary('plain.pptx'), out, { from: 2 })
  assert.doesNotMatch(tellMade([plain], out, 'files'), /chart/i)
})

// A pie that is half red and half green, and the picture it should give.
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart', A = 'http://schemas.openxmlformats.org/drawingml/2006/main', rels = (all) => `<Relationships xmlns="${PACK}/relationships">${all.map(([id, kind, to]) => `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${to}"/>`).join('')}</Relationships>`
const points = (all) => all.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')
const slice = (i, c) => `<c:dPt><c:idx val="${i}"/><c:spPr><a:solidFill><a:srgbClr val="${c}"/></a:solidFill></c:spPr></c:dPt>`
const PIE = `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${REL}"><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/><c:pieChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/>${slice(0, 'E00000')}${slice(1, '00A000')}<c:cat><c:strRef><c:f>S!$A$1:$A$2</c:f><c:strCache><c:ptCount val="2"/>${points(['Bread', 'Cake'])}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>S!$B$1:$B$2</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/>${points([1, 1])}</c:numCache></c:numRef></c:val></c:ser></c:pieChart></c:plotArea></c:chart><c:externalData r:id="rId1"/></c:chartSpace>`
function halfRed(picture) {
  const bmp = `${picture}.bmp`
  execFileSync('/usr/bin/sips', ['-s', 'format', 'bmp', picture, '--out', bmp])
  const b = fs.readFileSync(bmp), start = b.readUInt32LE(10), size = b.readUInt16LE(28) / 8
  let red = 0, green = 0
  for (let i = start; i + 2 < b.length; i += size) { const [blue, g, r] = [b[i], b[i + 1], b[i + 2]]; if (r > 190 && g < 60 && blue < 60) red++; if (g > 130 && r < 90 && blue < 90) green++ }
  assert.ok(red > 5000 && Math.abs(red / green - 1) < 0.1, `${red} red and ${green} green`)
}

test('the picture of a slide shows its chart in the colours of the file', mac, async () => {
  const dir = folder(), out = folder()
  workbook(dir, 'book.xlsx')
  deckIn(dir)('pie.pptx', 1, {
    'ppt/slides/_rels/slide1.xml.rels': rels([['l', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId7', 'chart', '../charts/chart1.xml']]),
    'ppt/slides/slide1.xml': `<p:sld xmlns:a="${A}" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Chart"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="900000" y="900000"/><a:ext cx="10000000" cy="5000000"/></p:xfrm><a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="rId7"/></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`,
    'ppt/charts/_rels/chart1.xml.rels': rels([['rId1', 'package', '../embeddings/book.xlsx']]), 'ppt/embeddings/book.xlsx': fs.readFileSync(path.join(dir, 'book.xlsx')),
    'ppt/charts/chart1.xml': PIE,
  })
  const [m] = await readMade(dir, binary('pie.pptx'), out)
  halfRed(path.join(out, m.pictures[0]))
})

test('a chart in a Word file is in its picture, and in its words', mac, async () => {
  const dir = folder(), out = folder(), type = 'application/vnd.openxmlformats-officedocument', W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', say = (t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`
  workbook(dir, 'book.xlsx')
  zipped(dir, 'report.docx', {
    '[Content_Types].xml': `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="xlsx" ContentType="${type}.spreadsheetml.sheet"/><Override PartName="/word/document.xml" ContentType="${type}.wordprocessingml.document.main+xml"/><Override PartName="/word/charts/chart1.xml" ContentType="${type}.drawingml.chart+xml"/></Types>`,
    '_rels/.rels': rels([['r1', 'officeDocument', 'word/document.xml']]), 'word/_rels/document.xml.rels': rels([['rId5', 'chart', 'charts/chart1.xml']]),
    'word/charts/chart1.xml': PIE, 'word/charts/_rels/chart1.xml.rels': rels([['rId1', 'package', '../embeddings/book.xlsx']]), 'word/embeddings/book.xlsx': fs.readFileSync(path.join(dir, 'book.xlsx')),
    'word/document.xml': `<w:document xmlns:w="${W}" xmlns:r="${REL}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="${A}"><w:body>${say('Before')}<w:p><w:r><w:drawing><wp:inline><wp:extent cx="5000000" cy="2800000"/><wp:docPr id="1" name="Chart 1"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="rId5"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>${say('After')}</w:body></w:document>`,
  })
  const [m] = await readMade(dir, binary('report.docx'), out)
  halfRed(path.join(out, m.pictures[0]))
  assert.match(fs.readFileSync(path.join(out, m.words), 'utf8'), /pie chart.*Bread 1, Cake 1.*#E00000, #00A000[\s\S]*not a fault/)
})

test('slides are drawn one at a time, all in order, and a long deck says some are missing', mac, async () => {
  const dir = folder(), out = folder(), deck = deckIn(dir)
  deck('short.pptx', 3); deck('long.pptx', 14)
  const by = Object.fromEntries((await readMade(dir, binary('short.pptx', 'long.pptx'), out)).map((m) => [m.path, m]))
  const tall = (m) => m.pictures.reduce((sum, p) => sum + fs.readFileSync(path.join(out, p)).readUInt32BE(20), 0) / 2
  assert.deepEqual([by['short.pptx'].all, by['long.pptx'].all], [true, false])
  assert.deepEqual([tall(by['short.pptx']), tall(by['long.pptx'])], [3 * 550, 4 * 1600]) // nothing left out, and as much as fits
  assert.match(fs.readFileSync(path.join(out, by['long.pptx'].words), 'utf8'), /Cake 14/) // its words are all there
})

test('a drawing that gets stuck is tried again, and one that never comes doesn’t cost the others', mac, async () => {
  const dir = folder(), deck = deckIn(dir), tool = path.join(folder(), 'draw')
  // Gets stuck the first two times on slide 2, and on the slide named in STUCK every time.
  fs.writeFileSync(tool, `#!/bin/sh\necho x >> "$3/tries"\nn=$(wc -l < "$3/tries")\ncase "$(basename "$3")" in $STUCK) exec sleep 60;; slide1) [ $n -lt 3 ] && exec sleep 60;; esac\nexec /usr/bin/qlmanage "$@"\n`, { mode: 0o755 })
  deck('menu.pptx', 4)
  const read = async (stuck, ...files) => { const out = folder(); Object.assign(process.env, { DRAW_WITH: tool, DRAW_FOR: '1500', STUCK: stuck }); try { return [await readMade(dir, binary(...files), out), out] } finally { for (const k of ['DRAW_WITH', 'DRAW_FOR', 'STUCK']) delete process.env[k] } }
  const [[[fine], from], [[most], most_], [[none]]] = [await read('no', 'menu.pptx'), await read('slide3', 'menu.pptx'), await read('*', 'menu.pptx')]
  const tall = (m, at) => m.pictures.reduce((sum, p) => sum + fs.readFileSync(path.join(at, p)).readUInt32BE(20), 0) / 2
  assert.deepEqual([fine.all, fine.missing, tall(fine, from)], [true, undefined, 4 * 550])
  assert.deepEqual([most.all, most.missing, tall(most, most_)], [false, [4], 4 * 550]) // its place is kept, so the order stays clear
  assert.match(tellMade([most], most_, 'files'), /Slide 4 couldn’t be drawn here.*not a fault/)
  assert.deepEqual([none.pictures, none.all, !!none.words], [[], false, true]) // nothing could be drawn, but its words are there
})

test('a hidden browser that gets stuck is replaced once, and a dead one doesn’t cost the next file', mac, async () => {
  const dir = folder(), tool = path.join(folder(), 'browser')
  fs.writeFileSync(tool, `#!/bin/sh\necho x >> "$0.starts"\n[ $(wc -l < "$0.starts") -le $(cat "$0.stuck") ] && exec sleep 60\nexec "${findBrowser()}" "$@"\n`, { mode: 0o755 })
  word(dir, 'a.docx', '<p>Hello</p>'); word(dir, 'b.docx', '<p>There</p>')
  let out
  const read = async (stuck) => {
    fs.writeFileSync(`${tool}.stuck`, String(stuck)); fs.rmSync(`${tool}.starts`, { force: true })
    const made = await readMade(dir, binary('a.docx', 'b.docx'), out = folder(), { open: () => openBrowser({ program: tool, step: 4000 }) })
    return [made.map((m) => m.pictures.length), fs.readFileSync(`${tool}.starts`, 'utf8').length / 2]
  }
  assert.deepEqual(await read(0), [[1, 1], 1]) // one browser for everything
  assert.deepEqual(await read(1), [[1, 1], 2])
  assert.match(fs.readFileSync(path.join(out, 'browser.txt'), 'utf8'), /no answer to \S+ after 4 s/) // what happened is kept
  assert.deepEqual(await read(2), [[0, 1], 3]) // the first file does without, the next one gets a new browser
  assert.deepEqual(await read(99), [[0, 0], 4]) // and it doesn't go on for ever
})

test('documents a project already had are read too', mac, async () => {
  const dir = folder(), to = path.join(folder(), 'project')
  fs.mkdirSync(path.join(dir, 'docs')); word(dir, 'docs/old.docx', '<p>Old prices</p>')
  await readProject(dir, ['docs/old.docx', 'app.js'], to)
  assert.deepEqual(fs.readdirSync(to), ['docs__old.docx.txt'])
})

test('what the card shows: the file they asked for, unless the result is a page', () => {
  const made = [{ path: 'logo.png', pictures: ['1-1.png'] }, { path: 'labels/a.docx', pictures: ['2-1.png'] }, { path: 'menu.docx', pictures: ['3-1.png'] }, { path: 'tool.zip' }]
  assert.deepEqual(toShow(made, ['make.py'], false, 'Make a menu'), { name: 'menu.docx', path: 'menu.docx', more: 2, picture: '3-1.png' })
  assert.equal(toShow(made, ['index.html'], true, 'Make a menu'), null)
  assert.equal(toShow(made, ['menu.docx'], true, 'Make a menu').name, 'menu.docx') // a document asked for in a web project
  assert.equal(toShow([made[0]], ['logo.png'], true), null)
  assert.equal(toShow([made[3]], [], false), null)
})

test('opening gives a spare copy, and never anything that runs', () => {
  const dir = folder()
  put(dir, { 'a.docx': 'x', 'b/c.pdf': 'y', 'run.command': 'z', 'page.html': 'z', 'macro.xlsm': 'z' })
  const one = spareCopy(dir, ['a.docx', 'run.command', 'page.html', 'macro.xlsm']), all = spareCopy(dir, ['a.docx', 'b/c.pdf'])
  assert.deepEqual([path.basename(one), path.dirname(one) === dir, fs.readdirSync(path.dirname(one))], ['a.docx', false, ['a.docx']])
  assert.deepEqual(fs.readdirSync(all).sort(), ['a.docx', 'b'])
  assert.equal(spareCopy(dir, ['run.command']), null)
  assert.ok(!canOpen('x.app') && !canOpen('x.html') && !canOpen('x.webloc'))
  for (const d of [path.dirname(one), all]) fs.rmSync(d, { recursive: true })
})
