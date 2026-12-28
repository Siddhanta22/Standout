import { LARGEST, MOST, check, isPicture } from './kinds.js'
import { AGENTS } from './agents.js'
const ALL = Object.keys(AGENTS), NAMES = Object.fromEntries(ALL.map((n) => [n, AGENTS[n].name]))
const list = (names) => new Intl.ListFormat('en').format(names.map((n) => NAMES[n]))
const theirs = (names) => `${list(names)}’s ${names.length > 1 ? 'versions' : 'version'}`
// Says exactly who builds it, while that still fits.
const crew = (names) => (names.length > 2 ? `${names.length} agents` : list(names))
const LEVELS = { best: 'Most capable', fast: 'Faster' }, USES = { best: 'Complex tasks', fast: 'Everyday tasks' }
// The names people know, from the ids both.mjs saves.
const MODEL_NAMES = Object.fromEntries(ALL.flatMap((n) => Object.values(AGENTS[n].models).map((m) => [m.id, m.name])))
const modelName = (saved = '') => { const id = saved.split(',')[0]; return MODEL_NAMES[id] ?? id }
const took = (minutes) => (!Number(minutes) ? '' : Number(minutes) < 1 ? 'under a minute' : `${Math.round(minutes)} min`)
const STOPPED = 'you stopped it' // the reason both.mjs saves when you stop an agent
const NO_REASON = ['it stopped unexpectedly', 'stopped without saying why'] // what both.mjs saves when an agent gives no reason, now and in older conversations
const SIGNED_OUT = 'it isn’t signed in' // the reason both.mjs saves when an agent has to be signed in again
// What people read for each step both.mjs reports: where it is, not how it works underneath.
// Every agent puts on a show, and one stands out. Only the waiting is playful: errors, buttons and results stay plain.
// The first of each names the step. The rest take turns while it runs, so a long step doesn't look stuck.
const STEPS = {
  'Copying your project': ['Setting the stage'],
  Building: ['Building the set', 'Learning the lines', 'Finding its rhythm', 'Stepping into the light'],
  'Looking at its own screenshots': ['Checking the mirror', 'Adjusting the lights', 'One more run-through'],
  'Checking that it works': ['Sound check', 'Dress rehearsal', 'Places, everyone'],
}
const COMPARING = ['Holding the auditions', 'Taking a second look', 'Drumroll, please']
const stepName = (step) => STEPS[step]?.[0] ?? step
const wordNow = (words, since) => words[Math.floor(Math.max(0, Date.now() - since) / 6000) % words.length]
// Screen readers get the step's name once, not every change of words.
const changing = (words, since) => [h('span.hidden', {}, words[0]), h('span.word', { 'aria-hidden': 'true', 'data-words': JSON.stringify(words), 'data-since': since }, wordNow(words, since))]
setInterval(() => document.querySelectorAll('.word').forEach((x) => {
  const word = wordNow(JSON.parse(x.dataset.words), x.dataset.since)
  if (x.textContent === word) return
  x.textContent = word
  x.classList.remove('fresh'); void x.offsetWidth; x.classList.add('fresh') // plays the change again
}), 500)
// The page is redrawn while things move, so each movement picks up where it was.
const inStep = (ms) => `animation-delay:-${Date.now() % ms}ms`

let state = null
let draft = ''
let attached = [] // files waiting to go with it: { name, src, data } new ones, or { name, src, run, file } from an earlier request
let ui = { panel: null, watch: [], open: [], others: [], code: null, warn: null, listOpen: false, listClosed: false, deleting: null, cancelling: false, opening: [], notes: {}, installing: null, using: null, stopping: false, busy: false, change: null } // what's open on this page

// ---------- Small helpers ----------

function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.')
  const el = document.createElement(name || 'div')
  if (classes.length) el.className = classes.join(' ')
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'value') el.value = v
    else if (k === 'style') el.style.cssText = v // as an attribute, the page's own rules would block it
    else if (k in el && typeof v !== 'string') el[k] = v
    else el.setAttribute(k, v)
  }
  el.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false))
  return el
}
const button = (label, onclick, kind = '') => h(`button${kind && `.${kind}`}`, { type: 'button', onclick }, label)
const title = (text) => h('h1', { tabindex: '-1' }, text)
const working = () => !!state.live && !state.live.error
const busy = () => working() || !!state.building // only one request is built at a time
// Each maker's own logo, from its VS Code extension, so you can tell at a glance whose version it is.
const LOGOS = {
  claude: '<path fill="#d97757" stroke="none" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/>',
  codex: '<path fill="currentColor" stroke="none" d="M13.795 23.856q-1.188 0-2.256-.448a6.1 6.1 0 0 1-1.9-1.247 5.8 5.8 0 0 1-1.875.306 5.8 5.8 0 0 1-2.944-.777 6.1 6.1 0 0 1-2.184-2.12q-.807-1.34-.808-2.99 0-.682.19-1.482a6.3 6.3 0 0 1-1.472-2.002 5.76 5.76 0 0 1 .024-4.85q.546-1.177 1.52-2.024a5.5 5.5 0 0 1 2.303-1.2A5.55 5.55 0 0 1 5.485 2.62 6.06 6.06 0 0 1 7.575.925 5.85 5.85 0 0 1 10.21.313q1.187 0 2.255.447a6.1 6.1 0 0 1 1.9 1.248 5.8 5.8 0 0 1 1.875-.306q1.59 0 2.944.776a5.9 5.9 0 0 1 2.16 2.12q.832 1.34.832 2.99 0 .682-.19 1.483a6.2 6.2 0 0 1 1.472 2.024q.522 1.13.522 2.378 0 1.272-.546 2.449a6.1 6.1 0 0 1-1.543 2.048 5.45 5.45 0 0 1-2.28 1.177 5.4 5.4 0 0 1-1.115 2.402 5.8 5.8 0 0 1-2.066 1.695 5.85 5.85 0 0 1-2.635.612M7.93 20.913q1.188 0 2.066-.495l4.463-2.542a.52.52 0 0 0 .238-.448v-2.024L8.95 18.676a.97.97 0 0 1-1.044 0L3.419 16.11a.7.7 0 0 1-.024.165v.282q0 1.201.57 2.213.594.99 1.639 1.554 1.044.59 2.326.589m.238-3.838q.143.07.26.07a.46.46 0 0 0 .238-.07l1.781-1.012-5.722-3.296q-.522-.306-.522-.918v-5.11a4.27 4.27 0 0 0-1.9 1.602 4.13 4.13 0 0 0-.712 2.354q0 1.155.594 2.213.593 1.06 1.543 1.601zm5.627 5.227q1.258 0 2.279-.565a4.25 4.25 0 0 0 1.614-1.554q.594-.99.594-2.213v-5.085q0-.283-.237-.424l-1.805-1.036v6.568q0 .613-.522.919l-4.487 2.566q1.163.825 2.564.824m.902-8.617v-3.202l-2.683-1.507-2.707 1.507v3.202l2.707 1.507zm-6.933-7.51q0-.612.522-.918l4.488-2.567a4.34 4.34 0 0 0-2.564-.824q-1.26 0-2.28.565a4.25 4.25 0 0 0-1.614 1.554q-.57.99-.57 2.213v5.062q0 .283.237.447l1.781 1.036zm12.061 11.253a4.13 4.13 0 0 0 1.876-1.6 4.2 4.2 0 0 0 .712-2.355q0-1.154-.593-2.213-.594-1.06-1.544-1.6l-4.44-2.543q-.142-.095-.26-.071a.46.46 0 0 0-.238.07l-1.78.99 5.745 3.319q.26.141.38.377a.9.9 0 0 1 .142.518zm-4.772-11.96q.522-.33 1.045 0l4.51 2.614v-.424q0-1.13-.57-2.142a4.1 4.1 0 0 0-1.59-1.648q-1.02-.613-2.374-.613-1.187 0-2.066.495L9.545 6.292a.52.52 0 0 0-.238.448v2.025z"/>',
}
const PICTURES = { antigravity: '/antigravity.svg' } // its colours run into each other, which a single shape can't show. From its website
const logo = (n, size = 18) => h('span.logo-of', { 'aria-hidden': 'true' }, PICTURES[n] ? h('img', { src: PICTURES[n], alt: '', width: size, height: size }) : LOGOS[n] ? svg(LOGOS[n], size) : h('b', { style: `font-size:${size * 0.7}px` }, NAMES[n][0]))
const who = (n, text) => h('span.who', {}, logo(n), text)
const asked = (x) => [!x.added && attachments(sentWith(x)), h('p.asked', { tabindex: '0', 'aria-label': 'Your request' }, x.added ? `Have ${NAMES[x.added]} try it too` : x.request), !x.added && x.asked && [h('p.said', {}, x.asked.question), h('p.asked', {}, x.asked.answer)]]
const toggle = (list, id) => { ui[list] = ui[list].includes(id) ? ui[list].filter((x) => x !== id) : [...ui[list], id]; draw() }

let acted = 0 // counts clicks, so an older status reply can't undo a newer screen
let hide
function say(text) {
  const box = document.getElementById('notice')
  box.textContent = text
  clearTimeout(hide)
  hide = setTimeout(() => (box.textContent = ''), 7000)
}

async function get(url) {
  const r = await fetch(url), body = await r.json()
  if (!r.ok) throw new Error(body.error)
  return body
}

// Opens the system's own folder window, where you can also make a new folder.
async function chooseProject() {
  const r = await act('project')
  if (!r) return false
  if (r.typePath) { ui.panel = 'path'; draw(); say('This computer has no folder window, so type the path instead.'); document.getElementById('folder').focus(); return false }
  if (r.setUp) say(`Git was set up in ${r.chosen}.`)
  return !!r.chosen
}

async function post(what, data) {
  const r = await fetch(`/api/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }), body = await r.json()
  if (!r.ok) throw Object.assign(new Error(body.error), { crash: body.crash })
  return body
}
const whatWent = (e) => (e instanceof TypeError ? 'The app isn’t running. Start it again in the terminal.' : e.message)

async function act(what, data = {}) {
  if (ui.busy) return null
  ui.busy = true; acted++; draw()
  try {
    const r = await fetch(`/api/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
    const body = await r.json()
    if (body.state) state = body.state
    if (!r.ok) throw new Error(body.error)
    return body
  } catch (e) {
    say(whatWent(e))
    return null
  } finally { ui.busy = false; draw() }
}

// ---------- What the buttons do ----------

const reset = () => Object.assign(ui, { panel: null, watch: [], open: [], others: [], code: null, warn: null, cancelling: false, using: null, change: null })
const focusAsk = () => document.getElementById('ask')?.focus()
function write(text, files = attached) { draft = text; attached = files; drawn = ''; draw(); focusAsk() }

// ---------- Files ----------

const sentWith = (x) => (x.files ?? []).map((file) => ({ name: file, src: `/api/file/${x.id}/${encodeURIComponent(file)}`, run: x.id, file }))
const inFull = (x) => (x.asked ? `${x.request}\n\n${x.asked.answer}` : x.request) // to send or edit it again without being asked again
const toSend = (list) => list.map(({ name, data, run, file }) => (run ? { run, file } : { name, data }))
const readFile = (f, how) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(null); r[how](f) })
async function addFiles(files) {
  const chat = state.chat, added = []
  let problem
  for (const f of files) {
    const bytes = f.size > LARGEST ? { length: f.size } : await readFile(f, 'readAsArrayBuffer') // a folder can't be read
    const answer = bytes === null ? { problem: `${f.name} couldn’t be read. Folders can’t be added.` } : bytes.length > LARGEST ? { problem: 'Each file can be up to 10 MB.' } : check(f.name, new Uint8Array(bytes))
    if (answer.problem) { problem ??= answer.problem; continue }
    const type = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' }[answer.kind] ?? 'text/plain;charset=utf-8' // so opening one shows it, and never runs it
    added.push({ name: f.name, picture: type.startsWith('image/'), src: URL.createObjectURL(new Blob([bytes], { type })), data: (await readFile(f, 'readAsDataURL')).split(',')[1] ?? '' })
  }
  if (state.chat !== chat) return // you've moved to another conversation meanwhile
  if (attached.length + added.length > MOST) problem = `You can add up to ${MOST} files.`
  write(draft, [...attached, ...added].slice(0, MOST))
  if (problem) say(problem)
}
const attachments = (list, extra) => list.length > 0 && h('.thumbs', {}, list.map((p) => {
  const picture = p.picture ?? isPicture(p.name)
  return h(`.thumb${picture ? '' : '.file'}`, {}, h('a', { href: p.src, target: '_blank', rel: 'noopener', title: p.name, 'aria-label': `Open ${p.name}` }, picture ? h('img', { src: p.src, alt: '' }) : [svg(ICONS.file), h('span', {}, p.name)]), extra?.(p))
}))
// Dropping one anywhere on the page adds it. Without this, the browser would leave the page to show it.
const carries = (e) => [...e.dataTransfer?.types ?? []].includes('Files')
const canAdd = () => !!document.getElementById('ask')
addEventListener('dragover', (e) => { if (!carries(e)) return; e.preventDefault(); document.body.classList.toggle('dropping', canAdd()) })
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping') })
addEventListener('drop', (e) => { document.body.classList.remove('dropping'); if (!carries(e)) return; e.preventDefault(); if (canAdd()) addFiles([...e.dataTransfer.files]) })

// Asked once for each project, before its first build. What you were doing carries on after you answer.
let next = null
function askedInternet(then) {
  if (state.internet !== null) return true // you've answered
  next = then; ui.panel = 'internet'; draw()
  document.querySelector('.panel .levels button')?.focus()
  return false
}
async function setInternet(allow) {
  const then = next
  closePanel()
  if (await act('internet', { allow }) && then) then()
}

async function send() {
  if (state.paused?.question) return sendAnswer()
  const text = draft, files = attached
  if (!text.trim()) { say('Type what you want first.'); return focusAsk() }
  if (busy()) return say(working() ? 'Wait for this one to finish, or cancel it.' : 'Another conversation is still building. Wait for it, or cancel it there.')
  if (state.choose && !ui.change) return askWhich()
  askToNotify()
  if (!state.project && !await chooseProject()) return
  if (!askedInternet(send)) return
  draft = ''; attached = []
  if (await act('build', { request: text, files: toSend(files), change: ui.change ?? undefined })) { reset(); write(draft) } else { if (!ui.change?.fix) ui.change = null; write(text, files) }
}
// Standout asked something back. What you type next answers it, and nothing at all means: just build it.
async function sendAnswer(skip) {
  const text = draft, files = attached
  if (!skip && !text.trim() && !files.length) { say('Type your answer, or choose Just build it.'); return focusAsk() }
  if (busy()) return say('Another conversation is still building. Wait for it, or cancel it there.')
  askToNotify()
  draft = ''; attached = []
  if (await act('answer', { run: state.paused.id, text: skip ? '' : text, files: skip ? [] : toSend(files) })) { reset(); write(draft) } else write(text, files)
}
// With more than one version, only you know which one you mean. Nothing is sent until you say.
function askWhich() {
  ui.panel = 'which'; draw()
  document.getElementById('which-1')?.focus()
}
function changeThis(name) { ui.panel = null; ui.change = { run: state.choose.run, name }; send() }
async function again(request, who, change, files = []) { if (busy()) return; if (state.choose && !change) { write(request, files); return setTimeout(askWhich) } askToNotify(); if (!askedInternet(() => again(request, who, change, files))) return; if (await act('build', { request, who, files: toSend(files), change: change ?? undefined })) { reset(); draw() } }
async function resume(run) { if (busy()) return say('Another conversation is still building. Wait for it, or cancel it there.'); askToNotify(); if (await act('resume', { run })) { reset(); draw() } }
async function cancel() { ui.cancelling = false; const { added, change } = state.live, request = inFull(state.live), back = sentWith(state.live), typed = draft || attached.length; if (!await act('cancel')) return; if (!typed && !added && change?.fix) ui.change = change; if (typed || added) write(draft); else write(request, back) }
// In the first minute there's little to lose, so it stops at once.
function askCancel() {
  if (Date.now() - Math.min(...Object.values(state.live.started)) < 60_000) return cancel()
  ui.cancelling = true; draw()
  document.getElementById('keep-building')?.focus({ preventScroll: true })
  document.querySelector('.asking')?.scrollIntoView({ block: 'nearest' })
}
function keepBuilding() { ui.cancelling = false; draw(); document.getElementById('cancel')?.focus() }
function closePanel() { const name = ui.panel; ui.panel = null; next = null; draw(); if (name === 'which') focusAsk(); else document.getElementById(`pick-${name}`)?.focus() }
async function tickAgent(name, by) {
  const now = by.includes(name) ? by.filter((n) => n !== name) : [...by, name]
  if (!now.length) return say('At least one agent has to build it.')
  ui.change = null
  await act('who', { who: now })
}
async function pick(what, data) { closePanel(); const id = document.activeElement?.id; await act(what, data); document.getElementById(id)?.focus() }
const changes = {} // which version each of those drafts is for, if you've said
const drafts = {} // what you typed in each conversation but haven't sent
async function go(what, id) {
  const from = state.chat ?? 'new'
  drafts[from] = [draft, attached]; changes[from] = ui.change
  const r = await act(what, { id })
  if (!r) return
  reset()
  ui.listOpen = false; ui.deleting = null
  const to = state.chat ?? 'new', [text, files] = drafts[to] ?? ['', []]
  ui.change = changes[to] ?? null
  delete drafts[to]; delete changes[to]
  write(text, files)
}
const fresh = () => go('fresh')
const reopen = (id) => go('reopen', id)
async function remove(id) {
  const here = id === state.chat
  if (!await act('delete', { id })) return
  delete drafts[id]
  ui.deleting = null
  if (here) { reset(); draft = drafts.new ?? ''; delete drafts.new; drawn = '' }
  if (!chatList().length) ui.listOpen = false
  draw()
  say('Conversation deleted.')
  ;(document.querySelector('#side .chat') ?? document.getElementById('ask'))?.focus()
}

// While others still build, using a version means stopping them, so that's asked first.
const stillBuilding = () => state.live.names.filter((n) => !['Finished', 'Stopped', 'Not available'].includes(state.live.steps[n]))
function askUse(name) {
  ui.code = null; ui.using = name; draw()
  document.getElementById('use-now')?.focus({ preventScroll: true })
  document.querySelector('.asking')?.scrollIntoView({ block: 'nearest' })
}
async function use(run, name, force) {
  const early = state.live?.id === run
  if (early && !force && ui.using !== name && stillBuilding().length) return askUse(name)
  if (early) { ui.using = name; ui.stopping = true; ui.warn = null }
  const r = await act('use', { run, name, force })
  ui.using = null; ui.stopping = false; draw()
  if (!r) return
  ui.warn = r.conflicts.length ? { files: r.conflicts, run, name } : null
  ui.code = null
  draw()
}
async function undo(run, force) {
  const r = await act('undo', { run, force })
  if (!r) return
  ui.warn = r.conflicts.length ? { files: r.conflicts, run, undo: true } : null
  if (!ui.warn) say('Undone. Your project is back to how it was.')
  draw()
}
async function openPage(run, name) {
  const key = `${run}/${name}`
  if (ui.opening.includes(key)) return
  const tab = window.open('', '_blank') // opened right away, or the browser blocks it
  if (tab) { tab.document.title = 'Starting…'; tab.document.body.textContent = 'Starting…' }
  ui.opening = [...ui.opening, key]; delete ui.notes[key]; draw()
  try { // a version can take a minute to start, and nothing else has to wait for it
    const r = await post('open', { run, name })
    if (tab) { tab.opener = null; tab.location = r.url } else ui.notes[key] = 'Your browser blocked the new tab. Allow pop-ups for Standout, then open it again.'
    if (r.keys) ui.notes[key] = 'Some parts may not work in the opened page, because your private keys were left out. They work once you use this version.'
  } catch (e) { tab?.close(); ui.notes[key] = e.crash === undefined ? whatWent(e) : { crash: e.crash } }
  ui.opening = ui.opening.filter((x) => x !== key); draw()
}
// Fills the box with what went wrong. Only the agent that made this version gets it, so nothing is compared again.
function askFix(run, name, crash) {
  const text = `This version doesn’t start. Please fix it.${crash ? `\n\nThe error was: ${crash}` : ''}`
  ui.change = { run, name, fix: true }
  write(draft.trim() && !draft.startsWith(text) ? `${text}\n\n${draft}` : text)
}
async function signIn(name) { if (await act('signin', { name })) say(`Sign in to ${NAMES[name]} in the terminal, then come back and try again.`) }
async function installPackages(run) {
  if (ui.installing) return
  ui.installing = run; delete ui.notes[run]; draw()
  try { const r = await post('install', { run }); acted++; state = r.state; say('Installed.') } catch (e) { ui.notes[run] = whatWent(e) }
  ui.installing = null; draw()
}
async function showCode(run, name, file) {
  try {
    const url = `/api/code/${run}/${name}`, same = ui.code?.run === run && ui.code.name === name
    const files = same ? ui.code.files : await get(url)
    const picked = file ?? files[0]?.path
    ui.code = { run, name, files, file: picked, diff: picked ? await get(`${url}?file=${encodeURIComponent(picked)}`) : null }
    draw()
  } catch (e) { say(e.message) }
}

// ---------- Parts ----------

// Everything below shows one turn, `t`: a request and what came of it.

function openButton(t, name, kind = '') {
  const key = `${t.id}/${name}`, starting = ui.opening.includes(key)
  return t.versions[name].page && h(`button${kind && `.${kind}`}`, { type: 'button', id: `open-${key}`, disabled: starting, onclick: () => openPage(t.id, name) }, starting ? 'Starting…' : 'Open it')
}
const canFix = (t) => state.turns?.at(-1)?.id === t?.id && !t?.lost && !state.live
const noteFor = (key, t, name) => {
  const note = ui.notes[key], last = canFix(t)
  return h('div', { role: 'status' }, note && (note.crash === undefined ? h('p.small', {}, note) : h('.stack', {}, h('p', {}, 'This version needs a fix before it opens.'),
    last && h('div', {}, h('button', { type: 'button', id: `fix-${key}`, onclick: () => askFix(t.id, name, note.crash) }, 'Ask for a fix')))))
}

// You sign in yourself, in the terminal. This only starts it there.
const signedOut = (n, more = '') => h('.stack', {}, h('p', {}, `${NAMES[n]} is signed out${more}. Sign in from the terminal, then try again.`),
  h('div', {}, h('button', { type: 'button', id: `sign-in-${n}`, 'aria-label': `Run in the terminal: sign in to ${NAMES[n]}`, onclick: () => signIn(n) }, svg(ICONS.terminal), 'Run in the terminal')))

// Asks before a build is cut short for a version that's already finished.
function confirmUse(name) {
  const going = stillBuilding(), rest = list(going), are = going.length > 1 ? 'are' : 'is'
  if (ui.stopping) return h('p', { role: 'status' }, 'Adding it to your project…')
  return h('.stack.asking', { role: 'group', 'aria-label': 'Use this version now?' }, h('p', {}, rest ? `${rest} ${are} still building. Use ${NAMES[name]}’s version and stop ${rest}?` : `Use ${NAMES[name]}’s version now?`),
    h('.row', {}, h('button.main', { type: 'button', id: 'use-now', onclick: () => use(state.live.id, name) }, rest ? `Use it and stop ${rest}` : 'Use it'),
      button('Keep building', () => { ui.using = null; draw(); document.getElementById(`use-${name}`)?.focus() })))
}

function versionButtons(t, name, { label = 'Use this', main = true } = {}) {
  const v = t.versions[name]
  if (t.live && ui.using === name) return confirmUse(name)
  const broken = v.crash !== undefined && canFix(t) // already known not to open, so fixing it comes first
  return h('.stack', {}, h('.row', {},
    broken && h('button.main', { type: 'button', id: `fix-${t.id}/${name}`, onclick: () => askFix(t.id, name, v.crash) }, 'Ask for a fix'),
    v.changed && h(`button${main && !broken ? '.main' : ''}`, { type: 'button', id: t.live ? `use-${name}` : null, onclick: () => use(t.id, name) }, label),
    !broken && openButton(t, name, main ? '' : 'link'),
    v.changed && button('See code changes', () => showCode(t.id, name), 'link')), t.closed?.[name] && h('p.small', {}, 'It was closed so another version could be checked. You can open it again.'), noteFor(`${t.id}/${name}`, t, name))
}

function picture(t, name, first = '') {
  const v = t.versions[name], mat = (x) => h('.mat', {}, x)
  if (v.shot) return mat(h('img.shot', { src: v.shot + first, alt: `Screenshot of ${NAMES[name]}’s version` }))
  return mat(h('p.noshot', {}, v.changed ? `${v.files} ${v.files === 1 ? 'file' : 'files'} changed` : 'No changes needed'))
}

function checks(t, name) {
  const v = t.versions[name], says = { passed: 'passed', failed: 'failed', 'no tests': 'found nothing to run', unchecked: `not checked: ${v.testWhy}` }
  const text = [v.test && `Tests ${says[v.test]}.`, v.build && `Build ${says[v.build]}.`].filter(Boolean).join(' ')
  return text
}
// What was tried in the browser. Opening is only worth a line when it didn't, or when nothing else was tried.
function checklist(t, name) {
  const seen = t.versions[name].tried ?? [], all = !crashed(t, name) ? seen : [{ what: 'It opens', worked: 'no' }, ...seen.filter((x) => x.what !== 'It opens')], list = all.filter((x) => x.what !== 'It opens' || x.worked !== 'yes' || all.length === 1)
  const marks = { yes: ['tick', 'Works'], no: ['cross', 'Doesn’t work'], unsure: ['dash', 'Not checked'] }
  return list.length > 0 && h('ul.tried', {}, list.map((x) => h(`li.${x.worked}`, {}, h('span.mark', { role: 'img', 'aria-label': marks[x.worked][1] }, svg(ICONS[marks[x.worked][0]], 16)),
    h('span', {}, x.what === 'It opens' && x.worked === 'no' ? 'Needs a fix before it opens' : [x.what, x.worked !== 'yes' && h('span.soft', {}, ` ${marks[x.worked][1]}${x.saw ? `: ${x.saw}` : ''}`)]))))
}
const facts = (t, name, concern) => h('.stack', {}, checklist(t, name), (checks(t, name) || concern) && h('p.small', {}, h('b', {}, checks(t, name)), concern && h('span.soft', {}, ` Watch out: ${concern}`)))
const reasons = (list) => list.length > 0 && h('ul', {}, list.map((r) => h('li', {}, r)))
// Known not to open, from the first look or because it just failed when you opened it. Headings follow this, so none keeps saying it works.
const crashed = (t, n) => t.versions[n].crash !== undefined || ui.notes[`${t.id}/${n}`]?.crash !== undefined
const heading = (text) => h('h2.big', {}, text)
const marked = (text) => h('span.chosen', {}, svg(ICONS.tick, 24), text) // the one green on the page: only ever the result that stands out
// The agent's own closing words, without the screenshot round and Markdown marks.
const note = (t, name) => { const text = t.versions[name].note.replace(/\*\*|`|^#+ /gm, '').trim(); return text && h('p.note', {}, text.length > 700 ? `${text.slice(0, 700)}…` : text) }

// The agent's own notes, as plain lines. Commands between backticks look like commands.
const getStarted = (text) => h('.stack.start', {}, h('p', {}, h('b', {}, 'To get started')), h('ul', {}, text.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim()).filter((l) => l && !l.startsWith('```')).slice(0, 6)
  .map((l) => h('li', {}, l.split('`').map((part, i) => (i % 2 ? h('code', {}, part) : part))))))

function versionCard(t, name, text, ...content) {
  return h('.card.split', {}, picture(t, name), h('.stack', {},
    h('.row.between', {}, h('span.who', {}, steppingForward(t, name), `${NAMES[name]}’s version`), h('span.small.soft', {}, [modelName(t.versions[name].model), took(t.versions[name].minutes)].filter(Boolean).join(' · '))),
    heading(text), ...content))
}

// Versions that are finished while the build goes on. Nobody has to wait for the rest to look at one.
function readyNow(live) {
  const names = Object.keys(live.versions ?? {}).filter((n) => live.versions[n].changed), t = { ...live, live: true }
  if (!names.length) return null
  const card = (n) => [names.every((x) => live.versions[x].shot) && picture(t, n, '?first'), h('.stack', {}, who(n, `${NAMES[n]}’s version is finished`), facts(t, n), versionButtons(t, n, { label: 'Use this now', main: false }))]
  if (names.length > 1) return h('.split.pair', {}, names.map((n) => h('.card.stack', {}, card(n))))
  return h(`.card${live.versions[names[0]].shot ? '.split' : '.stack'}`, {}, card(names[0]))
}

const OUTCOMES = { best: (x) => (x.unchanged ? 'Nothing to change' : `${x.broken ? 'Closest' : x.judges === 1 ? 'Recommended' : 'Best result'}: ${NAMES[x.winner]}`), near: (x) => `Suggested: ${NAMES[x.winner]}`, only: (x) => `Only ${NAMES[x.winner]} finished`, single: (x) => `${NAMES[x.winner]}’s version ${x.broken ? 'needs more work' : 'is ready'}`, unjudged: (x) => (x.unopened ? 'Needs a fix' : 'No recommendation'), nochange: () => 'No changes made', failed: (x) => (x.stopped ? 'You stopped this one' : x.unavailable ? 'Not available' : 'Didn’t finish') }
// Past conversations, on the left. Always there on a wide window, and one click away on a narrow one.
const wide = matchMedia('(min-width: 1000px)')
const chatList = () => state.chats ?? state.history ?? []
const listShown = () => chatList().length > 0 && (wide.matches ? !ui.listClosed : ui.listOpen)
function toggleList() {
  if (wide.matches) { ui.listClosed = !ui.listClosed; try { localStorage.listClosed = ui.listClosed ? '1' : '' } catch {} } else ui.listOpen = !ui.listOpen
  ui.deleting = null
  draw()
  if (!wide.matches) document.getElementById(ui.listOpen ? 'close-list' : 'list')?.focus()
}
document.getElementById('shade').addEventListener('click', toggleList)
wide.addEventListener('change', () => { drawn = ''; draw() })
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !state) return
  if (ui.panel) closePanel()
  else if (ui.cancelling) keepBuilding()
  else if (ui.deleting) { const id = ui.deleting; ui.deleting = null; draw(); document.getElementById(`delete-${id}`)?.focus() } else if (ui.listOpen && !wide.matches) toggleList()
})

// A click anywhere else closes an open panel, once that click has done its own job.
addEventListener('click', (e) => {
  const open = ui.panel
  if (!open || open === 'path' || e.target.closest?.('.panel, .picker, .where')) return
  setTimeout(() => { if (ui.panel === open) { ui.panel = null; next = null; draw() } })
})

function side() {
  const when = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const about = (x) => (x.building ? 'Building…' : x.question ? 'Waiting for your answer' : x.paused ? 'Interrupted' : x.used ? `${NAMES[x.used]}’s version is in your project` : OUTCOMES[x.kind](x))
  return [h('.row.between', {}, h('h2', {}, 'Conversations'), h('button.link.narrow-only', { type: 'button', id: 'close-list', onclick: toggleList }, 'Close')),
    h('ul.chats', {}, chatList().map((x) => h(`li${x.id === state.chat ? '.current' : ''}`, {}, ui.deleting === x.id
      ? h('.confirm', { role: 'group', 'aria-label': 'Delete this conversation?' }, h('p', {}, h('b', {}, 'Delete this conversation?')),
          h('p.small', {}, x.used ? 'Its saved versions go for good, and you can’t undo the one in your project any more. Your project’s files stay as they are.' : 'Its saved versions go for good. Your project’s files stay as they are.'),
          h('.row', {}, h('button.main', { type: 'button', id: 'confirm-delete', onclick: () => remove(x.id) }, 'Delete'), button('Keep it', () => { ui.deleting = null; draw(); document.getElementById(`delete-${x.id}`)?.focus() })))
      : [h('button.chat', { type: 'button', id: `chat-${x.id}`, 'aria-current': x.id === state.chat ? 'true' : null, onclick: () => reopen(x.id) }, h('span.ask', {}, x.request),
          h('span.small.soft', {}, [x.project, about(x)].join(' · ')), h('span.small.soft', {}, [x.count > 1 && `${x.count} requests`, when(x.at)].filter(Boolean).join(' · '))),
        !x.building && state.chats && h('button.bin', { type: 'button', id: `delete-${x.id}`, title: 'Delete', 'aria-label': `Delete “${x.request.slice(0, 60)}”`, onclick: () => { ui.deleting = x.id; draw(); document.getElementById('confirm-delete')?.focus() } }, svg(ICONS.bin))])))]
}

// The versions that weren't picked, tucked away until you want them.
function otherResults(t, names, o) {
  const open = ui.others.includes(t.id)
  return names.length > 0 && [
    h('div', {}, h('button.link', { type: 'button', 'aria-expanded': String(open), onclick: () => toggle('others', t.id) }, open ? 'Hide other results' : 'See other results')),
    open && names.map((name) => h('.card.split', {}, picture(t, name), h('.stack', {}, who(name, `${NAMES[name]}’s version`),
      h('p', {}, o.differences?.[name] || o.difference || o.for?.[name]?.reasons[0] || (t.versions[name].changed ? 'Another way of doing the same request.' : 'This one says nothing needs changing.')),
      facts(t, name), versionButtons(t, name, { label: 'Use this instead', main: false })))),
  ]
}

// ---------- Ideas in the empty box ----------

const IDEAS = ['Build a habit tracker I can use on my phone', 'Add dark mode to my site', 'Make a quiz game about world capitals', 'Fix the menu that won’t close on mobile', 'Turn my notes into a searchable page', 'Redesign the pricing page', 'Build a booking page from my notes']
let hint = IDEAS[0]
// Many tries, one that stands out. It moves on with each new idea.
let spot = 9
const place = (pick) => { pick?.style.setProperty('--x', spot % 6); pick?.style.setProperty('--y', Math.floor(spot / 6)); return pick }
const field = () => h('.field', { 'aria-hidden': 'true' }, Array.from({ length: 18 }, () => h('i')), place(h('.pick', {}, svg(ICONS.tick, 30))))
async function showIdeas() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const show = (text) => { hint = text; const box = document.getElementById('ask'); if (box) box.placeholder = text }
  for (let i = 1; ; i++) {
    await wait(2500)
    while (still.matches || draft || document.hidden || state?.screen !== 'home') await wait(500)
    const idea = IDEAS[i % IDEAS.length]
    spot = (spot + 7) % 18; place(document.querySelector('.pick'))
    for (let n = 1; n <= idea.length && !draft && state?.screen === 'home'; n++) { show(idea.slice(0, n)); await wait(35) }
    if (state?.screen === 'home') show(idea)
  }
}
showIdeas()

// ---------- Screens ----------

// Where the work goes. It sits outside the box, because it isn't part of what you ask.
function folder() {
  const project = state.project?.split('/').pop()
  return h('button.picker.place', { type: 'button', 'aria-label': project ? `Project: ${project}. Change project` : 'Choose a project', onclick: chooseProject }, svg(ICONS.folder), h('span', {}, project ?? 'Choose a project'), svg(ICONS.down, 16))
}
// The box you type in: large on the start page, at the bottom of a conversation.
function composer(first) {
  const by = ui.change ? [ui.change.name] : state.who
  return h('form.card.stack.composer', { onsubmit: (e) => { e.preventDefault(); send() } },
    h(`label${first ? '' : '.hidden'}`, { for: 'ask' }, first ? 'What should we build?' : state.paused?.question ? state.paused.question.question : 'Ask for a change'),
    attachments(attached, (p) => h('button', { type: 'button', 'aria-label': `Remove ${p.name}`, onclick: () => write(draft, attached.filter((x) => x !== p)) }, svg(ICONS.cross, 14))),
    h('textarea', { id: 'ask', placeholder: first ? hint : !state.paused?.question ? 'Ask for a change' : state.paused.question.example ? `Such as: ${state.paused.question.example}` : 'Type your answer', value: draft, oninput: (e) => { draft = e.target.value; if (ui.change && !draft.trim()) { ui.change = null; draw() } },
      onpaste: (e) => { const files = [...e.clipboardData.files]; if (files.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); addFiles(files) } }, // copied text can bring a picture of itself along
      onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!e.repeat) send() } } }),
    h('.tools', {},
      h('input', { id: 'files', type: 'file', multiple: true, hidden: true, onchange: (e) => addFiles([...e.target.files]) }),
      h('button.picker.attach', { type: 'button', id: 'add-files', 'aria-label': 'Add files', title: 'Add files', onclick: () => document.getElementById('files').click() }, svg(ICONS.clip, 20)),
      picker('agents', coins(by), crew(by)),
      picker('models', null, by.length > 1 ? LEVELS[state.level] : AGENTS[by[0]].models[state.level].name),
      h('button.main', { type: 'submit', disabled: busy() }, first ? 'Build it' : 'Send')))
}

// Running times tick on their own, without redrawing the page.
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const time = (from, to) => h('span.time', { 'data-from': from, 'data-to': to }, clock((to ?? Date.now()) - from))
setInterval(() => document.querySelectorAll('.time:not([data-to])').forEach((x) => (x.textContent = clock(Date.now() - x.dataset.from))), 1000)

// ---------- Telling you a build has ended ----------

const away = () => document.hidden || !document.hasFocus()
const askToNotify = () => { if (window.Notification?.permission === 'default') Promise.resolve(Notification.requestPermission()).catch(() => {}) }
function notify({ id, chat, request, question: asks, outcome }) {
  if (!away() || window.Notification?.permission !== 'granted') return
  try {
    const n = new Notification(asks ? 'One question before building' : outcome ? OUTCOMES[outcome.kind](outcome) : 'The build couldn’t finish', { body: asks ?? request.slice(0, 120), tag: id }) // the tag keeps two open tabs from telling you twice
    n.onclick = () => { window.focus(); n.close(); go('reopen', chat) }
  } catch {} // some phones only allow this from an installed app
}
let listening = false
async function listen() {
  if (listening || !busy()) return
  listening = true
  try { const end = await get('/api/ending'); if (end) notify(end); await update() } catch { await new Promise((r) => setTimeout(r, 5000)) }
  listening = false
}

// What each agent is doing, step by step, while you have it open.
const did = {}
function lines(list) {
  if (!list?.length) return [h('p.soft', {}, 'Nothing to show yet.')]
  return list.map((x) => h(`.did${x.step ? '.stage' : ''}`, {}, h('span.time', { 'data-to': '' }, clock(x.at)), h('p', {}, x.step ? stepName(x.step) : x.text, x.code && [' ', h('code', {}, x.code)])))
}
const feed = (n) => h('.feed', { id: `feed-${n}`, tabindex: '0', role: 'region', 'aria-label': `What ${NAMES[n]} is doing` }, lines(did[n]))
async function follow() {
  if (!state?.live?.started) return
  await Promise.all(ui.watch.filter((n) => state.live.started[n]).map(async (n) => {
    const list = await get(`/api/did/${n}`).catch(() => null), box = document.getElementById(`feed-${n}`)
    if (!list || !box) return
    const last = did[n]?.at(-1)
    if (did[n]?.length === list.length && last?.at === list.at(-1)?.at && box.dataset.shown) return
    const atEnd = !box.dataset.shown || box.scrollHeight - box.scrollTop - box.clientHeight < 40 // stay put if you scrolled up to read
    did[n] = list
    const top = box.scrollTop
    box.replaceChildren(...lines(list).map((x) => x))
    box.dataset.shown = '1'
    box.scrollTop = atEnd ? box.scrollHeight : top
  }))
}

// Stopping one agent only makes sense while another can still give you a result.
const canStop = (live, n) => !live.added && !['Finished', 'Stopped', 'Not available'].includes(live.steps[n]) && live.names.some((x) => x !== n && !['Stopped', 'Not available'].includes(live.steps[x]))
function confirmCancel(live) {
  const done = live.judging ? live.names : live.added ? [] : live.names.filter((n) => live.steps[n] === 'Finished')
  const text = live.judging ? 'Every version is finished, so you can choose one yourself instead of waiting.' : done.length ? `${list(done)} ${done.length > 1 ? 'have finished, so you can look at those versions' : 'has finished, so you can look at that version'} now.` : 'The work so far will be lost.'
  return h('.stack.asking', { role: 'group', 'aria-label': 'Stop this build?' }, h('div', {}, h('p', {}, h('b', {}, 'Stop this build?')), h('p.small', {}, text)),
    h('.row', {}, done.length > 0 && button('See what’s finished', async () => { ui.cancelling = false; await act('finish') }, 'main'),
      h(`button${done.length ? '' : '.main'}`, { type: 'button', id: 'keep-building', onclick: keepBuilding }, 'Keep building'), button('Stop it', cancel)))
}

// The logos circle a small stage, passing in front of each other, and draw closer as the work gets done.
// Anyone who stopped has left it. Tied to the clock, so a redraw never restarts it.
const ROUND = 2000 // quick, so the wait doesn't feel slow
function stage(live, at) {
  const on = live.names.filter((n) => live.judging || !['Stopped', 'Not available'].includes(live.steps[n]))
  const done = on.reduce((sum, n) => sum + at(n), 0) / (on.length * 5 || 1)
  return h('.circles', { 'aria-hidden': 'true', style: `--round:${ROUND}ms;--reach:${live.judging ? 9 : Math.round(15 - done * 5)}px` }, on.map((n, i) => {
    const since = (Date.now() + (i * ROUND) / on.length) % ROUND
    return h(`span${on.length > 1 ? '' : '.alone'}`, { style: `--at:${on.length > 1 ? (i / (on.length - 1)) * 2 - 1 : 0};animation-delay:-${since}ms,-${since + ROUND / 4}ms` }, logo(n, 18))
  }))
}
// The one that was picked steps forward and the others slip behind it, once, when the result arrives.
let arrived = {}
function steppingForward(t, name) {
  const passed = Date.now() - arrived.at, rest = Object.keys(t.versions).filter((n) => n !== name && !t.versions[n].failed)
  if (arrived.id !== t.id || passed > 1500 || !rest.length || !['best', 'near'].includes(t.outcome.kind)) return logo(name)
  return h('span.forward', { 'aria-hidden': 'true', style: `--passed:-${passed}ms` }, rest.map((n, i) => h('span', { style: `--from:${-18 - i * 10}px` }, logo(n))), h('span', {}, logo(name)))
}

function progress(live) {
  const order = [...Object.keys(STEPS), 'Finished']
  const at = (n) => (live.judging ? 5 : Math.max(order.indexOf(live.steps[n]), 0)), all = live.names.length > 1
  return [h('.card.stack', {},
    h('.row', {}, all && stage(live, at),
      h('div', {}, heading(live.judging ? 'Finding the one that stands out' : all ? 'Your agents are building this' : `${NAMES[live.names[0]]} is working on it`),
        h('p.small.soft', {}, live.judgingSince ? [changing(COMPARING, live.judgingSince), ' · ', time(live.judgingSince)] : 'Your project doesn’t change until you choose.'))),
    live.names.map((n) => [h('.lane', {}, who(n, NAMES[n]),
      h('p', { 'aria-live': 'polite' }, [STEPS[live.steps[n]] ? changing(STEPS[live.steps[n]], (live.started?.[n] ?? Date.now()) - live.names.indexOf(n) * 12_000) : live.steps[n], live.whys?.[n] && `: ${live.whys[n]}`]),
      h('.stages', { 'aria-hidden': 'true' }, !['Stopped', 'Not available'].includes(live.steps[n]) && order.map((_, i) => h(`i${i < at(n) || at(n) >= 4 ? '.done' : i === at(n) ? '.now' : ''}`, i === at(n) ? { style: inStep(1800) } : {}))),
      live.started?.[n] && live.steps[n] !== 'Not available' && time(live.started[n], live.ended[n]),
      live.started?.[n] && live.steps[n] !== 'Not available' && h('button.link', { type: 'button', id: `watch-${n}`, 'aria-expanded': String(ui.watch.includes(n)), 'aria-label': `${ui.watch.includes(n) ? 'Hide' : 'View'} what ${NAMES[n]} is doing`, onclick: () => { toggle('watch', n); follow() } }, ui.watch.includes(n) ? 'Hide' : 'View'),
      ), ui.watch.includes(n) && live.started?.[n] && [feed(n), canStop(live, n) && h('div', {}, button(`Stop only ${NAMES[n]}`, () => act('stop', { name: n }), 'link'))]]),
    ui.cancelling ? confirmCancel(live) : h('div', {}, h('button.link', { type: 'button', id: 'cancel', onclick: askCancel }, 'Cancel'))), readyNow(live)]
}

// What the agents answered.
function reply(t, latest) {
  const o = t.outcome, v = t.versions, names = Object.keys(v), finished = names.filter((n) => !v[n].failed), rest = (...shown) => finished.filter((n) => !shown.includes(n))
  const rerun = latest && !busy() && h('.row', {}, button('Run it again', () => again(inFull(t), undefined, undefined, sentWith(t))), button('Edit the request', () => write(inFull(t), sentWith(t)), 'link'))
  const includes = t.includes && h('p.small.soft', {}, 'Use this also brings in the version it was built on.')
  const tryToo = (n) => latest && !busy() && h('.row', {}, ALL.filter((x) => x !== n).map((x) => button(`Have ${NAMES[x]} try it too`, () => { askToNotify(); act('also', { run: t.id, name: x }) }, 'link')))
  // What became of an agent that has no version to show.
  const gone = (n, so = '') => (v[n].failed === SIGNED_OUT ? signedOut(n, so) : h('p', {}, v[n].failed === STOPPED ? `You stopped ${NAMES[n]}${so}.` : `${NAMES[n]} ${v[n].unavailable ? 'wasn’t available' : 'didn’t finish'} (${v[n].failed})${so}.`))
  const missing = names.length > 2 && names.filter((n) => v[n].failed).map((n) => gone(n))
  // Side by side, with the suggested one first. Without pictures of all of them, the words carry it.
  const beside = (shown, text, more, why, pick) => [h('.stack', {}, heading(text), h('p', {}, more), missing, includes),
    h('.split.pair', {}, shown.toSorted((a, b) => (b === pick) - (a === pick)).map((n) => h('.card.stack', {}, shown.every((x) => v[x].shot) && picture(t, n, '?first'), // the same screen of each, or it isn't a fair look
      h('.row.between', {}, who(n, `${NAMES[n]}’s version`), n === pick && h('span.badge', {}, svg(ICONS.tick, 14), 'Suggested')), why(n), versionButtons(t, n, { label: 'Use this one', main: !pick || n === pick }))))]
  if (t.used) {
    return versionCard(t, t.used, 'It’s in your project',
      h('p', {}, t.canUndo ? 'Commit it yourself whenever you’re ready. Undo puts every file back the way it was.' : 'Newer changes were added after this one. To go back, undo those first.'),
      v[t.used].start && getStarted(v[t.used].start),
      t.skipped.length > 0 && h('p.small', {}, `Left out for safety: ${t.skipped.join(', ')}. Private settings and linked files are never copied in.`),
      (t.needs?.length > 0 || ui.installing === t.id || ui.notes[t.id]) && h('.stack.packages', {},
        h('p', {}, t.needs.length ? ['Your project needs ', h('b', {}, `${t.needs.length} new ${t.needs.length === 1 ? 'package' : 'packages'}`), `: ${t.needs.slice(0, 6).join(', ')}${t.needs.length > 6 ? ` and ${t.needs.length - 6} more` : ''}`] : 'Your packages are up to date.'),
        t.needs.length > 0 && h('div', {}, h('button', { type: 'button', id: `install-${t.id}`, disabled: !!ui.installing, onclick: () => installPackages(t.id) }, ui.installing === t.id ? 'Installing…' : t.needs.length === 1 ? 'Install it' : 'Install them')), noteFor(t.id)),
      h('.row', {}, t.canUndo && button('Undo', () => undo(t.id)), openButton(t, t.used), button('See code changes', () => showCode(t.id, t.used), 'link')), noteFor(`${t.id}/${t.used}`, t, t.used))
  }
  if (t.lost) return h('.card.stack', {}, heading('This builds on a version you took out'), h('p', {}, 'Use the earlier version again to get this one back, or just ask for something new.'))
  const kinds = {
    best: () => {
      const n = o.winner
      const lost = o.lost?.map((l) => { const those = l.in ?? rest(n); return l.what === 'It opens' ? `${theirs(those)} ${those.length > 1 ? 'need' : 'needs'} a fix before ${those.length > 1 ? 'they open' : 'it opens'}.` : `This works here, but not in ${theirs(those)}: ${l.what[0].toLowerCase()}${l.what.slice(1).replace(/\.$/, '')}.` })
      return [versionCard(t, n, !v[n].changed ? 'Nothing to change' : o.broken || crashed(t, n) ? 'Closest, but not finished' : marked(o.judges === 1 ? 'Recommended' : 'Best result'), o.broken && h('p', {}, 'Something you asked for doesn’t work yet. Say what to fix below, and it carries on from here.'), reasons(lost ?? o.reasons), facts(t, n, o.concern), missing, includes,
        v[n].changed ? versionButtons(t, n) : h('p', {}, `${NAMES[n]} says your project already does this, so there is nothing to use.`)), otherResults(t, rest(n), o)]
    },
    single: () => versionCard(t, o.winner, o.broken || crashed(t, o.winner) ? 'Not finished yet' : 'Ready to use', note(t, o.winner), facts(t, o.winner), includes, versionButtons(t, o.winner), h('div', {}, tryToo(o.winner))),
    near: () => {
      const n = o.winner, shown = Object.keys(o.for), why = (o.for[n] ?? Object.values(o.for)[0]).reasons[0], is = (among) => shown.filter(among)
      const failing = is((x) => o.failing?.includes(x) || crashed(t, x)), working = is((x) => o.working?.includes(x) && !failing.includes(x))
      const all = (some) => some.length === shown.length, they = shown.length > 2 ? 'They all' : 'Both'
      const differs = (x) => (shown.length === 2 && names.length === 2 ? o.for[shown.find((y) => y !== x)].difference : Object.values(o.for).map((f) => f.differences?.[x]).find(Boolean))
      const text = all(working) ? `${they} work well` : all(failing) ? `${they} need more work` : 'It’s a close call'
      const lead = crashed(t, n) ? `${NAMES[n]}’s version needs a fix before it opens.` : [h('b', {}, `We’d go with ${NAMES[n]}’s: `), why ? (/^[A-Z][a-z ]/.test(why) ? why[0].toLowerCase() + why.slice(1) : why) : 'it’s the smaller change.']
      // Two fit side by side. With more, the suggested one leads and the rest are tucked away.
      if (shown.length > 2) return [versionCard(t, n, text, !crashed(t, n) && h('div', {}, h('span.badge', {}, svg(ICONS.tick, 14), 'Suggested')), h('p', {}, lead), reasons((o.for[n]?.reasons ?? []).slice(1, 3)), facts(t, n, o.for[n]?.concern), missing, includes, versionButtons(t, n)), otherResults(t, rest(n), o)]
      return [beside(shown, text, lead,
        (x) => h('.stack', {}, !shown.every((y) => v[y].shot) && differs(x) && h('p', {}, differs(x)), reasons(o.for[x].reasons.slice(x === n ? 1 : 0, 3).slice(0, 2)), facts(t, x, o.for[x].concern)), crashed(t, n) ? null : n),
        otherResults(t, rest(...shown), o)]
    },
    unjudged: () => beside(finished, o.unopened ? 'Almost there' : 'Choose the one you like', o.unopened ? `${finished.length > 2 ? 'All' : 'Both'} versions are built, but each needs a fix before it opens. Pick the one you want to continue with.` : `${o.skipped ? '' : 'We couldn’t pick one this time. '}Have a look at each and use the one you like.`, (n) => facts(t, n)),
    only: () => {
      const n = o.winner, others = names.filter((x) => x !== n)
      return versionCard(t, n, `Only ${NAMES[n]} finished`, (o.broken || crashed(t, n)) && h('p', {}, 'Something you asked for doesn’t work yet. Say what to fix below.'), others.map((x) => gone(x, others.length === 1 ? ', so there was nothing to compare' : '')), includes,
        v[n].changed ? [facts(t, n), versionButtons(t, n), h('div', {}, tryToo(n))] : [h('p', {}, `${NAMES[n]} says your project already does this.`), rerun])
    },
    nochange: () => h('.card.stack', {}, names.length > 1 ? h('p.small.soft', {}, finished.length === names.length ? 'Every agent checked' : `${list(finished)} checked`) : who(names[0], NAMES[names[0]]), heading(names.length > 1 ? 'Nothing to change' : 'No changes made'), note(t, finished[0]), missing),
    failed: () => {
      const stopped = names.every((n) => v[n].failed === STOPPED), whys = names.filter((n) => v[n].failed !== STOPPED)
      const same = new Set(whys.map((n) => v[n].failed)).size === 1 && whys.length === names.length
      const say = (text) => h('p', {}, `${text[0].toUpperCase()}${text.slice(1)}.`)
      return h('.card.stack', {}, heading(stopped ? 'You stopped this one' : names.length > 1 ? (o.unavailable ? 'No agent is available' : 'No agent finished') : o.unavailable ? `${NAMES[names[0]]} isn’t available` : `${NAMES[names[0]]} didn’t finish`),
        !stopped && (same && ![SIGNED_OUT, ...NO_REASON].includes(v[whys[0]].failed) ? say(v[whys[0]].failed) : whys.map((n) => (v[n].failed === SIGNED_OUT ? signedOut(n) : NO_REASON.includes(v[n].failed) ? h('p', {}, `${NAMES[n]} stopped unexpectedly. You can try again.`) : say(names.length > 1 ? `${NAMES[n]}: ${v[n].failed}` : v[n].failed)))),
        stopped || names.length > 1 ? rerun : latest && !busy() && h('.row', {}, ALL.filter((x) => x !== names[0]).map((x, i) => button(`Use ${NAMES[x]} instead`, () => again(inFull(t), [x], undefined, sentWith(t)), i ? '' : 'main')),
          button(`Try ${NAMES[names[0]]} again`, () => again(inFull(t), names, undefined, sentWith(t))), button('Edit the request', () => write(inFull(t), sentWith(t)), 'link')))
    },
  }
  return kinds[o.kind]()
}

const question = ({ question: q }) => h('.card.stack', {}, heading(q.question), h('p.soft', {}, 'Answer below, or leave it to the agents.'),
  h('div', {}, h('button', { type: 'button', id: 'just-build', disabled: busy(), onclick: () => sendAnswer(true) }, 'Just build it')))

// A build that was cut off, such as when the computer restarted. It only goes on when you say so.
function interrupted(p) {
  const left = p.names.filter((n) => !p.kept.includes(n)), many = p.kept.length > 1
  const text = !left.length ? 'Every version was finished. Only picking the best one is left.' : p.kept.length ? `${theirs(p.kept)} ${many ? 'were finished and are' : 'was finished and is'} kept. ${list(left)} ${left.length > 1 ? 'start' : 'starts'} again.` : 'Nothing was finished yet, so it starts again from the beginning.'
  if (p.lost) return h('.card.stack', {}, heading('This build was interrupted'), h('p', {}, 'It builds on a version you took out. Use that one again to resume this, or just ask for something new.'))
  return h('.card.stack', {}, heading('This build was interrupted'), h('p', {}, text),
    h('.row', {}, h('button.main', { type: 'button', disabled: busy(), onclick: () => resume(p.id) }, 'Resume'), button('Edit the request', () => write(inFull(p), sentWith(p)), 'link')))
}

// Earlier turns fold into one line, so the newest answer stays easy to find.
function folded(t) {
  const text = t.used ? `${NAMES[t.used]}’s version is in your project` : t.compared ? `Compared with ${NAMES[t.compared]}’s version below` : t.continued ? `Went on from ${NAMES[t.continued]}’s version` : t.undone ? 'You took this one out again' : OUTCOMES[t.outcome.kind](t.outcome)
  const n = t.used ?? t.continued ?? t.outcome.winner
  return h('.card.row.between.folded', {}, n ? who(n, text) : h('span.small', {}, h('b', {}, text)))
}

function turn(t, latest) {
  const open = latest || ui.open.includes(t.id)
  return h('section.turn', { id: `t-${t.id}`, 'aria-label': t.request.slice(0, 80) }, asked(t),
    !latest && h('.fold', {}, !open && folded(t), h('button.link', { type: 'button', 'aria-expanded': String(open), onclick: () => toggle('open', t.id) }, open ? 'Hide' : 'Show')),
    open && reply(t, latest))
}

const elsewhere = () => state.building && !state.live && h('p.small', {}, `“${state.building.request.slice(0, 50)}${state.building.request.length > 50 ? '…' : ''}” is still building. You can send this when it’s done. `, button('Go to it', () => reopen(state.building.chat), 'link'))

const screens = {
  home: () => h('.home', {}, h('.hero', {}, title('Describe it once. Get the best result.'), field()), composer(true),
    h('.under', {}, folder(), state.who.length > 1 && h('p.small.soft', {}, `${list(state.who)} each build it, and you get the best one.`)),
    ui.panel && panels[ui.panel]?.(), elsewhere(),
    state.last && h('.row.between', {}, h('p.small.soft.last', {}, `${NAMES[state.last.name]}’s version is in ${state.last.project}: “${state.last.request.slice(0, 90)}${state.last.request.length > 90 ? '…' : ''}”`), button('Undo it', () => undo(state.last.id)))),

  chat() {
    const { live, paused } = state, parts = live && !live.error ? progress(live) : []
    // An attempt you stopped, or that no agent could take, isn't history: whatever you send next takes its place.
    const turns = state.turns.filter((t, i) => !(t.outcome.stopped || t.outcome.unavailable) || (!live && !paused && i === state.turns.length - 1))
    return [h('h1.hidden', {}, 'Conversation'), turns.map((t, i) => turn(t, !live && !paused && i === turns.length - 1)),
      paused && h('section.turn', { id: 't-paused' }, asked(paused), (paused.question ? question : interrupted)(paused)),
      live && h('section.turn', { id: 't-live' }, asked(live), parts.filter((p) => typeof p !== 'function'),
        live.error && h('.card.stack', {}, heading('It couldn’t start'), h('p', {}, live.error),
          h('.row', {}, button('Try again', () => again(inFull(live), undefined, live.change, sentWith(live)), 'main'), button('Edit the request', () => write(inFull(live), sentWith(live)))))),
      h('.dock', {}, ui.panel && panels[ui.panel]?.(), elsewhere(),
        ui.change ? h('p.small.soft', {}, `${NAMES[ui.change.name]} will ${ui.change.fix ? 'fix' : 'change'} its own version.`) : state.from && !live && !paused && h('p.small.soft', {}, `Your next change goes to ${NAMES[state.from]}’s version.`), composer(false)),
      ...parts.filter((p) => typeof p === 'function')]
  },

  warn() {
    const { files, run, name, undo: undoing } = ui.warn, one = files.length === 1
    return h('.card.stack.narrow', {}, title(one ? `${files[0]} has changed since` : `${files.length} of these files have changed since`),
      !one && h('ul', {}, files.slice(0, 8).map((f) => h('li', {}, f)), files.length > 8 && h('li', {}, `and ${files.length - 8} more`)),
      h('p', {}, undoing ? 'Undoing now would remove those newer changes. A copy of them is kept in the app’s runs folder.' : 'Using this version would replace those newer changes. Undo would bring them back.'),
      h('.row', {}, button('Keep my changes', () => { ui.warn = null; draw() }, 'main'), button(undoing ? 'Undo anyway' : 'Replace them', () => (undoing ? undo(run, true) : use(run, name, true)))))
  },

  code() {
    const { run, name, files, file, diff } = ui.code, t = state.turns.find((x) => x.id === run) ?? state.live, used = t.used === name
    const sum = (k) => files.reduce((n, f) => n + (f[k] ?? 0), 0).toLocaleString('en-US')
    const count = (f) => h('span.count', {}, f.add === null ? 'not text' : `+${f.add}`, f.cut ? h('i', {}, ` −${f.cut}`) : null)
    const versions = Object.keys(t.versions).filter((n) => t.versions[n].changed && !t.versions[n].failed)
    const body = h('div', {}, (diff?.lines ?? []).map(([sign, n, text], i) => (sign === '@' ? (i ? h('.gap') : null) : h(`div${sign === '+' ? '.add' : sign === '-' ? '.cut' : ''}`, {}, h('span.n', {}, String(n)), `${sign === '-' ? '−' : sign} ${text}`))))
    return [h('div', {}, button('Back', () => { ui.code = null; draw() }, 'link')),
      h('.row.between', {}, h('div', {}, title(`What ${NAMES[name]} changed`), h('p.small.soft', {}, `${files.length} ${files.length === 1 ? 'file' : 'files'}, ${sum('add')} lines added, ${sum('cut')} removed. ${used ? 'This is in your project.' : 'This isn’t in your project.'}`)),
        versions.length === 2 && h('.switch', { role: 'group', 'aria-label': 'Whose code?' }, versions.map((n) => h('button', { type: 'button', 'aria-pressed': String(n === name), onclick: () => showCode(run, n) }, NAMES[n])))),
      h('.card.code', {}, h('.files', { role: 'group', 'aria-label': 'Changed files' }, files.map((f) => h('button', { type: 'button', 'aria-pressed': String(f.path === file), onclick: () => showCode(run, name, f.path) }, f.path, count(f)))),
        h('.lines', {}, h('p.small', {}, h('b', {}, file ?? 'No files'), diff?.cut && h('span.soft', {}, ' First 3,000 lines. Open in VS Code to see the rest.')),
          h('.scroll', { tabindex: '0', role: 'region', 'aria-label': 'Code' }, diff?.lines.length ? body : h('p', {}, '   Nothing to show as text.')))),
      h('.row', {}, !t.used && !t.lost && button(state.live?.id === run ? 'Use this now' : 'Use this version', () => use(run, name), 'main'), button('Open in VS Code', () => act('editor', { run, name })))]
  },
}

const svg = (body, size = 18) => new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`, 'image/svg+xml').documentElement
const ICONS = {
  clip: '<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.500 8.500a1.700 1.700 0 0 1-2.400-2.400L14.500 7"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5.5 5 12.5 0 18M12 3c-5 5.5-5 12.5 0 18"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  bin: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  tick: '<path d="m5 12.5 4.6 4.6L19 7.5" stroke-width="3"/>',
  cross: '<path d="M6 6l12 12M18 6 6 18" stroke-width="3"/>',
  dash: '<path d="M6 12h12" stroke-width="3"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  mark: '<circle cx="12" cy="12" r="12" fill="#fff" stroke="none"/><path d="m7 12.5 3.4 3.4L17 9" stroke="#1b6b52" stroke-width="2.8"/>',
}
// A button that opens a panel under the request box.
const coins = (names) => h('span.coins', { 'aria-hidden': 'true' }, names.map((n) => logo(n)))
const picker = (panel, icon, label) => h('button.picker', { type: 'button', 'aria-label': `${{ agents: 'Who builds it', models: 'Model' }[panel]}: ${label}`, 'aria-expanded': String(ui.panel === panel), id: `pick-${panel}`, onclick: () => { ui.panel = ui.panel === panel ? null : panel; draw() } }, icon, h('span', {}, label), svg(ICONS.down, 16))

function top() {
  return [h('.row', {}, chatList().length > 0 && h('button.icon', { type: 'button', id: 'list', title: 'Conversations', 'aria-expanded': String(listShown()), 'aria-controls': 'side', onclick: toggleList }, svg(ICONS.list), h('span', {}, 'Conversations')), h('.logo', {}, svg(ICONS.mark, 26), 'Standout')),
    h('.row', {}, typeof state.internet === 'boolean' ? h('button.where', { type: 'button', id: 'pick-internet', 'aria-expanded': String(ui.panel === 'internet'), 'aria-label': `${state.project.split('/').pop()}: internet ${state.internet ? 'allowed' : 'off'}. Change`,
      onclick: () => { ui.panel = ui.panel === 'internet' ? null : 'internet'; draw() } }, svg(ICONS.globe), h('span', {}, `${state.project.split('/').pop()} · Internet ${state.internet ? 'on' : 'off'}`)) : state.screen === 'chat' && h('span.small.soft.where', {}, state.project?.split('/').pop()),
    state.screen === 'chat' && button('New request', fresh))].filter(Boolean)
}

const choice = (label, options, current, pick) => h('.levels', { role: 'group', 'aria-label': label }, options.map(([k, name, ...lines]) =>
  h('button', { type: 'button', 'aria-pressed': String(current === k), onclick: () => pick(k) }, h('b', {}, name), lines.map((l) => h('span.small.soft', {}, l)))))
const panel = (name, ...content) => h('.card.stack.panel', {}, h('.row.between', {}, h('h2', {}, name), button('Close', closePanel, 'link')), ...content)

const panels = {
  path: () => h('form.card.stack', { onsubmit: async (e) => { // only when the system has no folder window
    e.preventDefault()
    const r = await act('project', { folder: document.getElementById('folder').value })
    if (r?.chosen) { ui.panel = null; draw(); if (r.setUp) say(`Git was set up in ${r.chosen}.`) }
  } }, h('label', { for: 'folder' }, 'Project folder'), h('input', { id: 'folder', placeholder: '~/my-project', required: true, spellcheck: false, autocomplete: 'off' }),
    h('.row', {}, h('button.main', { type: 'submit' }, 'Use this folder'), button('Close', () => { ui.panel = null; draw() }, 'link'))),
  internet: () => panel('Can agents use the internet for this project?', choice('Internet', [[true, 'Allow', 'They can install packages and look things up. Versions you open can load online content.'], [false, 'Keep offline', 'Nothing goes in or out. Fonts, maps and live data may be missing when you open a version.']], state.internet, setInternet),
    h('p.small.soft', {}, 'Either way, your other files and private keys stay out of reach.')),
  which: () => {
    const { run, names, suggested } = state.choose ?? {}, t = state.turns?.find((x) => x.id === run)
    if (!t) return null // settled meanwhile, maybe in another tab
    return h('.card.stack.panel', { onkeydown: (e) => { // a held Enter must not choose for you
      if (e.repeat) e.preventDefault()
      else if (names[e.key - 1] && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); changeThis(names[e.key - 1]) }
    } }, h('.row.between', {}, h('h2', {}, 'Which version should change?'), button('Close', closePanel, 'link')),
      h('.levels', { role: 'group', 'aria-label': 'Which version should change?' }, names.map((n, i) => h('button', { type: 'button', id: `which-${i + 1}`, onclick: () => changeThis(n) },
        h('b', {}, h('span.soft', {}, String(i + 1)), coins([n]), `${NAMES[n]}’s version`), n === suggested && !crashed(t, n) && h('span.small', {}, marked(t.outcome.kind === 'near' ? 'Suggested' : 'Recommended')), crashed(t, n) && h('span.small.soft', {}, 'Needs a fix before it opens')))),
      h('p.small.soft', {}, names.length > 2 ? 'The others stay as they are.' : 'The other version stays as it is.', h('span.wide', {}, ' Press Esc to go back.')))
  },
  models: () => { const by = state.who, one = by.length === 1 && by[0]; return panel(one ? `${NAMES[one]}’s model` : 'Models', choice('Model', Object.entries(LEVELS).map(([k, name]) => [k, name, one ? AGENTS[one].models[k].use : USES[k], by.map((n) => h('span.model', {}, coins([n]), AGENTS[n].models[k].name))]), state.level, (level) => pick('level', { level }))) },
  // Tick as many as you like. It stays open, so you can tick more than one.
  agents: () => {
    const by = ui.change ? [ui.change.name] : state.who
    return panel('Who builds it', h('.levels', { role: 'group', 'aria-label': 'Who builds it' }, ALL.map((n) => h('button.tickable', { type: 'button', role: 'checkbox', id: `who-${n}`, 'aria-checked': String(by.includes(n)), onclick: () => tickAgent(n, by) },
      h('b', {}, h('span.box', { 'aria-hidden': 'true' }, by.includes(n) && svg(ICONS.tick, 14)), coins([n]), NAMES[n]), h('span.small.soft', {}, AGENTS[n].models[state.level].name)))),
      h('p.small.soft', {}, by.length > 1 ? 'Each builds its own version, and you get the best one. Every extra agent uses more of your subscriptions.' : `Only ${NAMES[by[0]]} builds it. Tick another to get the best of several versions.`))
  },
}

// ---------- Drawing ----------

let lastScreen = null, lastChat, lastTurn, drawn = '', chatScroll = 0
function draw() {
  if (!state) return
  if (!working()) ui.cancelling = false
  if (!ui.stopping && ui.using && !state.live?.versions?.[ui.using]) ui.using = null
  const known = (run) => state.live?.id === run || state.turns?.some((t) => t.id === run) || state.last?.id === run
  if (ui.code && !known(ui.code.run)) ui.code = null // moved on, maybe in another tab
  if (ui.warn && !known(ui.warn.run)) ui.warn = null
  const name = ui.warn ? 'warn' : ui.code ? 'code' : state.screen
  const now = JSON.stringify([name, state, ui, attached.map((p) => p.src)])
  if (now === drawn) return
  drawn = now
  const main = document.getElementById('main')
  const active = document.activeElement, scroll = document.querySelector('.files')?.scrollTop
  const feeds = [...document.querySelectorAll('.feed')].map((x) => [x.id, x.scrollTop, x.scrollHeight - x.scrollTop - x.clientHeight < 40])
  const key = active?.id || active?.textContent, cursor = active?.selectionStart, typed = document.getElementById('folder')?.value
  if (lastScreen === 'chat' && name !== 'chat') chatScroll = scrollY
  if (lastTurn === 'live' && !state.live && state.chat === lastChat && state.turns?.length) arrived = { id: state.turns.at(-1).id, at: Date.now() }
  const parts = [screens[name]()].flat(9).filter(Boolean)
  document.getElementById('top').replaceChildren(...top())
  const list = document.getElementById('side'), at = list.scrollTop
  list.hidden = !listShown()
  list.replaceChildren(...(list.hidden ? [] : side()))
  list.scrollTop = at
  document.getElementById('shade').hidden = list.hidden || wide.matches
  main.replaceChildren(...parts.filter((p) => typeof p !== 'function'))
  parts.filter((p) => typeof p === 'function').forEach((after) => after())
  document.body.className = `on-${name}${listShown() ? ' with-list' : ''}`
  if (state.chat !== lastChat) { lastChat = state.chat; lastTurn = null } // another conversation: show its newest message
  for (const [id, top, atEnd] of feeds) { const x = document.getElementById(id); if (x) { x.dataset.shown = '1'; x.scrollTop = atEnd ? x.scrollHeight : top } }
  if (typed && document.getElementById('folder')) document.getElementById('folder').value = typed
  if (scroll) document.querySelector('.files')?.scrollTo(0, scroll)
  const newest = state.live ? 'live' : state.paused ? 'paused' : state.turns?.at(-1)?.id
  document.title = state.paused?.question ? 'One question · Standout' : working() ? 'Building… · Standout' : !state.paused && state.turns?.length && !state.turns.at(-1).used ? 'Result ready · Standout' : 'Standout'
  if (name !== lastScreen && lastScreen) {
    scrollTo(0, name === 'chat' ? chatScroll : 0)
    ;(document.getElementById('ask') ?? main.querySelector('h1'))?.focus({ preventScroll: true })
  } else if (key) {
    const same = active.tagName === 'H1' ? main.querySelector('h1') : document.getElementById(active.id) ?? [...document.querySelectorAll('button')].find((b) => b.textContent === key)
    same?.focus({ preventScroll: true })
    if (cursor !== undefined && cursor !== null && same?.setSelectionRange) same.setSelectionRange(cursor, cursor)
  }
  if (name === 'chat' && newest !== lastTurn) {
    document.getElementById(`t-${newest}`)?.scrollIntoView({ block: 'start' })
    if (lastTurn === 'live') document.getElementById('quiet').textContent = state.paused?.question ? state.paused.question.question : 'The answer is ready.'
  }
  if (name === 'chat' || name === 'home') lastTurn = newest
  lastScreen = name
}

try { ui.listClosed = localStorage.listClosed === '1' } catch {}
async function update() {
  if (ui.busy) return
  const at = acted, s = await get('/api/state')
  if (at !== acted) return
  state = s
  if (!s.live) for (const n in did) delete did[n]
  draw(); follow(); listen()
}
async function refresh() {
  try { await update() } catch { if (state) say('The app isn’t running. Start it again in the terminal.') }
  setTimeout(refresh, state?.live || state?.building ? 1000 : 4000)
}
refresh()
