import { LARGEST, MOST, check, isPicture } from './kinds.js'
import { AGENTS } from './agents.js'
const ALL = Object.keys(AGENTS), NAMES = Object.fromEntries(ALL.map((n) => [n, AGENTS[n].name]))
const list = (names) => new Intl.ListFormat('en').format(names.map((n) => NAMES[n]))
const theirs = (names) => `${list(names)}’s ${names.length > 1 ? 'versions' : 'version'}`
// Says exactly who builds it, while that still fits.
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
// Each agent says what it's doing in the words of its own app, with the real file.
const plainly = (verb, others) => (what) => (what ? `${verb} ${what}` : others)
const CODEX = { think: ['Thinking'], read: plainly('Reading', 'Reading files'), list: () => 'Listing files', search: plainly('Searching for', 'Searching files'), web: plainly('Searching the web for', 'Searching the web'), write: plainly('Creating', 'Creating files'), edit: plainly('Editing', 'Editing files'), delete: plainly('Deleting', 'Deleting files'), run: (what, code) => plainly('Running', 'Running command')(code) }
const SAYS = {
  // Claude's app picks its words at random. These are the ones in its list that mean thinking, and then the ones for when it takes long.
  claude: { think: ['Thinking', 'Cerebrating', 'Cogitating', 'Considering', 'Contemplating', 'Deliberating', 'Mulling', 'Pondering', 'Ruminating'], long: ['Noodling', 'Percolating', 'Puzzling', 'Marinating', 'Simmering', 'Stewing', 'Ideating', 'Incubating', 'Brewing', 'Philosophizing'],
    read: plainly('Perusing', 'Perusing the files'), list: () => 'Spelunking through the files', search: plainly('Spelunking for', 'Spelunking through the files'), web: plainly('Spelunking the web for', 'Spelunking the web'), write: plainly('Crafting', 'Crafting files'), edit: plainly('Tinkering with', 'Tinkering with files'), run: (what, code) => what || plainly('Crunching', 'Crunching a command')(code) },
  codex: CODEX,
  antigravity: { ...CODEX, list: () => 'Finding files', search: () => 'Searching files', web: () => 'Searching web', run: (what, code) => plainly('Running command:', 'Running command')(code), write: plainly('Editing', 'Editing files') },
}
const HOLD = 2500 // most things are over in a blink, so each stays long enough to be read
// Claude's own pace: a new word after 2 seconds, then 3, then every 5.
const turnOf = (ms) => (ms < 2000 ? 0 : ms < 5000 ? 1 : 2 + Math.floor((ms - 5000) / 5000))
// Random, but the same each time the page asks, so a word never changes by itself.
const mixed = (words, seed) => words.map((w, i) => [Math.sin((seed % 99_991) * (i + 1)) * 10_000 % 1, w]).sort((a, b) => a[0] - b[0]).map(([, w]) => w)
const atWork = () => state.live ?? state.fit
function saying(n) {
  const { kind, what, code, at, end } = atWork()?.doing?.[n] ?? {}, says = SAYS[n] ?? CODEX, step = atWork()?.steps[n], now = Date.now()
  if (step === 'Copying your project') return 'Getting started'
  if (step === 'Checking that it works') return step
  if (kind && (!end || now - at < HOLD)) return kind === 'think' ? what : says[kind]?.(what, code) ?? says.think[0]
  const since = end ?? now, words = [...mixed(says.think, since), ...mixed(says.long ?? [], since)]
  return words[turnOf(now - since) % words.length]
}
const COMPARING = ['Holding the auditions', 'Taking a second look', 'Drumroll, please']
const stepName = (step) => (step === 'Copying your project' ? 'Getting started' : step)
const wordNow = (words, since) => words[Math.floor(Math.max(0, Date.now() - since) / 6000) % words.length]
// Screen readers get the step's name once, not every change of words.
const changing = (words, since) => [h('span.hidden', {}, words[0]), h('span.word', { 'aria-hidden': 'true', 'data-words': JSON.stringify(words), 'data-since': since }, wordNow(words, since))]
const busyWith = (n) => [h('span.hidden', {}, atWork().steps[n] === 'Checking that it works' ? 'Checking that it works' : 'Working'), h('span.word', { 'aria-hidden': 'true', 'data-agent': n }, saying(n))]
setInterval(() => document.querySelectorAll('.word').forEach((x) => {
  const word = x.dataset.agent ? saying(x.dataset.agent) : wordNow(JSON.parse(x.dataset.words), x.dataset.since)
  if (x.textContent === word) return
  x.textContent = word
  x.classList.remove('fresh'); void x.offsetWidth; x.classList.add('fresh') // plays the change again
}), 500)

let state = null
let draft = ''
let attached = [] // files waiting to go with it: { name, src, data } new ones, or { name, src, run, file } from an earlier request
let ui = { telling: null, panel: null, watch: [], open: [], picks: {}, waiting: false, code: null, warn: null, fitting: [], listOpen: false, listClosed: false, deleting: null, renaming: null, more: [], folded: [], archive: false, search: '', found: null, cancelling: false, trying: null, other: null, adding: null, notes: {}, installing: null, using: null, stopping: false, busy: false, change: null } // what's open on this page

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
// Standout's own cast: one little character per agent, so you can tell at a glance whose version it is.
// These are never the makers' logos, which need their permission: only the colour hints at the maker. Each has its own outline, so colour isn't the only clue.
const CAST = {
  claude: ['#d97757', '<circle cx="12" cy="12" r="10.5"/>', 11],
  codex: ['#fff', '<rect x="2.8" y="2.8" width="18.4" height="18.4" rx="5" stroke="#0d0d0d" stroke-width="1.8"/>', 11, '#0d0d0d'],
  antigravity: ['#3186ff', '<rect x="3.6" y="3.6" width="16.8" height="16.8" rx="4.2" transform="rotate(45 12 12)"/>', 11.5],
}
const UNKNOWN = ['#545b74', '<path d="M2 19v-7a10 10 0 0 1 20 0v7a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z"/>', 12]
// How it looks at you: awake, out of usage, out of breath, or content.
const EYES = {
  open: (x, y) => `<ellipse cx="${x}" cy="${y}" rx="1.7" ry="2.5"/>`,
  out: (x, y) => `<path d="M${x - 1.8} ${y - 1.8}l3.6 3.6M${x + 1.8} ${y - 1.8}l-3.6 3.6"/>`,
  tired: (x, y) => `<path d="M${x - 1.8} ${y + 0.6}h3.6"/>`,
  glad: (x, y) => `<path d="M${x - 1.9} ${y + 1}q1.9 -3.4 3.8 0"/>`,
}
const face = (n, size = 18, eyes = 'open') => {
  const [colour, body, y, look = '#fff'] = CAST[n] ?? UNKNOWN, ink = eyes === 'open' ? `class="eyes" fill="${look}" stroke="none"` : `fill="none" stroke="${look}" stroke-width="1.8"`
  return h('span.face', { 'aria-hidden': 'true' }, svg(`<g fill="${colour}" stroke="none">${body}</g><g ${ink}>${EYES[eyes](8.7, y)}${EYES[eyes](15.3, y)}</g>`, size))
}
// Out of usage: lying down, until it's back.
const lying = (n, size) => h('span.down', { 'aria-hidden': 'true' }, face(n, size, 'out'))
const who = (n, text) => h('span.who', {}, face(n), text)
const asked = (x) => [!x.added && attachments(sentWith(x)), h('p.asked', { tabindex: '0', id: `asked-${x.id}`, 'aria-label': 'Your request' }, x.added ? `Have ${NAMES[x.added]} try it too` : x.request), !x.added && x.asked && [h('p.said', {}, x.asked.question), h('p.asked', {}, x.asked.answer)], !x.added && x.notes?.map((n) => h('.from', {}, h('span.small.soft', {}, `From ${other(n.from)}`), h('p.asked', {}, n.text))), !x.added && sentBar(x)]
// Shown when you point at a message you sent, or tap it.
const sentAt = (at) => { const d = new Date(at), today = d.toDateString() === new Date().toDateString(); return d.toLocaleString('en-GB', { ...(!today && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' }) }
const sentBar = (x) => h('.bar', {}, h('span.small', {}, sentAt(x.at)),
  h('button.icon', { type: 'button', id: `copy-${x.id}`, 'aria-label': 'Copy this message', title: 'Copy', onclick: () => copyText(inFull(x)) }, svg(ICONS.copy, 17)),
  !state.paused?.question && h('button.icon', { type: 'button', id: `reuse-${x.id}`, 'aria-label': 'Use this message again', title: 'Use again', onclick: () => useAgain(x) }, svg(ICONS.again, 17)))
async function copyText(text) { try { await navigator.clipboard.writeText(text); say('Copied.') } catch { say('That couldn’t be copied. Select it and copy it yourself.') } }
// Back into the box with its files, after anything you've already typed.
const useAgain = (x) => write([draft, inFull(x)].filter((y) => y.trim()).join('\n'), [...attached, ...sentWith(x)].slice(0, MOST))
const toggle = (list, id) => { ui[list] = ui[list].includes(id) ? ui[list].filter((x) => x !== id) : [...ui[list], id]; draw() }

let acted = 0 // counts clicks, so an older status reply can't undo a newer screen
let hide
function say(text) {
  const box = document.getElementById('notice')
  box.textContent = text
  clearTimeout(hide)
  hide = setTimeout(() => (box.textContent = ''), 7000)
}

// Every tab has its own conversation open, and its address says which. A reloaded tab takes its name along; a copy of it gets a new one.
const TAB = crypto.randomUUID(), inAddress = () => (location.pathname === '/new' ? 'new' : /^\/chat\/([\w-]+)$/.exec(location.pathname)?.[1])
const kept = { take(key) { try { const x = sessionStorage[key]; delete sessionStorage[key]; return x } catch {} }, put(key, x) { try { sessionStorage[key] = x; return true } catch { return false } } }
const before = kept.take('tab')
addEventListener('pagehide', () => kept.put('tab', TAB))
async function call(url, data) {
  const at = state ? state.chat ?? 'new' : inAddress(), headers = { 'x-standout-tab': TAB, ...(at && { 'x-standout-at': at }), ...(!state && before && { 'x-standout-was': before }) }
  const r = await fetch(url, data ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(data) } : { headers })
  return { ok: r.ok, body: await r.json() }
}
async function get(url) {
  const { ok, body } = await call(url)
  if (!ok) throw new Error(body.error)
  return body
}
const address = () => (state.chat ? `/chat/${state.chat}` : '/new')
// A conversation that's gone leaves no address behind, so Back never leads there.
function showAddress() {
  if (location.pathname === address()) return
  const gone = !lastScreen || (inAddress() !== 'new' && !state.chats.some((x) => x.id === inAddress()))
  history[gone ? 'replaceState' : 'pushState'](null, '', address())
}
addEventListener('popstate', () => {
  if (ui.trying) stopTrying()
  if (ui.code) { ui.code = null; draw() } // back from the changes to the conversation
  const at = inAddress()
  if (at && at !== (state.chat ?? 'new')) at === 'new' ? fresh() : reopen(at)
})

// Opens the system's own folder window, where you can also make a new folder.
// A project whose folder is gone, and not just moved. You show where it is.
const goneHere = () => state.chats.find((x) => x.id === state.chat && x.gone)
async function findFolder(folder, to) {
  let r
  try { r = await post('find', { folder, to }) } catch (e) { return say(whatWent(e)) } // it can stay open for minutes, and nothing else has to wait for it
  acted++; state = r.state
  ui.different = r.different ? { folder, to: r.different, name: r.name } : null
  draw()
  if (r.found) say(`Found it. This project is now in ${r.found}.`)
  if (r.different) document.getElementById('use-folder')?.focus()
}
const isItThis = () => { const { folder, to, name } = ui.different; return [h('p', {}, h('b', {}, `${name} looks like another project`)), h('p.small', {}, `It doesn’t have the files ${folder.split('/').pop()} had. Use it for these chats anyway?`),
  h('.row', {}, h('button.main', { type: 'button', id: 'use-folder', onclick: () => findFolder(folder, to) }, 'Use it'), button('Choose another', () => { ui.different = null; findFolder(folder) }))] }
function missingFolder({ folder, project }) {
  if (ui.different?.folder === folder) return h('.card.stack', { id: 'gone' }, isItThis())
  return h('.card.stack', { id: 'gone' }, heading(`We can’t find the ${project} folder`), h('p', {}, 'It may have been deleted, or it’s on a disk that isn’t connected. Your chats and versions are still here.'), h('.row', {}, h('button.main', { type: 'button', id: 'find-here', onclick: () => findFolder(folder) }, 'Find it')))
}
async function chooseProject() {
  const chat = state.chat
  let r
  try { r = await post('project', {}) } catch (e) { say(whatWent(e)); return false } // it can stay open for minutes, and nothing else has to wait for it
  if (state.chat !== chat || chat) return false // you've opened a conversation meanwhile
  acted++; state = r.state; draw()
  if (r.typePath) { ui.panel = 'path'; draw(); say('This computer has no folder window, so type the path instead.'); document.getElementById('folder').focus(); return false }
  if (r.setUp) say(`Git was set up in ${r.chosen}.`)
  return !!r.chosen
}

async function post(what, data) {
  const { ok, body } = await call(`/api/${what}`, data)
  if (!ok) throw Object.assign(new Error(body.error), { crash: body.crash })
  return body
}
const whatWent = (e) => (e instanceof TypeError ? 'The app isn’t running. Start it again in the terminal.' : e.message)

// One click at a time, in the order you made them. The same one twice in a row is a double click, and counts once.
// `data` can be a function, for what depends on the click before it. Nothing is sent if it gives nothing.
const inLine = [], ANYWHERE = ['reopen', 'fresh', 'delete', 'use', 'fit', 'undo', 'level', 'signin', 'editor'] // these say themselves what they're about
let last = Promise.resolve()
async function act(what, data = {}) {
  const same = typeof data !== 'function' && (['build', 'answer'].includes(what) ? what : what + JSON.stringify(data)), first = last, waits = inLine.length > 0, chat = state.chat
  if (same && inLine.includes(same)) return null
  let done
  inLine.push(same); last = new Promise((ok) => (done = ok))
  if (waits) { await first; await new Promise((ok) => setTimeout(ok)) } // whoever asked for the one before finishes first
  try {
    if (state.chat !== chat && !ANYWHERE.includes(what)) return null // it was about the conversation you've left since
    const sent = typeof data === 'function' ? data() : data
    if (!sent) return null
    ui.busy = true; acted++; draw()
    const { fit } = state, { ok, body } = await call(`/api/${what}`, sent)
    if (body.state) state = body.state
    if (!ok) throw new Error(body.error)
    if (fit && !state.fit && state.live && ['build', 'sendnow', 'also', 'compare'].includes(what)) say('Nothing was added to your project yet. You can add it when this is done.')
    return body
  } catch (e) {
    say(whatWent(e))
    return null
  } finally { ui.busy = false; acted++; inLine.shift(); done(); draw() }
}

// ---------- Out of usage ----------

// 'at 4:30 PM', 'tomorrow at 9:00 AM', 'on Monday at 9:00 AM'
function whenAt(ms) {
  const d = new Date(ms), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000)
  const day = days === 0 ? '' : days === 1 ? 'tomorrow ' : days < 7 ? `on ${d.toLocaleDateString('en-US', { weekday: 'long' })} ` : `on ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })} `
  return `${day}at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
}
const until = (ms) => whenAt(ms).replace(/^(at|on) /, '')
const isOut = (n) => !!state.usage?.[n]?.out
// Who builds next: everyone you ticked, except whoever is out. If they all are, it's still up to you.
const able = (names) => { const can = names.filter((n) => !isOut(n)); return can.length ? can : names }
const checkUsage = () => { const at = acted; return post('usage', {}).then((r) => { if (at === acted) { state = r.state; draw() } }).catch(() => {}) } // only nice to know

// ---------- What the buttons do ----------

const reset = () => Object.assign(ui, { telling: null, panel: null, watch: [], open: [], waiting: false, code: null, warn: null, cancelling: false, using: null, change: null, trying: null, other: null })
const focusAsk = () => document.getElementById('ask')?.focus()
// What couldn't be sent goes back into the box, or waits in the conversation it was for.
function giveBack(chat, text, files) { if (state.chat === chat) write(text, files); else drafts[chat ?? 'new'] = [text, files] }
function write(text, files = attached) { draft = text; attached = files; drawn = ''; draw(); focusAsk() }

// ---------- Files ----------

const sentWith = (x) => (x.files ?? []).map((file) => ({ name: file, src: `/api/file/${x.id}/${encodeURIComponent(file)}`, run: x.id, file }))
const inFull = (x) => (x.asked ? `${x.request}\n\n${x.asked.answer}` : x.request) // to send or edit it again without being asked again
const toSend = (list) => list.map(({ name, data, run, file }) => (run ? { run, file } : { name, data }))
const readFile = (f, how) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(null); r[how](f) })
// A long paste, such as an error, becomes a file, so there's room to say what's wrong.
const PASTED = 'Pasted text.txt', isLong = (text) => text.length > 4000 || text.trim().split('\n').length > 25
const fileLabel = (p) => (/^Pasted text( \(\d+\))?\.txt$/.test(p.name) ? [p.name.slice(0, -4), p.lines && h('span.soft', {}, ` ${p.lines.toLocaleString('en-US')} ${p.lines === 1 ? 'line' : 'lines'}`)] : p.name)
const TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' }
async function addFiles(files) {
  const chat = state.chat, added = []
  let problem
  for (const f of files) {
    const bytes = f.size > LARGEST ? { length: f.size } : await readFile(f, 'readAsArrayBuffer') // a folder can't be read
    const answer = bytes === null ? { problem: `${f.name} couldn’t be read. Folders can’t be added.` } : bytes.length > LARGEST ? { problem: 'Each file can be up to 10 MB.' } : check(f.name, new Uint8Array(bytes))
    if (answer.problem) { problem ??= answer.problem; continue }
    const type = TYPES[answer.kind] ?? 'text/plain;charset=utf-8' // so opening one shows it, and never runs it
    added.push({ name: f.name, lines: f.name === PASTED && new TextDecoder().decode(bytes).trim().split('\n').length, picture: type.startsWith('image/'), type, src: URL.createObjectURL(new Blob([bytes], { type })), data: (await readFile(f, 'readAsDataURL')).split(',')[1] ?? '' })
  }
  if (state.chat !== chat) return // you've moved to another conversation meanwhile
  if (attached.length + added.length > MOST) problem = `You can add up to ${MOST} files.`
  write(draft, [...attached, ...added].slice(0, MOST))
  if (problem) say(problem)
}
const attachments = (list, extra) => list.length > 0 && h('.thumbs', {}, list.map((p) => {
  const picture = p.picture ?? isPicture(p.name)
  return h(`.thumb${picture ? '' : '.file'}`, {}, h('a', { href: p.src, target: '_blank', rel: 'noopener', title: p.name, 'aria-label': `Open ${p.name}` }, picture ? h('img', { src: p.src, alt: '' }) : [svg(ICONS.file), h('span', {}, fileLabel(p))]), extra?.(p))
}))
// Dropping one anywhere on the page adds it. Without this, the browser would leave the page to show it.
const carries = (e) => [...e.dataTransfer?.types ?? []].includes('Files')
const canAdd = () => !!document.getElementById('ask')
addEventListener('dragover', (e) => { if (!carries(e)) return; e.preventDefault(); document.body.classList.toggle('dropping', canAdd()) })
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping') })
addEventListener('drop', (e) => { document.body.classList.remove('dropping'); if (!carries(e)) return; e.preventDefault(); if (canAdd()) addFiles([...e.dataTransfer.files]) })

// What you were doing before it asked where to put things. It carries on after you choose.
let next = null
// Stop takes the place Send had, so a double click on Send mustn't reach it. The second press comes with an empty box.
let pressedAt = 0
const justSent = () => Date.now() - pressedAt < 800
async function send() {
  if (justSent() && !draft.trim() && !attached.length) return
  if (state.paused?.question) return sendAnswer()
  const { chat } = state, text = draft, files = attached
  if (!text.trim()) { say('Type what you want first.'); return focusAsk() }
  if (sayingFit()) return sayFit()
  if (goneHere() && !working()) { say('Find the folder first, and then send it.'); document.getElementById('gone')?.scrollIntoView({ block: 'center' }); return document.getElementById('find-here')?.focus() }
  if (working() || (state.next && goingOn() === null)) return sendLater()
  if (goingOn() === null) return askPick()
  askToNotify()
  if (!state.project && !state.startNew) { next = send; ui.panel = 'places'; draw(); say('Where should this go?'); return document.querySelector('.places button')?.focus() }
  draft = ''; attached = []; pressedAt = Date.now()
  if (await act('build', { request: text, files: toSend(files), change: ui.change ?? goingOn() })) { pressedAt = Date.now(); reset(); write(draft) } else giveBack(chat, text, files)
}
// While your agents work, your message waits its turn. Another one is added to it.
async function sendLater() {
  const { chat } = state, text = draft, files = attached
  draft = ''; attached = []; pressedAt = Date.now()
  const r = await act('wait', { request: text, files: toSend(files) })
  pressedAt = Date.now()
  if (!r) return giveBack(chat, text, files)
  if (r.joined) { say('Added to your request.'); return focusAsk() } // so soon after the last one that it belongs to it
  document.getElementById('up-next')?.scrollIntoView({ block: 'nearest' })
  focusAsk()
}
async function sendNow() {
  askToNotify()
  const live = working(), r = await act('sendnow', { change: live ? undefined : goingOn() ?? undefined })
  if (!r) return
  if (!live) reset()
  draw(); focusAsk()
  if (live) say(r.late ? 'They’re just finishing. Your message goes out right after.' : 'Sent to your agents.')
}
// Its files come back into the box as if you'd just added them.
const waitingFiles = () => state.next.files.map((name) => ({ name, src: `/api/waiting/${state.chat}/${encodeURIComponent(name)}` }))
const loaded = (list) => Promise.all(list.map(async (f) => { const blob = await (await fetch(f.src)).blob(); return { name: f.name, picture: isPicture(f.name), type: blob.type, src: URL.createObjectURL(blob), data: (await readFile(blob, 'readAsDataURL')).split(',')[1] ?? '' } }))
async function editNext() {
  const { request } = state.next, files = await loaded(waitingFiles())
  if (await act('unwait')) write([request, draft].filter((x) => x.trim()).join('\n'), [...files, ...attached].slice(0, MOST))
}
async function dropNext() { if (await act('unwait')) focusAsk() }
// While they compare, it's too late to change anything, so it waits for the result.
const canTake = () => !state.live.judging && !state.live.added && !state.live.recheck
function upNext() {
  const { next, paused, turns } = state, pick = !working() && !paused && goingOn() === null
  return h('section.next', { id: 'up-next', 'aria-label': 'Up next' }, attachments(waitingFiles()), h('p.asked', { tabindex: '0' }, next.request),
    h('.row', {}, h('span.small', { role: 'status' }, `Up next${pick ? ', once you’ve picked a version' : paused?.question ? ', once you’ve answered' : ''}`),
      (working() ? canTake() : !paused && !pick && !state.live && turns.length > 0) && button('Send now', sendNow, 'link'),
      h('button.icon', { type: 'button', id: 'next-edit', 'aria-label': 'Edit this message', title: 'Edit', onclick: editNext }, svg(ICONS.pencil, 17)),
      h('button.icon', { type: 'button', id: 'next-remove', 'aria-label': 'Remove this message', title: 'Remove', onclick: dropNext }, svg(ICONS.close, 17))))
}
// Standout asked something back. What you type next answers it, and nothing at all means: just build it.
async function sendAnswer(skip) {
  const { chat } = state, text = draft, files = attached
  if (!skip && !text.trim() && !files.length) { say('Type your answer, or choose Just build it.'); return focusAsk() }
  if (working()) return
  askToNotify()
  draft = ''; attached = []; pressedAt = Date.now()
  if (await act('answer', { run: state.paused.id, text: skip ? '' : text, files: skip ? [] : toSend(files) })) { pressedAt = Date.now(); reset(); write(draft) } else giveBack(chat, text, files)
}
// The version your next message goes on from, as the app needs it. Undefined when there is nothing to pick, and null when only you can say.
const pickedOf = (t) => (state.choose?.names.includes(ui.picks[t.id]) ? ui.picks[t.id] : ['best', 'equal'].includes(t.outcome.kind) && state.choose?.names.includes(t.outcome.winner) ? t.outcome.winner : null)
function goingOn() {
  const t = state.turns?.at(-1)
  if ((ui.other === t?.id || t?.outcome.ask) && t && !ui.change) { // it starts from the one that stands out, and may look at the rest
    const name = t.used ?? (state.choose?.run === t.id ? pickedOf(t) ?? state.choose.names[0] : null)
    if (name) return { run: t.id, name, other: true }
  }
  if (ui.change || !state.choose) return undefined
  const name = pickedOf(state.turns.find((t) => t.id === state.choose.run))
  return name && { run: state.choose.run, name }
}
// Only you can say which version it builds on. Your message stays in the box, and goes out as soon as you do.
const asking = (t) => state.choose?.run === t.id && !working() && (ui.waiting || !!state.next) && !goingOn()
function askPick() {
  const { run } = state.choose
  ui.waiting = true
  if (state.turns.at(-1).id !== run && !ui.open.includes(run)) ui.open = [...ui.open, run]
  draw()
  document.getElementById(`go-${run}`)?.scrollIntoView({ block: 'center' })
  document.querySelector(`#go-${CSS.escape(run)} .take`)?.focus({ preventScroll: true })
}
function buildOn(run, name) {
  ui.picks[run] = name
  if (ui.waiting) send(); else sendNow()
}
async function again(request, who, change, files = []) { if (working()) return; if (!change && goingOn() === null) { write(request, files); return setTimeout(askPick) } askToNotify(); if (!askedInternet(() => again(request, who, change, files))) return; if (await act('build', { request, who, files: toSend(files), change: change ?? goingOn() })) { reset(); draw() } }
async function keepGoing(run) { askToNotify(); if (await act('goon', { run })) { reset(); draw() } }
async function holdOn(run) { askToNotify(); if (await act('holdon', { run })) { draw(); document.getElementById('dont-wait')?.focus({ preventScroll: true }) } }
async function resume(run) { if (working()) return; askToNotify(); if (await act('resume', { run })) { reset(); draw() } }
// A first request you stop leaves no conversation behind, so what was waiting comes back into the box with it.
async function cancel() { ui.cancelling = false; const { change } = state.live, added = state.live.added || state.live.continues, request = inFull(state.live), back = sentWith(state.live), typed = draft || attached.length, first = state.next && !state.turns.length && { ...state.next, files: await loaded(waitingFiles()) }; if (!await act('cancel')) return; if (first) return write([typed ? '' : request, first.request, draft].filter((x) => x.trim()).join('\n'), [...(typed ? [] : back), ...first.files, ...attached].slice(0, MOST)); if (!typed && !added && change?.fix) ui.change = change; if (typed || added) write(draft); else write(request, back) }
// In the first minute there's little to lose, so it stops at once.
function askCancel() {
  if (Date.now() - Math.min(...Object.values(state.live.started)) < 60_000) return cancel()
  ui.cancelling = true; draw()
  document.getElementById('keep-building')?.focus({ preventScroll: true })
}
function keepBuilding() { ui.cancelling = false; draw(); document.getElementById('stop')?.focus() }
function closePanel() { const name = ui.panel; ui.panel = null; next = null; draw(); document.getElementById(`pick-${name}`)?.focus() }
async function tickAgent(name) {
  await act('who', () => {
    const by = state.who, now = by.includes(name) ? by.filter((n) => n !== name) : [...by, name]
    if (!now.length || (now.every(isOut) && !by.every(isOut))) return say('At least one agent has to build it.')
    ui.change = null
    return { who: now }
  })
}
const changes = {} // which version each of those drafts is for, if you've said
const drafts = {} // what you typed in each conversation but haven't sent
// It's all still there after a reload. There's only room for small files, so you're told which ones to add again.
function keepTyped() {
  if (!state) return
  const all = Object.entries({ ...drafts, [state.chat ?? 'new']: [draft, attached] }).filter(([, [text, files]]) => text || files.length)
  const typed = (room) => JSON.stringify(all.map(([chat, [text, files]]) => ({ chat, text, change: (chat === (state.chat ?? 'new') ? ui.change : changes[chat]) ?? null, files: files.map(({ src, ...f }) => (f.run || room ? f : { name: f.name, lost: true })) })))
  kept.put('typed', typed(true)) || kept.put('typed', typed(false))
  kept.put('tells', JSON.stringify(tells))
}
addEventListener('pagehide', keepTyped)
function recallTyped() {
  let all = [], lost = []
  try { Object.assign(tells, JSON.parse(kept.take('tells') ?? '{}')); all = JSON.parse(kept.take('typed') ?? '[]') } catch {}
  for (const { chat, text, change, files } of all) {
    lost = [...lost, ...files.filter((f) => f.lost).map((f) => f.name)]
    drafts[chat] = [text, files.filter((f) => !f.lost).map((f) => ({ ...f, src: f.run ? `/api/file/${f.run}/${encodeURIComponent(f.file)}` : URL.createObjectURL(new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], { type: f.type ?? 'text/plain;charset=utf-8' })) }))]
    changes[chat] = change
  }
  const here = state.chat ?? 'new'
  ;[draft, attached] = drafts[here] ?? ['', []]; ui.change = changes[here] ?? null
  delete drafts[here]; delete changes[here]
  if (lost.length) say(`${new Intl.ListFormat('en').format(lost)} ${lost.length > 1 ? 'were' : 'was'} too large to keep. Add ${lost.length > 1 ? 'them' : 'it'} again.`)
}
async function go(what, data = {}) {
  const r = await act(what, () => {
    const from = state.chat ?? 'new'
    drafts[from] = [draft, attached]; changes[from] = ui.change
    return data
  })
  if (!r) return showAddress()
  say('') // what it still says is about the other one
  reset(); ui.fitting = []
  ui.listOpen = false; ui.deleting = null; ui.renaming = null; look('')
  const to = state.chat ?? 'new', [text, files] = drafts[to] ?? ['', []]
  ui.change = changes[to] ?? null
  delete drafts[to]; delete changes[to]
  write(text, files)
}
async function fresh(folder) { await go('fresh', { folder }); focusAsk() }
const reopen = (id) => go('reopen', { id })
// Nothing is lost, so it isn't asked first.
async function archive(id, away) {
  const here = away && id === state.chat
  if (!await act(away ? 'archive' : 'putback', { id })) return
  if (here) { reset(); if (draft) drafts[id] = draft; draft = drafts.new ?? ''; delete drafts.new; drawn = ''; draw() }
  say(away ? 'Archived. You’ll find it at the bottom of the list.' : 'It’s back in the list.')
  ;(document.getElementById(away ? 'archived' : `chat-${id}`) ?? document.querySelector('#side .chat'))?.focus()
}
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
  if (ui.adding) return
  const early = state.live?.id === run, swap = state.turns?.find((t) => t.id === run)?.used
  if (early && !force && ui.using !== name && stillBuilding().length) return askUse(name)
  if (early) { ui.using = name; ui.stopping = true; ui.warn = null }
  ui.adding = `${run}/${name}`; draw()
  let r = await act('use', { run, name, force })
  if (r?.edited) ui.warn = { files: r.conflicts, run, name }
  else if (r?.conflicts?.length) { r = await act('fit', { run, name }); ui.fitting = [] } // the project changed in the same place
  ui.using = null; ui.stopping = false; ui.adding = null; draw()
  if (!r || r.edited) return
  ui.warn = null; ui.code = null; ui.other = null; ui.open = ui.open.filter((x) => x !== `others-${run}`)
  if (state.turns.at(-1).id !== run && !ui.open.includes(run)) ui.open = [...ui.open, run]
  if (swap) say(`${NAMES[name]}’s version is in your project now.`)
  draw()
  document.getElementById(`t-${run}`)?.scrollIntoView({ block: 'start' })
}
const inShort = (x) => (x.length > 50 ? `${x.slice(0, 50).trim()}…` : x)
const other = (x) => `“${inShort(x)}”`
const others = (all) => (all.length ? new Intl.ListFormat('en').format(all.map(other)) : 'your own changes')
// One question at a time. The last answer sets it going.
async function chooseFit(which) {
  if (ui.busy) return // a double click answers once
  const { run, asks } = state.fit
  ui.fitting = [...ui.fitting, which]
  if (ui.fitting.length < asks.length) { draw(); return document.querySelector('.either button')?.focus() }
  const r = await act('choosefit', { run, answers: ui.fitting })
  ui.fitting = []; draw()
  if (r) document.getElementById('drop-fit')?.focus({ preventScroll: true })
}
// Your own answer, typed in the box below. It's about the question you're looking at, so the next one starts fresh.
const fitKey = () => state.fit && (state.fit.asks || state.fit.error) && `${state.fit.id}/${ui.fitting.length}`
const sayingFit = () => !!ui.fitElse && ui.fitElse === fitKey()
const elseFit = () => h('button.else', { type: 'button', id: 'else-fit', 'aria-pressed': String(sayingFit()), onclick: () => { ui.fitElse = sayingFit() ? null : fitKey(); draw(); if (ui.fitElse) focusAsk() } }, svg(ICONS.pencil, 18), 'Something else…')
async function sayFit() {
  if (ui.busy) return
  const text = draft, { chat, fit: { run, name, asks } } = state
  if (attached.length) return say('Files can’t be added to this answer. Say it in words, or remove them first.')
  draft = ''; pressedAt = Date.now(); ui.fitElse = null
  if (asks) { await chooseFit({ text }); if (state.fit?.asks && !ui.fitting.length) giveBack(chat, text, []); return }
  if (!await act('fit', { run, name, say: text })) giveBack(chat, text, [])
}
async function dropFit() { ui.fitting = []; if (await act('dropfit')) focusAsk() }
// The version and the project changed the same thing. This takes the place of its card until it's settled.
function fitting(t) {
  const { name, with: them, asks, error, names } = state.fit, mine = h('b.named', {}, face(name, 16), `${NAMES[name]}’s version`)
  if (error) return h('.card.stack', {}, heading('These don’t fit together yet'), h('p', {}, error), h('p', {}, 'Your project is just as it was. You can keep it that way, or put ', mine, ' over the newer changes. Undo would bring those back.'),
    h('.row', {}, button('Keep my changes', dropFit, 'main'), button('Try again', async () => { ui.fitting = []; await act('fit', { run: t.id, name }) }), button('Replace them', () => use(t.id, name, true), 'link')), elseFit())
  if (asks) {
    const at = asks[ui.fitting.length] ?? asks.at(-1), pick = (which, text) => h('button', { type: 'button', id: `pick-${which}`, onclick: () => chooseFit(which) }, h('b', {}, at[which]), h('span.small.soft', {}, text))
    return h('.card.stack', {}, asks.length > 1 && h('p.small.soft', {}, `${ui.fitting.length + 1} of ${asks.length}`), heading(at.question), h('p', {}, 'Your project says one thing and ', mine, ' says another.'),
      h('.either', { role: 'group', 'aria-label': at.question }, pick('project', `In your project now, from ${others(them)}`), pick('version', 'From this chat')), elseFit(),
      h('div', {}, button('Not now', dropFit, 'link')))
  }
  const [n] = names, watched = n && ui.watch.includes(n)
  return h('.card.stack', {}, h('div', {}, heading('Fitting both changes together'), h('p.small.soft', {}, `${them.length ? `${others(them)} changed` : 'You changed'} the same part since. Your project doesn’t change until this is done and checked.`)),
    n ? h('.lane', {}, h('span.who', {}, hopping(state.fit, n), NAMES[n]), h('p', { 'aria-live': 'polite' }, WORKS.includes(state.fit.steps[n]) ? busyWith(n) : state.fit.steps[n]), time(state.fit.started[n]),
      h('button.link', { type: 'button', id: `watch-${n}`, 'aria-expanded': String(watched), 'aria-label': `${watched ? 'Hide' : 'View'} what ${NAMES[n]} is doing`, onclick: () => { toggle('watch', n); follow() } }, watched ? 'Hide' : 'View')) : h('p', {}, 'Looking at what changed'),
    watched && feed(n), h('div', {}, h('button', { type: 'button', id: 'drop-fit', onclick: dropFit }, 'Stop')))
}
async function undo(run, force) {
  const r = await act('undo', { run, force })
  if (!r) return
  ui.warn = r.conflicts.length ? { files: r.conflicts, run } : null
  if (!ui.warn) say('Undone. Your project is back to how it was.')
  draw()
}
async function openFile(run, name) {
  const key = `${run}/${name}`
  delete ui.notes[key]
  try { await post('openfile', { run, name }) } catch (e) { ui.notes[key] = whatWent(e) }
  draw()
}
// Runs a version right here, so you can click around in it before you choose.
const tried = (run) => state.turns?.find((t) => t.id === run) ?? (state.live?.id === run ? { ...state.live, live: true } : null)
const canTry = (t, n) => { const v = t.versions?.[n]; return !!v?.changed && !v.failed && v.page && !v.packages }
function tryIt(run, name) {
  if (!ui.trying && !history.state?.trying) history.pushState({ trying: true }, '', address()) // so Back closes it, and closing it yourself leaves only one step behind
  ui.trying = { size: ui.trying?.size ?? 'desktop', is: ui.trying?.run === run ? ui.trying.is : {}, run, name }
  draw(); startIt()
}
async function startIt(again) {
  const { run, name, is } = ui.trying, crash = tried(run)?.versions[name].crash
  if (is[name] && !again) return
  const now = (x) => { is[name] = x; draw() }
  if (crash !== undefined) return now({ crash }) // already known not to open
  now({ starting: true })
  try { // it can take a minute to start, and you can look at another one meanwhile
    const { url, keys } = await post('open', { run, name })
    acted++; delete state.live?.closed?.[name]; state.open.push(`${run}/${name}`)
    now({ url, keys })
  } catch (e) {
    if (e.crash !== undefined) ui.notes[`${run}/${name}`] = { crash: e.crash }
    now(e.crash === undefined ? { problem: whatWent(e) } : { crash: e.crash })
  }
}
function stopTrying() {
  if (!ui.trying) return
  const { run, name } = ui.trying
  ui.trying = null; draw()
  document.getElementById(`try-${run}/${name}`)?.focus({ preventScroll: true })
}
// Fills the box with what went wrong. Only the agent that made this version gets it, so nothing is compared again.
function askFix(run, name, crash) {
  const text = `This version doesn’t start. Please fix it.${crash ? `\n\nThe error was: ${crash}` : ''}`
  ui.change = { run, name, fix: true }; ui.other = null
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
    const diff = picked ? await get(`${url}?file=${encodeURIComponent(picked)}`) : null
    if (!ui.code) history.pushState(null, '', address()) // so Back closes it
    ui.code = { run, name, files, file: picked, diff }
    draw()
  } catch (e) { say(e.message) }
}

// Opens the unchanged lines behind a bar, next to the ones you see already. Long stretches come in steps.
const STEP = 100
async function showMore({ from, to, at, up }) {
  const { run, name, file } = ui.code, first = up ? Math.max(from, to - STEP + 1) : from, last = up ? to : Math.min(to, from + STEP - 1)
  try {
    const more = await get(`/api/code/${run}/${name}?file=${encodeURIComponent(file)}&from=${first}&to=${last}`), { code } = ui
    if (code?.run !== run || code.name !== name || code.file !== file || code.diff.lines.some(([, n]) => n === first)) return // moved on, or a double click
    ui.code = { ...code, diff: { ...code.diff, lines: code.diff.lines.toSpliced(at, 0, ...more) } }
    draw()
    ;(document.getElementById(`gap-${up ? from : last + 1}`) ?? document.querySelector('.scroll'))?.focus({ preventScroll: true })
  } catch (e) { say(e.message) }
}

// ---------- Parts ----------

// Everything below shows one turn, `t`: a request and what came of it.

// Its picture opens it. Without one there's a button, and so there is for a file, which opens in its own app.
function openButton(t, name, kind = '', pictured = !!t.versions[name].shot) {
  const id = `open-${t.id}/${name}`, { file } = t.versions[name], as = `button${kind && `.${kind}`}`
  if (file) return h(as, { type: 'button', id, onclick: () => openFile(t.id, name) }, file.more ? 'Show the files' : 'Open it')
  return canTry(t, name) && !pictured && h(as, { type: 'button', id, onclick: () => tryIt(t.id, name) }, 'Open it')
}
function shotOf(t, name, first = '') {
  const v = t.versions[name], img = (alt) => h('img.shot', { src: v.shot + first, alt })
  if (!v.file && !canTry(t, name)) return img(`Screenshot of ${NAMES[name]}’s version`)
  return h('button.try', { type: 'button', id: `try-${t.id}/${name}`, 'aria-label': `Open ${NAMES[name]}’s version`, onclick: () => (v.file ? openFile : tryIt)(t.id, name) }, img(''))
}
const canFix = (t) => state.turns?.at(-1)?.id === t?.id && !t?.lost && !state.live
// It was done when you added something, and didn't manage that part.
const withoutIt = ({ missed }) => missed && h('p.small', {}, `This one doesn’t have what you added: “${missed.length > 80 ? `${missed.slice(0, 80).trim()}…` : missed}”`)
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
  return h('.stack.asking', { role: 'group', 'aria-label': 'Add this version now?' }, h('p', {}, rest ? `${rest} ${are} still building. Add ${NAMES[name]}’s version to your project and stop ${rest}?` : `Add ${NAMES[name]}’s version to your project now?`),
    h('.row', {}, h('button.main', { type: 'button', id: 'use-now', onclick: () => use(state.live.id, name) }, rest ? `Add it and stop ${rest}` : 'Add it'),
      button('Keep building', () => { ui.using = null; draw(); document.getElementById(`use-${state.live?.id}/${name}`)?.focus() })))
}

// The version that's in your project can still make room for another one of the same request.
const swapping = (t) => t.used && t.canSwap && !working() && ui.open.includes(`others-${t.id}`)
const addable = (t) => t.live || swapping(t) || (!state.live && !state.fit && state.notAdded?.at(-1)?.run === t.id)
function addButton(t, name, main) {
  const key = `${t.id}/${name}`
  return h(`button.take${main ? '.main' : ''}`, { type: 'button', id: `use-${key}`, disabled: !!ui.adding, onclick: () => use(t.id, name) }, ui.adding === key ? 'Adding…' : 'Add to my project')
}
// What was built before and isn't in your project yet always comes along, because this version is built on it.
function earlier(t, one) {
  const all = t.live ? (state.live.added || state.live.recheck || state.live.continues ? [] : state.notAdded ?? []) : t.used ? [] : state.notAdded?.slice(0, -1) ?? []
  if (!all.length || !addable(t)) return null
  const key = `earlier-${t.id}`, open = ui.open.includes(key), what = (run) => state.turns.find((x) => x.id === run).request, also = `Adding ${one ? 'this' : 'one'} also adds your `
  const link = (run, text) => h('button.link', { type: 'button', onclick: () => goTo(run) }, text)
  if (all.length === 1) return h('p.small.earlier', {}, `${also}earlier change: `, link(all[0].run, inShort(what(all[0].run))))
  return h('.earlier', {}, h('p.small', {}, also, h('button.link', { type: 'button', id: key, 'aria-expanded': String(open), onclick: () => toggle('open', key) }, `${all.length} earlier changes`)),
    open && h('ol', { 'aria-label': 'Your earlier changes' }, all.map(({ run, name }) => h('li', {}, link(run, what(run)), name && h('span.by', {}, face(name), NAMES[name])))))
}

function versionButtons(t, name, pictured) {
  const v = t.versions[name]
  if (t.live && ui.using === name) return confirmUse(name)
  const broken = v.crash !== undefined && canFix(t) // already known not to open, so fixing it comes first
  return h('.stack', {}, h('.row', {},
    broken && h('button.main', { type: 'button', id: `fix-${t.id}/${name}`, onclick: () => askFix(t.id, name, v.crash) }, 'Ask for a fix'),
    v.changed && addable(t) && addButton(t, name, !t.live && !broken && !t.outcome.broken),
    !broken && openButton(t, name, t.live ? 'link' : '', pictured),
    v.changed && button('See what changed', () => showCode(t.id, name), 'link')), v.changed && earlier(t, true), t.closed?.[name] && h('p.small', {}, 'It was closed so another version could be checked. You can open it again.'), withoutIt(v), noteFor(`${t.id}/${name}`, t, name))
}

function picture(t, name, first = '') {
  const v = t.versions[name], mat = (x) => h('.mat', {}, x)
  if (v.shot) return mat(shotOf(t, name, first))
  return mat(h('p.noshot', {}, v.changed ? `${v.files} ${v.files === 1 ? 'file' : 'files'} changed` : 'No changes needed'))
}

// The large preview. What runs in it stays put while everything around it is redrawn, so you never lose what you typed there.
const tryBox = h('dialog', { id: 'try', 'aria-label': 'Try a version' }), running = h('.running')
document.body.append(tryBox)
tryBox.addEventListener('cancel', (e) => { e.preventDefault(); stopTrying() })
tryBox.addEventListener('keydown', (e) => { const way = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (way && ui.trying) { e.preventDefault(); tryNext(way) } })
// Only versions run in here. The browser stops a link to anywhere else and says where it led.
document.addEventListener('securitypolicyviolation', (e) => {
  const it = e.effectiveDirective === 'frame-src' && ui.trying?.is[ui.trying.name]
  if (it?.url) { it.left = URL.canParse(e.blockedURI) ? new URL(e.blockedURI).host : 'another website'; draw() }
})
const toTry = (t) => toChoose(t).filter((n) => canTry(t, n))
function tryNext(way) {
  const { run, name } = ui.trying, names = toTry(tried(run))
  if (names.length > 1) tryIt(run, names.at((names.indexOf(name) + way) % names.length))
}
function drawTry() {
  const t = ui.trying && tried(ui.trying.run)
  if (!t || !canTry(t, ui.trying.name)) { ui.trying = null; if (tryBox.open) tryBox.close(); running.replaceChildren(); return tryBox.replaceChildren() }
  const { run, name, size, is } = ui.trying, v = t.versions[name], o = t.outcome ?? {}, many = toTry(t).length > 1
  for (const n in is) {
    if (!is[n].url) continue
    if (t.live && t.closed?.[n]) is[n] = { problem: 'It was closed so another version could be checked.' }
    else if (!state.open.includes(`${run}/${n}`)) is[n] = { title: 'This one stopped', problem: 'It isn’t running anymore. You can start it again.' }
  }
  const it = is[name] ?? {}, key = `${run}/${name}`, then = (act) => () => { stopTrying(); act() }
  for (const x of [...running.children]) if (is[x.dataset.name]?.url !== x.src) x.remove()
  for (const n in is) {
    if (!is[n].url || [...running.children].some((x) => x.dataset.name === n)) continue
    const at = is[n], show = () => { if (!at.shown) { at.shown = true; draw() } }
    running.append(h('iframe', { src: at.url, 'data-name': n, title: `${NAMES[n]}’s version`, sandbox: 'allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox', allow: 'fullscreen; clipboard-write', onload: show }))
    setTimeout(show, 3000) // a page may keep loading something small for a long time
  }
  for (const x of running.children) x.classList.toggle('away', x.dataset.name !== name)
  const cover = (!it.shown || it.left) && h('.cover', {}, v.shot && h('img', { src: v.shot, alt: '' }), h('div', { role: 'status' }, it.left
    ? h('.card.stack', {}, h('h2', {}, 'That link goes to another website'), h('p', {}, `It leads to ${it.left}. Links like this work when you open the app in a new tab.`), h('div', {}, h('button', { type: 'button', id: 'try-back', onclick: () => { delete it.left; draw(); history.back() } }, 'Back to the app')))
    : it.crash !== undefined || it.problem
    ? h('.card.stack', {}, h('h2', {}, it.title ?? (it.problem ? 'This one didn’t open' : 'This one needs a fix to open')), h('p', {}, it.problem ?? (v.shot ? `This is how it looked when ${NAMES[name]} finished.` : 'You can still see what changed.')),
      it.problem ? h('div', {}, h('button', { type: 'button', id: 'try-again', onclick: () => startIt(true) }, it.title ? 'Start it again' : 'Try again')) : canFix(t) && h('div', {}, h('button.main', { type: 'button', id: 'try-fix', onclick: then(() => askFix(run, name, it.crash)) }, 'Ask for a fix')))
    : h('span.starting', {}, face(name), 'Starting…')))
  const add = name === t.used ? h('p.in', {}, svg(ICONS.tick, 16), 'In your project') : asking(t) ? h('button', { type: 'button', id: 'try-add', onclick: then(() => buildOn(run, name)) }, 'Build on this one') : addable(t) && h('button', { type: 'button', id: 'try-add', disabled: !!ui.adding, onclick: then(() => use(run, name)) }, 'Add to my project')
  const arrow = (way, icon, label) => many && h(`button.round.${icon}`, { type: 'button', id: `try-${icon}`, 'aria-label': label, onclick: () => tryNext(way) }, svg(ICONS[icon], 22))
  const app = tryBox.querySelector('.app') ?? h('.app', {}, running)
  app.classList.toggle('phone', size === 'phone')
  app.querySelector('.cover')?.remove()
  if (cover) app.append(cover)
  // `app` itself is never taken out, because what runs in it would start over.
  for (const x of [...tryBox.children]) if (x !== app) x.remove()
  if (!app.isConnected) tryBox.append(app)
  const parts = [h('.whose', {}, face(name), h('b', {}, `${NAMES[name]}’s version`), bestTag(o, name) && !crashed(t, name) && h('span.tag', {}, bestTag(o, name))),
    h('.size', { role: 'group', 'aria-label': 'Size' }, ['desktop', 'phone'].map((x) => h('button', { type: 'button', id: `try-${x}`, 'aria-pressed': String(size === x), onclick: () => { ui.trying.size = x; draw() } }, x === 'phone' ? 'Phone' : 'Desktop'))),
    h(`.add-it${it.crash === undefined ? '' : '.quiet'}`, {}, add), h('button.icon', { type: 'button', id: 'try-close', 'aria-label': 'Close', onclick: stopTrying }, svg(ICONS.close, 22)), arrow(-1, 'left', 'Previous version')].filter(Boolean)
  app.before(...parts)
  app.after(...[arrow(1, 'right', 'Next version'), h('.foot', {}, it.keys && h('p.small', {}, 'Some parts may not work here, because your private keys were left out. They work once it’s in your project.'), it.url && h('a', { id: 'try-tab', href: it.url, target: '_blank', rel: 'noopener' }, 'Open in a new tab'))].filter(Boolean))
  if (!tryBox.open) { tryBox.showModal(); document.getElementById('try-close').focus() }
}

function checks(t, name) {
  const v = t.versions[name], says = (result, why) => ({ passed: 'passed', failed: 'failed', 'no tests': 'found nothing to run', unchecked: `not checked: ${why}`, skipped: 'not needed for this change' })[result]
  const text = [v.test && `Tests ${says(v.test, v.testWhy)}.`, v.build && `Build ${says(v.build, v.buildWhy)}.`].filter(Boolean).join(' ')
  return text
}
// What was tried in the browser. Opening is only worth a line when it didn't, or when nothing else was tried.
function tries(t, name) {
  const seen = t.versions[name].tried ?? [], all = !crashed(t, name) ? seen : [{ what: 'It opens', worked: 'no' }, ...seen.filter((x) => x.what !== 'It opens')]
  return all.filter((x) => x.what !== 'It opens' || x.worked !== 'yes' || all.length === 1)
}
function checklist(t, name) {
  const list = tries(t, name), marks = { yes: ['tick', 'Works'], no: ['cross', 'Doesn’t work'], unsure: ['dash', 'Not checked'] }
  return list.length > 0 && h('ul.tried', {}, list.map((x) => h(`li.${x.worked}`, {}, h('span.mark', { role: 'img', 'aria-label': marks[x.worked][1] }, svg(ICONS[marks[x.worked][0]], 16)),
    h('span', {}, x.what === 'It opens' && x.worked === 'no' ? 'Needs a fix before it opens' : [x.what, x.worked !== 'yes' && h('span.soft', {}, ` ${marks[x.worked][1]}${x.saw ? `: ${x.saw}` : ''}`)]))))
}
// The same in one line, with the list behind it.
function tested(t, name) {
  const list = tries(t, name), many = (how) => list.filter((x) => x.worked === how).length, bad = many('no'), unsure = many('unsure'), done = list.length - unsure, more = checks(t, name)
  if (!list.length) return more && h('p.small', {}, more)
  const key = `tested-${t.id}/${name}`, open = ui.open.includes(key)
  const text = [done > 0 && `${done} ${done === 1 ? 'thing' : 'things'} tested`, done > 0 && (bad ? `${bad} ${bad === 1 ? 'doesn’t' : 'don’t'} work` : done === 1 ? 'it works' : 'all work'), unsure > 0 && `${unsure} not checked`].filter(Boolean).join(', ')
  return h('.tested', {}, h('button.link', { type: 'button', id: key, 'aria-expanded': String(open), onclick: () => toggle('open', key) }, text, svg(ICONS.down, 16)), open && h('.stack', {}, checklist(t, name), more && h('p.small', {}, more)))
}
// The advice as it was written. The first time a version is named, its character stands next to it. Only the few words that matter are bold.
function advice(text) {
  const met = new Set()
  const words = (part) => part.split(/(\*\*.+?\*\*|`[^`]+`|\{\w+\}(?:’s(?: version)?)?)/).map((x) => {
    const [, name, rest] = /^\{(\w+)\}(.*)$/.exec(x) ?? []
    if (NAMES[name]) return met.has(name) ? `${NAMES[name]}${rest}` : (met.add(name), h('b.named', {}, face(name, 16), `${NAMES[name]}${rest}`))
    return x.length > 4 && x.startsWith('**') ? h('b', {}, words(x.slice(2, -2))) : x.length > 2 && x.startsWith('`') ? h('code', {}, x.slice(1, -1)) : x
  })
  return h('.stack.advice', {}, text.split(/\n+/).filter((p) => p.trim()).map((p) => h('p', {}, words(p))))
}
const facts = (t, name, concern) => h('.stack', {}, checklist(t, name), (checks(t, name) || concern) && h('p.small', {}, h('b', {}, checks(t, name)), concern && h('span.soft', {}, ` Watch out: ${concern}`)))
const reasons = (list) => list.length > 0 && h('ul', {}, list.map((r) => h('li', {}, r)))
// Known not to open, from the first look or because it just failed when you opened it. Headings follow this, so none keeps saying it works.
const crashed = (t, n) => t.versions[n].crash !== undefined || ui.notes[`${t.id}/${n}`]?.crash !== undefined
const heading = (text) => h('h2.big', {}, text)
// Only as sure as the checks were.
function readiness(t, name) {
  const v = t.versions[name], results = [v.build, v.test, ...(v.tried ?? []).map((x) => x.worked)]
  if (t.outcome.broken || crashed(t, name)) return 'Not finished yet'
  return results.some((r) => r === 'unchecked' || r === 'unsure') && !results.some((r) => r === 'passed' || r === 'yes') ? 'Ready for you to check' : 'Ready to use'
}
const marked = (text) => h('span.chosen', {}, svg(ICONS.tick, 24), text) // the one green on the page: only ever the result that stands out
// The agent's own closing words, without Markdown marks.
const note = (t, name, most = 700) => { const text = t.versions[name].note.replace(/\*\*|`|^#+ /gm, '').trim(); return text && h('p.note', {}, text.length > most ? `${text.slice(0, most)}…` : text) }

// The agent's own notes, as plain lines. Commands between backticks look like commands.
const getStarted = (text) => h('.stack.start', {}, h('p', {}, h('b', {}, 'To get started')), h('ul', {}, text.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim()).filter((l) => l && !l.startsWith('```')).slice(0, 6)
  .map((l) => h('li', {}, l.split('`').map((part, i) => (i % 2 ? h('code', {}, part) : part))))))

// Whoever made exactly the same change. Their versions are shown as this one.
function matches(t, name) {
  const as = (n) => t.outcome.same?.[n] ?? n, others = Object.keys(t.versions).filter((n) => n !== name && t.outcome.same && as(n) === as(name))
  return others.length > 0 && h('p', {}, `${list(others)} made exactly the same change.`)
}

// What an agent wrote, laid out as it meant it.
const inline = (text) => text.split(/(\*\*.+?\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/).map((x) => {
  const [, label, href] = /^\[([^\]]+)\]\((https?:.+)\)$/.exec(x) ?? []
  return href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label) : x.length > 4 && x.startsWith('**') ? h('b', {}, inline(x.slice(2, -2))) : x.length > 2 && x.startsWith('`') ? h('code', {}, x.slice(1, -1)) : x
})
function written(text) {
  const out = [], lines = text.trim().split('\n'), item = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/, cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
  const table = (i) => lines[i]?.includes('|') && /^[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] ?? '') && lines[i + 1].includes('|')
  for (let i = 0; i < lines.length;) {
    const line = lines[i], fence = /^\s*(`{3,})/.exec(line)?.[1]
    if (!line.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { i++; continue }
    if (fence) {
      const code = []
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) code.push(lines[i])
      i++; out.push(h('pre', { tabindex: '0' }, code.join('\n')))
    } else if (table(i)) {
      const head = cells(line), rows = []
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]))
      out.push(h('.wide', { tabindex: '0' }, h('table', {}, h('thead', {}, h('tr', {}, head.map((c) => h('th', {}, inline(c))))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, inline(c)))))))))
    } else if (item.test(line)) {
      const first = item.exec(line)[2], items = []
      for (let m; i < lines.length; i++) {
        if ((m = item.exec(lines[i]))) { if (!m[1] && items.length && /\d/.test(m[2]) !== /\d/.test(first)) break; items.push({ in: m[1].length > 1, text: m[3] }) }
        else if (lines[i].trim() && /^\s/.test(lines[i]) && !lines[i].trim().startsWith('```')) items.at(-1).text += ` ${lines[i].trim()}`
        else if (lines[i].trim() || !item.test(lines[i + 1] ?? '')) break
      }
      const kids = items.map((x) => h(`li${x.in ? '.in' : ''}`, {}, inline(x.text)))
      out.push(/\d/.test(first) ? h('ol', { start: String(Number.parseInt(first, 10)) }, kids) : h('ul', {}, kids))
    } else if (/^#{1,6}\s/.test(line)) { out.push(h('p', {}, h('b', {}, inline(line.replace(/^#+\s+|\s+#+$/g, '').replace(/\*\*/g, ''))))); i++ } else {
      const words = [line.trim()]
      for (i++; i < lines.length && lines[i].trim() && !item.test(lines[i]) && !/^(#{1,6}\s|\s*```)/.test(lines[i]) && !table(i); i++) words.push(lines[i].trim())
      out.push(h('p', {}, inline(words.join(' '))))
    }
  }
  return h('.stack.written', {}, out)
}
const inWords = (t, n) => [t.versions[n].note ? written(t.versions[n].note) : h('p', {}, 'It didn’t say anything.'), t.versions[n].start && getStarted(t.versions[n].start)]
const says = (t, n, how = 'says') => h('.stack.says', {}, h('h3', {}, who(n, `${NAMES[n]} ${how}`)), inWords(t, n))
// One you can open, with the gist of it below its name.
function saysToo(t, n, how = 'says') {
  const key = `${t.id}/${n}`, open = ui.open.includes(key), gist = t.outcome.says?.[n]
  return h('.stack.says', {}, h('div', {}, h('h3', {}, h('button', { type: 'button', id: `says-${key}`, 'aria-expanded': String(open), onclick: () => toggle('open', key) }, who(n, `${NAMES[n]} ${how}`), svg(ICONS.down, 18))), gist && h('p.gist', {}, gist)), open && inWords(t, n))
}

// "chart.js, date-fns and 3 more", with the names in bold.
function packageNames(names) {
  const shown = names.length > 4 ? names.slice(0, 3) : names, more = names.length - shown.length
  if (!names.length) return ['a few packages']
  return [...shown.flatMap((n, i) => [i ? (i === shown.length - 1 && !more ? ' and ' : ', ') : '', h('b', {}, n)]), more ? ` and ${more} more` : '']
}

// What a version brought along, and what was kept out of it.
const packageLine = (v) => [v.added?.length > 0 && h('p.small.soft', {}, `Added ${v.added.length === 1 ? 'one package' : `${v.added.length} packages`}: `, ...packageNames(v.added)),
  v.left?.length > 0 && h('p.small', {}, 'Left out ', ...packageNames(v.left), `, which ${v.left.length > 1 ? 'are' : 'is'} known to be harmful.`)]

// "menu.docx and 6 more files"
const fileName = (v) => v.file && h('p.small.soft.file', {}, `${v.file.name}${v.file.more ? ` and ${v.file.more} more ${v.file.more === 1 ? 'file' : 'files'}` : ''}`)

// The ones you can choose from, starting with the one that stands out.
const toChoose = ({ outcome: o = {}, versions: v }) => Object.keys(v).filter((n) => v[n].changed && !v[n].failed && !o.same?.[n]).toSorted((a, b) => (o.kind === 'best') * ((b === o.winner) - (a === o.winner)))
// None of them is quite it, so you say what is, in the box you already have.
const canAskElse = (t) => canFix(t) && !working() && !state.next && !t.outcome.packages && toChoose(t).length > 1
function askElse(run) {
  Object.assign(ui, { other: ui.other === run ? null : run, waiting: false, change: null }); draw()
  if (ui.other) focusAsk()
}

// Every version side by side, each with one button that puts it in your project.
// Without a picture of each, they are plain rows. When your message has to know which one it builds on, that's what the buttons say instead.
function goOn(t) {
  const { outcome: o, versions: v } = t, names = toChoose(t)
  const ask = asking(t), open = addable(t), pictures = names.every((n) => v[n].shot)
  const option = (n) => {
    const broken = v[n].crash !== undefined && canFix(t), top = o.kind === 'best' && n === o.winner && !o.broken && !crashed(t, n)
    return h(`.option${n === (t.used ?? t.continued) ? '.on' : ''}`, {}, pictures && shotOf(t, n),
      h('.name', {}, face(n), `${NAMES[n]}’s`, bestTag(o, n) && !crashed(t, n) && h('span.tag', {}, bestTag(o, n))),
      h('.more', {}, matches(t, n), withoutIt(v[n]), fileName(v[n]), v[n].packages ? h('p.small.soft', {}, 'Needs ', ...packageNames(v[n].packages)) : packageLine(v[n]), !pictures && !o.advice && v[n].points.good[0] && h('p.small', {}, v[n].points.good[0]),
        broken && [h('p.small', {}, 'Needs a fix before it opens.'), !ask && h('div', {}, h('button', { type: 'button', id: `fix-${t.id}/${n}`, onclick: () => askFix(t.id, n, v[n].crash) }, 'Ask for a fix'))],
        n !== t.used && [h('.links', {}, !broken && openButton(t, n, 'link', pictures), button('See what changed', () => showCode(t.id, n), 'link')), noteFor(`${t.id}/${n}`, t, n)],
        n === t.used ? h('p.in', {}, svg(ICONS.tick, 16), 'In your project') : ask ? h('button.take', { type: 'button', id: `on-${t.id}/${n}`, onclick: () => buildOn(t.id, n) }, 'Build on this one') : open && addButton(t, n, top && !o.packages)))
  }
  const legend = ask ? 'Which one should your message build on?' : open ? 'Which one do you want?' : 'The versions'
  return names.length > 0 && h('fieldset.go', { id: `go-${t.id}` }, h(`legend${names.length > 1 ? '' : '.hidden'}`, {}, legend), !ask && !t.used && earlier(t, names.length === 1), h(`.options${pictures ? '' : '.rows'}`, {}, names.map(option)),
    (ask || open) && canAskElse(t) && h('button.else', { type: 'button', id: `else-${t.id}`, 'aria-pressed': String(ui.other === t.id), onclick: () => askElse(t.id) }, svg(ICONS.pencil, 18), 'Something else…'))
}

function versionCard(t, name, text, ...content) {
  return h('.card.split', {}, picture(t, name), h('.stack', {},
    h('.row.between', {}, who(name, `${NAMES[name]}’s version`), h('span.small.soft', {}, [modelName(t.versions[name].model), took(t.versions[name].minutes)].filter(Boolean).join(' · '))),
    heading(text), matches(t, name), fileName(t.versions[name]), packageLine(t.versions[name]), ...content))
}

// Versions that are finished while the build goes on. Nobody has to wait for the rest to look at one.
function readyNow(live) {
  const names = Object.keys(live.versions ?? {}).filter((n) => live.versions[n].changed), t = { ...live, live: true }
  if (!names.length) return null
  const pictured = names.every((x) => live.versions[x].shot)
  const card = (n) => [pictured && picture(t, n, '?first'), h('.stack', {}, who(n, `${NAMES[n]}’s version is finished`), fileName(t.versions[n]), packageLine(t.versions[n]), facts(t, n), versionButtons(t, n, pictured))]
  if (names.length > 1) return h('.split.pair', {}, names.map((n) => h('.card.stack', {}, card(n))))
  return h(`.card${live.versions[names[0]].shot ? '.split' : '.stack'}`, {}, card(names[0]))
}

const OUTCOMES = { best: (x) => (x.broken ? `Closest: ${NAMES[x.winner]}` : x.judges === 1 ? `Recommended: ${NAMES[x.winner]}` : `${NAMES[x.winner]}’s stands out`), near: () => 'A close call', equal: (x) => (x.answers ? 'They agree' : x.broken ? 'The versions need more work' : 'The versions are about the same'), only: (x) => `Only ${NAMES[x.winner]} finished`, single: (x) => `${NAMES[x.winner]}’s version ${x.broken ? 'needs more work' : 'is ready'}`, same: (x) => `${NAMES[x.winner]}’s version ${x.broken ? 'needs more work' : 'is ready'}`, unjudged: (x) => (x.answers ? 'Answered' : x.ask || x.packages ? 'Almost there' : x.unopened ? 'Needs a fix' : 'No recommendation'), nochange: () => 'No changes made', failed: (x) => (x.out ? (x.out.length > 1 ? 'Out of usage' : `${NAMES[x.out[0]]} ran out of usage`) : x.stopped ? 'You stopped this one' : x.unavailable ? 'Not available' : 'Didn’t finish') }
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
  if (e.key !== 'Escape' || !state || ui.trying) return
  if (ui.renaming) { const { id } = ui.renaming; ui.renaming = null; draw(); return document.getElementById(`rename-${id}`)?.focus() }
  if (ui.search && document.activeElement?.id === 'search') return look('')
  if (ui.panel) closePanel()
  else if (ui.cancelling) keepBuilding()
  else if (ui.deleting) { const id = ui.deleting; ui.deleting = null; draw(); document.getElementById(`delete-${id}`)?.focus() } else if (ui.listOpen && !wide.matches) toggleList()
})

// A click anywhere else closes an open panel, once that click has done its own job.
// Clicking anywhere else keeps the name you typed, before that click does its own job.
addEventListener('click', (e) => { if (ui.renaming && !e.target.closest?.('.rename')) saveName() }, true)
addEventListener('click', (e) => {
  const open = ui.panel
  if (!open || open === 'path' || e.target.closest?.('.panel, .menu, .picker, .changes, #pick-changes')) return
  setTimeout(() => { if (ui.panel === open) { ui.panel = null; next = null; draw() } })
})

// Conversations under their projects, the one you last sent something in first.
const about = (x) => (x.building ? 'Building…' : x.question ? 'Waiting for your answer' : x.paused ? 'Interrupted' : x.waiting ? `${NAMES[x.waiting.name]} goes on ${whenAt(x.waiting.at)}` : x.used ? `${NAMES[x.used]}’s version is in your project` : OUTCOMES[x.kind](x))
const called = (x) => x.name ?? x.request
const needsYou = (x) => !!(x.question || x.paused || x.asks)
const FEW = 3
// The ones with something to tell you, and the one you're in, are never folded away.
const inSight = (all, folder) => (ui.found ? all : all.filter((x, i) => (i < FEW && !ui.folded.includes(folder)) || ui.more.includes(folder) || x.building || x.unseen || needsYou(x) || x.id === state.chat || x.id === ui.renaming?.id || x.id === ui.deleting))
function sign(x) {
  const dot = (i) => h('i', { style: `animation-delay:-${(Date.now() - i * 120) % 900}ms` })
  if (x.building) return h('span.sign.dots', {}, h('span.hidden', {}, 'Building'), [0, 1, 2].map(dot))
  if (needsYou(x)) return h('span.sign.needs', {}, 'Needs you')
  return x.unseen && h('span.sign.new', {}, h('span.hidden', {}, 'Not opened yet'))
}
// Search is only there when they don't all fit, counting the ones folded away.
const crowded = () => { const all = chatList().filter((x) => !x.archived); return 130 + 52 * new Set(all.map((x) => x.folder)).size + 40 * all.length > innerHeight || all.length < chatList().length }
let looking = 0
async function look(text) {
  const mine = ++looking
  ui.search = text
  if (!text.trim()) { ui.found = null; return draw() }
  draw()
  try { const { found } = await post('search', { text }); if (mine === looking) { ui.found = found; draw() } } catch (e) { say(whatWent(e)) }
}
async function saveName() {
  const { id, text, was } = ui.renaming ?? {}
  if (!id) return
  ui.renaming = null
  const old = chatList().find((x) => x.id === id)
  if (!old || text === was) return draw() // opened and left as it was
  if (text.trim()) old.name = text.trim()
  acted++; draw()
  try { const r = await post('rename', { id, name: text }); acted++; if (r.state.chat === state.chat) { state = r.state; draw() } } catch (e) { say(whatWent(e)) }
}
const flip = (what, folder) => { ui[what] = ui[what].includes(folder) ? ui[what].filter((f) => f !== folder) : [...ui[what], folder]; draw() }

function chatLine(x) {
  const act1 = (what, label, icon, onclick) => h('button', { type: 'button', id: `${what}-${x.id}`, title: label, 'aria-label': `${label} “${called(x).slice(0, 60)}”`, onclick }, svg(icon, 16))
  const when = new Date(x.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), name = called(x), back = (what) => document.getElementById(`${what}-${x.id}`)?.focus()
  if (ui.deleting === x.id) return h('.confirm', { role: 'group', 'aria-label': 'Delete this conversation?' }, h('p', {}, h('b', {}, 'Delete this conversation?')),
    h('p.small', {}, x.used ? 'Its saved versions go for good, and you can’t undo the one in your project any more. Your project’s files stay as they are.' : 'Its saved versions go for good. Your project’s files stay as they are.'),
    h('.row', {}, h('button.main', { type: 'button', id: 'confirm-delete', onclick: () => remove(x.id) }, 'Delete'), button('Keep it', () => { ui.deleting = null; draw(); back('delete') })))
  if (ui.renaming?.id === x.id) return h('form.rename', { onsubmit: async (e) => { e.preventDefault(); await saveName(); back('rename') } },
    h('input', { id: 'new-name', 'aria-label': 'Name', value: ui.renaming.text, maxlength: '60', autocomplete: 'off', oninput: (e) => { ui.renaming.text = e.target.value } }))
  return [h('button.chat', { type: 'button', id: `chat-${x.id}`, title: [x.name && x.request.slice(0, 200), `${when} · ${about(x)}`].filter(Boolean).join('\n'), 'aria-current': x.id === state.chat ? 'true' : null, onclick: () => reopen(x.id) },
      h('span.ask', {}, name), ui.found && (ui.found[x.id] || x.archived) && h('span.small.soft.ask', {}, [x.archived && 'Archived', ui.found[x.id]].filter(Boolean).join(' · '))), sign(x),
    state.chats && h('.acts', {}, x.archived ? act1('putback', 'Put back', ICONS.back, () => archive(x.id, false)) : h('button', { type: 'button', id: `rename-${x.id}`, title: 'Rename', 'aria-label': `Rename “${name.slice(0, 60)}”`, onclick: () => { const was = called(x).slice(0, 60); ui.renaming = { id: x.id, text: was, was }; ui.deleting = null; draw(); document.getElementById('new-name')?.select() } }, svg(ICONS.pencil, 16)),
      !x.building && !x.archived && act1('archive', 'Archive', ICONS.box, () => archive(x.id, true)),
      !x.building && h('button.bin', { type: 'button', id: `delete-${x.id}`, title: 'Delete', 'aria-label': `Delete “${name.slice(0, 60)}”`, onclick: () => { ui.deleting = x.id; ui.renaming = null; draw(); document.getElementById('confirm-delete')?.focus() } }, svg(ICONS.bin, 16)))]
}
function side() {
  const list = chatList().filter((x) => !ui.found || Object.hasOwn(ui.found, x.id)), all = list.filter((x) => ui.found || !x.archived), away = ui.found ? [] : list.filter((x) => x.archived), groups = Object.entries(Object.groupBy(all, (x) => x.folder))
  const twice = (name) => groups.filter(([, [x]]) => x.project === name).length > 1
  return [h('.tops', {}, h('button.new-one', { type: 'button', id: 'new-request', 'aria-current': state.screen === 'home' ? 'true' : null, onclick: () => fresh() }, svg(ICONS.plus), 'New request'), h('button.link.narrow-only', { type: 'button', id: 'close-list', onclick: toggleList }, 'Close')),
    (crowded() || ui.search) && h('label.find', {}, svg(ICONS.search), h('input', { id: 'search', type: 'search', placeholder: 'Search', 'aria-label': 'Search your conversations', autocomplete: 'off', value: ui.search, oninput: (e) => look(e.target.value) })),
    ui.found && !all.length && h('p.none.soft', { role: 'status' }, 'Nothing found'),
    groups.map(([folder, chats], i) => {
      const { project, gone } = chats[0], shown = inSight(chats, folder), hidden = chats.length - shown.length, folded = ui.folded.includes(folder) && !ui.found, more = ui.more.includes(folder)
      return h('.group', {}, h('h2', {}, h('button.fold', { type: 'button', id: `fold-${i}`, title: folder, 'aria-expanded': String(!folded), onclick: () => { ui.more = ui.more.filter((f) => f !== folder); flip('folded', folder) } }, svg(ICONS.folder), h('span', {}, project), twice(project) && h('span.soft', {}, folder.split('/').at(-2))),
        gone ? h('button.link.gone', { type: 'button', id: `find-${i}`, title: 'We can’t find this folder', 'aria-label': `Find the folder ${project}`, onclick: () => findFolder(folder) }, 'Find it') : h('button.add-one', { type: 'button', id: `add-${i}`, title: `New request in ${project}`, 'aria-label': `New request in ${project}`, onclick: () => fresh(folder) }, svg(ICONS.plus))),
        ui.different?.folder === folder && !chats.some((x) => x.id === state.chat) && h('.confirm', {}, isItThis()),
        h('ul.chats', {}, shown.map((x) => h(`li${x.id === state.chat ? '.current' : ''}`, {}, chatLine(x)))),
        !ui.found && !folded && (hidden > 0 || (more && chats.length > FEW)) && h('button.more', { type: 'button', id: `more-${i}`, onclick: () => flip('more', folder) }, more ? 'Show less' : `Show ${hidden} more`))
    }),
    away.length > 0 && h('.group.away', {}, h('h2', {}, h('button.fold', { type: 'button', id: 'archived', 'aria-expanded': String(ui.archive), onclick: () => { ui.archive = !ui.archive; draw(); if (ui.archive) document.getElementById('archived')?.scrollIntoView({ block: 'start' }) } }, svg(ICONS.box), h('span', {}, 'Archived'), h('span.soft', {}, String(away.length)), svg(ICONS.down, 16))),
      h('ul.chats', {}, away.filter((x) => ui.archive || x.id === state.chat).map((x) => h(`li${x.id === state.chat ? '.current' : ''}`, {}, chatLine(x)))))]
}
addEventListener('resize', () => draw())

// ---------- Ideas in the empty box ----------

const IDEAS = ['Build a habit tracker I can use on my phone', 'Make a quiz game about world capitals', 'Turn my notes into a searchable page', 'Build a booking page for a hair salon', 'Make a recipe box I can search', 'Build a portfolio site for my photos']
let hint = IDEAS[0]
async function showIdeas() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const show = (text) => { hint = text; const box = document.getElementById('ask'); if (box) box.placeholder = text }
  for (let i = 1; ; i++) {
    await wait(2500)
    while (still.matches || draft || document.hidden || state?.screen !== 'home' || state.started) await wait(500)
    const idea = IDEAS[i % IDEAS.length]
    for (let n = 1; n <= idea.length && !draft && state?.screen === 'home' && !state.started; n++) { show(idea.slice(0, n)); await wait(35) }
    if (state?.screen === 'home' && !state.started) show(idea)
  }
}
showIdeas()

// ---------- Screens ----------

// Your ticked agents sit on the box and read along as you type. The same characters stay on the page through every
// redraw, so one you untick can drop behind the box.
let perch, resting
const seats = () => (perch ??= h('.perch', { 'aria-hidden': 'true' }, ALL.map((n) => h('span.away', { 'data-name': n }, face(n, 26)))))
function seat() {
  void perch.offsetWidth // start from where they were
  ;[...perch.children].forEach((x, i) => { x.style.setProperty('--blink', `-${(Date.now() + i * 1700) % BLINK}ms`); x.classList.toggle('away', !able(state.who).includes(x.dataset.name)) })
}
// Where the cursor is on the page: the same text in a hidden copy of the box shows where it ends.
function cursorAt(box) {
  const s = getComputedStyle(box), copy = h('div', {}, box.value.slice(0, box.selectionEnd)), end = h('span', {}, '\u200b'), at = box.getBoundingClientRect()
  copy.style.cssText = `position:absolute;visibility:hidden;top:0;left:0;white-space:pre-wrap;overflow-wrap:break-word;width:${box.clientWidth}px;font:${s.font};letter-spacing:${s.letterSpacing}`
  copy.append(end); document.body.append(copy)
  const x = at.left + end.offsetLeft, y = at.top + end.offsetTop + end.offsetHeight / 2 - box.scrollTop
  copy.remove()
  return [x, y]
}
function readAlong() {
  const box = document.getElementById('ask')
  if (!perch?.isConnected || !box || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const [x, y] = cursorAt(box)
  for (const one of perch.children) {
    const r = one.getBoundingClientRect(), dx = x - r.left - r.width / 2, dy = y - r.top - r.height / 2, far = Math.max(1, Math.hypot(dx, dy))
    one.style.setProperty('--ex', `${(dx / far * 2.1).toFixed(2)}px`); one.style.setProperty('--ey', `${(dy / far * 2.3).toFixed(2)}px`)
  }
  clearTimeout(resting)
  resting = setTimeout(() => { for (const one of perch.children) { one.style.removeProperty('--ex'); one.style.removeProperty('--ey') } }, 1600)
}

// Where the work goes.
const projectName = () => state.project?.split('/').pop()
function folder() {
  const project = state.startNew ? 'New project' : projectName(), some = state.recent?.length > 0, open = ui.panel === 'places'
  return h('span.goes', {},
    h('button.picker.place', { type: 'button', id: 'pick-places', 'aria-label': project ? `Project: ${project}. Change project` : 'Choose a project', 'aria-expanded': String(open),
      onclick: () => { next = null; ui.panel = open ? null : 'places'; draw() } }, svg(ICONS.folder), h('span', {}, project ?? 'Choose a project'), svg(ICONS.down, 16)),
    open && h('.menu.places', { role: 'group', 'aria-label': 'Project' },
      h('button', { type: 'button', id: 'start-new', 'aria-current': state.startNew ? 'true' : null, onclick: startNew }, svg(ICONS.plus), h('span', {}, h('b', {}, 'Start something new'), h('span.small.soft', {}, 'We’ll make a folder for it')), state.startNew && svg(ICONS.tick, 16)),
      some && h('p.small.soft.recent', {}, 'Recent projects'),
      some && state.recent.map((p) => h('button', { type: 'button', 'aria-current': p.folder === state.project ? 'true' : null, onclick: () => goIn(p.folder) }, svg(ICONS.folder), h('span', {}, h('b', {}, p.name), h('span.small.soft', {}, p.where)), p.folder === state.project && svg(ICONS.tick, 16))),
      h('button.other', { type: 'button', onclick: () => goIn() }, some ? 'Choose another folder…' : 'Choose a folder…')))
}
async function startNew() {
  const then = next
  next = null; ui.panel = null
  if (!await act('startnew')) return
  if (then) then(); else focusAsk()
}
// If you were sending something when it asked, that goes on.
async function goIn(folder) {
  const then = next
  next = null; ui.panel = null
  if (!folder) { if (!await chooseProject()) return } else {
    const r = await act('project', { folder })
    if (!r) return
    if (r.setUp) say(`Git was set up in ${r.chosen}.`)
  }
  if (then) then(); else focusAsk()
}
// Who builds it, and with which models. It stays open, so you can tick more than one.
function whoBuilds(by, first) {
  const open = ui.panel === 'agents', can = able(by), label = can.length > 1 ? `${can.length} agents · ${LEVELS[state.level]}` : `${NAMES[can[0]]} · ${AGENTS[can[0]].models[state.level].name}`
  const plan = (n) => { const u = state.usage?.[n]; return u?.out ? ['Out of usage', u.back && [h('br'), `Back ${whenAt(u.back)}`]] : [AGENTS[n].models[state.level].name, u && [h('br'), `${u.left}% left`]] }
  const line = (id, on, mark, name, more, props) => h('button', { type: 'button', id, ...props }, h(`span.box${on ? '.on' : ''}`, { 'aria-hidden': 'true' }, mark), name, h('span.small.soft', {}, more))
  return h('span.builds', {},
    h('button.picker', { type: 'button', id: 'pick-agents', 'aria-label': `Who builds it: ${label}`, 'aria-expanded': String(open), onclick: () => { ui.panel = open ? null : 'agents'; next = null; draw(); if (!open) checkUsage() } }, !first && faces(can), h('span', {}, label), svg(ICONS.down, 16)),
    open && h('.menu.crew', {}, h('p.small.soft', { id: 'crew-title' }, 'Who builds it'),
      h('.some', { role: 'group', 'aria-labelledby': 'crew-title' }, ALL.map((n) => line(`who-${n}`, by.includes(n), by.includes(n) && svg(ICONS.tick, 14), h('b', {}, isOut(n) ? lying(n, 20) : face(n, 20), NAMES[n]), plan(n), { role: 'checkbox', 'aria-checked': String(by.includes(n)), 'aria-disabled': isOut(n) ? 'true' : null, onclick: () => { if (!isOut(n)) tickAgent(n, by) } }))),
      h('.some', { role: 'group', 'aria-label': 'Models' }, Object.entries(LEVELS).map(([k, name]) => line(`level-${k}`, state.level === k, null, h('b', {}, name), USES[k], { 'aria-pressed': String(state.level === k), onclick: () => act('level', { level: k }) })))))
}
// The box you type in: large on the start page, at the bottom of a conversation.
function composer(first) {
  const by = ui.change ? [ui.change.name] : state.who
  return h('form.card.stack.composer', { onsubmit: (e) => { e.preventDefault(); send() } },
    !first && h('label.hidden', { for: 'ask' }, state.paused?.question ? state.paused.question.question : 'What’s next?'),
    attachments(attached, (p) => h('button', { type: 'button', 'aria-label': `Remove ${p.name}`, onclick: () => write(draft, attached.filter((x) => x !== p)) }, svg(ICONS.cross, 14))),
    h('textarea', { id: 'ask', placeholder: first ? (state.started ? 'Describe a change, or paste an error' : hint) : !state.paused?.question ? (sayingFit() || (ui.other && ui.other === state.turns?.at(-1)?.id && !ui.change) ? 'What would you like instead?' : 'What’s next?') : state.paused.question.example ? `Such as: ${state.paused.question.example}` : 'Type your answer', value: draft, oninput: (e) => { draft = e.target.value; if (working()) document.getElementById('send').hidden = !draft.trim() && !attached.length; if (first) readAlong(); if (ui.change && !draft.trim()) { ui.change = null; draw() } if (ui.waiting && !draft.trim()) { ui.waiting = false; draw() } },
      onpaste: (e) => { const files = [...e.clipboardData.files]; const text = e.clipboardData.getData('text/plain'); if (files.length && !text) { e.preventDefault(); addFiles(files) } else if (isLong(text) && attached.length < MOST) { e.preventDefault(); addFiles([new File([text], PASTED, { type: 'text/plain' })]) } }, // copied text can bring a picture of itself along
      onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!e.repeat) send() } } }),
    h('.tools', {},
      h('input', { id: 'files', type: 'file', multiple: true, hidden: true, onchange: (e) => addFiles([...e.target.files]) }),
      h('button.picker.attach', { type: 'button', id: 'add-files', 'aria-label': 'Add files', title: 'Add files', onclick: () => document.getElementById('files').click() }, svg(ICONS.clip, 20)),
      first && folder(),
      whoBuilds(by, first),
      // While your agents work, Stop is where you'd look for it. Send joins it once you've typed something.
      !first && working() && h('button.stop', { type: 'button', id: 'stop', 'aria-label': 'Stop', onclick: () => { if (!justSent()) ui.cancelling ? keepBuilding() : askCancel() } }, svg(ICONS.stop, 14), h('span', {}, 'Stop')),
      h('button.main', { type: 'submit', id: 'send', hidden: !first && working() && !draft.trim() && !attached.length }, first ? 'Build it' : 'Send')))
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
let listening = false, heard = null // how many endings this page knows about
async function listen() {
  if (listening || !(state.building || (heard !== null && heard < state.heard))) return
  listening = true
  try { heard = heard === null || heard > state.heard ? state.heard : heard; const r = await get(`/api/ending?heard=${heard}`); heard = r.heard; if (r.end) notify(r.end); await update() } catch { await new Promise((r) => setTimeout(r, 5000)) }
  listening = false
}

// What each agent is doing, step by step, while you have it open.
const did = {}
let following = null // the build those are about
function lines(list) {
  if (!list?.length) return [h('p.soft', {}, 'Nothing to show yet.')]
  return list.map((x) => h(`.did${x.step ? '.stage' : ''}`, {}, h('span.time', { 'data-to': '' }, clock(x.at)), x.out ? h('pre.out', {}, x.out) : h('p', {}, x.step ? stepName(x.step) : x.text, x.code && [' ', h('code', {}, x.code)])))
}
const feed = (n) => h('.feed', { id: `feed-${n}`, tabindex: '0', role: 'region', 'aria-label': `What ${NAMES[n]} is doing` }, lines(did[n]))
async function follow() {
  if (!atWork()?.started) return
  await Promise.all(ui.watch.filter((n) => atWork().started[n]).map(async (n) => {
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
const canStop = (live, n) => !live.added && !live.recheck && !live.continues && !['Finished', 'Stopped', 'Not available'].includes(live.steps[n]) && live.names.some((x) => x !== n && !['Stopped', 'Not available'].includes(live.steps[x]))
function confirmCancel(live) {
  const done = live.judging ? live.names : live.added || live.recheck ? [] : live.names.filter((n) => live.steps[n] === 'Finished')
  const text = live.answers ? 'Every agent has answered, so you can read them yourself instead of waiting.' : live.judging ? 'Every version is finished, so you can choose one yourself instead of waiting.' : done.length ? `${list(done)} ${done.length > 1 ? 'have finished, so you can look at those versions' : 'has finished, so you can look at that version'} now.` : live.recheck ? 'Your versions stay as they are.' : live.continues ? 'What was done before this is kept.' : 'The work so far will be lost.'
  return h('.card.stack.asking', { role: 'group', 'aria-label': 'Stop this build?' }, h('div', {}, h('p', {}, h('b', {}, 'Stop this build?')), h('p.small', {}, text)),
    h('.row', {}, done.length > 0 && button('See what’s finished', async () => { ui.cancelling = false; await act('finish') }, 'main'),
      h(`button${done.length ? '' : '.main'}`, { type: 'button', id: 'keep-building', onclick: keepBuilding }, 'Keep building'), button('Stop it', cancel)))
}

// The cast waits in a row and takes turns to hop. Whoever is done stands still, and whoever stopped has left.
// Tied to the clock, so a redraw never restarts it.
const HOP = 1800, BLINK = 5200
function stage(live, at) {
  const on = live.names.filter((n) => live.judging || !['Stopped', 'Not available'].includes(live.steps[n]))
  return h('span.cast', { 'aria-hidden': 'true' }, on.map((n, i) => h(`span${!live.judging && at(n) >= 4 ? '.still' : ''}`,
    { style: `--hop:-${(Date.now() + HOP - i * 220) % HOP}ms;--blink:-${(Date.now() + i * 1700) % BLINK}ms` }, face(n, 22))))
}
// Tied to the clock too: how long ago something began, as a movement's delay.
const since = (at) => `-${Math.max(0, Date.now() - at)}ms`

// While they build, each hops next to its name. There's no line to run along: being first means nothing here.
const JOG = 1400, ENDS = ['Stopped', 'Not available'], WORKS = ['Copying your project', 'Building', 'Looking at its own screenshots', 'Using a safer package', 'Getting its files ready to compare', 'Checking that it works']
const spots = new Map() // what each one has been seen doing, so a movement starts when you can see it, and only once
function hopping(live, n) {
  const step = live.steps[n], key = `${live.id}/${n}`, now = Date.now(), out = !!live.out?.[n], lately = (time) => (now - (time ?? 0) < 5000 ? now : 0)
  if (!spots.has(key)) spots.set(key, { up: live.woke?.includes(n) ? lately(live.started?.[n]) : 0 })
  const spot = spots.get(key)
  if (out) spot.fell ??= lately(live.ended?.[n])
  const how = out ? '.down' : step === 'Stopped' && !live.whys?.[n] ? '.grey' : ENDS.includes(step) ? '.sits' : step === 'Finished' ? '' : now - spot.up < 1500 ? '.wakes' : '.jogs'
  return h('span.seat', { 'aria-hidden': 'true', style: `--fell:${since(spot.fell ?? 0)};--woke:${since(spot.up)};--jog:-${(now + live.names.indexOf(n) * 430) % JOG}ms` },
    h(`span.body${how}`, {}, face(n, 22, out ? 'out' : 'open')), out && [now - spot.fell < 3400 && h('span.ghost', {}, svg(GHOST, 14)), h('span.zed', {}, 'z')])
}
const GHOST = '<path d="M4 22V11a8 8 0 0 1 16 0v11l-4-2.600-4 2.600-4-2.600z" fill="#fff"/><path d="M9.500 11h.01M14.500 11h.01" stroke-width="3"/>'

// While the judges compare, they tumble in a cloud of dust, look out for a moment, and dive back in.
const BOUT = 5200
function scuffle(live) {
  const on = live.names.filter((n) => !['Stopped', 'Not available'].includes(live.steps[n])), puffs = [[22, 26, 44], [46, 18, 40], [58, 34, 42], [34, 38, 40], [14, 42, 28], [80, 24, 28]]
  return h('.pit', { 'aria-hidden': 'true', style: `--bout:-${Date.now() % BOUT}ms;--puff:-${Date.now() % 1000}ms` }, puffs.map(([x, y, size], i) => h('i', { style: `left:${x}px;top:${y}px;width:${size}px;height:${size}px;--late:${i * 130}ms` })),
    on.map((n, i) => h('span', { style: `--turn:${Math.round(i * 360 / on.length)}deg;--x:${(i - (on.length - 1) / 2) * 29}px` }, face(n, 22))))
}

// How it ended, next to the result: one on top, all out of breath, all at ease, or the closest one a step ahead. It plays once, then it's a small still picture.
let arrived = {}
function ending(t, kind, first, others) {
  const all = [first, ...others], eyes = { tired: 'tired', calm: 'glad' }[kind] ?? 'open'
  if (all.length < 2) return null
  const now = arrived.id === t.id && Date.now() - arrived.at < 3000
  return h(`span.ending.${kind}${now ? '.now' : ''}`, { 'aria-hidden': 'true', ...(now && { style: `--came:${since(arrived.at)}` }) }, all.map((n) => h('span', {}, face(n, 20, eyes))))
}
const verdict = (text, how) => h('.row.between.verdict', {}, heading(text), how)

// Nothing stops because it's quiet. It's only said, so you can decide.
const quiet = (live) => !ui.cancelling && Object.entries(live.quiet ?? {}).map(([n, minutes]) => h('.stack.hush', { role: 'group', 'aria-label': `${NAMES[n]} is quiet` },
  h('p', { role: 'status' }, h('b', {}, `${NAMES[n]} has been quiet for ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`), ' It may just be on a long step.'),
  h('.row', {}, button('Keep waiting', () => act('calm', { name: n }), 'main'), button(`Stop ${NAMES[n]}`, () => (live.names.length > 1 ? act('stop', { name: n }) : cancel())))))

// Another conversation is changing the same part. You read what its agents would hear, change it if you like, and send it.
const tells = {} // what you made of those messages
function besides(live) {
  const all = live.beside ?? [], one = all.find((x) => x.run === ui.telling) ?? all[0]
  if (!one || ui.cancelling) return null
  const send = async () => { const text = tells[one.run] ?? one.text; if (await act('tell', { run: one.run, text })) { delete tells[one.run]; say(`Sent to ${other(one.name)}.`); focusAsk() } }
  return h('.card.stack', { id: 'beside' }, h('h2', {}, all.length > 1 ? `${all.length} other chats are changing the same things` : `${other(one.name)} is changing ${one.what} too`),
    all.length > 1 && h('.row', { role: 'group', 'aria-label': 'Who to tell' }, all.map((x) => h('button', { type: 'button', id: `about-${x.run}`, 'aria-pressed': String(x === one), onclick: () => { ui.telling = x.run; draw() } }, other(x.name)))),
    h('p.soft', {}, h('label', { for: `tell-${one.run}` }, `${all.length > 1 ? `It’s changing ${one.what} too. ` : ''}Want to let its agents know? You can change this first.`)),
    h('textarea', { id: `tell-${one.run}`, rows: 2, maxlength: 4000, value: tells[one.run] ?? one.text, oninput: (e) => { tells[one.run] = e.target.value } }),
    h('.row', {}, button(`Send to ${other(one.name)}`, send, 'main'), button('Not now', async () => { if (await act('donttell', { run: one.run })) focusAsk() }, 'link')))
}

function progress(live) {
  const all = live.names.length > 1, one = NAMES[live.names[0]], ends = (n) => ENDS.includes(live.steps[n]), begun = Math.min(...Object.values(live.started ?? {}))
  const top = live.judging ? h('.bout', {}, scuffle(live), heading('Finding the one that stands out'), h('p.small.soft', {}, changing(COMPARING, live.judgingSince), ' · ', time(live.judgingSince)))
    : live.asks ? h('.row', {}, stage(live, (n) => (live.steps[n] === 'Finished' ? 4 : 0)), h('div', {}, heading(all ? 'Your agents are thinking' : `${one} is thinking`)), Number.isFinite(begun) && time(begun))
    : h('div', {}, heading(live.recheck ? 'Getting your versions ready' : all ? 'Your agents are building this' : `${one} is working on it`), h('p.small.soft', {}, 'Your project doesn’t change until you choose.'))
  // A question is lighter: only someone who dropped out is worth a line.
  const lane = (n) => {
    const out = live.out?.[n], ran = live.started?.[n] && (out || live.steps[n] !== 'Not available'), building = !live.asks && !live.judging, watched = ran && !live.asks && ui.watch.includes(n)
    return [h(`.lane${out ? '.out' : ''}`, {}, h('span.who', {}, building ? hopping(live, n) : out ? lying(n) : live.judging && !ends(n) ? null : face(n), NAMES[n]),
      h('p', { 'aria-live': 'polite' }, out ? ['Out of usage', out.back > Date.now() && ` until ${until(out.back)}`] : [live.installing?.[n] ? `Installing ${live.installing[n]}` : WORKS.includes(live.steps[n]) ? busyWith(n) : live.steps[n], live.whys?.[n] && `: ${live.whys[n]}`]),
      ran && time(live.started[n], live.ended[n]),
      ran && !live.asks && h('button.link', { type: 'button', id: `watch-${n}`, 'aria-expanded': String(watched), 'aria-label': `${watched ? 'Hide' : 'View'} what ${NAMES[n]} is doing`, onclick: () => { toggle('watch', n); follow() } }, watched ? 'Hide' : 'View')),
      watched && [feed(n), canStop(live, n) && h('div', {}, button(`Stop only ${NAMES[n]}`, () => act('stop', { name: n }), 'link'))]]
  }
  return [besides(live), h('.card.stack', {}, top, live.names.filter((n) => !live.asks || ends(n)).map(lane), quiet(live)), readyNow(live)]
}

// Nobody finished, because whoever could ran out of usage. What they did is kept, and the first one back goes on with it.
function ranOut(t, latest, gone) {
  const { out } = t.outcome, v = t.versions, all = Object.keys(v), many = out.length > 1, [first] = out, { back, isBack } = v[first], name = NAMES[first]
  if (t.waiting) return h('.card.stack', {}, h('.row.goes-on', {}, lying(t.waiting.name, 22), h('div', {}, heading(`${NAMES[t.waiting.name]} goes on ${whenAt(t.waiting.at)}`), h('p.small.soft', {}, 'Keep Standout open and it carries on by itself.'))),
    latest && h('div', {}, h('button', { type: 'button', id: 'dont-wait', onclick: () => act('dontwait', { run: t.id }) }, 'Don’t wait')))
  const go = back ? h('button.main', { type: 'button', onclick: () => holdOn(t.id) }, many ? `Keep going ${whenAt(back)}` : `Wait for ${name}`) : !working() && button(isBack ? 'Keep going' : `Try ${name} again`, () => keepGoing(t.id), 'main')
  const others = !working() && ALL.filter((n) => !out.includes(n) && !(all.length > 1 && all.includes(n)) && !isOut(n)).map((n) => button(`Use ${NAMES[n]} instead`, () => again(inFull(t), [n], undefined, sentWith(t))))
  return h('.card.stack', {}, heading(many ? out.length === all.length ? 'All your agents ran out of usage' : `${list(out)} ran out of usage` : `${name} ran out of usage`),
    h('p', {}, many ? `Everything they’ve done so far is kept.${isBack ? ` ${name} is back now.` : back ? ` ${name} is back first.` : ''}` : `${isBack ? 'It’s back now. ' : back ? `It’s back ${whenAt(back)}. ` : ''}Everything it’s done so far is kept.`),
    many && out.map((n) => h('.lane', {}, h('span.who', {}, v[n].isBack ? face(n) : lying(n), NAMES[n]), h('p', {}, v[n].isBack ? 'Back now' : v[n].back ? `Back ${whenAt(v[n].back)}` : 'Out of usage'))),
    all.filter((n) => !out.includes(n)).map((n) => gone(n)),
    latest && !t.lost && h('.row', {}, go, others, many && button('Edit the request', () => write(inFull(t), sentWith(t)), 'link')))
}

// What only you can decide before the versions are compared: a website the app needs, or a package they can't do without.
function asksYou(t, latest) {
  const { ask: a, ask: { wrong: w } } = t.outcome, hours = w?.out && Math.round((Date.now() - w.out) / 3_600_000)
  const card = (text, about, ...answers) => h('.card.stack', {}, heading(text), h('p', {}, about), latest && !working() && [
    h('.row', {}, answers.map(([label, say], i) => h(`button${i ? '' : '.main'}`, { type: 'button', id: `say-${say}`, onclick: () => { askToNotify(); act('decide', { run: t.id, say }) } }, label))),
    !state.next && h('button.else', { type: 'button', id: `else-${t.id}`, 'aria-pressed': String(ui.other === t.id), onclick: () => askElse(t.id) }, svg(ICONS.pencil, 18), 'Something else…')])
  if (a.kind === 'sites') {
    const many = a.sites.length > 1, all = new Intl.ListFormat('en').format(a.sites)
    return card(`Can this app connect to ${all}?`, `${a.why || `Part of it won’t work without ${many ? 'them' : 'it'}.`} Other websites stay blocked.`, ['Yes, allow it', 'yes'], ['Not now', 'no'])
  }
  if (w.why === 'harmful') return card('We left out a harmful package', [h('b', {}, w.name), ` is on a public list of harmful packages, and ${a.who.length > 1 ? 'your agents' : NAMES[a.who[0]]} couldn’t find a safe one that does the same. The rest of your app is built.`], [a.part ? `Go on without ${a.part}` : 'Go on without it', 'without'])
  return card(`${w.name}${w.older ? ` ${w.version}` : ''} came out ${hours > 23 ? 'yesterday' : hours > 1 ? `${hours} hours ago` : hours === 1 ? 'an hour ago' : 'just now'}`, `${w.older ? 'The version before it doesn’t fit here' : 'There’s no older version to use'}, and harmful packages are often caught in their first day. Another package can do the same job.`, ['Use another package', 'another'], ['Use it anyway', 'anyway'])
}

// What the agents answered.
function reply(t, latest) {
  const o = t.outcome, v = t.versions, all = Object.keys(v), names = all.filter((n) => !o.same?.[n]), finished = names.filter((n) => !v[n].failed), rest = (...shown) => finished.filter((n) => !shown.includes(n))
  const rerun = latest && !working() && h('.row', {}, button('Run it again', () => again(inFull(t), undefined, undefined, sentWith(t))), button('Edit the request', () => write(inFull(t), sentWith(t)), 'link'))
  const tryToo = (n) => latest && !working() && h('.row', {}, ALL.filter((x) => x !== n && !isOut(x)).map((x) => button(`Have ${NAMES[x]} try it too`, () => { askToNotify(); act('also', { run: t.id, name: x }) }, 'link')))
  // What became of an agent that has no version to show.
  const gone = (n, so = '') => (v[n].out ? h('p', {}, `${NAMES[n]} ran out of usage before it finished${so}.${v[n].back ? ` It’s back ${whenAt(v[n].back)}.` : ''}`) : v[n].failed === SIGNED_OUT ? signedOut(n, so) : h('p', {}, v[n].failed === STOPPED ? `You stopped ${NAMES[n]}${so}.` : `${NAMES[n]} ${v[n].unavailable ? 'wasn’t available' : 'didn’t finish'} (${v[n].failed})${so}.`))
  const missing = all.length > 2 && all.filter((n) => v[n].failed).map((n) => gone(n))
  // What the judges made of it, and then the versions to go on with.
  const results = (...content) => h('.card.stack', {}, content, missing, goOn(t))
  const wrong = () => o.broken && h('ul.tried', {}, o.broken.map((what) => h('li.no', {}, h('span.mark', { role: 'img', 'aria-label': 'Doesn’t work' }, svg(ICONS.cross, 16)), what)))
  if (t.used) {
    // The newest notes that say how to get started, even if they came with an earlier change.
    const all = [...t.cameWith, { run: t.id, name: t.used }], start = all.map((x) => state.turns.find((y) => y.id === x.run).versions[x.name].start).findLast(Boolean)
    const n = t.used, many = Object.keys(v).filter((x) => v[x].changed && !v[x].failed && !o.same?.[x]).length > 1, key = `others-${t.id}`
    return h('.card.stack.added', {}, h('.top', {}, h('.stack', {},
      h('.row', {}, who(n, `${NAMES[n]}’s version`), h('span.small.soft', {}, [modelName(v[n].model), took(v[n].minutes)].filter(Boolean).join(' · '))),
      heading(all.length > 1 ? `${all.length === 2 ? 'Both' : `All ${all.length}`} changes are in your project` : 'It’s in your project'), matches(t, n), fileName(v[n]),
      t.fitted && h('p', {}, `It’s fitted together with ${others(t.fitted.with)}${t.fitted.asked ? ', the way you chose' : ', so you have both'}.`),
      h('p', {}, `${t.changed} ${t.changed === 1 ? 'file' : 'files'} changed in `, h('b', {}, projectName()), `. ${t.canUndo ? `Undo puts ${t.changed === 1 ? 'it back the way it was' : 'them back the way they were'}.` : 'Newer changes were added after this one. To go back, undo those first.'}`),
      h('.row', {}, t.canUndo && button('Undo', () => undo(t.id)), openButton(t, n), button('See what changed', () => showCode(t.id, n), 'link')), noteFor(`${t.id}/${n}`, t, n)), v[n].shot && picture(t, n)),
      start && getStarted(start),
      t.skipped.length > 0 && h('p.small', {}, `Left out for safety: ${t.skipped.join(', ')}. Private settings and linked files are never copied in.`),
      (t.needs?.length > 0 || ui.installing === t.id || ui.notes[t.id]) && h('.stack.packages', {},
        h('p', {}, t.needs.length ? ['Your project needs ', h('b', {}, `${t.needs.length} new ${t.needs.length === 1 ? 'package' : 'packages'}`), `: ${t.needs.slice(0, 6).join(', ')}${t.needs.length > 6 ? ` and ${t.needs.length - 6} more` : ''}`] : 'Your packages are up to date.'),
        t.needs.length > 0 && h('div', {}, h('button', { type: 'button', id: `install-${t.id}`, disabled: !!ui.installing, onclick: () => installPackages(t.id) }, ui.installing === t.id ? 'Installing…' : t.needs.length === 1 ? 'Install it' : 'Install them')), noteFor(t.id)),
      many && t.canSwap && !working() && h('p.small.others', {}, 'Changed your mind? ', h('button.link', { type: 'button', id: key, 'aria-expanded': String(!!swapping(t)), onclick: () => { toggle('open', key); document.getElementById(`go-${t.id}`)?.scrollIntoView({ block: 'center' }) } }, swapping(t) ? 'Hide the other versions' : 'See the other versions')),
      many && swapping(t) && goOn(t))
  }
  if (state.fit?.run === t.id) return fitting(t)
  if (o.out) return ranOut(t, latest, gone)
  if (t.lost) return h('.card.stack', {}, heading('This builds on a version you took out'), h('p', {}, 'Add the earlier change again to get this one back, or just ask for something new.'))
  if (o.ask) return asksYou(t, latest)
  if (o.packages) {
    const built = finished.filter((n) => v[n].changed), one = built.length === 1, all = new Set(built.flatMap((n) => v[n].packages ?? [])), it = all.size === 1
    return results(heading('Almost there'), h('p', {}, `${one ? `${NAMES[built[0]]}’s version is` : built.length === 2 ? 'Both versions are' : 'All versions are'} built. To open and ${one ? 'check it' : 'compare them'}, we need to install ${it ? 'one package' : 'a few packages'} first.`),
      latest && !working() && [h('div', {}, h('button.main', { type: 'button', id: 'install-compare', onclick: () => { askToNotify(); act('compare', { run: t.id }) } }, `Install ${it ? 'it' : 'them'} and ${one ? 'check' : 'compare'}`)),
        state.internet !== true && h('p.small.soft', {}, 'This also lets agents access the internet for this project.')])
  }
  // You asked something and nobody changed anything, so there is nothing to pick.
  if (o.answers) {
    const n = o.winner, others = rest(n), more = names.length > 2 ? 'They all' : 'Both'
    const card = (...content) => h('.card.stack', {}, content, others.map((x) => saysToo(t, x, o.kind === 'equal' ? 'says the same' : 'says')), missing)
    if (o.kind === 'best') return card(verdict(marked(o.judges === 1 ? `Recommended: ${NAMES[n]}` : `${NAMES[n]}’s stands out`), ending(t, 'top', n, others)), inWords(t, n), o.advice && h('p.worth', {}, h('b', {}, 'Worth knowing: '), inline(o.advice)))
    if (o.kind === 'equal') return card(verdict('They agree', ending(t, 'calm', n, others)), says(t, n))
    if (o.kind === 'near') return card(verdict('A close call', ending(t, 'tired', names.find((x) => finished.includes(x)), finished.slice(1))), o.advice ? advice(o.advice) : h('p', {}, `${more} have a point. Read them and go with the one that suits you.`))
    return card(heading('Here’s what they said'))
  }
  const kinds = {
    best: () => {
      const n = o.winner, short = o.broken || crashed(t, n)
      const lost = o.lost?.map((l) => { const those = l.in ?? rest(n); return l.what === 'It opens' ? `${theirs(those)} ${those.length > 1 ? 'need' : 'needs'} a fix before ${those.length > 1 ? 'they open' : 'it opens'}.` : `This works here, but not in ${theirs(those)}: ${l.what[0].toLowerCase()}${l.what.slice(1).replace(/\.$/, '')}.` })
      return results(verdict(short ? 'Closest, but not finished' : marked(o.judges === 1 ? 'Recommended' : `${NAMES[n]}’s stands out`), ending(t, short ? 'step' : 'top', n, rest(n).filter((x) => v[x].changed))),
        o.advice ? advice(o.advice) : [who(n, `${NAMES[n]}’s version`), reasons(lost ?? o.reasons), o.concern && h('p.small.soft', {}, `Watch out: ${o.concern}`), wrong()],
        o.broken && h('p', {}, 'Say what to fix below, and it carries on from here.'), !v[n].changed && says(t, n))
    },
    single: () => versionCard(t, o.winner, readiness(t, o.winner), note(t, o.winner), facts(t, o.winner), versionButtons(t, o.winner), h('div', {}, tryToo(o.winner))),
    same: () => versionCard(t, o.winner, readiness(t, o.winner), note(t, o.winner), facts(t, o.winner), missing, versionButtons(t, o.winner)),
    near: () => {
      const shown = Object.keys(o.for), all = (among) => shown.every(among), they = shown.length > 2 ? 'They all' : 'Both', failing = (x) => o.failing?.includes(x) || crashed(t, x)
      const text = all(failing) ? `${they} need more work` : 'A close call'
      return results(verdict(text, ending(t, 'tired', shown[0], shown.slice(1))), o.advice ? advice(o.advice) : [h('p', {}, 'Each has something going for it. Add the one that suits you.'),
        shown.map((n) => h('.stack', {}, who(n, `${NAMES[n]}’s version`), reasons(o.for[n].reasons.slice(0, 2)), o.for[n].concern && h('p.small.soft', {}, `Watch out: ${o.for[n].concern}`)))])
    },
    // Nothing to choose between, so one is picked already.
    equal: () => {
      const n = o.winner, all = (some) => o.among.every((x) => some?.includes(x)), many = o.among.length > 2
      const text = crashed(t, n) ? `${NAMES[n]}’s version needs a fix` : all(o.working) ? `${many ? 'They all' : 'Both'} work equally well` : all(o.failing) ? `${many ? 'They all' : 'Both'} need more work` : `${many ? 'They are all' : 'Both are'} about the same`
      return results(verdict(text, ending(t, 'calm', o.among[0], o.among.slice(1))), h('p', {}, o.broken || crashed(t, n) ? 'Something you asked for doesn’t work yet. Say what to fix below, and it carries on from here.' : 'We found no real difference, so you don’t need to compare them.'), wrong())
    },
    unjudged: () => results(heading(o.unopened ? 'Almost there' : 'Choose the one you like'),
      h('p', {}, o.unopened ? `${finished.length > 2 ? 'All' : 'Both'} versions are built, but each needs a fix before it opens. Ask for a fix on the one you like.` : o.unread ? `We couldn’t look inside ${o.unread.length > 1 ? 'these files' : o.unread[0].split('/').at(-1)}, so we can’t say which version is better. Open ${finished.length > 2 ? 'each of them' : 'both'} and add the one you like.` : `${o.skipped ? '' : 'We couldn’t pick one this time. '}Have a look at each and add the one you like.`)),
    only: () => {
      const n = o.winner, others = names.filter((x) => x !== n)
      const who = others.map((x) => gone(x, others.length === 1 ? ', so there was nothing to compare' : ''))
      if (!v[n].changed) return h('.card.stack', {}, heading(`Only ${NAMES[n]} finished`), who, says(t, n), rerun)
      return versionCard(t, n, `Only ${NAMES[n]} finished`, (o.broken || crashed(t, n)) && h('p', {}, 'Something you asked for doesn’t work yet. Say what to fix below.'), who, facts(t, n), versionButtons(t, n), h('div', {}, tryToo(n)))
    },
    nochange: () => h('.card.stack', {}, names.length > 1 && [h('p.small.soft', {}, finished.length === names.length ? 'Every agent checked' : `${list(finished)} checked`), heading('Nothing to change')], says(t, o.said ?? finished[0]), missing),
    failed: () => {
      const stopped = names.every((n) => v[n].failed === STOPPED), whys = names.filter((n) => v[n].failed !== STOPPED)
      const same = new Set(whys.map((n) => v[n].failed)).size === 1 && whys.length === names.length
      const say = (text) => h('p', {}, `${text[0].toUpperCase()}${text.slice(1)}.`)
      return h('.card.stack', {}, heading(stopped ? 'You stopped this one' : names.length > 1 ? (o.unavailable ? 'No agent is available' : 'No agent finished') : o.unavailable ? `${NAMES[names[0]]} isn’t available` : `${NAMES[names[0]]} didn’t finish`),
        !stopped && (same && ![SIGNED_OUT, ...NO_REASON].includes(v[whys[0]].failed) ? say(v[whys[0]].failed) : whys.map((n) => (v[n].failed === SIGNED_OUT ? signedOut(n) : NO_REASON.includes(v[n].failed) ? h('p', {}, `${NAMES[n]} stopped unexpectedly. You can try again.`) : say(names.length > 1 ? `${NAMES[n]}: ${v[n].failed}` : v[n].failed)))),
        stopped || names.length > 1 ? rerun : latest && !working() && h('.row', {}, ALL.filter((x) => x !== names[0]).map((x, i) => button(`Use ${NAMES[x]} instead`, () => again(inFull(t), [x], undefined, sentWith(t)), i ? '' : 'main')),
          button(`Try ${NAMES[names[0]]} again`, () => again(inFull(t), names, undefined, sentWith(t))), button('Edit the request', () => write(inFull(t), sentWith(t)), 'link')))
    },
  }
  return kinds[o.kind]()
}

const question = ({ question: q }) => h('.card.stack', {}, heading(q.question), h('p.soft', {}, 'Answer below, or leave it to the agents.'),
  h('div', {}, h('button', { type: 'button', id: 'just-build', disabled: working(), onclick: () => sendAnswer(true) }, 'Just build it')))

// A build that was cut off, such as when the computer restarted. It only goes on when you say so.
function interrupted(p) {
  const left = p.names.filter((n) => !p.kept.includes(n)), many = p.kept.length > 1
  const text = !left.length ? 'Every version was finished. Only picking the best one is left.' : p.kept.length ? `${theirs(p.kept)} ${many ? 'were finished and are' : 'was finished and is'} kept. ${list(left)} ${left.length > 1 ? 'start' : 'starts'} again.` : 'Nothing was finished yet, so it starts again from the beginning.'
  if (p.lost) return h('.card.stack', {}, heading('This build was interrupted'), h('p', {}, 'It builds on a change you took out. Add that one again to resume this, or just ask for something new.'))
  return h('.card.stack', {}, heading('This build was interrupted'), h('p', {}, text),
    h('.row', {}, h('button.main', { type: 'button', disabled: working(), onclick: () => resume(p.id) }, 'Resume'), button('Edit the request', () => write(inFull(p), sentWith(p)), 'link')))
}

// Earlier turns fold into one line, so the newest answer stays easy to find.
function folded(t) {
  const text = t.used ? `${NAMES[t.used]}’s version is in your project` : t.compared ? `Compared with ${NAMES[t.compared]}’s version below` : t.continued ? `Went on from ${NAMES[t.continued]}’s version` : t.undone ? 'You took this one out again' : OUTCOMES[t.outcome.kind](t.outcome)
  const n = t.used ?? t.continued ?? (t.outcome.kind === 'equal' ? null : t.outcome.winner)
  // A question or a failed try came after it, so this is still the one to add.
  const last = state.notAdded?.at(-1), add = last?.run === t.id && addable(t) && (last.name ?? (t.outcome.kind === 'best' ? t.outcome.winner : null))
  return h('.card.row.between.folded', {}, n ? who(n, text) : h('span.small', {}, h('b', {}, text)), add && addButton(t, add))
}

function turn(t, latest) {
  const open = latest || ui.open.includes(t.id)
  return h('section.turn', { id: `t-${t.id}`, 'aria-label': t.request.slice(0, 80) }, asked(t),
    !latest && h('.fold', {}, !open && folded(t), h('button.link', { type: 'button', 'aria-expanded': String(open), onclick: () => toggle('open', t.id) }, open ? 'Hide' : 'Show')),
    open && reply(t, latest))
}


// What happens to your next message, when it isn't the usual.
function startsFrom() {
  if (ui.change) return h('p.small.soft', {}, `${NAMES[ui.change.name]} will fix its own version.`)
  if (ui.waiting) return h('.row.small', { role: 'status' }, goingOn() ? 'Press Send when you’re ready.' : 'Choose which version to build on, and your message goes out.', !goingOn() && button('Not now', () => { ui.waiting = false; draw(); focusAsk() }, 'link'))
  return null
}

// Whether a version is the one we recommended, or the one you went with.
const bestTag = (o, n) => o.kind === 'best' && n === o.winner && (o.broken ? 'Closest' : o.judges === 1 ? 'Recommended' : 'Standout')
function goTo(run) {
  ui.panel = null
  if (state.turns.at(-1).id !== run && !ui.open.includes(run)) ui.open = [...ui.open, run]
  draw()
  const turn = document.getElementById(`t-${run}`)
  turn?.scrollIntoView({ block: 'start' })
  turn?.querySelector('.asked')?.focus({ preventScroll: true })
}

const screens = {
  home: () => [h('.home', {}, h('h1', { tabindex: '-1' }, h('label', { for: 'ask' }, state.started ? `What’s next for ${projectName()}?` : 'What should we build?')), h('.sit', {}, seats(), composer(true)),
    h('p.small.soft.line', {}, able(state.who).length > 1 && 'Each agent gives it their best. You get the one that stands out.'),
    ui.panel && panels[ui.panel]?.(),
    state.last && h('.row.between', {}, h('p.small.soft.last', {}, `${NAMES[state.last.name]}’s version is in ${state.last.project}: “${state.last.request.slice(0, 90)}${state.last.request.length > 90 ? '…' : ''}”`), button('Undo it', () => undo(state.last.id)))), seat],

  chat() {
    const { live, paused } = state, parts = live && !live.error ? progress(live) : []
    // An attempt you stopped, or that no agent could take, isn't history: whatever you send next takes its place.
    const turns = state.turns.filter((t, i) => !(t.outcome.stopped || t.outcome.unavailable) || (!live && !paused && i === state.turns.length - 1))
    return [h('h1.hidden', {}, 'Conversation'), turns.map((t, i) => turn(t, !live && !paused && i === turns.length - 1)),
      paused && h('section.turn', { id: 't-paused' }, asked(paused), (paused.question ? question : interrupted)(paused)),
      live && h('section.turn', { id: 't-live' }, asked(live), parts.filter((p) => typeof p !== 'function'),
        live.error && h('.card.stack', {}, heading('It couldn’t start'), h('p', {}, live.error),
          h('.row', {}, button('Try again', () => again(inFull(live), undefined, live.change, sentWith(live)), 'main'), button('Edit the request', () => write(inFull(live), sentWith(live)))))),
      state.next && upNext(), !live && goneHere() && missingFolder(goneHere()),
      h('.dock', {}, ui.cancelling && working() && confirmCancel(state.live), ui.panel && panels[ui.panel]?.(),
        startsFrom(), composer(false)),
      ...parts.filter((p) => typeof p === 'function')]
  },

  warn() {
    const { files, run, name } = ui.warn, one = files.length === 1
    return h('.card.stack.narrow', {}, title(one ? `${files[0]} has changed since` : `${files.length} of these files have changed since`),
      !one && h('ul', {}, files.slice(0, 8).map((f) => h('li', {}, f)), files.length > 8 && h('li', {}, `and ${files.length - 8} more`)),
      h('p', {}, `${name ? `Putting ${NAMES[name]}’s version in its place` : 'Undoing now'} would remove those newer changes. A copy of them is kept in the app’s runs folder.`),
      h('.row', {}, button('Keep my changes', () => { ui.warn = null; draw() }, 'main'), name ? button('Swap anyway', () => use(run, name, true)) : button('Undo anyway', () => undo(run, true))))
  },

  code() {
    // Where the numbers jump, there are lines nobody changed.
    const codeLines = ({ lines, total, cut }) => {
      const out = [], bar = (from, to, at, up, icon) => {
        const all = to - from + 1
        if (all > 0) out.push(h('button.more-lines', { type: 'button', id: `gap-${from}`, onclick: () => showMore({ from, to, at, up }) }, h('span', {}, svg(ICONS[icon], 16), all > STEP ? `Show ${STEP} more unchanged lines` : `Show ${all} unchanged ${all === 1 ? 'line' : 'lines'}`)))
      }
      let last = 0
      lines.forEach(([sign, n, text], i) => {
        if (sign === '@') return
        if (n) { bar(last + 1, n - 1, i, !last, last ? 'both' : 'up'); last = n }
        out.push(h(`div${sign === '+' ? '.add' : sign === '-' ? '.cut' : ''}`, {}, h('span.n', {}, String(n)), `${sign === '-' ? '−' : sign} ${text}`))
      })
      if (!cut) bar(last + 1, total, lines.length, false, 'down')
      return out
    }
    const { run, name, files, file, diff } = ui.code, t = state.turns.find((x) => x.id === run) ?? state.live, used = t.inProject === name
    const sum = (k) => files.reduce((n, f) => n + (f[k] ?? 0), 0).toLocaleString('en-US')
    const count = (f) => h('span.count', {}, f.add === null ? '' : `+${f.add}`, f.cut ? h('i', {}, ` −${f.cut}`) : null)
    const versions = Object.keys(t.versions).filter((n) => t.versions[n].changed && !t.versions[n].failed)
    const at = files.find((f) => f.path === file), shown = at?.pictures > 0 && !diff?.lines.length
    const body = shown ? h('.stack.seen', {}, Array.from({ length: at.pictures }, (_, i) => h('img', { src: `/api/made/${run}/${name}?file=${encodeURIComponent(file)}&n=${i}`, alt: `${file}${at.pictures > 1 ? `, part ${i + 1}` : ''}` }))) : h('div', {}, diff && codeLines(diff))
    return [h('div', {}, button('Back', () => history.back(), 'link')),
      h('.row.between', {}, h('div', {}, title(`What ${NAMES[name]} changed`), h('p.small.soft', {}, `${[modelName(t.versions[name].model), took(t.versions[name].minutes)].filter(Boolean).join(' · ')}. ${files.length} ${files.length === 1 ? 'file' : 'files'}${files.some((f) => f.add !== null) ? `, ${sum('add')} lines added, ${sum('cut')} removed` : ''}. ${used ? (t.used && t.cameWith?.length ? `${t.cameWith.length === 1 ? 'Both' : `All ${t.cameWith.length + 1}`} changes are in your project.` : 'This is in your project.') : 'This isn’t in your project.'}`), tested(t, name)),
        versions.length === 2 && h('.switch', { role: 'group', 'aria-label': 'Whose code?' }, versions.map((n) => h('button', { type: 'button', 'aria-pressed': String(n === name), onclick: () => showCode(run, n) }, NAMES[n])))),
      t.versions[name].note && h('.card', {}, written(t.versions[name].note)),
      h('.card.code', {}, h('.files', { role: 'group', 'aria-label': 'Changed files' }, files.map((f) => h('button', { type: 'button', 'aria-pressed': String(f.path === file), onclick: () => showCode(run, name, f.path) }, f.path, count(f)))),
        h('.lines', {}, h('p.small', {}, h('b', {}, file ?? 'No files'), diff?.cut && h('span.soft', {}, ' First 3,000 lines. Open in VS Code to see the rest.')),
          h('.scroll', { tabindex: '0', role: 'region', 'aria-label': 'Code', 'data-of': `${run}/${name}/${file}` }, shown || diff?.lines.length ? body : h('p', {}, '   Nothing to show as text.')))),
      h('.row', {}, state.live?.id === run && button('Add to my project', () => use(run, name)), button('Open in VS Code', () => act('editor', { run, name })))]
  },
}

const svg = (body, size = 18) => new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`, 'image/svg+xml').documentElement
const ICONS = {
  stop: '<rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor"/>',
  box: '<path d="M3 5h18v4H3zM5 9v10h14V9M10 13h4"/>',
  back: '<path d="M3 5h18v4H3zM5 9v10h14V9M12 17v-5M9.500 14 12 11.500l2.500 2.500"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16v4"/><path d="m13 7 4 4"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  again: '<path d="M4 10h11a5 5 0 0 1 0 10h-3"/><path d="m8 6-4 4 4 4"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  clip: '<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.500 8.500a1.700 1.700 0 0 1-2.400-2.400L14.500 7"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  bin: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  tick: '<path d="m5 12.5 4.6 4.6L19 7.5" stroke-width="3"/>',
  cross: '<path d="M6 6l12 12M18 6 6 18" stroke-width="3"/>',
  dash: '<path d="M6 12h12" stroke-width="3"/>',
  left: '<path d="M14 7l-5 5 5 5"/>',
  right: '<path d="M10 7l5 5-5 5"/>',
  up: '<path d="M7 14l5-5 5 5"/>',
  both: '<path d="M8 9l4-4 4 4M8 15l4 4 4-4"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  mark: '<circle cx="12" cy="12" r="12" fill="#fff" stroke="none"/><path d="m7 12.5 3.4 3.4L17 9" stroke="#1b6b52" stroke-width="2.8"/>',
}
// A button that opens a panel under the request box.
const faces = (names) => h('span.faces', { 'aria-hidden': 'true' }, names.map((n) => face(n)))

function where() {
  const open = ui.panel === 'project', name = projectName(), show = (how) => { closePanel(); act('show', { how }) }
  return h('span.where', {}, h('button.picker', { type: 'button', id: 'pick-project', 'aria-label': `Project: ${name}`, 'aria-expanded': String(open), onclick: () => { ui.panel = open ? null : 'project'; next = null; draw() } }, h('span', {}, name), svg(ICONS.down, 16)),
    open && h('.menu', { role: 'group', 'aria-label': name }, h('button', { type: 'button', id: 'show-finder', onclick: () => show('finder') }, svg(ICONS.folder), 'Show in Finder'), h('button', { type: 'button', id: 'show-editor', onclick: () => show('editor') }, svg(ICONS.code), 'Open in VS Code')))
}
function top() {
  return [h('.row', {}, chatList().length > 0 && h('button.icon', { type: 'button', id: 'list', title: 'Conversations', 'aria-expanded': String(listShown()), 'aria-controls': 'side', onclick: toggleList }, svg(ICONS.list), h('span', {}, 'Conversations')), h('.logo', {}, svg(ICONS.mark, 26), 'Standout')),
    h('.row', {}, state.screen === 'chat' && state.project && where(),
    state.screen === 'chat' && !listShown() && button('New request', () => fresh()))].filter(Boolean)
}


const panels = {
  path: () => h('form.card.stack', { onsubmit: async (e) => { // only when the system has no folder window
    e.preventDefault()
    const r = await act('project', { folder: document.getElementById('folder').value })
    if (r?.chosen) { ui.panel = null; draw(); if (r.setUp) say(`Git was set up in ${r.chosen}.`) }
  } }, h('label', { for: 'folder' }, 'Project folder'), h('input', { id: 'folder', placeholder: '~/my-project', required: true, spellcheck: false, autocomplete: 'off' }),
    h('.row', {}, h('button.main', { type: 'submit' }, 'Use this folder'), button('Close', () => { ui.panel = null; draw() }, 'link'))),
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
  const now = JSON.stringify([name, state, ui, crowded(), attached.map((p) => p.src)], (key, x) => (['doing', 'heard'].includes(key) ? undefined : x)) // those words change by themselves
  if (now === drawn) return
  drawn = now
  const main = document.getElementById('main')
  const active = document.activeElement, scroll = document.querySelector('.files')?.scrollTop, box = document.querySelector('.scroll'), code = box && [box.dataset.of, box.scrollTop, box.scrollLeft]
  const feeds = [...document.querySelectorAll('.feed')].map((x) => [x.id, x.scrollTop, x.scrollHeight - x.scrollTop - x.clientHeight < 40])
  const key = active?.id || active?.textContent, cursor = active?.selectionStart, typed = document.getElementById('folder')?.value
  if (lastScreen === 'chat' && name !== 'chat') chatScroll = scrollY
  if (lastTurn === 'live' && !state.live && state.chat === lastChat && state.turns?.length) arrived = { id: state.turns.at(-1).id, at: Date.now() }
  const parts = [screens[name]()].flat(9).filter(Boolean)
  document.getElementById('top').replaceChildren(...top())
  const list = document.getElementById('side'), at = list.scrollTop
  list.hidden = !listShown()
  list.replaceChildren(...(list.hidden ? [] : side().flat(9).filter(Boolean)))
  list.scrollTop = at
  document.getElementById('shade').hidden = list.hidden || wide.matches
  main.replaceChildren(...parts.filter((p) => typeof p !== 'function'))
  drawTry()
  parts.filter((p) => typeof p === 'function').forEach((after) => after())
  document.body.className = `on-${name}${listShown() ? ' with-list' : ''}`
  if (state.chat !== lastChat) { showAddress(); lastChat = state.chat; lastTurn = null } // another conversation: show its newest message
  for (const [id, top, atEnd] of feeds) { const x = document.getElementById(id); if (x) { x.dataset.shown = '1'; x.scrollTop = atEnd ? x.scrollHeight : top } }
  if (typed && document.getElementById('folder')) document.getElementById('folder').value = typed
  if (scroll) document.querySelector('.files')?.scrollTo(0, scroll)
  const codeBox = document.querySelector('.scroll')
  if (code && codeBox?.dataset.of === code[0]) codeBox.scrollTo(code[2], code[1]) // the same file, so you stay where you were
  const newest = state.live ? 'live' : state.paused ? 'paused' : state.turns?.at(-1)?.id
  document.title = state.paused?.question ? 'One question · Standout' : working() ? `${state.live.asks ? 'Thinking' : 'Building'}… · Standout` : !state.paused && state.turns?.length && !state.turns.at(-1).used ? 'Result ready · Standout' : 'Standout'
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
  const first = !state, wanted = first && inAddress()
  state = s
  if (first) recallTyped()
  if (wanted && wanted !== (state.chat ?? 'new')) say('That conversation isn’t available any more.')
  if (atWork()?.id !== following) { following = atWork()?.id; for (const n in did) delete did[n] }
  draw(); follow(); listen()
}
async function refresh() {
  try { await update() } catch { if (state) say('The app isn’t running. Start it again in the terminal.') }
  setTimeout(refresh, ui.trying || state?.live || state?.building || state?.fit?.names || state?.chats.some((x) => x.building) ? 1000 : 4000)
}
refresh().then(checkUsage)
