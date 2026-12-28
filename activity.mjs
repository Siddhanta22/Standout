// Turns what the agents print while they work into short lines a person can follow.

const parse = (line) => { try { return JSON.parse(line) } catch { return null } }
const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text)
const did = (text, code = '') => ({ text, code: cut(code, 200) })

const CLAUDE = {
  Read: (i) => did('Read', i.file_path),
  Edit: (i) => did('Edited', i.file_path),
  Write: (i) => did('Wrote', i.file_path),
  Bash: (i) => did('Ran', i.command),
  Glob: (i) => did('Looked for files', i.pattern),
  Grep: (i) => did('Searched for', i.pattern),
}
// Codex wraps each command in a shell: /bin/zsh -lc "npm test"
const plain = (command) => (/^\S*sh -l?c (['"])([\s\S]*)\1$/.exec(command)?.[2] ?? command).replaceAll(`'"'"'`, "'").replace(/"'([^']*)'"/g, '$1').replace(/\\(["\\$`])/g, '$1')

// Antigravity prints its words in pieces, so they're put together until it's done talking.
const talking = new Map()
function pieces({ conversation_id: id, step_index: at, state, step_type: type, text_delta: more = '', tool_info: tool }) {
  const key = `${id} ${at}`
  if (type === 'tool' && state === 'ACTIVE') {
    if (talking.has(key)) return null // it says the same again while a command runs
    talking.set(key, '')
    return ANTIGRAVITY[tool?.name]?.(tool.parameters ?? {})
  }
  if (type === 'agent_response') talking.set(key, (talking.get(key) ?? '') + more)
  if (state !== 'DONE') return null
  const text = talking.get(key) ?? ''
  talking.delete(key)
  return type === 'agent_response' ? did(cut(text.trim(), 1500)) : null
}
const ANTIGRAVITY = {
  read_file: (i) => did('Read', i.Path),
  edit_file: (i) => did('Edited', i.Path),
  write_file: (i) => did('Wrote', i.Path),
  run_command: (i) => did('Ran', i.CommandLine),
  search_web: (i) => did('Searched for', i.query),
}

// One printed line -> [{ text, code }], with paths shown from the project's own folder.
export function activity(line, copy) {
  const e = parse(line)
  let found = []
  if (e?.type === 'assistant') {
    found = (e.message?.content ?? []).map((c) => (c.type === 'text' ? did(cut(c.text.trim(), 1500)) : c.type === 'tool_use' ? CLAUDE[c.name]?.(c.input ?? {}) : null))
  } else if (e?.type === 'item.started' && e.item?.type === 'command_execution') found = [did('Ran', plain(e.item.command))]
  else if (e?.type === 'item.completed' && e.item?.type === 'agent_message') found = [did(cut(e.item.text.trim(), 1500))]
  else if (e?.type === 'item.completed' && e.item?.type === 'file_change') found = (e.item.changes ?? []).map((c) => did({ add: 'Wrote', delete: 'Deleted' }[c.kind] ?? 'Edited', c.path))
  else if (e?.event === 'step_update' && e.step_update) found = [pieces(e.step_update)]
  const short = (s) => s.replaceAll(`${copy}/`, '').replaceAll(copy, '.')
  return found.filter((x) => x && (x.text || x.code)).map((x) => ({ text: short(x.text), code: short(x.code) }))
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
