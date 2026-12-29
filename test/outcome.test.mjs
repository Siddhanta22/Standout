import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { described } from '../attached.mjs'
import { contenders, decide, noneOpen, settled } from '../outcome.mjs'
const ok = { failed: null, diff: 'x' }, other = { failed: null, diff: 'y' }, bad = { failed: 'why', diff: '' }, same = { failed: null, diff: '' }
const v = (winner, reasons = ['r']) => ({ winner, reasons, concern: 'c', difference: 'd' })
const kind = (...a) => decide(...a).kind

test('agreeing judges give a best result, with the reasons from the other side’s judge', () => {
  const o = decide({ claude: ok, codex: other }, { claude: v('claude', ['own']), codex: v('claude', ['rival', '2', '3', '4']) })
  assert.deepEqual(o, { kind: 'best', winner: 'claude', judges: 2, reasons: ['rival', '2', '3'], concern: 'c', difference: 'd' })
})
test('disagreeing judges still give one suggestion: the smaller change', () => {
  const o = decide({ claude: { ...ok, diff: 'a long change' }, codex: { ...ok, diff: 'short' } }, { claude: v('codex', ['for codex']), codex: v('claude', ['for claude']) })
  assert.deepEqual([o.kind, o.winner], ['near', 'codex'])
  assert.deepEqual([o.for.codex.reasons, o.for.claude.reasons], [['for codex'], ['for claude']])
  assert.deepEqual([o.working, o.failing], [[], []]) // nothing was tried, so nobody can say they work
})
test('when the judges disagree, fewer things that don’t work beats a smaller change', () => {
  const some = (diff, ...list) => ({ ...tried(...list), diff })
  const r = { claude: some('a long change', ['a', 'no'], ['b', 'yes'], ['c', 'yes']), codex: some('short', ['a', 'yes'], ['b', 'no'], ['c', 'no']) }
  const o = decide(r, { claude: v('claude'), codex: v('codex') })
  assert.deepEqual([o.kind, o.winner, o.broken], ['near', 'claude', ['a']])
  assert.deepEqual([o.working, o.failing], [[], ['claude', 'codex']])
})
test('a close result only says a version works when that was seen', () => {
  const close = (claude, codex) => { const o = decide({ claude, codex }, { claude: v('claude'), codex: v('codex') }); return [o.kind, o.working, o.failing] }
  const good = tried(['a', 'yes'], ['b', 'yes'])
  assert.deepEqual(close(good, tried(['a', 'yes'], ['b', 'yes'])), ['near', ['claude', 'codex'], []])
  assert.deepEqual(close(good, tried(['a', 'yes'], ['b', 'unsure'])), ['near', ['claude', 'codex'], []]) // not being able to check isn't a failure
  assert.deepEqual(close(good, tried(['a', 'unsure'])), ['near', ['claude'], []])
  assert.deepEqual(close(good, { ...same }), ['near', ['claude'], []]) // it changed nothing
  assert.deepEqual(close(tried(['a', 'unsure']), tried(['a', 'no'])), ['near', [], ['codex']])
})
test('nothing is suggested when no version opens, whatever the judges say', () => {
  const r = { claude: tried(['It opens', 'no']), codex: tried(['It opens', 'no']) }
  assert.deepEqual(decide(r, { claude: v('claude'), codex: v('claude') }), { kind: 'unjudged', unopened: true })
  assert.equal(noneOpen(r), true)
  assert.equal(noneOpen({ ...r, codex: tried(['It opens', 'unsure']) }), false) // it may only miss a password of yours
  assert.equal(noneOpen({ claude: r.claude }), false) // on its own, there is nothing to choose between
})
test('one judge is said to be one judge', () => assert.equal(decide({ claude: ok, codex: other }, { claude: { error: 'e' }, codex: v('codex') }).judges, 1))
test('when the judges see no real difference, it says so and leads with the smaller change', () => {
  const r = { claude: { ...tried(['a', 'yes']), diff: 'a long change' }, codex: { ...tried(['a', 'yes']), diff: 'short' } }
  assert.deepEqual(decide(r, { claude: v('same', []), codex: v('same', []) }), { kind: 'equal', winner: 'codex', among: ['claude', 'codex'], working: ['claude', 'codex'], failing: [], concern: 'c' })
  assert.equal(decide(r, { claude: { error: 'e' }, codex: v('same', []) }).kind, 'equal')
  const no = { claude: tried(['a', 'no']), codex: tried(['a', 'no']) }
  assert.deepEqual([decide(no, { claude: v('same'), codex: v('same') }).failing, decide(no, { claude: v('same'), codex: v('same') }).broken], [['claude', 'codex'], ['a']])
  assert.equal(decide({ claude: same, codex: other }, { claude: v('same'), codex: v('same') }).winner, 'codex') // never the one that changed nothing
})
test('a judge with a favourite counts for more than one who sees no difference', () => {
  const o = decide({ claude: ok, codex: other }, { claude: v('codex', ['why']), codex: v('same', []) })
  assert.deepEqual([o.kind, o.winner, o.judges, o.reasons], ['best', 'codex', 1, ['why']])
  const three = { claude: ok, codex: other, extra: { ...ok, diff: 'much longer' } }
  assert.equal(decide(three, { claude: v('same'), codex: v('same'), extra: v('extra') }).kind, 'equal')
  assert.equal(decide(three, { claude: v('claude'), codex: v('same'), extra: v('extra') }).kind, 'near')
  // One that was already out isn't part of what is equal.
  const out = { claude: tried(['a', 'yes']), codex: tried(['a', 'yes']), extra: tried(['a', 'no']) }
  assert.deepEqual(decide(out, { claude: v('same'), codex: v('same'), extra: v('same') }).among, ['claude', 'codex'])
})
test('no judges means no recommendation', () => {
  assert.equal(kind({ claude: ok, codex: other }, { claude: { error: 'e' }, codex: { error: 'e' } }), 'unjudged')
  assert.equal(kind({ claude: ok, codex: other }), 'unjudged')
})
test('one finished, none finished, nothing to change', () => {
  assert.deepEqual(decide({ claude: bad, codex: other }), { kind: 'only', winner: 'codex' })
  assert.equal(kind({ claude: bad, codex: bad }), 'failed')
  assert.equal(kind({ claude: same, codex: same }), 'nochange')
})

let made = 0 // each version is a change of its own, all equally long
const tried = (...list) => ({ ...ok, diff: String(1000 + made++), checks: {}, tried: list.map(([what, worked]) => ({ what, worked, saw: `saw ${what}` })) })
test('a version that fails something the other one does can’t win, whatever the judges say', () => {
  const r = { claude: tried(['order', 'no']), codex: tried(['order', 'yes']) }
  const o = decide(r, { claude: v('claude'), codex: v('claude') })
  assert.deepEqual([o.kind, o.winner, o.judges, o.lost, o.broken], ['best', 'codex', 0, [{ what: 'order', saw: 'saw order', in: ['claude'] }], undefined])
})
test('something that couldn’t be checked is not a failure', () => {
  assert.equal(settled({ claude: tried(['order', 'no']), codex: tried(['order', 'unsure']) }), null)
  assert.equal(settled({ claude: tried(['order', 'unsure']), codex: tried(['order', 'yes']) }), null)
})
test('when each fails something, or both fail the same, the judges decide and it says what is broken', () => {
  const each = { claude: tried(['a', 'no'], ['b', 'yes']), codex: tried(['a', 'yes'], ['b', 'no']) }
  assert.equal(settled(each), null)
  const o = decide({ claude: tried(['a', 'no']), codex: tried(['a', 'no']) }, { claude: v('codex'), codex: v('codex') })
  assert.deepEqual([o.kind, o.winner, o.broken], ['best', 'codex', ['a']])
})
test('tests count only if they passed before the change', () => {
  const r = { claude: { ...ok, checks: { test: 'failed' } }, codex: { ...other, checks: { test: 'passed' } } }
  assert.equal(settled(r, { test: 'passed' }).winner, 'codex')
  for (const before of [{ test: 'failed' }, {}, undefined]) assert.equal(settled(r, before), null)
  assert.equal(settled({ claude: { ...ok, checks: { test: 'unchecked' } }, codex: r.codex }, { test: 'passed' }), null)
})
test('one version that doesn’t work is not presented as finished', () => assert.deepEqual(decide({ codex: tried(['a', 'no']) }), { kind: 'single', winner: 'codex', broken: ['a'] }))
test('a version that changed nothing is never the suggested one', () => assert.equal(decide({ claude: same, codex: other }, { claude: v('claude'), codex: v('codex') }).winner, 'codex'))
test('a version that changed nothing can’t win just because its tests still pass', () => {
  const r = { claude: { ...same, checks: { test: 'passed' } }, codex: { ...ok, checks: { test: 'failed' } } }
  assert.equal(settled(r, { test: 'passed' }), null)
})

test('someone without tools reads the words of a file, and is told about the pictures', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'both-files-'))
  fs.writeFileSync(path.join(dir, 'spec.md'), 'Sell cakes')
  const text = described(['spec.md', 'a.png'], dir)
  assert.match(text, /<file_with_request name="spec\.md">\nSell cakes\n/)
  assert.match(text, /a picture that you can’t see/)
})

test('with three, most votes win, and a tie is close', () => {
  const r = { claude: ok, codex: other, extra: { ...ok, diff: 'much longer' } }
  const won = decide(r, { claude: v('claude'), codex: v('extra', ['rival']), extra: v('extra', ['own']) })
  assert.deepEqual([won.kind, won.winner, won.judges, won.reasons], ['best', 'extra', 3, ['rival']])
  const tie = decide(r, { claude: v('codex'), codex: v('claude'), extra: { error: 'e' } })
  assert.deepEqual([tie.kind, Object.keys(tie.for).sort(), ['claude', 'codex'].includes(tie.winner)], ['near', ['claude', 'codex'], true])
  assert.equal(decide({ claude: bad, codex: bad, extra: ok }).kind, 'only')
})
test('with three, the ones that fail something another does are out, unless that is all of them', () => {
  const yes = tried(['a', 'yes'], ['b', 'yes']), no = tried(['a', 'no'], ['b', 'yes'])
  assert.deepEqual(contenders({ claude: no, codex: yes, extra: tried(['a', 'yes']) }), ['codex', 'extra'])
  assert.equal(settled({ claude: no, codex: yes, extra: tried(['a', 'yes']) }), null)
  assert.deepEqual(settled({ claude: no, codex: tried(['a', 'no']), extra: yes }), { winner: 'extra', lost: [{ what: 'a', saw: 'saw a', in: ['claude', 'codex'] }] })
  assert.equal(contenders({ claude: no, codex: tried(['a', 'yes'], ['b', 'no']), extra: tried(['a', 'no'], ['b', 'no']) }).length, 3)
  assert.deepEqual(contenders({ claude: no, codex: same, extra: yes }), ['codex', 'extra']) // changing nothing breaks nothing
})

test('versions with exactly the same change are one version, with nothing to judge', () => {
  const as = (diff, ...list) => ({ ...tried(...list), diff })
  assert.deepEqual(decide({ claude: as('x'), codex: as('x') }), { kind: 'same', winner: 'claude', same: { codex: 'claude' } })
  // It is one change, so a check that went wrong once counts less than one that showed it works.
  const o = decide({ claude: as('x', ['a', 'no']), codex: as('x', ['a', 'yes']) })
  assert.deepEqual([o.winner, o.same, o.broken], ['codex', { claude: 'codex' }, undefined])
  assert.deepEqual(decide({ claude: as('x', ['a', 'no']), codex: as('x', ['a', 'no']) }).broken, ['a'])
  assert.deepEqual([kind({ claude: as('x'), codex: as('x'), extra: bad }), kind({ claude: same, codex: same })], ['same', 'nochange'])
})
test('two that match are judged as one against the third', () => {
  const r = { claude: { ...ok, diff: 'x' }, codex: { ...ok, diff: 'x' }, extra: { ...ok, diff: 'z' } }
  assert.deepEqual(contenders(r), ['claude', 'extra'])
  const o = decide(r, { claude: v('extra'), codex: v('claude'), extra: v('claude') })
  assert.deepEqual([o.kind, o.winner, o.judges, o.same], ['best', 'claude', 3, { codex: 'claude' }])
})
