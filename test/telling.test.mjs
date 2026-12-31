import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { clashIn } from '../files.mjs'
import { readTell, SIDES, tellPrompt } from '../telling.mjs'

test('an answer that isn’t whole, or finds nothing, says nothing', () => {
  const good = { clash: true, what: 'the opening  hours.', to_first: ' Use 8 to 6. ', to_second: 'Use 9 to 5.' }
  assert.deepEqual(readTell(good), { what: 'the opening hours', first: 'Use 8 to 6.', second: 'Use 9 to 5.' })
  for (const bad of [null, 'x', {}, { ...good, clash: false }, { ...good, clash: 'true' }, { ...good, what: 3 }, { ...good, to_second: ' ' }]) assert.equal(readTell(bad), null)
})

test('a very long file doesn’t fill the whole question', () => {
  assert.ok(tellPrompt({ first: 'a', second: 'b', files: [{ path: 'x', text: 'y'.repeat(90_000) }, { path: 'z', text: 'more' }] }).length < 45_000)
})

test('only the same part of a file counts, and nothing outside the copies is read', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'both-tell-'))), dirs = ['was', 'one', 'two'].map((d) => { fs.mkdirSync(path.join(root, d)); return path.join(root, d) })
  const page = (n, line) => Array.from({ length: 12 }, (_, i) => (i === n ? line : `line ${i}`)).join('\n')
  const look = (file, ...texts) => { texts.forEach((x, i) => (x === null ? 0 : fs.writeFileSync(path.join(dirs[i], file), x))); return clashIn(file, ...dirs, SIDES) }
  assert.match(look('same.txt', page(), page(5, 'mine'), page(5, 'yours')), /the first conversation[\s\S]*mine[\s\S]*line 5[\s\S]*yours[\s\S]*the second conversation/)
  assert.equal(look('apart.txt', page(), page(2, 'mine'), page(9, 'yours')), null)
  assert.equal(look('alike.txt', page(), page(5, 'mine'), page(5, 'mine')), null)
  assert.equal(look('one.txt', page(), page(5, 'mine'), page()), null)
  assert.match(look('new.txt', null, 'a\n', 'b\n'), /a\n[\s\S]*b\n/) // both made it
  fs.writeFileSync(path.join(root, 'secret'), 'secret'); fs.symlinkSync(path.join(root, 'secret'), path.join(dirs[1], 'link.txt'))
  assert.equal(look('link.txt', null, null, 'b\n'), null)
  assert.equal(clashIn('../secret', ...dirs, SIDES), null)
})
