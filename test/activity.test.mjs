import test from 'node:test'
import assert from 'node:assert/strict'
import { activity, ending } from '../activity.mjs'

const show = (e) => activity(JSON.stringify(e), '/runs/ab12').map((x) => [x.text, x.code])
const claude = (...content) => ({ type: 'assistant', message: { content } })
const codex = (type, item) => ({ type, item })

test('what each agent does, in plain words', () => {
  assert.deepEqual(show(claude({ type: 'text', text: 'I’ll start.' }, { type: 'tool_use', name: 'Write', input: { file_path: '/runs/ab12/src/a.js' } })), [['I’ll start.', ''], ['Wrote', 'src/a.js']])
  assert.deepEqual(show(claude({ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }, { type: 'thinking', thinking: 'x' }, { type: 'tool_use', name: 'Other', input: {} })), [['Ran', 'npm test']])
  assert.deepEqual(show(codex('item.started', { type: 'command_execution', command: '/bin/zsh -lc "cat \\"a b\\""' })), [['Ran', 'cat "a b"']])
  assert.deepEqual(show(codex('item.started', { type: 'command_execution', command: `/bin/zsh -lc "rg -g '"'!.git'"'"` })), [['Ran', "rg -g '!.git'"]])
  assert.deepEqual(show(codex('item.completed', { type: 'command_execution', command: 'x' })), [])
  assert.deepEqual(show(codex('item.completed', { type: 'file_change', changes: [{ path: '/runs/ab12/a.js', kind: 'add' }, { path: 'b.js', kind: 'update' }] })), [['Wrote', 'a.js'], ['Edited', 'b.js']])
  for (const junk of ['', 'plain words', '{"type":"assistant"}', '[1]', 'null']) assert.deepEqual(activity(junk, '/x'), [])
})

test('the closing message, and why it failed', () => {
  const lines = (...e) => e.map((x) => JSON.stringify(x)).join('\n')
  assert.deepEqual(ending(lines(claude({ type: 'text', text: 'hm' }), { type: 'result', result: 'Done.' }, { type: 'system' })), { said: 'Done.', problem: null })
  assert.deepEqual(ending(lines({ type: 'result', is_error: true, result: 'Limit reached' })).problem, 'Limit reached')
  assert.deepEqual(ending(lines(codex('item.completed', { type: 'agent_message', text: 'one' }), codex('item.completed', { type: 'agent_message', text: 'two' }))), { said: 'two', problem: null })
  assert.equal(ending(lines({ type: 'turn.failed', error: { message: 'usage limit' } })).problem, 'usage limit')
})
