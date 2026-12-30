import test from 'node:test'
import assert from 'node:assert/strict'
import { activity, ending, installs } from '../activity.mjs'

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

test('an install is named, and what it printed is shown once it ends', () => {
  for (const [command, what] of [['npm install chart.js date-fns@4', 'chart.js and date-fns'], ['cd web && npm i -D @types/node@22 vite', '@types/node and vite'], ['npm ci', 'packages'], ['.venv/bin/pip install -q -r requirements.txt "flask>=3" 2>&1 | tail -5', 'flask'],
    ['python3 -m pip install requests', 'requests'], ['pnpm add a b c d', 'a, b and 2 more'], ['go get github.com/x/y@latest', 'github.com/x/y'], ['npm run install-check', null], ['npm test', null], ['echo npm install x', null], ['git commit -m "npm install"', null]]) assert.equal(installs(command), what, command)
  const see = (e) => activity(JSON.stringify(e), '/runs/ab12')
  const start = { text: 'Installing zod:', code: 'npm install zod', installing: 'zod' }, end = { text: '', code: '', installed: true, out: 'added 1 package in web' }
  assert.deepEqual(see(claude({ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm install zod' } })), [start])
  assert.deepEqual(see({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'other', content: 'x' }] } }), [])
  assert.deepEqual(see({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'added 1 package in /runs/ab12/web\n' }] }] } }), [end])
  assert.deepEqual(see(codex('item.started', { type: 'command_execution', id: 'c1', command: '/bin/zsh -lc "npm install zod"' })), [start])
  assert.deepEqual(see(codex('item.completed', { type: 'command_execution', id: 'c1', command: 'x', aggregated_output: 'added 1 package in /runs/ab12/web' })), [end])
  const step = (state, more) => ({ event: 'step_update', step_update: { conversation_id: 'a', step_index: 1, step_type: 'tool', state, tool_info: { name: 'run_command', parameters: { CommandLine: 'npm install zod' }, ...more } } })
  assert.deepEqual(see(step('ACTIVE')), [start])
  assert.deepEqual(see(step('DONE', { output: 'added 1 package in /runs/ab12/web' })), [end])
})

test('the closing message, and why it failed', () => {
  const lines = (...e) => e.map((x) => JSON.stringify(x)).join('\n')
  assert.deepEqual(ending(lines(claude({ type: 'text', text: 'hm' }), { type: 'result', result: 'Done.' }, { type: 'system' })), { said: 'Done.', problem: null })
  assert.deepEqual(ending(lines({ type: 'result', is_error: true, result: 'Limit reached' })).problem, 'Limit reached')
  assert.deepEqual(ending(lines(codex('item.completed', { type: 'agent_message', text: 'one' }), codex('item.completed', { type: 'agent_message', text: 'two' }))), { said: 'two', problem: null })
  assert.equal(ending(lines({ type: 'turn.failed', error: { message: 'usage limit' } })).problem, 'usage limit')
})
