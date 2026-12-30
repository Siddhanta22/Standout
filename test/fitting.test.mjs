import test from 'node:test'
import assert from 'node:assert/strict'
import { MARKS, choicePrompt, clashing, readChoices, stillMarked } from '../fitting.mjs'

const marked = [...Array.from({ length: 40 }, (_, i) => `row ${i}`), `<<<<<<< ${MARKS[0]}`, '9 to 5', '||||||| before', '=======', '8 to 6', `>>>>>>> ${MARKS[2]}`, 'end'].join('\n')

test('only the clashing parts are looked at', () => {
  const part = clashing(marked)
  assert.ok(part.startsWith('[…]\nrow 28\n')); assert.ok(part.includes('8 to 6')); assert.ok(!part.includes('row 27'))
  assert.match(choicePrompt({ request: 'hours', theirs: ['Update the footer'] }, [{ path: 'a.html', text: marked }]), /Update the footer[\s\S]*9 to 5/)
  assert.deepEqual([stillMarked(marked), stillMarked('=======\na heading\n'), stillMarked('')], [true, false, false])
})

test('an answer in the wrong shape never becomes a question', () => {
  assert.equal(readChoices(null), null); assert.equal(readChoices({ choices: 'x' }), null); assert.deepEqual(readChoices({ choices: [] }), [])
  const good = { question: 'Which  hours?', project: '9 to 5', version: '8 to 6' }
  assert.deepEqual(readChoices({ choices: [good, null, { question: 'x' }, { ...good, version: '9 TO 5' }, good, good, good] }), Array(3).fill({ question: 'Which hours?', project: '9 to 5', version: '8 to 6' }))
})
