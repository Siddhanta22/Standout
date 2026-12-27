import test from 'node:test'
import assert from 'node:assert/strict'
import { decide } from '../outcome.mjs'
const ok = { failed: null, diff: 'x' }, bad = { failed: 'why', diff: '' }, same = { failed: null, diff: '' }
const v = (winner, reasons = ['r']) => ({ winner, reasons, concern: 'c', difference: 'd' })
const kind = (...a) => decide(...a).kind

test('agreeing judges give a best result, with the reasons from the other side’s judge', () => {
  const o = decide({ claude: ok, codex: ok }, { claude: v('claude', ['own']), codex: v('claude', ['rival', '2', '3', '4']) })
  assert.deepEqual(o, { kind: 'best', winner: 'claude', judges: 2, reasons: ['rival', '2', '3'], concern: 'c', difference: 'd' })
})
test('disagreeing judges give a close call with a reason for each', () => {
  const o = decide({ claude: ok, codex: ok }, { claude: v('codex', ['for codex']), codex: v('claude', ['for claude']) })
  assert.equal(o.kind, 'close')
  assert.deepEqual([o.for.codex.reasons, o.for.claude.reasons], [['for codex'], ['for claude']])
})
test('one judge is said to be one judge', () => assert.equal(decide({ claude: ok, codex: ok }, { claude: { error: 'e' }, codex: v('codex') }).judges, 1))
test('no judges means no recommendation', () => {
  assert.equal(kind({ claude: ok, codex: ok }, { claude: { error: 'e' }, codex: { error: 'e' } }), 'unjudged')
  assert.equal(kind({ claude: ok, codex: ok }), 'unjudged')
})
test('one finished, none finished, nothing to change', () => {
  assert.deepEqual(decide({ claude: bad, codex: ok }), { kind: 'only', winner: 'codex' })
  assert.equal(kind({ claude: bad, codex: bad }), 'failed')
  assert.equal(kind({ claude: same, codex: same }), 'nochange')
})
