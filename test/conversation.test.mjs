import test from 'node:test'
import assert from 'node:assert/strict'
import { base, cameWith, lastWord, notAdded, readNote, remember, withoutSample } from '../conversation.mjs'

const v = (note, more = {}) => ({ failed: null, diff: true, note, ...more })
const turn = (id, more = {}) => ({ id, request: `ask ${id}`, results: { claude: v('note C'), codex: v('note X') }, outcome: { kind: 'best', winner: 'claude', difference: 'It has a picture.' }, used: null, undone: false, from: null, on: [], also: null, ...more })

test('where a follow-up starts', () => {
  assert.deepEqual(base([]), {})
  // One finished version is the one you mean. With more, only you can say.
  assert.deepEqual(base([turn('1', { results: { claude: v('note C') } })]), { from: { run: '1', name: 'claude' } })
  assert.deepEqual(base([turn('1')]), { choose: { run: '1', names: ['claude', 'codex'], suggested: 'claude' } })
  assert.deepEqual(base([turn('1', { used: 'codex' })]), {})
  assert.equal(base([turn('1', { undone: 'codex' })]).choose?.run, '1') // out of the project, but still where you were
  assert.deepEqual(base([turn('1', { outcome: { kind: 'near', winner: 'codex' } })]), { choose: { run: '1', names: ['codex', 'claude'], suggested: 'codex' } })
  assert.deepEqual(base([turn('1', { outcome: { kind: 'unjudged' } })]), { choose: { run: '1', names: ['claude', 'codex'], suggested: null } })
  const failed = turn('2', { outcome: { kind: 'failed' }, results: { claude: v('', { failed: 'x' }) } })
  assert.deepEqual(base([turn('1'), failed]), { choose: { run: '1', names: ['claude', 'codex'], suggested: 'claude' } })
  // A change you stopped leaves the choice open again.
  assert.equal(base([turn('1'), turn('2', { from: { run: '1', name: 'codex' }, outcome: { kind: 'failed', stopped: true }, results: { codex: v('', { failed: 'x' }) } })]).choose?.run, '1')
  assert.equal(base([turn('1', { undone: 'claude' }), turn('2', { on: ['1'] })]).choose?.run, '1') // the second needs the first one back
  assert.equal(base([turn('1'), turn('2', { from: { run: '1', name: 'claude' }, undone: 'claude' })]).choose?.run, '2')
  // Once the version it went on from is in the project, a try that came to nothing leaves you with the project itself.
  assert.deepEqual(base([turn('1', { used: 'claude' }), { ...failed, from: { run: '1', name: 'claude' } }]), {})
})

test('changes that aren’t in the project yet', () => {
  const on = (run, name = 'claude') => ({ from: { run, name } }), one = { results: { claude: v('note C') } }
  assert.deepEqual(notAdded([]), [])
  assert.deepEqual(notAdded([turn('1', one)]), [{ run: '1', name: 'claude' }])
  assert.deepEqual(notAdded([turn('1'), turn('2', on('1', 'codex'))]), [{ run: '1', name: 'codex' }, { run: '2', name: null }]) // the newest is yours to pick
  assert.deepEqual(notAdded([turn('1', { used: 'claude' }), turn('2', { ...one, on: ['1'] })]), [{ run: '2', name: 'claude' }])
  // Adding the newest brings the earlier ones along, and so does taking it out.
  const added = [turn('1'), turn('2', { ...on('1'), used: 'claude' })]
  assert.deepEqual([notAdded(added), cameWith(added[1], added)], [[], [{ run: '1', name: 'claude' }]])
  assert.equal(notAdded([turn('1'), turn('2', { ...on('1'), undone: 'claude' })]).length, 2)
})

test('versions that are the same leave nothing to choose', () => {
  const t = (more) => turn('1', { outcome: { kind: 'same', winner: 'claude', same: { codex: 'claude' } }, ...more })
  assert.deepEqual(base([t()]), { from: { run: '1', name: 'claude' } })
  for (const used of ['claude', 'codex']) assert.doesNotMatch(remember([t({ used })]), /passed over/)
})

test('what the agents are told', () => {
  assert.equal(remember([]), '')
  const text = remember([turn('1', { used: 'claude' }), turn('2', { undone: true }), turn('3')], { run: '3', name: 'codex' })
  assert.match(text, /1\. They asked: ask 1\n   They kept this result: note C\n   They passed over another version: It has a picture\./)
  assert.match(text, /2\. They asked: ask 2\n   They tried a version of this and took it out again\./)
  assert.match(text, /3\. They asked: ask 3\n   They kept this result: note X\n   They passed over another version: note C/)
  assert.doesNotMatch(remember([turn('1', { used: 'claude', results: { claude: v('Made it.\n\nAfter seeing screenshots: looks fine') } })]), /After seeing screenshots/)
  // Building on a version doesn't count as keeping it when the later one was taken out too.
  const dropped = [turn('1'), turn('2', { from: { run: '1', name: 'claude' }, undone: true })]
  assert.doesNotMatch(remember(dropped), /They kept/)
  // A failed try in between doesn't hide that the next one went on from it.
  const failed = turn('2', { from: { run: '1', name: 'claude' }, results: { claude: v('', { failed: 'x' }) }, outcome: { kind: 'failed' } })
  assert.match(remember([turn('1'), failed, turn('3', { from: { run: '1', name: 'claude' }, used: 'claude' })]), /ask 1\n   They kept this result/)
  assert.doesNotMatch(remember([turn('1'), turn('2', { also: '1' })]), /ask 1/)
})

test('how to get started is kept apart from what the agent says it did', () => {
  assert.deepEqual(readNote('Made a shop.\n\nTo get started:\n- Run `npm start`\n- The owner’s password is in password.txt'), { said: 'Made a shop.', start: '- Run `npm start`\n- The owner’s password is in password.txt' })
  assert.deepEqual(readNote('Made it.\n\n**To get started**\n- Run it\n\nAfter seeing screenshots: Fixed the menu.\n\n## To get started:\n- Run it twice'), { said: 'Made it.\n\nFixed the menu.', start: '- Run it twice' })
  assert.deepEqual(readNote('Made it.\n\nTo get started:\n- Run it\n\nAfter seeing screenshots: Looks fine.'), { said: 'Made it.\n\nLooks fine.', start: '- Run it' })
  assert.deepEqual(readNote('It is easy to get started with this.'), { said: 'It is easy to get started with this.', start: '' })
  assert.deepEqual(readNote(undefined), { said: '', start: '' })
})

test('the message after the screenshots is the one that counts', () => {
  const first = 'Made it.\n\nTo get started:\n- Run it'
  assert.equal(lastWord(first, ''), first)
  assert.equal(lastWord('Made it.', 'Made it and fixed the menu.'), 'Made it and fixed the menu.')
  assert.equal(lastWord(first, 'All of it.'), 'All of it.\n\nTo get started:\n- Run it')
  assert.equal(lastWord(first, 'All of it.\n\nTo get started:\n- Run it twice'), 'All of it.\n\nTo get started:\n- Run it twice')
})

test('a note never mentions the sample data, and keeps everything else', () => {
  const same = (note, left) => assert.equal(withoutSample(note), left)
  same('The tip is on the whole bill. I also saved `both-demo.js`, which fills in sample values.', 'The tip is on the whole bill.')
  same('Made it.\n\nThe folder also has `both-demo.js`, which only holds the sample entries. Your log doesn\'t use it.\n\nTo get started:\n- Open `index.html`', 'Made it.\n\nTo get started:\n- Open `index.html`')
  same('- One currency per trip.\n- There is also an extra file, `both-demo.js`. The page doesn’t use it, so you can delete it.\n- Backups work.', '- One currency per trip.\n- Backups work.')
  same('I also added `both-demo.js`, the sample-data script. The page doesn\'t load it. If you paste it into the console, it adds four tasks. Use it on a fresh list.\nTests pass.', 'Tests pass.')
  // Part of a sentence that says something else too.
  same('There were no tests in the folder (`both-demo.js` only fills in sample values). Instead, I ran it with five inputs.', 'There were no tests in the folder. Instead, I ran it with five inputs.')
  same('There were no tests to run; `both-demo.js` only clicks the button seven times. I checked the height.', 'There were no tests to run. I checked the height.')
  same('I added two tests. `both-demo.js` only adds sample tasks; the app doesn\'t use it. I tested it on a phone.', 'I added two tests. I tested it on a phone.')
  const other = 'I added a demo page with sample data.\n\n\nIt opens `demo.js`; nothing else uses it.'
  same(other, other)
  same('', '')
})
