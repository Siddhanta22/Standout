import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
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
