const NAMES = { claude: 'Claude', codex: 'Codex' }
// Keep in step with LEVELS in both.mjs, which decides what actually runs.
const LEVELS = { best: 'Best', fast: 'Fast' }
// From each maker's own guidance; Sol's is from a search summary of an OpenAI page, not the page itself.
const USES = { best: { all: 'Complex tasks', claude: 'Complex coding and large refactors', codex: 'Complex coding' }, fast: { all: 'Everyday tasks', claude: 'Bug fixes and well-defined changes', codex: 'Everyday coding' } }
const MODELS = { best: { claude: 'Opus 5.6', codex: 'GPT-6.3 Astra' }, fast: { claude: 'Sonnet 5.6', codex: 'GPT-6.2 Sol' } }
const STOPPED = 'you stopped it' // the reason both.mjs saves when you stop an agent
const other = (n) => (n === 'claude' ? 'codex' : 'claude')

let state = null
let draft = ''
let ui = { panel: null, watch: [], open: [], others: [], code: null, warn: null, listOpen: false, listClosed: false, deleting: null, cancelling: false, opening: [], notes: {}, installing: null, using: null, stopping: false, busy: false } // what's open on this page

// ---------- Small helpers ----------

function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.')
  const el = document.createElement(name || 'div')
  if (classes.length) el.className = classes.join(' ')
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'value') el.value = v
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
const who = (n, text) => h('span.who', {}, h(`span.dot.${n}`, { 'aria-hidden': 'true' }), text)
const asked = (x) => h('p.asked', { tabindex: '0', 'aria-label': 'Your request' }, x.added ? `Have ${NAMES[x.added]} try it too` : x.request)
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
  if (!r.ok) throw new Error(body.error)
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

const reset = () => Object.assign(ui, { panel: null, watch: [], open: [], others: [], code: null, warn: null, cancelling: false, using: null })
const focusAsk = () => document.getElementById('ask')?.focus()
function write(text) { draft = text; drawn = ''; draw(); focusAsk() }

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
  const text = draft
  if (!text.trim()) { say('Type what you want first.'); return focusAsk() }
  if (busy()) return say(working() ? 'Wait for this one to finish, or cancel it.' : 'Another conversation is still building. Wait for it, or cancel it there.')
  if (state.choose) return say('Choose one of the versions above first, so the agents know which one to change.')
  askToNotify()
  if (!state.project && !await chooseProject()) return
  if (!askedInternet(send)) return
  draft = ''
  if (await act('build', { request: text })) { reset(); write(draft) } else write(text)
}
async function again(request, who) { if (busy()) return; askToNotify(); if (!askedInternet(() => again(request, who))) return; if (await act('build', { request, who })) { reset(); draw() } }
async function resume(run) { if (busy()) return say('Another conversation is still building. Wait for it, or cancel it there.'); askToNotify(); if (await act('resume', { run })) { reset(); draw() } }
async function cancel() { ui.cancelling = false; const text = state.live.added ? '' : state.live.request; if (await act('cancel')) write(draft || text) }
// In the first minute there's little to lose, so it stops at once.
function askCancel() {
  if (Date.now() - Math.min(...Object.values(state.live.started)) < 60_000) return cancel()
  ui.cancelling = true; draw()
  document.getElementById('keep-building')?.focus({ preventScroll: true })
  document.querySelector('.asking')?.scrollIntoView({ block: 'nearest' })
}
function keepBuilding() { ui.cancelling = false; draw(); document.getElementById('cancel')?.focus() }
function closePanel() { const name = ui.panel; ui.panel = null; next = null; draw(); document.getElementById(`pick-${name}`)?.focus() }
async function pick(what, data) { closePanel(); const id = document.activeElement?.id; await act(what, data); document.getElementById(id)?.focus() }
const drafts = {} // what you typed in each conversation but haven't sent
async function go(what, id) {
  const from = state.chat ?? 'new'
  drafts[from] = draft
  const r = await act(what, { id })
  if (!r) return
  reset()
  ui.listOpen = false; ui.deleting = null
  const to = state.chat ?? 'new', text = drafts[to] ?? ''
  delete drafts[to]
  write(text)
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
  } catch (e) { tab?.close(); ui.notes[key] = whatWent(e) }
  ui.opening = ui.opening.filter((x) => x !== key); draw()
}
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
const noteFor = (key) => h('div', { role: 'status' }, ui.notes[key] && h('p.small', {}, ui.notes[key]))

// Asks before a build is cut short for a version that's already finished.
function confirmUse(name) {
  const rest = stillBuilding().map((n) => NAMES[n]).join(' and ')
  if (ui.stopping) return h('p', { role: 'status' }, 'Adding it to your project…')
  return h('.stack.asking', { role: 'group', 'aria-label': 'Use this version now?' }, h('p', {}, rest ? `${rest} is still building. Use ${NAMES[name]}’s version and stop ${rest}?` : `Use ${NAMES[name]}’s version now?`),
    h('.row', {}, h('button.main', { type: 'button', id: 'use-now', onclick: () => use(state.live.id, name) }, rest ? `Use it and stop ${rest}` : 'Use it'),
      button('Keep building', () => { ui.using = null; draw(); document.getElementById(`use-${name}`)?.focus() })))
}

function versionButtons(t, name, { label = 'Use this', main = true } = {}) {
  const v = t.versions[name]
  if (t.live && ui.using === name) return confirmUse(name)
  return h('.stack', {}, h('.row', {},
    v.changed && h(`button${main ? '.main' : ''}`, { type: 'button', id: t.live ? `use-${name}` : null, onclick: () => use(t.id, name) }, label),
    openButton(t, name, main ? '' : 'link'),
    v.changed && button('See code changes', () => showCode(t.id, name), 'link')), t.closed?.[name] && h('p.small', {}, 'It was closed so the other version could be checked. You can open it again.'), noteFor(`${t.id}/${name}`))
}

function picture(t, name, first = '') {
  const v = t.versions[name]
  if (v.shot) return h('img.shot', { src: v.shot + first, alt: `Screenshot of ${NAMES[name]}’s version` })
  return h('p.noshot', {}, v.changed ? `${v.files} ${v.files === 1 ? 'file' : 'files'} changed` : 'No changes needed')
}

function checks(t, name) {
  const v = t.versions[name], says = { passed: 'passed', failed: 'failed', 'no tests': 'found nothing to run', unchecked: `not checked: ${v.testWhy}` }
  const text = [v.test && `Tests ${says[v.test]}.`, v.build && `Build ${says[v.build]}.`].filter(Boolean).join(' ')
  return text || 'No tests to run.'
}
// What was tried in the browser. Opening is only worth a line when it didn't, or when nothing else was tried.
function checklist(t, name) {
  const all = t.versions[name].tried ?? [], list = all.filter((x) => x.what !== 'It opens' || x.worked !== 'yes' || all.length === 1)
  const marks = { yes: ['✓', 'Works'], no: ['✕', 'Doesn’t work'], unsure: ['–', 'Not checked'] }
  return list.length > 0 && h('ul.tried', {}, list.map((x) => h(`li.${x.worked}`, {}, h('span.mark', { role: 'img', 'aria-label': marks[x.worked][1] }, marks[x.worked][0]),
    h('span', {}, x.what, x.worked !== 'yes' && h('span.soft', {}, ` ${marks[x.worked][1]}${x.saw ? `: ${x.saw}` : ''}`)))))
}
const facts = (t, name, concern) => h('.stack', {}, checklist(t, name), h('p.small', {}, h('b', {}, checks(t, name)), concern && h('span.soft', {}, ` Watch out: ${concern}`)))
const reasons = (list) => list.length > 0 && h('ul', {}, list.map((r) => h('li', {}, r)))
const heading = (text) => h('h2.big', {}, text)
// The agent's own closing words, without the screenshot round and Markdown marks.
const note = (t, name) => { const text = t.versions[name].note.replace(/\*\*|`|^#+ /gm, '').trim(); return text && h('p.note', {}, text.length > 700 ? `${text.slice(0, 700)}…` : text) }

// The agent's own notes, as plain lines. Commands between backticks look like commands.
const getStarted = (text) => h('.stack.start', {}, h('p', {}, h('b', {}, 'To get started')), h('ul', {}, text.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim()).filter((l) => l && !l.startsWith('```')).slice(0, 6)
  .map((l) => h('li', {}, l.split('`').map((part, i) => (i % 2 ? h('code', {}, part) : part))))))

function versionCard(t, name, text, ...content) {
  return h('.card.split', {}, picture(t, name), h('.stack', {},
    h('.row.between', {}, who(name, `${NAMES[name]}’s version`), h('span.small.soft', {}, `${t.versions[name].model} · ${t.versions[name].minutes} min`)),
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

const OUTCOMES = { best: (x) => `${x.broken ? 'Closest' : 'Best result'}: ${NAMES[x.winner]}`, near: (x) => `Suggested: ${NAMES[x.winner]}`, only: (x) => `Only ${NAMES[x.winner]} finished`, single: (x) => `${NAMES[x.winner]}’s version is ready`, unjudged: () => 'No recommendation', nochange: () => 'No changes made', failed: (x) => (x.stopped ? 'You stopped this one' : x.unavailable ? 'Not available' : 'Didn’t finish') }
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
  const about = (x) => (x.building ? 'Building…' : x.paused ? 'Interrupted' : x.used ? `${NAMES[x.used]}’s version is in your project` : OUTCOMES[x.kind](x))
  return [h('.row.between', {}, h('h2', {}, 'Conversations'), h('button.link.narrow-only', { type: 'button', id: 'close-list', onclick: toggleList }, 'Close')),
    h('ul.chats', {}, chatList().map((x) => h(`li${x.id === state.chat ? '.current' : ''}`, {}, ui.deleting === x.id
      ? h('.confirm', { role: 'group', 'aria-label': 'Delete this conversation?' }, h('p', {}, h('b', {}, 'Delete this conversation?')),
          h('p.small', {}, x.used ? 'Its saved versions go for good, and you can’t undo the one in your project any more. Your project’s files stay as they are.' : 'Its saved versions go for good. Your project’s files stay as they are.'),
          h('.row', {}, h('button.main', { type: 'button', id: 'confirm-delete', onclick: () => remove(x.id) }, 'Delete'), button('Keep it', () => { ui.deleting = null; draw(); document.getElementById(`delete-${x.id}`)?.focus() })))
      : [h('button.chat', { type: 'button', id: `chat-${x.id}`, 'aria-current': x.id === state.chat ? 'true' : null, onclick: () => reopen(x.id) }, h('span.ask', {}, x.request),
          h('span.small.soft', {}, [x.project, about(x)].join(' · ')), h('span.small.soft', {}, [x.count > 1 && `${x.count} requests`, when(x.at)].filter(Boolean).join(' · '))),
        !x.building && state.chats && h('button.bin', { type: 'button', id: `delete-${x.id}`, title: 'Delete', 'aria-label': `Delete “${x.request.slice(0, 60)}”`, onclick: () => { ui.deleting = x.id; draw(); document.getElementById('confirm-delete')?.focus() } }, svg(ICONS.bin))])))]
}

function otherResult(t, name, difference) {
  const open = ui.others.includes(t.id)
  return [
    h('div', {}, h('button.link', { type: 'button', 'aria-expanded': String(open), onclick: () => toggle('others', t.id) }, open ? 'Hide other results' : 'See other results')),
    open && h('.card.split', {}, picture(t, name), h('.stack', {}, who(name, `${NAMES[name]}’s version`),
      h('p', {}, difference || (t.versions[name].changed ? 'Another way of doing the same request.' : 'This one says nothing needs changing.')),
      facts(t, name), versionButtons(t, name, { label: 'Use this instead', main: false }))),
  ]
}

// ---------- Ideas in the empty box ----------

const IDEAS = ['Build a habit tracker I can use on my phone', 'Add dark mode to my site', 'Make a quiz game about world capitals', 'Fix the menu that won’t close on mobile', 'Turn my notes into a searchable page', 'Redesign the pricing page', 'Paste a full spec, however long it is']
let hint = IDEAS[0]
async function showIdeas() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const show = (text) => { hint = text; const box = document.getElementById('ask'); if (box) box.placeholder = text }
  for (let i = 1; ; i++) {
    await wait(2500)
    while (still.matches || draft || document.hidden || state?.screen !== 'home') await wait(500)
    const idea = IDEAS[i % IDEAS.length]
    for (let n = 1; n <= idea.length && !draft; n++) { show(idea.slice(0, n)); await wait(35) }
    show(idea)
  }
}
showIdeas()

// ---------- Screens ----------

// The box you type in: large on the start page, at the bottom of a conversation.
function composer(first) {
  const project = state.project?.split('/').pop(), all = state.who === 'all'
  return h('form.card.stack.composer', { onsubmit: (e) => { e.preventDefault(); send() } },
    h(`label${first ? '' : '.hidden'}`, { for: 'ask' }, first ? 'What should we build?' : 'Ask for a change'),
    h('textarea', { id: 'ask', placeholder: first ? hint : 'Ask for a change', value: draft, oninput: (e) => (draft = e.target.value),
      onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!e.repeat) send() } } }),
    h('.row.between', {}, h('.row', {},
      first && h('button.picker', { type: 'button', 'aria-label': project ? `Project: ${project}. Change project` : 'Choose a project', onclick: chooseProject }, svg(ICONS.folder), h('span', {}, project ?? 'Choose a project')),
      picker('agents', 'people', all ? 'All agents' : NAMES[state.who]),
      picker('models', 'dial', all ? [h('span.wide', {}, 'Models: '), LEVELS[state.level]] : MODELS[state.level][state.who])),
    h('button.main', { type: 'submit', disabled: busy() }, first ? 'Build it' : 'Send')))
}

// Running times tick on their own, without redrawing the page.
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const time = (from, to) => h('span.time', { 'data-from': from, 'data-to': to }, clock((to ?? Date.now()) - from))
setInterval(() => document.querySelectorAll('.time:not([data-to])').forEach((x) => (x.textContent = clock(Date.now() - x.dataset.from))), 1000)

// ---------- Telling you a build has ended ----------

const away = () => document.hidden || !document.hasFocus()
const askToNotify = () => { if (window.Notification?.permission === 'default') Promise.resolve(Notification.requestPermission()).catch(() => {}) }
function notify({ id, chat, request, outcome }) {
  if (!away() || window.Notification?.permission !== 'granted') return
  try {
    const n = new Notification(outcome ? OUTCOMES[outcome.kind](outcome) : 'The build couldn’t finish', { body: request.slice(0, 120), tag: id }) // the tag keeps two open tabs from telling you twice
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
  return list.map((x) => h(`.did${x.step ? '.stage' : ''}`, {}, h('span.time', { 'data-to': '' }, clock(x.at)), h('p', {}, x.step ?? x.text, x.code && [' ', h('code', {}, x.code)])))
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
  const text = live.judging ? 'Every version is finished. You can choose one yourself instead of waiting for the comparison.' : done.length ? `${done.map((n) => NAMES[n]).join(' and ')} has finished, so you can look at that version now.` : 'The work so far will be lost.'
  return h('.stack.asking', { role: 'group', 'aria-label': 'Stop this build?' }, h('div', {}, h('p', {}, h('b', {}, 'Stop this build?')), h('p.small', {}, text)),
    h('.row', {}, done.length > 0 && button('See what’s finished', async () => { ui.cancelling = false; await act('finish') }, 'main'),
      h(`button${done.length ? '' : '.main'}`, { type: 'button', id: 'keep-building', onclick: keepBuilding }, 'Keep building'), button('Stop it', cancel)))
}

function progress(live) {
  const order = ['Copying your project', 'Building', 'Looking at its own screenshots', 'Running the tests', 'Finished']
  const at = (n) => (live.judging ? 5 : Math.max(order.indexOf(live.steps[n]), 0)), all = live.names.length > 1
  return [h('.card.stack', {},
    h('.row', {}, all && h('.circles', { 'aria-hidden': 'true' }, h('span.claude', { id: 'c1' }), h('span.codex', { id: 'c2' })),
      h('div', {}, heading(live.judging ? 'Picking the best result' : all ? 'Your agents are building this' : `${NAMES[live.names[0]]} is working on it`),
        h('p.small.soft', {}, live.judgingSince ? ['Comparing them for ', time(live.judgingSince)] : 'Your project doesn’t change until you choose.'))),
    live.names.map((n) => [h('.lane', {}, who(n, NAMES[n]),
      h('p', { 'aria-live': 'polite' }, live.judging && live.steps[n] === 'Finished' ? 'Being judged, without the judges knowing whose it is' : [live.steps[n], live.whys?.[n] && `: ${live.whys[n]}`]),
      live.started?.[n] && live.steps[n] !== 'Not available' && time(live.started[n], live.ended[n]),
      live.started?.[n] && live.steps[n] !== 'Not available' && h('button.link', { type: 'button', id: `watch-${n}`, 'aria-expanded': String(ui.watch.includes(n)), 'aria-label': `${ui.watch.includes(n) ? 'Hide' : 'View'} what ${NAMES[n]} is doing`, onclick: () => { toggle('watch', n); follow() } }, ui.watch.includes(n) ? 'Hide' : 'View'),
      ), ui.watch.includes(n) && live.started?.[n] && [feed(n), canStop(live, n) && h('div', {}, button(`Stop only ${NAMES[n]}`, () => act('stop', { name: n }), 'link'))]]),
    ui.cancelling ? confirmCancel(live) : h('div', {}, h('button.link', { type: 'button', id: 'cancel', onclick: askCancel }, 'Cancel'))), readyNow(live), all && (() => {
    document.getElementById('c1').style.transform = `translateX(${at('claude') * 6}px)`
    document.getElementById('c2').style.transform = `translateX(${86 - at('codex') * 6}px)`
  })]
}

// What the agents answered.
function reply(t, latest) {
  const o = t.outcome, v = t.versions, names = Object.keys(v)
  const rerun = latest && !busy() && h('.row', {}, button('Run it again', () => again(t.request)), button('Edit the request', () => write(t.request), 'link'))
  const includes = t.includes && h('p.small.soft', {}, 'Use this also brings in the version it was built on.')
  const tryToo = (n) => latest && !busy() && button(`Have ${NAMES[other(n)]} try it too`, () => { askToNotify(); act('also', { run: t.id }) }, 'link')
  // Side by side, with the suggested one first. Without pictures of both, the words carry it.
  const both = (text, more, why, pick) => [h('.stack', {}, heading(text), h('p', {}, more), includes),
    h('.split.pair', {}, names.toSorted((a, b) => (b === pick) - (a === pick)).map((n) => h('.card.stack', {}, names.every((x) => v[x].shot) && picture(t, n, '?first'), // the same screen of each, or it isn't a fair look
      h('.row.between', {}, who(n, `${NAMES[n]}’s version`), n === pick && h('span.badge', {}, 'Suggested')), why(n), versionButtons(t, n, { label: 'Use this one', main: !pick || n === pick }))))]
  if (t.used) {
    return versionCard(t, t.used, 'It’s in your project',
      h('p', {}, t.canUndo ? 'Commit it yourself whenever you’re ready. Undo puts every file back the way it was.' : 'Newer changes were added after this one. To go back, undo those first.'),
      v[t.used].start && getStarted(v[t.used].start),
      t.skipped.length > 0 && h('p.small', {}, `Left out for safety: ${t.skipped.join(', ')}. Private settings and linked files are never copied in.`),
      (t.needs?.length > 0 || ui.installing === t.id || ui.notes[t.id]) && h('.stack.packages', {},
        h('p', {}, t.needs.length ? ['Your project needs ', h('b', {}, `${t.needs.length} new ${t.needs.length === 1 ? 'package' : 'packages'}`), `: ${t.needs.slice(0, 6).join(', ')}${t.needs.length > 6 ? ` and ${t.needs.length - 6} more` : ''}`] : 'Your packages are up to date.'),
        t.needs.length > 0 && h('div', {}, h('button', { type: 'button', id: `install-${t.id}`, disabled: !!ui.installing, onclick: () => installPackages(t.id) }, ui.installing === t.id ? 'Installing…' : t.needs.length === 1 ? 'Install it' : 'Install them')), noteFor(t.id)),
      h('.row', {}, t.canUndo && button('Undo', () => undo(t.id)), openButton(t, t.used), button('See code changes', () => showCode(t.id, t.used), 'link')), noteFor(`${t.id}/${t.used}`))
  }
  if (t.lost) return h('.card.stack', {}, heading('This builds on a version you took out'), h('p', {}, 'Use the earlier version again to get this one back, or just ask for something new.'))
  const kinds = {
    best: () => {
      const n = o.winner, gone = NAMES[other(n)]
      const lost = o.lost?.map((l) => (l.what === 'It opens' ? `${gone}’s version doesn’t open.` : `This works here, but not in ${gone}’s version: ${l.what[0].toLowerCase()}${l.what.slice(1).replace(/\.$/, '')}.`))
      return [versionCard(t, n, o.broken ? 'Closest, but not finished' : o.judges === 1 ? 'Recommended' : 'Best result', o.broken && h('p', {}, 'Something you asked for doesn’t work yet. Say what to fix below, and it carries on from here.'), o.judges === 1 && h('p.small.soft', {}, 'Only one judge could answer this time.'), reasons(lost ?? o.reasons), facts(t, n, o.concern), includes,
        v[n].changed ? versionButtons(t, n) : h('p', {}, `${NAMES[n]} says your project already does this, so there is nothing to use.`)), otherResult(t, other(n), o.difference)]
    },
    single: () => versionCard(t, o.winner, o.broken ? 'Not finished yet' : 'Ready to use', note(t, o.winner), facts(t, o.winner), includes, versionButtons(t, o.winner), h('div', {}, tryToo(o.winner))),
    near: () => {
      const n = o.winner, why = o.for[n].reasons[0]
      return both(o.flawed ? 'Neither is clearly better' : 'Both work well', [h('b', {}, `We’d go with ${NAMES[n]}’s: `), why ? (/^[A-Z][a-z ]/.test(why) ? why[0].toLowerCase() + why.slice(1) : why) : 'it’s the smaller change.'],
        (x) => h('.stack', {}, !names.every((y) => v[y].shot) && o.for[other(x)].difference && h('p', {}, o.for[other(x)].difference), reasons(o.for[x].reasons.slice(x === n ? 1 : 0, 3).slice(0, 2)), facts(t, x, o.for[x].concern)), n)
    },
    unjudged: () => both(o.skipped ? 'Choose the one you like' : 'No recommendation this time', o.skipped ? 'You skipped the comparison.' : 'The judges couldn’t compare these fairly, so have a look yourself.', (n) => facts(t, n)),
    only: () => {
      const n = o.winner, gone = other(n)
      return versionCard(t, n, `Only ${NAMES[n]} finished`, h('p', {}, v[gone].failed === STOPPED ? `You stopped ${NAMES[gone]}, so there was nothing to compare.` : v[gone].unavailable ? `${NAMES[gone]} wasn’t available (${v[gone].failed}), so there was nothing to compare.` : `${NAMES[gone]} didn’t finish (${v[gone].failed}), so there was nothing to compare.`), includes,
        v[n].changed ? [facts(t, n), versionButtons(t, n), h('div', {}, tryToo(n))] : [h('p', {}, `${NAMES[n]} says your project already does this.`), rerun])
    },
    nochange: () => h('.card.stack', {}, names.length > 1 ? h('p.small.soft', {}, 'Every agent checked') : who(names[0], NAMES[names[0]]), heading(names.length > 1 ? 'Nothing to change' : 'No changes made'), note(t, names[0])),
    failed: () => {
      const stopped = names.every((n) => v[n].failed === STOPPED), whys = names.filter((n) => v[n].failed !== STOPPED)
      const same = new Set(whys.map((n) => v[n].failed)).size === 1 && whys.length === names.length
      const say = (text) => h('p', {}, `${text[0].toUpperCase()}${text.slice(1)}.`)
      return h('.card.stack', {}, heading(stopped ? 'You stopped this one' : names.length > 1 ? (o.unavailable ? 'No agent is available' : 'No agent finished') : o.unavailable ? `${NAMES[names[0]]} isn’t available` : `${NAMES[names[0]]} didn’t finish`),
        !stopped && (same ? say(v[whys[0]].failed) : whys.map((n) => say(`${NAMES[n]}: ${v[n].failed}`))),
        stopped || names.length > 1 ? rerun : latest && !busy() && h('.row', {}, button(`Use ${NAMES[other(names[0])]} instead`, () => again(t.request, other(names[0])), 'main'),
          button(`Try ${NAMES[names[0]]} again`, () => again(t.request, names[0])), button('Edit the request', () => write(t.request), 'link')))
    },
  }
  return kinds[o.kind]()
}

// A build that was cut off, such as when the computer restarted. It only goes on when you say so.
function interrupted(p) {
  const left = p.names.filter((n) => !p.kept.includes(n)), list = (names) => names.map((n) => NAMES[n]).join(' and ')
  const text = !left.length ? 'Every version was finished. Only the comparison is left.' : p.kept.length ? `${list(p.kept)}’s version was finished and is kept. ${list(left)} starts again.` : 'Nothing was finished yet, so it starts again from the beginning.'
  if (p.lost) return h('.card.stack', {}, heading('This build was interrupted'), h('p', {}, 'It builds on a version you took out. Use that one again to resume this, or just ask for something new.'))
  return h('.card.stack', {}, heading('This build was interrupted'), h('p', {}, text),
    h('.row', {}, h('button.main', { type: 'button', disabled: busy(), onclick: () => resume(p.id) }, 'Resume'), button('Edit the request', () => write(p.request), 'link')))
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
  home: () => h('.home', {}, title('Describe it once. Get the best result.'), composer(true), ui.panel && panels[ui.panel](), elsewhere(),
    state.who === 'all' && h('p.small.soft', {}, 'Every agent builds it separately, then the results are compared for you.'),
    state.last && h('.row.between', {}, h('p.small.soft.last', {}, `${NAMES[state.last.name]}’s version is in ${state.last.project}: “${state.last.request.slice(0, 90)}${state.last.request.length > 90 ? '…' : ''}”`), button('Undo it', () => undo(state.last.id)))),

  chat() {
    const { live, paused } = state, parts = live && !live.error ? progress(live) : []
    // An attempt you stopped, or that no agent could take, isn't history: whatever you send next takes its place.
    const turns = state.turns.filter((t, i) => !(t.outcome.stopped || t.outcome.unavailable) || (!live && !paused && i === state.turns.length - 1))
    return [h('h1.hidden', {}, 'Conversation'), turns.map((t, i) => turn(t, !live && !paused && i === turns.length - 1)),
      paused && h('section.turn', { id: 't-paused' }, asked(paused), interrupted(paused)),
      live && h('section.turn', { id: 't-live' }, asked(live), parts.filter((p) => typeof p !== 'function'),
        live.error && h('.card.stack', {}, heading('It couldn’t start'), h('p', {}, live.error),
          h('.row', {}, button('Try again', () => again(live.request), 'main'), button('Edit the request', () => write(live.request))))),
      h('.dock', {}, ui.panel && panels[ui.panel](), elsewhere(),
        state.from && !live && !paused && h('p.small.soft', {}, `Goes on from ${NAMES[state.from]}’s version, which isn’t in your project yet.`), composer(false)),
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
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  dial: '<path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.5"/><circle cx="8" cy="16" r="2.5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5.5 5 12.5 0 18M12 3c-5 5.5-5 12.5 0 18"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.6c1.8.9 3 2.9 3 5.4"/>',
  list: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  bin: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  mark: '<circle cx="12" cy="12" r="12" fill="#10141c" stroke="none"/><path d="m7 12.5 3.4 3.4L17 9" stroke="#fff" stroke-width="2.6"/>',
}
// A button that opens a panel under the request box.
const picker = (panel, icon, label) => h('button.picker', { type: 'button', 'aria-expanded': String(ui.panel === panel), id: `pick-${panel}`, onclick: () => { ui.panel = ui.panel === panel ? null : panel; draw() } }, svg(ICONS[icon]), h('span', {}, label), svg(ICONS.down))

function top() {
  return [h('.row', {}, chatList().length > 0 && h('button.icon', { type: 'button', id: 'list', title: 'Conversations', 'aria-expanded': String(listShown()), 'aria-controls': 'side', onclick: toggleList }, svg(ICONS.list), h('span', {}, 'Conversations')), h('.logo', {}, svg(ICONS.mark, 26), 'Standout')),
    h('.row', {}, typeof state.internet === 'boolean' ? h('button.where', { type: 'button', id: 'pick-internet', 'aria-expanded': String(ui.panel === 'internet'), 'aria-label': `${state.project.split('/').pop()}: internet ${state.internet ? 'allowed' : 'off'}. Change`,
      onclick: () => { ui.panel = ui.panel === 'internet' ? null : 'internet'; draw() } }, svg(ICONS.globe), h('span', {}, `${state.project.split('/').pop()} · ${state.internet ? 'Online' : 'Offline'}`)) : state.screen === 'chat' && h('span.small.soft.where', {}, state.project?.split('/').pop()),
    state.screen === 'chat' && button('New request', fresh))].filter(Boolean)
}

const choice = (label, options, current, pick) => h('.levels', { role: 'group', 'aria-label': label }, options.map(([k, name, ...lines]) =>
  h('button', { type: 'button', 'aria-pressed': String(current === k), onclick: () => pick(k) }, h('b', {}, name), lines.map((l) => [h('br'), h('span.small.soft', {}, l)]))))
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
  models: () => panel(state.who === 'all' ? 'Models' : `${NAMES[state.who]}’s model`, choice('Model', Object.entries(LEVELS).map(([k, name]) => [k, name, ...(state.who === 'all' ? Object.keys(NAMES).map((n) => `${NAMES[n]}: ${MODELS[k][n]}`) : [MODELS[k][state.who]]), USES[k][state.who]]), state.level, (level) => pick('level', { level }))),
  agents: () => panel('Who builds it', choice('Who builds it', [['all', 'All agents', 'Each builds it, you get the best one'], ['claude', 'Claude', 'Only Claude builds it'], ['codex', 'Codex', 'Only Codex builds it']], state.who, (who) => pick('who', { who }))),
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
  const now = JSON.stringify([name, state, ui])
  if (now === drawn) return
  drawn = now
  const main = document.getElementById('main')
  const active = document.activeElement, scroll = document.querySelector('.files')?.scrollTop
  const feeds = [...document.querySelectorAll('.feed')].map((x) => [x.id, x.scrollTop, x.scrollHeight - x.scrollTop - x.clientHeight < 40])
  const key = active?.id || active?.textContent, cursor = active?.selectionStart, typed = document.getElementById('folder')?.value
  if (lastScreen === 'chat' && name !== 'chat') chatScroll = scrollY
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
  document.title = working() ? 'Building… · Standout' : !state.paused && state.turns?.length && !state.turns.at(-1).used ? 'Result ready · Standout' : 'Standout'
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
    if (lastTurn === 'live') document.getElementById('quiet').textContent = 'The answer is ready.'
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
