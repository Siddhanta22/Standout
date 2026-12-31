// How Antigravity's own program is run. It has no lock of its own that holds, so it gets two, both on a Mac only:
//   1. The program itself may only read and write its copy and its own sign-in folder, and can start nothing but a shell.
//   2. Every command it runs goes through a second, stricter lock (`sandboxed`), which can't read the sign-in or go online.
// The first alone wouldn't do, because it must read the sign-in. Its commands never should.
import http from 'node:http'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { SYSTEM, sandboxed, workFolder } from './system.mjs'

const SHELL = '/bin/zsh' // the one it uses for every command, whatever yours is
const HOME = fs.realpathSync(os.homedir())
const STATE = path.join(HOME, '.gemini/antigravity-cli'), PROJECTS = path.join(HOME, '.gemini/config/projects') // its sign-in, its settings and what it notes down
const q = JSON.stringify, sh = (s) => `'${s.replaceAll("'", "'\\''")}'`
const places = (...all) => all.map((p) => `(subpath ${q(p)})`).join(' ')

// Without internet it can still reach Google, because that's where it thinks. Nothing else, and its commands not even that.
let google = null
const onlyGoogle = () => (google ??= new Promise((resolve, reject) => {
  const server = http.createServer((_, answer) => answer.writeHead(403).end())
  server.on('connect', (ask, to, head) => {
    const [host, port] = ask.url.split(':')
    to.on('error', () => {})
    if (port !== '443' || !/(^|\.)(googleapis|google)\.com$/.test(host)) return to.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    const from = net.connect(443, host, () => { to.write('HTTP/1.1 200 OK\r\n\r\n'); from.write(head); from.pipe(to).pipe(from) })
    from.on('error', () => to.destroy())
    to.on('close', () => from.destroy())
  })
  server.on('error', reject).listen(0, '127.0.0.1', () => { server.unref(); resolve(server.address().port) })
}))

const NO_WEB = ['read_url(*)', 'execute_url(*)', 'download_url(*)']
const NO_CHANGES = ['command(*)', 'unsandboxed(*)', 'write_file(*)']
// What each job may use. Tools that aren't listed aren't offered to it at all.
const JOBS = {
  build: { tools: ['read_file', 'edit_file', 'write_file', 'run_command', 'manage_task'], deny: [...NO_WEB, 'mcp(*)'] },
  quick: { tools: [], deny: [...NO_WEB, ...NO_CHANGES, 'mcp(*)', 'read_file(*)'] },
  test: { tools: ['read_file'], deny: [...NO_WEB, ...NO_CHANGES], allow: ['mcp(page/*)'] },
  judge: { tools: ['read_file'], deny: [...NO_WEB, ...NO_CHANGES, 'mcp(*)'] },
}

// Everything `run` needs. `copy` is where it works, `downloads` its folder for temporary files, `gate` the way out for its commands, and `server` the page tools of a tester.
export async function antigravity(job, bin, { copy, downloads, online = false, gate = false, model, schema, server }) {
  if (SYSTEM !== 'mac') throw new Error('Antigravity works in Standout on a Mac only for now')
  const { deny, allow = [] } = JOBS[job], tools = [...JOBS[job].tools, ...(online && job === 'build' ? ['search_web'] : []), ...(schema ? ['finish'] : [])], program = fs.realpathSync(bin), temp = fs.realpathSync(os.tmpdir())
  // Its rules live outside every folder it or its commands may write to, so nothing can loosen them on the way.
  const own = fs.realpathSync(workFolder(temp)), wrap = path.join(own, 'wrap')
  const [command, args] = sandboxed(copy, [], [SHELL], { internet: gate, also: downloads ? [downloads] : [], noLocal: true })
  fs.writeFileSync(wrap, `#!/bin/bash -p\nunset HTTPS_PROXY HTTP_PROXY ZDOTDIR\n${gate ? Object.entries(gate.env()).map(([k, v]) => `export ${k}=${sh(v)}\n`).join('') : ''}exec ${[command, ...args].map(sh).join(' ')} "$@"\n`, { mode: 0o700 })
  // The first thing its shell does is hand over to the stricter lock. A shell that skips this step can't read or reach anything.
  fs.writeFileSync(path.join(own, '.zshenv'), `if [[ -n $ZSH_EXECUTION_STRING ]]; then exec ${sh(wrap)} -c "$ZSH_EXECUTION_STRING" "$0" "$@"; elif [[ -o interactive ]]; then exec ${sh(wrap)} -i; else exec ${sh(wrap)} -s; fi\n`)
  const agents = path.join(own, '.agents/agents')
  fs.mkdirSync(agents, { recursive: true })
  fs.writeFileSync(path.join(agents, 'standout.md'), `---\nname: standout\ndescription: Does what was asked.\ntools: ${q(tools)}\nsubagent: false\ncommandExecutionPolicy: eager\n---\nWork only in the current folder.\n`)
  if (server) fs.writeFileSync(path.join(own, '.agents/mcp_config.json'), q({ mcpServers: { page: { command: process.execPath, args: server } } }))

  const starts = server ? [`(allow process-exec* (with no-sandbox) (literal ${q(fs.realpathSync(process.execPath))}))`] : [] // the page tools open the hidden browser
  const port = online ? null : await onlyGoogle()
  const lock = `(version 1)(allow default)
    (deny process-exec*)
    (allow process-exec* (literal ${q(program)}) (literal ${q(SHELL)}))
    (allow process-exec* (with no-sandbox) (literal ${q(wrap)}))
    (allow process-exec-interpreter (with no-sandbox) (literal "/bin/bash"))
    ${starts.join('\n')}
    (deny file-write*)
    (allow file-write* ${places(copy, ...(downloads ? [downloads] : []), STATE, PROJECTS, temp)} (subpath "/dev"))
    (deny file-write* (literal ${q(path.join(STATE, 'settings.json'))}))
    (deny file-read* (subpath "/Users") (subpath "/Volumes"))
    (allow file-read-metadata (subpath "/Users"))
    (allow file-read* ${places(copy, ...(downloads ? [downloads] : []), STATE, PROJECTS, own)} (literal ${q(program)}))
    ${/* What a project tells Antigravity to start or load would make the agents unequal, and could be used against you. */ ''}
    (deny file-read* (require-all (subpath ${q(copy)}) (regex #"/(\\.agents?|_agents?|\\.gemini)(/|$)")))
    (deny network-outbound (remote ip "${online ? 'localhost:*' : '*:*'}"))
    ${online ? '' : `(allow network-outbound (remote ip "localhost:${port}"))`}
    (deny file-read* (require-all (process-path ${q(SHELL)}) (subpath ${q(HOME)})))
    (deny file-write* (require-all (process-path ${q(SHELL)}) (require-not (subpath "/dev"))))
    (deny network* (process-path ${q(SHELL)}))`
  // These follow a link to where it really leads, so one inside a project doesn't get around them. A tester reads how its page tools work from there.
  const hidden = server ? path.join(STATE, 'antigravity-oauth-token') : path.join(HOME, '.gemini')
  const settings = { toolPermission: 'always-proceed', allowNonWorkspaceAccess: false, enableTerminalSandbox: false, permissions: { deny: [...deny, `read_file(${hidden})`, `write_file(${path.join(HOME, '.gemini')})`], allow } }
  const locked = (...more) => ['-p', lock, program, ...more]
  return {
    cmd: '/usr/bin/sandbox-exec',
    args: locked('--no-server', '--add-dir', own, '--disable-slash-commands', '--mode', 'accept-edits', '--settings', q(settings), '--agent', 'standout', ...model,
      '--input-format', 'stream-json', '--output-format', 'stream-json', ...(schema ? ['--json-schema', q(schema)] : [])),
    input: (prompt) => `${q({ event: 'user', message: { content: prompt } })}\n`,
    env: { ZDOTDIR: own, ...(port && { HTTPS_PROXY: `http://127.0.0.1:${port}`, HTTP_PROXY: `http://127.0.0.1:${port}` }) },
    forget: (id) => ['/usr/bin/sandbox-exec', locked('conversations', 'clean', '--yes', id)], // so a build doesn't stay behind in your own Antigravity
    done: () => fs.rmSync(own, { recursive: true, force: true }),
  }
}

const events = (out) => out.split('\n').map((line) => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean)
export const conversation = (out) => /"conversation_id":"([\w-]+)"/.exec(out)?.[1]
export const answer = (out) => events(out).find((e) => e.event === 'result')?.result?.structured_output ?? null
// Now and then it starts before its own sign-in or list of models is ready, and gives up without doing anything.
export const tooEarly = (out) => !out.includes('"step_update"') && /not recognized as a known model|not logged in/i.test(out)
