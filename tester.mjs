// The only tools a tester gets: one page in the hidden browser, and a place to write down what worked.
// Claude and Codex both speak MCP, so this is a small MCP server over standard input and output.
//
//   node tester.mjs '{"url": …, "dir": …, "out": …, "internet": …, "count": …}'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { SIZES, openBrowser, savePicture, wait } from './browser.mjs'

const job = JSON.parse(process.argv[2])
const home = new URL(job.url).origin
const browser = await openBrowser({ internet: job.internet, limit: job.limit })
if (!browser) process.exit(1)
const { send, on, go } = browser
await send('Emulation.setDeviceMetricsOverride', { ...SIZES.desktop, deviceScaleFactor: 1 })
await send('Runtime.enable')
// There is only this one tab, so whatever would open another one opens here.
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.open = (url) => { if (url) location.href = url; return window }
  for (const kind of ['click', 'submit']) document.addEventListener(kind, (e) => { const t = e.target.closest?.('a, form'); if (t?.target === '_blank') t.target = '_self' }, true)` })
await send('Browser.setDownloadBehavior', { behavior: 'deny', eventsEnabled: true }).catch(() => {})
const events = [] // messages and errors since the last look
for (const e of ['Browser.downloadWillBegin', 'Page.downloadWillBegin']) on(e, (d) => { const said = `The file ${d.suggestedFilename} started downloading.`; if (!events.includes(said)) events.push(said) })
// The browser's own name-and-password box isn't part of the page, so it gets a tool.
let login = null, asked = false
await send('Fetch.enable', { handleAuthRequests: true })
on('Fetch.requestPaused', ({ requestId }) => send('Fetch.continueRequest', { requestId }).catch(() => {}))
on('Fetch.authRequired', ({ requestId }) => {
  const answer = login && !asked ? { response: 'ProvideCredentials', ...login } : { response: 'CancelAuth' }
  if (login) asked = true // wrong details would be asked for again and again
  else events.push('The browser asks for a name and password here. Use sign_in if you know them.')
  send('Fetch.continueWithAuth', { requestId, authChallengeResponse: answer }).catch(() => {})
})

on('Page.javascriptDialogOpening', (d) => { events.push(`A ${d.type} box said “${d.message}” and was accepted.`); send('Page.handleJavaScriptDialog', { accept: true, promptText: d.defaultPrompt || 'Test' }).catch(() => {}) })
on('Runtime.exceptionThrown', (d) => events.push(`Page error: ${(d.exceptionDetails.exception?.description ?? d.exceptionDetails.text).split('\n')[0]}`))

const run = async (code) => {
  const r = await send('Runtime.evaluate', { expression: `(() => { ${code} })()`, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] ?? 'That didn’t work.')
  return r.result.value
}

// Everything a person can see and use, numbered.
const LOOK = `
  const seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
  const name = (e) => (e.getAttribute('aria-label') || [...(e.labels ?? [])].map((l) => l.innerText).join(' ') || e.innerText || e.placeholder || e.title || e.alt || e.querySelector?.('img')?.alt || e.name || e.id || '').trim().replace(/\\s+/g, ' ').slice(0, 80)
  const modal = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].filter(seen).at(-1)
  const all = [...(modal ?? document).querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, [contenteditable="true"], [onclick], [tabindex="0"], [role=button], [role=link], [role=checkbox], [role=switch], [role=tab], [role=menuitem], [role=option], [role=radio]')]
  window.__standout = all.filter((e) => seen(e) || (['checkbox', 'radio'].includes(e.type) && e.labels?.length)).slice(0, 150)
  const lines = window.__standout.map((e, i) => {
    const kind = e.tagName === 'A' ? 'link' : e.tagName === 'SELECT' ? 'list' : e.tagName === 'TEXTAREA' ? 'text box' : e.tagName === 'INPUT' ? e.type + ' field' : e.getAttribute('role') || 'button'
    const about = [e.tagName === 'SELECT' ? 'chosen: ' + (e.selectedOptions[0]?.text ?? '') + '; choices: ' + [...e.options].slice(0, 15).map((o) => o.text).join(' | ') : ['checkbox', 'radio'].includes(e.type) ? (e.checked ? 'ticked' : 'not ticked') : e.getAttribute('aria-checked') || e.getAttribute('aria-pressed') ? 'on: ' + (e.getAttribute('aria-checked') || e.getAttribute('aria-pressed')) : 'value' in e && e.value && e.tagName !== 'BUTTON' ? 'filled in: ' + String(e.value).slice(0, 60) : '',
      e.required && 'needed', e.disabled && 'switched off', e.validationMessage && e.value && 'problem: ' + e.validationMessage, e.min && 'from ' + e.min, e.max && 'to ' + e.max].filter(Boolean).join(', ')
    return '[' + (i + 1) + '] ' + kind + ' “' + name(e) + '”' + (about ? ' (' + about + ')' : '')
  })
  return { at: location.pathname + location.search + location.hash, title: document.title, text: (modal ?? document.body).innerText.replace(/\\n{2,}/g, '\\n').slice(0, 5000), modal: !!modal, lines }`

async function look() {
  const p = await run(LOOK)
  const news = events.splice(0).slice(-5)
  return [`Page: ${p.title} (${p.at})${p.modal ? ', with a box open on top' : ''}`, ...(news.length ? ['', ...news] : []), '', 'What it says:', p.text || '(nothing)', '', 'What you can use:', ...(p.lines.length ? p.lines : ['(nothing)'])].join('\n')
}

async function spot(n) {
  const place = await run(`const e = window.__standout?.[${Number(n) - 1}]
    if (!e || !e.isConnected) throw new Error('There is no number ${Number(n)} any more. Look at the page again.')
    if (e.target === '_blank') e.target = '_self'
    const shown = e.getBoundingClientRect().width > 0 ? e : e.labels?.[0] ?? e
    shown.scrollIntoView({ block: 'center', behavior: 'instant' })
    const r = shown.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y)
    return { x, y, covered: !!top && !shown.contains(top) && !top.contains(shown) && !e.contains(top) }`)
  if (place.covered) throw new Error('Something else is on top of that, so a person couldn’t press it.')
  return place
}
async function pressAt(x, y) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
}
// Waits until the page stops changing, for at most 5 seconds.
async function settle() {
  let last = null
  for (let i = 0; i < 20; i++) {
    await wait(250)
    const now = await run('return document.readyState + document.body?.innerText').catch(() => null)
    if (now !== null && now === last && i > 1) return
    last = now
  }
}
const KEYS = { Enter: ['\r', 13], Tab: ['', 9], Escape: ['', 27], Backspace: ['', 8], ArrowUp: ['', 38], ArrowDown: ['', 40], ArrowLeft: ['', 37], ArrowRight: ['', 39], Space: [' ', 32] }

const n = { type: 'integer', description: 'The number shown when you look' }
const tools = {
  look: ['Read the page: its text and a numbered list of what you can use.', {}, look],
  see: ['See a picture of the page, to judge how it looks.', {}, async () => ({ image: (await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 })).data })],
  press: ['Press a button, link, checkbox or field.', { n }, async (a) => { const { x, y } = await spot(a.n); await pressAt(x, y); await settle(); return look() }],
  type: ['Fill in a field, replacing what is there. Dates as 2027-01-31, times as 14:30.', { n, text: { type: 'string' } }, async (a) => {
    const { x, y } = await spot(a.n), text = JSON.stringify(a.text)
    const direct = await run(`const e = window.__standout[${Number(a.n) - 1}]
      if (!['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range'].includes(e.type)) return false
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${text})
      e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true`)
    if (!direct) {
      await pressAt(x, y)
      await run(`const e = window.__standout[${Number(a.n) - 1}]; e.focus(); e.select ? e.select() : getSelection().selectAllChildren(e)`)
      await send('Input.insertText', { text: a.text })
    }
    await settle(); return look()
  }],
  choose: ['Choose from a list.', { n, choice: { type: 'string', description: 'The words of the choice' } }, async (a) => {
    await run(`const e = window.__standout?.[${Number(a.n) - 1}], wanted = ${JSON.stringify(a.choice)}.trim()
      const o = [...(e?.options ?? [])].find((o) => o.text.trim() === wanted) ?? [...(e?.options ?? [])].find((o) => o.text.includes(wanted))
      if (!o || o.disabled) throw new Error('That choice isn’t in the list.')
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, o.value)
      e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }))`)
    await settle(); return look()
  }],
  key: ['Press a key.', { key: { type: 'string', enum: Object.keys(KEYS) } }, async (a) => {
    const [text, windowsVirtualKeyCode] = KEYS[a.key], key = a.key === 'Space' ? ' ' : a.key
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code: a.key, text, windowsVirtualKeyCode })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: a.key, windowsVirtualKeyCode })
    await settle(); return look()
  }],
  press_at: ['Press a point in the picture, for games and drawings that have no numbered parts.', { x: { type: 'number' }, y: { type: 'number' } }, async (a) => { await pressAt(a.x, a.y); await settle(); return look() }],
  go: ['Open another page of this same app, such as /admin. Also reloads.', { path: { type: 'string' } }, async (a) => {
    const to = new URL(a.path, job.url)
    if (to.origin !== home) throw new Error('Only pages of this app can be opened.')
    await go(to.href); return look()
  }],
  sign_in: ['Fill in the name-and-password box of the browser itself, then open this page again.', { name: { type: 'string' }, password: { type: 'string' } }, async (a) => {
    login = { username: a.name, password: a.password }; asked = false
    await go(await run('return location.href')); return look()
  }],
  pause: ['Wait up to 10 seconds, for something that takes time.', { seconds: { type: 'number' } }, async (a) => { await wait(Math.min(Math.max(a.seconds, 0), 10) * 1000); return look() }],
  read_file: ['Read a small text file the running app has in its folder, such as a password it made.', { path: { type: 'string' } }, async (a) => {
    const root = fs.realpathSync(job.dir), file = fs.realpathSync(path.join(root, a.path))
    if (!file.startsWith(root + path.sep)) throw new Error('That file isn’t part of the app.')
    return fs.readFileSync(file, 'utf8').slice(0, 4000)
  }],
  result: ['Write down how one thing on the list went.', {
    number: { type: 'integer', description: 'Its number on the list' },
    worked: { type: 'string', enum: ['yes', 'no', 'unsure'], description: 'yes: you did it and saw it work. no: you tried properly and it doesn’t work. unsure: you couldn’t try it.' },
    saw: { type: 'string', description: 'What you saw, in one short plain sentence' },
  }, async (a) => {
    if (!(a.number >= 1 && a.number <= job.count)) throw new Error(`The list goes from 1 to ${job.count}.`)
    const all = fs.existsSync(job.out) ? JSON.parse(fs.readFileSync(job.out, 'utf8')) : {}
    fs.writeFileSync(job.out, JSON.stringify({ ...all, [a.number]: { worked: a.worked, saw: a.saw } }))
    return 'Noted.'
  }],
  finish: ['Finish. First go to the screen that best shows what was asked for, as someone would want to see it.', {}, async () => {
    if (job.picture) { await run('scrollTo(0, 0)'); await wait(300); await savePicture(browser, SIZES.desktop, job.picture) }
    return 'Done. Stop here.'
  }],
}

const answer = (id, body) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...body })}\n`)
async function call({ name, arguments: args = {} }) {
  try {
    if (!Object.hasOwn(tools, name)) throw new Error('There is no such tool.')
    const r = await tools[name][2](args)
    return { content: [r.image ? { type: 'image', data: r.image, mimeType: 'image/jpeg' } : { type: 'text', text: r }] }
  } catch (e) { return { isError: true, content: [{ type: 'text', text: e.message.replace(/^Error: /, '') }] } }
}
let queue = go(job.url).catch((e) => events.push(`The page didn’t open: ${e.message}`))
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m; try { m = JSON.parse(line) } catch { return }
  if (m.id === undefined) return
  if (m.method === 'initialize') answer(m.id, { result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'page', version: '1.0.0' } } })
  else if (m.method === 'ping') answer(m.id, { result: {} })
  else if (m.method === 'tools/list') answer(m.id, { result: { tools: Object.entries(tools).map(([name, [description, properties]]) => ({ name, description, inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } })) } })
  else if (m.method === 'tools/call') queue = queue.then(async () => answer(m.id, { result: await call(m.params) })) // one at a time, in order
  else answer(m.id, { error: { code: -32601, message: 'Not supported' } })
}).on('close', async () => { await browser.close(); process.exit() })
