import test from 'node:test'
import assert from 'node:assert/strict'
import { advicePrompt, callThem, readAdvice } from '../advice.mjs'
import { points } from '../outcome.mjs'

const called = { claude: 'Maple', codex: 'Cedar' }
test('every way of naming a version becomes that version', () => {
  assert.equal(readAdvice('The Maple version saves. Pick Cedar version, or the Cedar’s. Maple keeps it, and Cedar\'s doesn’t.', called, ['claude', 'codex']),
    '{claude}’s version saves. Pick {codex}’s version, or {codex}’s. {claude} keeps it, and {codex}’s doesn’t.')
})
test('advice that never names the version it is about isn’t used', () => {
  assert.equal(readAdvice('It is great.', called, ['claude']), null)
  assert.equal(readAdvice(undefined, called, []), null)
})
test('made-up names never clash with words in the project', () => {
  assert.deepEqual(callThem(['claude', 'codex'], 'A shop for maple syrup and birches'), { claude: 'Cedar', codex: 'Hazel' })
  assert.equal(callThem(['claude', 'codex'], 'Maple Cedar Birch Hazel Rowan Aspen Willow Juniper'), null)
})
test('the writer gets every review and what was decided, and no real names', () => {
  const v = (name) => ({ name, tried: 'Checks: test passed', files: 'a.js', note: 'Done.' }), review = (winner) => ({ winner, reasons: ['It is quick'], concern: 'It is loud', difference: 'It is slow' })
  const of = (more) => advicePrompt({ request: 'a shop', versions: ['claude', 'codex'].map(v), called, judged: ['claude', 'codex'], reviews: [], ...more })
  const best = of({ winner: 'codex', reviews: [review('codex'), review('claude')] })
  assert.match(best, /Prefers Cedar\n- It is quick\nBiggest problem with it: It is loud\nMaple: It is slow/)
  assert.match(best, /Prefers Maple/); assert.match(best, /Cedar was chosen as the best result/)
  assert.doesNotMatch(best, /claude|codex/i)
  assert.match(of({ winner: null, reviews: [review('codex')] }), /there is no best one/)
  assert.match(of({ winner: 'codex', broken: ['It saves'] }), /doesn’t work in it yet: It saves/)
})
test('everything said about a version is kept, but never pinned on one that wasn’t compared', () => {
  const v = { claude: { winner: 'claude', reasons: ['Quick'], concern: 'Loud', difference: 'Slow' }, codex: { winner: 'claude', reasons: ['Quick', 'Neat'], concern: '', difference: 'Slow' }, extra: { error: 'x' } }
  assert.deepEqual(points(v, 'claude', ['claude', 'codex']), { good: ['Quick', 'Neat'], watch: ['Loud'] })
  assert.deepEqual(points(v, 'codex', ['claude', 'codex']), { good: ['Slow'], watch: [] })
  assert.deepEqual(points(v, 'extra', ['claude', 'codex']), { good: [], watch: [] })
})
