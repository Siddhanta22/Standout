#!/usr/bin/env node
// Stands in for every agent in the tests. The words in the request decide what it does.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
const args = process.argv.slice(2), me = args[0] === 'exec' ? 'codex' : process.argv[1].endsWith('extra-agent.mjs') ? 'extra' : 'claude'
// What it says about its plan: { used, resets } in a file the test may write, in the shape its own program uses.
const plan = (name) => { try { return JSON.parse(fs.readFileSync(`${process.env.HOME}/usage-${name}`, 'utf8')) } catch { process.exit(1) } }
if (args[0] === 'app-server') {
  const { used, resets } = plan('codex'), { createInterface } = await import('node:readline')
  for await (const line of createInterface({ input: process.stdin })) {
    const { id } = JSON.parse(line)
    if (id === 1) console.log('{"id":1,"result":{}}')
    if (id === 2) console.log(JSON.stringify({ id, result: { rateLimits: { primary: { usedPercent: used, resetsAt: resets }, secondary: { usedPercent: 6, resetsAt: resets + 90_000 }, credits: { hasCredits: false } } } }))
  }
}
const prompt = fs.readFileSync(0, 'utf8'), request = /<request>([\s\S]*?)<\/request>/.exec(prompt)?.[1] ?? '', says = (word) => request.includes(word)
const codes = Object.fromEntries([...prompt.matchAll(/This is the end of ([A-Z])\. Its code is (\w+)\./g)].map(([, l, code]) => [l, says(`UNSEEN-${me}`) ? '' : code]))
const page = args[args.indexOf('--mcp-config') + 1]?.startsWith?.('{"mcpServers') ? JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers.page.args : JSON.parse(args.find((a) => a.startsWith('mcp_servers.page.args='))?.slice(22) ?? 'null')
if (prompt === '/usage') {
  const { used, resets } = plan(me)
  console.log(JSON.stringify({ result: `Current session: ${used}% used · 3h of 5h · resets ${resets} (America/New_York)\nCurrent week (all models): 12% used · resets Jan 1, 2030 at 11am` }))
} else if (page) { // the tester: it asks the running version whose it is, and the request says what it should find
  const job = JSON.parse(page[1]), whose = /by (claude|codex|extra)/.exec(await (await fetch(job.url)).text())?.[1]
  const worked = says(`FAILS-${whose}`) || (says(`FLAKY-${whose}`) && me === 'claude') ? 'no' : 'yes'
  fs.writeFileSync(job.picture, 'after trying it')
  fs.writeFileSync(job.out, JSON.stringify(Object.fromEntries([...prompt.matchAll(/^(\d)\. /gm)].map((m) => [m[1], { worked, saw: `${me} saw it` }]))))
} else if (prompt.includes('These lines mention it')) { // what a website or a package is for
  const answer = { why: 'It gets the weather from there.', part: 'PDF receipts' }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else if (prompt.includes('in it can’t stay')) { // it brought a package you shouldn't have
  fs.appendFileSync(`${process.env.HOME}/swapped`, `${me}: ${prompt.includes('Take them out, together') ? 'without' : 'another'}\n`)
  if (!says('KEEPS') || prompt.includes('Take them out, together')) {
    for (const f of ['package.json', 'node_modules']) fs.rmSync(f, { recursive: true, force: true })
    fs.writeFileSync('package.json', JSON.stringify({ dependencies: { good: '1.0.0' } })); fs.mkdirSync('node_modules/good', { recursive: true }); fs.writeFileSync('node_modules/good/package.json', JSON.stringify({ name: 'good', version: '1.0.0' }))
  }
} else if (prompt.includes('Save a copy they can read')) { // only when the test wants one
  if (fs.existsSync(`${process.env.HOME}/copies`)) { fs.mkdirSync('both-readable'); fs.writeFileSync('both-readable/poster.pages.txt', `A poster by ${me}`) }
  fs.writeFileSync('extra.txt', 'must never reach the version')
} else if (prompt.includes('has to choose about')) { // a version and the project changed the same part
  fs.appendFileSync(`${process.env.HOME}/fit-prompts`, prompt)
  const answer = { choices: says('EITHER') ? [{ question: 'Which opening hours should it be?', project: '9 to 5', version: '8 to 6' }] : [] }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else if (prompt.includes('has two conversations going')) { // both are changing the same place
  fs.appendFileSync(`${process.env.HOME}/tell-prompts`, prompt)
  if (prompt.includes('SLOWTELL')) while (!fs.existsSync(`${process.env.HOME}/tell`)) await new Promise((r) => setTimeout(r, 50))
  const answer = { clash: !prompt.includes('NOCLASH'), what: 'the opening hours', to_first: 'The second one says 9 to 5.', to_second: 'The first one says 8 to 6.' }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else if (prompt.startsWith('Fit two changes')) { // keeps both sides, one after the other
  fs.appendFileSync(`${process.env.HOME}/fit-prompts`, prompt)
  if (says(`UNFIT-${me}`)) process.exit(1)
  if (says('FITWAITS')) while (!fs.existsSync(`${process.env.HOME}/go`)) await new Promise((r) => setTimeout(r, 100))
  const text = fs.readFileSync('page.txt', 'utf8'), took = /\(what the (project|version) has\)/.exec(prompt)?.[1], own = /should it be\? (.*) \(in their own words\)/.exec(prompt)?.[1] ?? /<their_words>\n(.*)\n/.exec(prompt)?.[1]
  if (own && fs.existsSync('from-this-version')) fs.writeFileSync('logo.bin', Buffer.concat([fs.readFileSync('logo.bin'), fs.readFileSync('from-this-version/logo.bin')]))
  fs.writeFileSync('page.txt', says('LEFTOPEN') ? text : text.replace(/<<<<<<< .*\n([\s\S]*?)\|\|\|\|\|\|\| [\s\S]*?=======\n([\s\S]*?)>>>>>>> .*(\n|$)/g, (_, a, b, end) => own ? `${own}\n` : (took ? { project: a, version: b }[took] : a + b).replace(/\n$/, end)))
  if (says('FITBREAKS')) fs.writeFileSync('package.json', JSON.stringify({ scripts: { test: 'false' } }))
} else if (prompt.includes('too vague to build')) {
  if (says('ASKSTUCK')) process.exit(1)
  fs.appendFileSync(`${process.env.HOME}/asked`, `${me}\n`)
  const answer = { vague: says('VAGUE'), question: 'What’s the website for?', example: 'my bakery' }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else if (prompt.includes('This project needs a Postgres database to run')) {
  fs.appendFileSync(`${process.env.HOME}/settings-asked`, `${me}\n`)
  const answer = { settings: [{ name: 'SHOP_DB_PORT', value: '{port}' }, { name: 'PATH', value: '/nowhere' }], databases: [], prepare: 'echo ready > prepared.txt' }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else if (prompt.includes('<project_files>')) {
  const answer = { ...(says('NAMED') && { name: ' "Opening hours." ', longer: says('SATURDAY') ? 'Opening hours on Saturday' : 'Opening hours' }), ...(says('PLANASKS') && { asks: true }), ...(says('PLANBUILDS') && { asks: false }), visible: !says('NOSCREEN'), tries: says('TRY') ? ['Someone sees the page'] : [], setup: says('SETUP') ? 'echo installing' : '', test: says('OTHERTEST') ? 'grep -q claude made.txt' : says('NOTOOL') ? 'nosuchtool test' : '' }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else if (prompt.includes('versions were made separately')) { // writes the advice, in the made-up names it was given
  if (says('COUNT')) fs.appendFileSync(`${process.env.HOME}/advised`, `${me}\n`)
  if (says('PAUSE-advice')) await new Promise((r) => setTimeout(r, 60_000))
  if (says(`WORDLESS-${me}`)) process.exit(1)
  fs.writeFileSync(`${process.env.HOME}/advice-prompt`, prompt)
  const names = [...prompt.matchAll(/<version_(\w+)>/g)].map((m) => m[1]), best = /^(\w+) was chosen/m.exec(prompt)?.[1], by = (n) => /by (\w+)/.exec(fs.existsSync(`${n}/made.txt`) ? fs.readFileSync(`${n}/made.txt`, 'utf8') : prompt.split(`<version_${n}>`)[1])?.[1]
  const advice = best ? `The ${best} version is by ${by(best)}. ${names.filter((n) => n !== best).map((n) => `${n}'s is by ${by(n)}.`).join(' ')}\n\nYou still **must do this**.` : names.map((n) => `Pick the ${n} version if you like ${by(n)}.`).join('\n\n')
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify({ advice }))
  else console.log(JSON.stringify({ structured_output: { advice } }))
} else if (prompt.includes('people replied separately')) { // the lines about what each one said
  if (says(`WORDLESS-${me}`)) process.exit(1)
  fs.writeFileSync(`${process.env.HOME}/said-prompt`, prompt)
  const all = [...prompt.matchAll(/<reply_(\w+)>\n(\w*)/g)], best = /^(\w+)'s reply was chosen/m.exec(prompt)?.[1]
  const answer = { advice: !best ? 'It depends on you.' : says('MISSED') ? 'Paint needs a **dry** day.' : '', says: Object.fromEntries(all.map(([, n, colour]) => [n, `Paint it ${colour}.`])) }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else if (prompt.includes('<answer_A>')) { // judges what was said when nobody changed anything
  if (says('SLOW-judges')) await new Promise((r) => setTimeout(r, 60_000))
  if (says(`DEAF-${me}`)) process.exit(1)
  fs.writeFileSync(`${process.env.HOME}/replies-${me}`, prompt)
  const wanted = says('SPLIT') ? { claude: 'blue', codex: 'green' }[me] : 'blue', at = [...prompt.matchAll(/<answer_([A-Z])>\n(\w*)/g)], even = says('EVEN')
  const answer = { codes, asked: says('QUESTION'), winner: even ? 'same' : (at.find(([, , colour]) => colour === wanted) ?? at[0])[1], reasons: even ? [] : ['this answer is better'], concern: '', ...(at.length > 2 ? { differences: Object.fromEntries(at.map(([, l]) => [l, ''])) } : { difference: '' }) }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else if (args.includes('--output-schema') || args.includes('--json-schema')) {
  if (says('PAUSE-judges') && !fs.existsSync(`${process.env.HOME}/paused-${me}`)) { fs.writeFileSync(`${process.env.HOME}/paused-${me}`, ''); await new Promise((r) => setTimeout(r, 60_000)) }
  if (says('SLOW-judges')) await new Promise((r) => setTimeout(r, 60_000))
  if (says('LOOK')) fs.appendFileSync(`${process.env.HOME}/looked`, `${me} compared with ${fs.existsSync('both-files') ? fs.readdirSync('both-files') : 'none'}\n`)
  const versions = [...prompt.matchAll(/<version_([A-Z])>([\s\S]*?)<\/version_\1>/g)].map(([, letter, text]) => ({ letter, whose: /by (claude|codex|extra)/.exec(text)?.[1] }))
  if (says('TWICE')) fs.writeFileSync(`${process.env.HOME}/judge-${me}`, prompt)
  if (says('COUNT')) fs.appendFileSync(`${process.env.HOME}/judged`, `${me}: ${versions.map((v) => v.whose)}\n`)
  const wanted = says('SPLIT') ? me : says('OUTVOTED') ? (me === 'claude' ? 'claude' : 'extra') : 'claude'
  const even = says('EVEN-all') || says(`EVEN-${me}`)
  const answer = { codes, winner: even ? 'same' : (versions.find((v) => v.whose === wanted) ?? versions.at(-1)).letter, reasons: even ? [] : [`${me} judge says so`], concern: '',
    ...(versions.length > 2 ? { differences: Object.fromEntries(versions.map((v) => [v.letter, `It is like ${v.whose}.`])) } : { difference: 'It is shorter.' }) }
  if (me === 'codex') fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify(answer))
  else console.log(JSON.stringify({ structured_output: answer }))
} else {
  if (says('CHATTY')) console.log(JSON.stringify(me === 'claude'
    ? { type: 'assistant', message: { content: [{ type: 'text', text: 'Starting.' }, { type: 'tool_use', name: 'Write', input: { file_path: `${process.cwd()}/made.txt` } }] } }
    : { type: 'item.started', item: { type: 'command_execution', command: '/bin/zsh -lc "npm test"' } }))
  if (says(`INSTALLS-${me}`)) { // until the test says it's done
    const command = 'npm install chart.js date-fns', output = 'npm http fetch GET 200 chart.js 84ms\nnpm http fetch GET 200 date-fns 61ms\n\nadded 3 packages in 2s'
    console.log(JSON.stringify(me === 'claude' ? { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'i', name: 'Bash', input: { command } }] } } : { type: 'item.started', item: { type: 'command_execution', id: 'i', command } }))
    while (!fs.existsSync(`${process.env.HOME}/go`)) await new Promise((r) => setTimeout(r, 100))
    console.log(JSON.stringify(me === 'claude' ? { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'i', content: output }] } } : { type: 'item.completed', item: { type: 'command_execution', id: 'i', aggregated_output: output } }))
    while (!fs.existsSync(`${process.env.HOME}/go2`)) await new Promise((r) => setTimeout(r, 100))
  }
  if (says('COUNT')) fs.appendFileSync(`${process.env.HOME}/builds`, `${me}\n`)
  const dry = new RegExp(`DRY-${me}(?:-(\\d+[smhd]))?`).exec(request) // runs out of usage halfway, until it's told to go on
  if (dry && !prompt.includes('You already started on this')) { fs.writeFileSync('half.txt', `half by ${me}`); console.error(`You've hit your usage limit.${dry[1] ? ` Try again in ${dry[1]}.` : ''}`); process.exit(1) }
  if (dry) fs.writeFileSync(`${process.env.HOME}/went-on`, prompt)
  if (says(`PAUSE-${me}`) && !fs.existsSync(`${process.env.HOME}/paused`)) { fs.writeFileSync(`${process.env.HOME}/paused`, ''); await new Promise((r) => setTimeout(r, 60_000)) } // slow only the first time
  if (says(`UNADDED-${me}`) && prompt.includes('<added>')) { fs.writeFileSync('made.txt', 'half done'); console.error('service unavailable'); process.exit(1) }
  if (says('HALF')) fs.writeFileSync('half.txt', `half by ${me}`)
  if (says(`LATE-${me}`)) while (!fs.existsSync(`${process.env.HOME}/go`)) await new Promise((r) => setTimeout(r, 100)) // until the test says so
  if (says(`QUIET-${me}`)) process.exit(1)
  if (says(`OUT-${me}`)) { console.error('Not logged in · Please run /login'); process.exit(1) }
  if (says(`SLOW-${me}`)) await new Promise((r) => setTimeout(r, 60_000))
  if (says(`BREAK-${me}`) || (says(`ONCE-${me}`) && !fs.existsSync(`${process.env.HOME}/again`))) { console.error('service unavailable'); process.exit(1) }
  if (says('NOTES')) console.log(JSON.stringify(me === 'claude' ? { type: 'result', result: 'Made it. I also saved `both-demo.js` for the pictures.\n\nTo get started:\n- Run npm start with your Claude key' } : { type: 'item.completed', item: { type: 'agent_message', text: 'Made it.\n\nTo get started:\n- Run npm start with your Claude key' } }))
  if (says('LOOK')) { fs.appendFileSync(`${process.env.HOME}/looked`, `${me} built with ${fs.existsSync('both-files') ? fs.readdirSync('both-files') : 'none'}, ${args.filter((a) => a.includes('both-files')).length} attached\n`); if (says('KEEP')) fs.copyFileSync('both-files/like this.png', 'logo.png') }
  if (says('TELL')) fs.writeFileSync('told.txt', prompt)
  if (says('QUESTION')) { // answers it, with a bit of everything an answer can hold
    const text = `${{ claude: 'blue', codex: 'green', extra: 'red' }[me]} is what Claude Code would use.\n\n## Why\n\n- **One** \`thing\`\n- Another\n\n| Way | Cost |\n|---|---|\n| File | None |\n\n\`\`\`js\nsave(1)\n\`\`\`\n\nSee [the guide](https://example.com/guide) and <b>this</b>.\n\n${'It goes on. '.repeat(90)}The end.`
    console.log(JSON.stringify(me === 'claude' ? { type: 'result', result: text } : { type: 'item.completed', item: { type: 'agent_message', text } }))
  }
  if (says('TWICE')) { // says one thing after building, and another after the screenshots
    const again = prompt.includes('<your_message>'), text = again ? `Everything ${me} changed.` : 'First words.\n\nTo get started:\n- Run it'
    if (again) fs.writeFileSync(`${process.env.HOME}/again-${me}`, prompt)
    console.log(JSON.stringify(me === 'claude' ? { type: 'result', result: text } : { type: 'item.completed', item: { type: 'agent_message', text } }))
  }
  if (says('DOCUMENT')) { fs.writeFileSync('.draft.html', `<h1>Menu by ${me}</h1>`); execFileSync('/usr/bin/textutil', ['-convert', 'docx', '.draft.html', '-output', 'menu.docx']); fs.rmSync('.draft.html'); if (says('LABELS')) fs.copyFileSync('menu.docx', 'label.docx') }
  else if (says('SEALED')) fs.writeFileSync('poster.pages', Buffer.from([0, 1, 2, me.length]))
  else if (says('MATCH')) fs.writeFileSync('made.txt', 'the same for everyone\n')
  else if (says('REBUILD')) fs.writeFileSync('second.txt', fs.existsSync('dist') ? 'leftovers' : 'no leftovers')
  else if (says(`STYLES-${me}`) || says('STYLES-all')) fs.writeFileSync('style.css', `h1 { color: red } /* ${me} */`)
  else if (says('LINE')) { // changes one line of a longer page
    const n = +/LINE-(\d+)/.exec(request)[1], all = fs.readFileSync('page.txt', 'utf8').split('\n')
    all[n] = `line ${n} by ${me}${says('OTHER') ? ' too' : ''}`; fs.writeFileSync('page.txt', all.join('\n'))
    if (says('SHOWS')) { // says what it wrote, and stays at it until the test says so
      console.log(JSON.stringify(me === 'claude' ? { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: `${process.cwd()}/page.txt` } }] } } : { type: 'item.completed', item: { type: 'file_change', changes: [{ kind: 'update', path: `${process.cwd()}/page.txt` }] } }))
      if (prompt.includes('<passed_on>')) fs.appendFileSync(`${process.env.HOME}/heard`, `${prompt}\n=====\n`)
      while (!fs.existsSync(`${process.env.HOME}/go`)) await new Promise((r) => setTimeout(r, 100))
    }
  }
  else if (says('SECOND')) fs.writeFileSync('second.txt', `second by ${me}\n`)
  else if (!says('NOTHING') && (!says('QUESTION') || says(`EDITS-${me}`))) { fs.writeFileSync('made.txt', `<b>by ${me}</b>\n`); fs.writeFileSync('readme.txt', `line one\nedited by ${me}\n`) }
  if (says('SCRIPTS')) fs.writeFileSync('package.json', JSON.stringify({ scripts: { build: 'mkdir -p dist && echo built > dist/out.js' } }))
  if (says(`NESTED-${me}`)) { fs.mkdirSync('inner'); execFileSync('git', ['init', '-q'], { cwd: 'inner' }) }
  if (says('SERVER')) {
    fs.writeFileSync('server.js', says('CRASH') ? 'console.error("Error: no such thing")\nprocess.exit(1)' : `require('http').createServer((q, s) => s.setHeader('content-type', 'text/html').end('<h1>served by ${me}, host ' + q.headers.host + '</h1>')).listen(process.env.PORT, 'localhost')`)
    fs.writeFileSync('package.json', JSON.stringify({ scripts: { start: 'node server.js' } }))
  }
  if (says('FIXEDPORT')) fs.writeFileSync('server.js', `const port = ${/FIXEDPORT-(\d+)/.exec(request)[1]}; require('http').createServer((q, s) => s.setHeader('content-type', 'text/html').end('<h1>served by ${me}</h1>')).listen(port, 'localhost', () => console.log('http://localhost:' + port))`)
  if (says(`NEEDSSETTING-${me}`)) fs.writeFileSync('server.js', 'console.error("Set ADMIN_PASSWORD first."); process.exit(1)')
  const db = /YOURDATA-(\d+)/.exec(request)?.[1] // needs something already running on this computer
  if (db && says('SERVER')) fs.writeFileSync('server.js', `const fail = (e) => { console.error(e.message); ${says('STOPS') ? 'process.exit(1)' : ''} }; require('net').connect(${db}, '127.0.0.1').on('error', fail).on('connect', () => console.log('got in'))\n${fs.readFileSync('server.js', 'utf8')}`)
  if (db && says('DBTESTS')) fs.writeFileSync('package.json', JSON.stringify({ scripts: { start: 'node server.js', build: 'node server.js', test: 'node server.js' } }))
  if (says('POSTGRES')) { // says hello the way Postgres clients do, and only goes on if it's answered
    const hello = `const s = require('net').connect(process.env.SHOP_DB_PORT || 5432, '127.0.0.1', () => { const b = Buffer.from('user\\0standout\\0database\\0standout\\0\\0'), h = Buffer.alloc(8); h.writeInt32BE(b.length + 8, 0); h.writeInt32BE(196608, 4); s.write(Buffer.concat([h, b])) }).on('error', (e) => { console.error(e.message); process.exitCode = 1; ${says('STOPS') ? 'process.exit(1)' : ''} }).on('data', (d) => { s.destroy(); if (d[0] !== 82 || !require('fs').existsSync('prepared.txt')) { console.error('not set up'); process.exit(1) } console.log('postgres answered') })\n`
    fs.writeFileSync('test.js', hello); if (says('SERVER')) fs.writeFileSync('server.js', hello + fs.readFileSync('server.js', 'utf8'))
    fs.writeFileSync('package.json', JSON.stringify({ scripts: { ...(says('SERVER') && { start: 'node server.js' }), test: 'node test.js' } }))
  }
  if (says('BARESERVER')) fs.rmSync('package.json')
  if (says('BUILDFIRST')) {
    fs.writeFileSync('server.js', `const page = require('fs').readFileSync('dist/index.html'); require('http').createServer((q, s) => s.setHeader('content-type', 'text/html').end(page)).listen(process.env.PORT, 'localhost')`)
    fs.writeFileSync('package.json', JSON.stringify({ scripts: { build: `mkdir -p dist && echo '<h1>built by ${me}</h1>' > dist/index.html`, start: 'node server.js' } }))
  }
  if (says('PACKAGE')) {
    fs.mkdirSync('tiny', { recursive: true }); fs.writeFileSync('tiny/package.json', JSON.stringify({ name: 'tiny', version: '1.0.0' }))
    fs.writeFileSync('package.json', JSON.stringify({ scripts: { start: 'node server.js' }, dependencies: { tiny: 'file:./tiny' } }))
  }
  if (says('LISTS-evil')) { // with a lock file, so nobody has to look it up
    fs.writeFileSync('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { evil: '1.0.0' } }))
    fs.writeFileSync('package-lock.json', JSON.stringify({ name: 'x', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'x', version: '1.0.0', dependencies: { evil: '1.0.0' } }, 'node_modules/evil': { version: '1.0.0', resolved: 'https://registry.npmjs.org/evil/-/evil-1.0.0.tgz' } } }))
  }
  if (says('LOGO')) fs.writeFileSync('logo.bin', Buffer.from([0, 1, me.length]))
  if (says('PAGE')) fs.writeFileSync('index.html', `<h1>by ${me}</h1>${says('WEATHER') ? '<script>fetch("https://api.weather.example/today").catch(() => {})</script>' : ''}`)
  const adds = new RegExp(`ADDS-(?:${me}|all)-(\\w+)`).exec(request)?.[1] // a package it installed itself
  if (adds) { fs.writeFileSync('package.json', JSON.stringify({ dependencies: { [adds]: '1.0.0' } })); fs.mkdirSync(`node_modules/${adds}`, { recursive: true }); fs.writeFileSync(`node_modules/${adds}/package.json`, JSON.stringify({ name: adds, version: '1.0.0' })) }
}
