#!/usr/bin/env node
// Stands in for both agents in the tests. The words in the request decide what it does.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
const args = process.argv.slice(2), me = args[0] === 'exec' ? 'codex' : 'claude'
const prompt = fs.readFileSync(0, 'utf8'), says = (word) => prompt.includes(word)
if (args.includes('--output-schema') || args.includes('--json-schema')) {
  const a = prompt.slice(prompt.indexOf('<version_A>'), prompt.indexOf('</version_A>'))
  const wanted = says('SPLIT') && me === 'codex' ? 'by codex' : 'by claude'
  const answer = { winner: a.includes(wanted) ? 'A' : 'B', reasons: [`${me} judge says so`], concern: '', difference: 'It is shorter.' }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else {
  if (says(`SLOW-${me}`)) await new Promise((r) => setTimeout(r, 60_000))
  if (says(`BREAK-${me}`)) { console.error('usage limit reached'); process.exit(1) }
  if (!says('NOTHING')) { fs.writeFileSync('made.txt', `<b>by ${me}</b>\n`); fs.writeFileSync('readme.txt', `line one\nedited by ${me}\n`) }
  if (says('SCRIPTS')) fs.writeFileSync('package.json', JSON.stringify({ scripts: { build: 'mkdir -p dist && echo built > dist/out.js' } }))
  if (says(`NESTED-${me}`)) { fs.mkdirSync('inner'); execFileSync('git', ['init', '-q'], { cwd: 'inner' }) }
  if (says('PAGE')) fs.writeFileSync('index.html', `<h1>by ${me}</h1>`)
}
