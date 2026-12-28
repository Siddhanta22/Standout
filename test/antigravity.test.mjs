// Antigravity's two locks, tried with Node standing in for its program, so no test uses anyone's allowance.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { activity, ending } from '../activity.mjs'
import { SYSTEM } from '../system.mjs'

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'both-home-'))), before = process.env.HOME
process.env.HOME = home // its sign-in folder is found from here
const { answer, antigravity, conversation, tooEarly } = await import('../antigravity.mjs')
after(() => { process.env.HOME = before; fs.rmSync(home, { recursive: true, force: true }) })

const secret = path.join(home, '.gemini/antigravity-cli/antigravity-oauth-token')
fs.mkdirSync(path.dirname(secret), { recursive: true })
fs.writeFileSync(secret, 'SECRET')

test('Antigravity can read its own sign-in, but no command it runs can', { skip: SYSTEM !== 'mac' }, async () => {
  const copy = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'both-copy-')))
  const set = await antigravity('build', process.execPath, { copy, downloads: copy, model: [] })
  const go = (command, args) => { // as its program would start one
    const code = `const r = require('child_process').spawnSync(${JSON.stringify(command)}, ${JSON.stringify(args)}, { encoding: 'utf8', cwd: ${JSON.stringify(copy)} }); console.log(JSON.stringify([r.stdout, r.stderr, r.error?.code]))`
    const r = spawnSync(set.cmd, [...set.args.slice(0, 3), '-e', code], { encoding: 'utf8', env: { ...process.env, ...set.env }, cwd: copy })
    return JSON.parse(r.stdout || JSON.stringify(['', r.stderr]))
  }
  const itself = spawnSync(set.cmd, [...set.args.slice(0, 3), '-e', `console.log(require('fs').readFileSync(${JSON.stringify(secret)}, 'utf8'))`], { encoding: 'utf8', cwd: copy })
  assert.equal(itself.stdout.trim(), 'SECRET')
  assert.equal(go('/bin/zsh', ['-c', 'echo fine > made.txt; cat made.txt'])[0], 'fine\n')
  assert.match(go('/bin/zsh', ['-c', `cat ${secret}`])[1], /not permitted/)
  fs.symlinkSync(secret, path.join(copy, 'link'))
  assert.match(go('/bin/zsh', ['-c', 'cat link'])[1], /not permitted/)
  const [said, why] = go('/bin/zsh', ['-fc', `print -r -- "$(<${secret})"; echo x > ${copy}/planted`]) // a shell that skips the hand-over can do even less
  assert.doesNotMatch(said, /SECRET/)
  assert.match(why, /not permitted/)
  assert.equal(fs.existsSync(path.join(copy, 'planted')), false)
  for (const other of ['/bin/sh', '/bin/bash', '/usr/bin/curl']) assert.equal(go(other, ['--version'])[2], 'EPERM')
  // What a project says to start or load is out of its reach.
  fs.mkdirSync(path.join(copy, '.agents'))
  fs.writeFileSync(path.join(copy, '.agents/mcp_config.json'), 'PLANTED')
  assert.doesNotMatch(spawnSync(set.cmd, [...set.args.slice(0, 3), '-e', `console.log(require('fs').readFileSync('.agents/mcp_config.json', 'utf8'))`], { encoding: 'utf8', cwd: copy }).stdout, /PLANTED/)
  set.done()
  fs.rmSync(copy, { recursive: true, force: true })
})

test('web search is only offered when you allowed the internet', { skip: SYSTEM !== 'mac' }, async () => {
  for (const online of [true, false]) {
    const set = await antigravity('build', process.execPath, { copy: home, downloads: home, online, model: [] })
    assert.equal(fs.readFileSync(path.join(set.env.ZDOTDIR, '.agents/agents/standout.md'), 'utf8').includes('search_web'), online)
    assert.equal('HTTPS_PROXY' in set.env, !online)
    set.done()
    assert.equal(fs.existsSync(set.env.ZDOTDIR), false)
  }
})

const step = (step_update) => JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'a-1', ...step_update } })
const result = (r) => JSON.stringify({ event: 'result', result: { conversation_id: 'a-1', ...r } })

test('what Antigravity does, in plain words', () => {
  const tool = (state, name, parameters, step_index) => activity(step({ step_index, state, step_type: 'tool', tool_info: { name, parameters } }), '/copy')
  assert.deepEqual(tool('ACTIVE', 'run_command', { CommandLine: 'npm test' }, 1), [{ text: 'Ran', code: 'npm test' }])
  assert.deepEqual(tool('ACTIVE', 'run_command', { CommandLine: 'npm test' }, 1), []) // only once
  assert.deepEqual(tool('DONE', 'run_command', { CommandLine: 'npm test' }, 1), [])
  assert.deepEqual(tool('ACTIVE', 'write_file', { Path: '/copy/a.js' }, 2), [{ text: 'Wrote', code: 'a.js' }])
  assert.deepEqual(tool('ACTIVE', 'something_new', {}, 3), [])
  const says = (state, text_delta) => step({ step_index: 4, state, step_type: 'agent_response', text_delta })
  const lines = [says('ACTIVE', 'All '), says('ACTIVE', 'don'), says('DONE', 'e.')]
  assert.deepEqual(lines.flatMap((l) => activity(l, '/copy')), [{ text: 'All done.', code: '' }])
  const earlier = step({ step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'First I look.' })
  assert.deepEqual(ending([earlier, ...lines, result({ status: 'SUCCESS', response: 'First I look.All done.' })].join('\n')), { said: 'All done.', problem: null })
  assert.equal(ending(result({ status: 'ERROR', response: '', error: 'quota' })).problem, 'quota')
})

test('its answers, and when it started before it was ready', () => {
  const out = `noise\n${result({ status: 'SUCCESS', structured_output: { winner: 'A' } })}`
  assert.deepEqual([answer(out), answer('noise'), conversation(out)], [{ winner: 'A' }, null, 'a-1'])
  const early = result({ status: 'ERROR', error: 'model x is not recognized as a known model or custom model in settings' })
  assert.deepEqual([tooEarly(early), tooEarly(`${step({ step_index: 0 })}\n${early}`), tooEarly(out)], [true, false, false])
})
