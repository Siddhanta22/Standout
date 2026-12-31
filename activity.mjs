// Turns what the agents print while they work into short lines a person can follow.

import { DEMO } from './files.mjs'
import { withoutSample } from './conversation.mjs'

// The sample data is only for the pictures, so nobody has to wonder what it is.
const helper = (text) => (text ?? '').includes(DEMO)
const parse = (line) => { try { return JSON.parse(line) } catch { return null } }
const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text)
const did = (text, code = '') => ({ text, code: cut(code, 200) })

const CLAUDE = {
  Read: (i) => did('Read', i.file_path),
  Edit: (i) => did('Edited', i.file_path),
  Write: (i) => did('Wrote', i.file_path),
  Glob: (i) => did('Looked for files', i.pattern),
  Grep: (i) => did('Searched for', i.pattern),
}
// What a command installs, as a person would say it: "chart.js and date-fns". Null if it installs nothing.
const INSTALLS = /^(?:\w+=\S*\s+)*(?:(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|ci)|(?:\S*\/)?(?:python[\d.]*\s+-m\s+)?pip[\d.]*\s+install|uv\s+(?:add|sync|pip\s+install)|poetry\s+(?:add|install)|bundle\s+(?:install|add)|gem\s+install|composer\s+(?:require|install)|cargo\s+(?:add|fetch)|go\s+(?:get|mod\s+download))(?=\s|$)(.*)/
export const spoken = (names) => (names.length ? names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ').replace(/, ([^,]*)$/, ' and $1') : 'packages')
export function installs(command = '') {
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const rest = INSTALLS.exec(part.trim())?.[1]
    if (rest === undefined) continue
    const names = [], words = rest.trim().split(/\s+/)
    for (let i = 0; i < words.length; i++) {
      if (/^(-r|-c|--requirement|--constraint|--prefix|--registry|--cache)$/.test(words[i])) i++ // the next word belongs to it
      else if (/^\d?>/.test(words[i])) break
      else if (/^['"]?@?[a-z0-9]/i.test(words[i])) names.push(words[i].replace(/['"]/g, '').replace(/(.)@.*$/, '$1').replace(/[=<>~!;[].*$/, ''))
    }
    return spoken([...new Set(names)])
  }
  return null
}
// Its output comes when it ends, so what was started is remembered until then.
const installing = new Set()
function ran(id, command) {
  const what = installs(command)
  if (!what) return did('Ran', command)
  installing.add(id)
  return { text: `Installing ${what}:`, code: cut(command, 200), installing: what }
}
const ended = (id, output) => (installing.delete(id) ? { text: '', code: '', installed: true, out: String(output ?? '').replace(/\x1b\[[\d;?]*[a-zA-Z]/g, '').trim().slice(-3000) } : null)
const words = (content) => (Array.isArray(content) ? content.map((c) => c.text ?? '').join('\n') : content)

// Codex wraps each command in a shell: /bin/zsh -lc "npm test"
const plain = (command) => (/^\S*sh -l?c (['"])([\s\S]*)\1$/.exec(command)?.[2] ?? command).replaceAll(`'"'"'`, "'").replace(/"'([^']*)'"/g, '$1').replace(/\\(["\\$`])/g, '$1')

// Antigravity prints its words in pieces, so they're put together until it's done talking.
const talking = new Map()
function pieces({ conversation_id: id, step_index: at, state, step_type: type, text_delta: more = '', tool_info: tool }) {
  const key = `${id} ${at}`
  if (type === 'tool' && state === 'ACTIVE') {
    if (talking.has(key)) return null // it says the same again while a command runs
    talking.set(key, '')
    return tool?.name === 'run_command' ? ran(key, tool.parameters?.CommandLine) : ANTIGRAVITY[tool?.name]?.(tool.parameters ?? {})
  }
  if (type === 'agent_response') talking.set(key, (talking.get(key) ?? '') + more)
  if (state !== 'DONE') return null
  const text = talking.get(key) ?? ''
  talking.delete(key)
  if (type === 'tool') return ended(key, tool?.output)
  return type === 'agent_response' ? did(cut(text.trim(), 1500)) : null
}
const ANTIGRAVITY = {
  read_file: (i) => did('Read', i.Path),
  edit_file: (i) => did('Edited', i.Path),
  write_file: (i) => did('Wrote', i.Path),
  search_web: (i) => did('Searched for', i.query),
}

// One printed line -> [{ text, code }], and `installing` or `installed` around an install, with paths shown from the project's own folder.
export function activity(line, copy) {
  const e = parse(line)
  let found = []
  if (e?.type === 'assistant') {
    found = (e.message?.content ?? []).map((c) => (c.type === 'text' ? did(cut(c.text.trim(), 1500)) : c.type === 'tool_use' ? c.name === 'Bash' ? ran(c.id, c.input?.command) : CLAUDE[c.name]?.(c.input ?? {}) : null))
  } else if (e?.type === 'user' && Array.isArray(e.message?.content)) found = e.message.content.map((c) => (c?.type === 'tool_result' ? ended(c.tool_use_id, words(c.content)) : null))
  else if (e?.type === 'item.started' && e.item?.type === 'command_execution') found = [ran(e.item.id, plain(e.item.command))]
  else if (e?.type === 'item.completed' && e.item?.type === 'command_execution') found = [ended(e.item.id, e.item.aggregated_output)]
  else if (e?.type === 'item.completed' && e.item?.type === 'agent_message') found = [did(cut(e.item.text.trim(), 1500))]
  else if (e?.type === 'item.completed' && e.item?.type === 'file_change') found = (e.item.changes ?? []).map((c) => did({ add: 'Wrote', delete: 'Deleted' }[c.kind] ?? 'Edited', c.path))
  else if (e?.event === 'step_update' && e.step_update) found = [pieces(e.step_update)]
  const short = (s) => s.replaceAll(`${copy}/`, '').replaceAll(copy, '.')
  return found.filter((x) => x && (x.text || x.code || x.installed)).filter((x) => x.installing || !helper(x.code))
    .map((x) => ({ ...x, text: withoutSample(short(x.text)), code: short(x.code), ...(x.out && { out: short(x.out) }) })).filter((x) => x.text || x.code || x.installed)
}

// What it's doing at this moment, for its line on the page: { kind, what } when something begins, { over: true } when that ends, null if nothing changed.
const file = (p) => String(p ?? '').split('/').filter(Boolean).at(-1) ?? ''
const now = (kind, what = '') => ({ kind, what: cut(String(what ?? '').replace(/\s+/g, ' ').trim(), 80) })
const running = (command, note) => ({ ...now('run', note), code: now('', String(command ?? '').trim().split('\n')[0]).what }) // its own note, if it gave one, and the command
const DOING = {
  Read: (i) => now('read', file(i.file_path)), Write: (i) => now('write', file(i.file_path)), Edit: (i) => now('edit', file(i.file_path)), Glob: () => now('list'), Grep: (i) => now('search', i.pattern),
  Bash: (i) => running(i.command, i.description), WebSearch: (i) => now('web', i.query), WebFetch: () => now('web'),
  read_file: (i) => now('read', file(i.Path)), write_file: (i) => now('write', file(i.Path)), edit_file: (i) => now('edit', file(i.Path)), multi_replace_file_content: (i) => now('edit', file(i.Path)), sed_file: (i) => now('edit', file(i.Path)),
  list_dir: () => now('list'), find_by_name: () => now('list'), grep_search: (i) => now('search', i.Query), search_web: (i) => now('web', i.query), read_url_content: () => now('web'), run_command: (i) => running(i.CommandLine),
}
const LOOKS = { cat: 'read', sed: 'read', head: 'read', tail: 'read', nl: 'read', ls: 'list', find: 'list', tree: 'list', rg: 'search', grep: 'search' }
// Codex looks around with commands, and its own app calls those reading, listing and searching. Anything else in there makes it running.
function looks(command) {
  if (/(^|[^\d&>])>(?!&)/.test(command.replace(/(['"]).*?\1/g, 'x'))) return running(command) // it writes something
  const all = command.split(/&&|\|\||[;|\n]/).map((part) => (part.match(/'[^']*'|"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^(['"])(.*)\1$/, '$2'))).filter((w) => w.length && w[0] !== 'cd')
  if (!all.length || !all.every(([name, ...rest]) => LOOKS[name] && !(name === 'sed' && !rest.includes('-n')))) return running(command)
  const [name, ...rest] = all[0], plain = rest.filter((w) => !w.startsWith('-') && !/^\d?>/.test(w))
  const kind = name === 'rg' && rest.includes('--files') ? 'list' : LOOKS[name]
  return kind === 'read' ? now('read', file(plain.at(-1))) : kind === 'search' ? now('search', plain[0]) : now('list')
}
export function doing(line, copy) {
  const at = moment(line)
  const short = (s) => s.replaceAll(`${copy}/`, '').replaceAll(copy, '.')
  if (helper(at?.what) || helper(at?.code)) return { ...at, what: '', ...(at.code !== undefined && { code: '' }) }
  return at?.kind ? { ...at, what: short(at.what), ...(at.code !== undefined && { code: short(at.code) }) } : at
}
function moment(line) {
  const e = parse(line), item = e?.item, step = e?.step_update, tool = step?.step_type === 'tool' && step.tool_info
  if (e?.type === 'assistant') {
    const use = e.message?.content?.findLast?.((c) => c?.type === 'tool_use')
    return use ? DOING[use.name]?.(use.input ?? {}) ?? null : null
  }
  if (e?.type === 'user') return Array.isArray(e.message?.content) && e.message.content.some((c) => c?.type === 'tool_result') ? { over: true } : null
  if (tool) return step.state === 'DONE' ? { over: true } : DOING[tool.name]?.(tool.parameters ?? {}) ?? null
  const over = e?.type === 'item.completed'
  if (!item || !(over || e.type === 'item.started')) return null
  if (item.type === 'command_execution') return over ? { over } : looks(plain(item.command ?? ''))
  if (item.type === 'web_search') return { ...now('web', item.query), ...(over && { over }) }
  if (item.type === 'reasoning') { const said = /\*\*(.+?)\*\*/.exec(item.text ?? '')?.[1]; return said ? now('think', said) : null }
  const [first, ...more] = item.type === 'file_change' ? item.changes ?? [] : []
  return first ? { ...now({ add: 'write', delete: 'delete' }[first.kind] ?? 'edit', more.length ? 'files' : file(first.path)), ...(over && { over }) } : null
}

// The closing message and, if it went wrong, the agent's own reason.
export function ending(out) {
  let said = null, problem = null
  const parts = {} // what Antigravity said, step by step
  for (const e of out.split('\n').map(parse)) {
    if (typeof e?.result === 'string') { said = e.result; if (e.is_error) problem = e.result }
    else if (e?.type === 'item.completed' && e.item?.type === 'agent_message') said = e.item.text
    else if (e?.event === 'step_update' && e.step_update?.text_delta) parts[e.step_update.step_index] = (parts[e.step_update.step_index] ?? '') + e.step_update.text_delta
    else if (e?.event === 'result') { said = Object.values(parts).at(-1) ?? e.result?.response; if (e.result?.status !== 'SUCCESS') problem = e.result?.error }
    else if (e?.type === 'error') problem = e.message
    else if (e?.type === 'turn.failed') problem = e.error?.message
  }
  return { said, problem }
}
