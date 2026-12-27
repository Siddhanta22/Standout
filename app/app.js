const NAMES = { claude: 'Claude', codex: 'Codex' }
// Keep in step with LEVELS in both.mjs, which decides what actually runs.
const LEVELS = { best: ['Best', 'Opus 5.6 and GPT-6.3 Astra', 'New features and big changes'], fast: ['Fast', 'Sonnet 5.6 and GPT-6.2 Sol', 'Small, simple changes'] }
const other = (n) => (n === 'claude' ? 'codex' : 'claude')

let state = null
let draft = ''
let ui = { panel: null, showOther: false, code: null, warn: null, busy: false } // what's open on this page

// ---------- Small helpers ----------

function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.')
  const el = document.createElement(name || 'div')
  if (classes.length) el.className = classes.join(' ')
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'value') el.value = v
    else if (k in el && typeof v !== 'string') el[k] = v
    else if (v !== null && v !== undefined) el.setAttribute(k, v)
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false))
  return el
}
const button = (label, onclick, kind = '') => h(`button${kind && `.${kind}`}`, { type: 'button', onclick }, label)
const title = (text) => h('h1', { tabindex: '-1' }, text)
const who = (n, text) => h('span.who', {}, h(`span.dot.${n}`, { 'aria-hidden': 'true' }), text)
const asked = () => h('p.asked', { tabindex: '0', 'aria-label': 'Your request' }, state.request)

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
    say(e instanceof TypeError ? 'The app isn’t running. Start it again in the terminal.' : e.message)
    return null
  } finally { ui.busy = false; draw() }
}

// ---------- What the buttons do ----------

const reset = () => Object.assign(ui, { panel: null, showOther: false, code: null, warn: null })
async function build(request) { if (await act('build', { request })) { reset(); draw() } }
async function startOver(text) { draft = text; if (await act(state.screen === 'building' ? 'cancel' : 'fresh')) { reset(); draw() } }

async function use(name, force) {
  const r = await act('use', { name, force })
  if (!r) return
  ui.warn = r.conflicts.length ? { files: r.conflicts, name } : null
  if (!ui.warn) reset()
  draw()
}
async function undo(force) {
  const r = await act('undo', { force })
  if (!r) return
  ui.warn = r.conflicts.length ? { files: r.conflicts, undo: true } : null
  if (!ui.warn) { reset(); say('Undone. Your project is back to how it was.') }
  draw()
}
async function openPage(name) {
  const tab = window.open('', '_blank') // opened right away, or the browser blocks it
  const r = await act('open', { name })
  if (r && tab) { tab.opener = null; tab.location = r.url } else tab?.close()
}
async function showCode(name, file) {
  try {
    const files = ui.code?.name === name ? ui.code.files : await get(`/api/code/${name}`)
    const picked = file ?? files[0]?.path
    ui.code = { name, files, file: picked, diff: picked ? await get(`/api/code/${name}?file=${encodeURIComponent(picked)}`) : null }
    draw()
  } catch (e) { say(e.message) }
}

// ---------- Parts ----------

function versionButtons(name, { label = 'Use this', main = true } = {}) {
  const v = state.versions[name]
  return h('.row', {},
    v.changed && button(label, () => use(name), main ? 'main' : ''),
    v.page && button('Open it', () => openPage(name), main ? '' : 'link'),
    v.changed && button('See code changes', () => showCode(name), 'link'))
}

function picture(name) {
  const v = state.versions[name]
  if (v.shot) return h('img.shot', { src: v.shot, alt: `Screenshot of ${NAMES[name]}’s version` })
  return h('p.noshot', {}, v.changed ? `${v.files} ${v.files === 1 ? 'file' : 'files'} changed` : 'No changes needed')
}

function checks(name) {
  const v = state.versions[name], says = { passed: 'passed', failed: 'failed', 'no tests': 'found nothing to run' }
  const text = [v.test && `Tests ${says[v.test]}.`, v.build && `Build ${says[v.build]}.`].filter(Boolean).join(' ')
  return text || 'No tests to run.'
}
const facts = (name, concern) => h('p.small', {}, h('b', {}, checks(name)), concern && h('span.soft', {}, ` Watch out: ${concern}`))
const reasons = (list) => h('ul', {}, list.map((r) => h('li', {}, r)))

function versionCard(name, heading, ...content) {
  return h('.card.split', {}, picture(name), h('.stack', {},
    h('.row.between', {}, who(name, `${NAMES[name]}’s version`), h('span.small.soft', {}, `${state.versions[name].model} · ${state.versions[name].minutes} min`)),
    title(heading), ...content))
}

function otherResult(name, difference) {
  return [
    h('div', {}, h('button.link', { type: 'button', 'aria-expanded': String(ui.showOther), onclick: () => { ui.showOther = !ui.showOther; draw() } }, ui.showOther ? 'Hide the other result' : 'See the other result')),
    ui.showOther && h('.card.split', {}, picture(name), h('.stack', {}, who(name, `${NAMES[name]}’s version`),
      h('p', {}, difference || (state.versions[name].changed ? 'Another way of doing the same request.' : 'This one says nothing needs changing.')),
      facts(name), versionButtons(name, { label: 'Use this instead', main: false }))),
  ]
}

// ---------- Screens ----------

const screens = {
  home() {
    const send = () => { if (!draft.trim()) { say('Type what you want first.'); return document.getElementById('ask').focus() } build(draft) }
    return h('.home', {}, title('Two agents build it. You get the best one.'),
      h('form.card.stack', { onsubmit: (e) => { e.preventDefault(); send() } },
        h('label', { for: 'ask' }, 'What should we build?'),
        h('textarea', { id: 'ask', placeholder: 'Describe a feature, a fix, or paste a spec', value: draft, oninput: (e) => (draft = e.target.value),
          onkeydown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send() } } }),
        h('.row.between', {}, h('p.small.soft', {}, 'Both build it at the same time. You get the best result.'),
          state.project ? button('Build it', send, 'main') : button('Choose a project', () => act('project'), 'main'))),
      state.last && h('.row.between', {}, h('p.small.soft.last', {}, `${NAMES[state.last.name]}’s version is in ${state.last.project}: “${state.last.request.slice(0, 90)}${state.last.request.length > 90 ? '…' : ''}”`), button('Undo it', () => undo())))
  },

  building() {
    const order = ['Copying your project', 'Building', 'Looking at its own screenshots', 'Running the tests', 'Finished']
    const at = (n) => (state.judging ? 5 : Math.max(order.indexOf(state.steps[n]), 0))
    return [asked(), h('.card.stack', {},
      h('.row', {}, h('.circles', { 'aria-hidden': 'true' }, h('span.claude', { id: 'c1' }), h('span.codex', { id: 'c2' })),
        h('div', {}, title(state.judging ? 'Picking the best result' : 'Claude and Codex are both building this'),
          h('p.small.soft', {}, 'Your project doesn’t change until you choose. This can take up to 20 minutes.'))),
      Object.keys(NAMES).map((n) => h('.lane', {}, who(n, NAMES[n]),
        h('p', { 'aria-live': 'polite' }, state.judging && state.steps[n] === 'Finished' ? 'Judging both versions, without knowing whose is whose' : state.steps[n]),
        !['Finished', 'Stopped'].includes(state.steps[n]) && h('button', { type: 'button', 'aria-label': `Stop ${NAMES[n]}`, onclick: () => act('stop', { name: n }) }, 'Stop'))),
      h('div', {}, button('Cancel', () => startOver(state.request), 'link'))), () => {
      document.getElementById('c1').style.transform = `translateX(${at('claude') * 6}px)`
      document.getElementById('c2').style.transform = `translateX(${86 - at('codex') * 6}px)`
    }]
  },

  result() {
    const o = state.outcome, v = state.versions
    const again = button('Run it again', () => build(state.request)), edit = button('Edit the request', () => startOver(state.request), 'link')
    const both = (heading, text, why) => [h('.stack', {}, title(heading), h('p.soft', {}, text)),
      h('.split', {}, Object.keys(NAMES).map((n) => h('.card.stack', {}, picture(n), who(n, `${NAMES[n]}’s version`), why(n), versionButtons(n, { label: 'Use this one' }))))]
    const kinds = {
      best: () => {
        const n = o.winner
        return [versionCard(n, o.judges === 1 ? 'Recommended' : 'Best result', o.judges === 1 && h('p.small.soft', {}, 'Only one judge could answer this time.'), reasons(o.reasons), facts(n, o.concern),
          v[n].changed ? versionButtons(n) : h('p', {}, `${NAMES[n]} says your project already does this, so there is nothing to use.`)), otherResult(other(n), o.difference)]
      },
      close: () => both('Close call', 'The judges disagree, so it comes down to what you care about.', (n) => h('.stack', {}, reasons(o.for[n].reasons.slice(0, 2)), facts(n, o.for[n].concern))),
      unjudged: () => both('Two results, no recommendation', 'The judges couldn’t compare these fairly. Have a look at both.', (n) => facts(n)),
      only: () => {
        const n = o.winner, gone = other(n)
        return versionCard(n, `Only ${NAMES[n]} finished`, h('p', {}, `${NAMES[gone]} didn’t finish (${v[gone].failed}), so there was nothing to compare.`),
          v[n].changed ? [facts(n), versionButtons(n)] : h('p', {}, `${NAMES[n]} says your project already does this.`), h('.row', {}, again))
      },
      nochange: () => h('.card.stack.narrow', {}, title('Your project already does this'), h('p', {}, 'Claude and Codex both checked and found nothing to change. If something still looks wrong, describe what you see.')),
      failed: () => h('.card.stack.narrow', {}, title('Neither agent finished'), Object.keys(NAMES).map((n) => h('p', {}, `${NAMES[n]}: ${v[n].failed}.`)), h('p', {}, 'Your project hasn’t changed.'), h('.row', {}, again)),
    }
    return [asked(), kinds[o.kind](), h('.row', {}, edit, button('New request', () => startOver(''), 'link'))]
  },

  used() {
    const n = state.used
    return [asked(), h('.card.stack', {}, who(n, `${NAMES[n]}’s version`), title('It’s in your project'),
      h('p', {}, 'Commit it yourself whenever you’re ready. Undo puts every file back the way it was.'),
      state.skipped.length > 0 && h('p.small', {}, `Left out for safety: ${state.skipped.join(', ')}. Private settings and linked files are never copied in.`),
      h('.row', {}, button('New request', () => startOver(''), 'main'), button('Undo', () => undo()), button('See code changes', () => showCode(n), 'link')))]
  },

  error: () => [asked(), h('.card.stack.narrow', {}, title('It couldn’t start'), h('p', {}, state.error), h('p', {}, 'Your project hasn’t changed.'),
    h('.row', {}, button('Try again', () => build(state.request), 'main'), button('Edit the request', () => startOver(state.request))))],

  warn() {
    const { files, name, undo: undoing } = ui.warn, one = files.length === 1
    return h('.card.stack.narrow', {}, title(one ? `You edited ${files[0]}` : `You edited ${files.length} of these files`),
      !one && h('ul', {}, files.slice(0, 8).map((f) => h('li', {}, f)), files.length > 8 && h('li', {}, `and ${files.length - 8} more`)),
      h('p', {}, undoing ? 'Undoing now would remove those edits. A copy of them is kept in the app’s runs folder.' : 'Using this version would replace those edits. Undo would bring them back.'),
      h('.row', {}, button('Keep my edits', () => { ui.warn = null; draw() }, 'main'), button(undoing ? 'Undo anyway' : 'Replace them', () => (undoing ? undo(true) : use(name, true)))))
  },

  code() {
    const { name, files, file, diff } = ui.code, used = state.screen === 'used'
    const sum = (k) => files.reduce((n, f) => n + (f[k] ?? 0), 0).toLocaleString('en-US')
    const count = (f) => h('span.count', {}, f.add === null ? 'not text' : `+${f.add}`, f.cut ? h('i', {}, ` −${f.cut}`) : null)
    const versions = Object.keys(NAMES).filter((n) => state.versions[n].changed && !state.versions[n].failed)
    const body = h('div', {}, (diff?.lines ?? []).map(([sign, n, text], i) => (sign === '@' ? (i ? h('.gap') : null) : h(`div${sign === '+' ? '.add' : sign === '-' ? '.cut' : ''}`, {}, h('span.n', {}, String(n)), `${sign === '-' ? '−' : sign} ${text}`))))
    return [h('div', {}, button('Back', () => { ui.code = null; draw() }, 'link')),
      h('.row.between', {}, h('div', {}, title(`What ${NAMES[name]} changed`), h('p.small.soft', {}, `${files.length} ${files.length === 1 ? 'file' : 'files'}, ${sum('add')} lines added, ${sum('cut')} removed. ${used ? 'This is in your project.' : 'Nothing is in your project yet.'}`)),
        !used && versions.length === 2 && h('.switch', { role: 'group', 'aria-label': 'Whose code?' }, versions.map((n) => h('button', { type: 'button', 'aria-pressed': String(n === name), onclick: () => showCode(n) }, NAMES[n])))),
      h('.card.code', {}, h('.files', { role: 'group', 'aria-label': 'Changed files' }, files.map((f) => h('button', { type: 'button', 'aria-pressed': String(f.path === file), onclick: () => showCode(name, f.path) }, f.path, count(f)))),
        h('.lines', {}, h('p.small', {}, h('b', {}, file ?? 'No files'), diff?.cut && h('span.soft', {}, ' First 3,000 lines. Open in VS Code to see the rest.')),
          h('.scroll', { tabindex: '0', role: 'region', 'aria-label': 'Code' }, diff?.lines.length ? body : h('p', {}, '   Nothing to show as text.')))),
      h('.row', {}, !used && button('Use this version', () => use(name), 'main'), button('Open in VS Code', () => act('editor', { name })))]
  },
}

function top() {
  const toggle = (panel) => () => { ui.panel = ui.panel === panel ? null : panel; draw() }
  const svg = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="38" height="24" viewBox="0 0 38 24"><circle cx="12" cy="12" r="12" fill="#ff8a3d"/><circle cx="26" cy="12" r="12" fill="#3d6bff"/><path d="M19 2.25a12 12 0 0 1 0 19.5a12 12 0 0 1 0-19.5Z" fill="#10141c"/></svg>', 'image/svg+xml').documentElement
  const folder = state.project?.split('/').pop()
  return [h('.logo', {}, svg, 'Both'), h('.row', {},
    h('button.link', { type: 'button', 'aria-expanded': String(ui.panel === 'project'), onclick: toggle('project') }, folder ?? 'Choose a project'),
    h('button', { type: 'button', 'aria-expanded': String(ui.panel === 'models'), onclick: toggle('models') }, `Models: ${LEVELS[state.level][0]}`))]
}

const panels = {
  models: () => h('.card.stack', {}, h('.row.between', {}, h('h2', {}, 'Models'), button('Close', () => { ui.panel = null; draw() }, 'link')),
    h('.levels', { role: 'group', 'aria-label': 'Model level' }, Object.entries(LEVELS).map(([k, [name, models, use]]) =>
      h('button', { type: 'button', 'aria-pressed': String(state.level === k), onclick: () => act('level', { level: k }) }, h('b', {}, name), h('br'), h('span.small.soft', {}, models), h('br'), h('span.small.soft', {}, use)))),
    h('p.small.soft', {}, `Both use medium thinking. Your choice stays until you change it.${state.screen === 'building' ? ' It applies from the next request.' : ''}`)),
  project: () => h('form.card.stack', { onsubmit: async (e) => { e.preventDefault(); const folder = e.target.folder.value; if (folder.trim() && await act('project', { folder })) { ui.panel = null; draw() } } },
    h('.row.between', {}, h('h2', {}, 'Project'), button('Close', () => { ui.panel = null; draw() }, 'link')),
    h('label', { for: 'folder' }, 'Folder'), h('input', { id: 'folder', name: 'folder', value: state.project ?? '', placeholder: '~/my-project', spellcheck: false, autocomplete: 'off' }),
    h('.row', {}, h('button.main', { type: 'submit' }, 'Use this folder'), button('Browse', async () => { if (await act('project')) { ui.panel = null; draw() } }))),
}

// ---------- Drawing ----------

let lastScreen = null, drawn = ''
function draw() {
  if (!state) return
  if (!state.versions) { ui.code = null; if (!ui.warn?.undo) ui.warn = null } // moved on, maybe in another tab
  const name = ui.warn ? 'warn' : ui.code ? 'code' : state.screen
  const now = JSON.stringify([name, state, ui])
  if (now === drawn) return
  drawn = now
  const main = document.getElementById('main')
  const active = document.activeElement, scroll = document.querySelector('.files')?.scrollTop
  const key = active?.id || active?.textContent, cursor = active?.selectionStart, typed = document.getElementById('folder')?.value
  const parts = [ui.panel && panels[ui.panel](), screens[name]()].flat(9).filter(Boolean)
  document.getElementById('top').replaceChildren(...top())
  main.replaceChildren(...parts.filter((p) => typeof p !== 'function'))
  parts.filter((p) => typeof p === 'function').forEach((after) => after())
  if (typed !== undefined && document.getElementById('folder')) document.getElementById('folder').value = typed
  if (scroll) document.querySelector('.files')?.scrollTo(0, scroll)
  document.title = { building: 'Building… · Both', result: 'Result ready · Both' }[state.screen] ?? 'Both'
  if (name !== lastScreen && lastScreen) { scrollTo(0, 0); (name === 'home' ? document.getElementById('ask') : main.querySelector('h1'))?.focus() }
  else if (key) {
    const same = active.tagName === 'H1' ? main.querySelector('h1') : document.getElementById(active.id) ?? [...document.querySelectorAll('button')].find((b) => b.textContent === key)
    same?.focus({ preventScroll: true })
    if (cursor !== undefined && cursor !== null && same?.setSelectionRange) same.setSelectionRange(cursor, cursor)
  }
  lastScreen = name
}

async function refresh() {
  try { if (!ui.busy) { const at = acted, s = await get('/api/state'); if (at === acted) { state = s; draw() } } } catch { if (state) say('The app isn’t running. Start it again in the terminal.') }
  setTimeout(refresh, state?.screen === 'building' ? 1000 : 4000)
}
refresh()
