// How much of your plan each agent has left, and when it's back once that runs out. Every agent's own program says so when
// asked, without using any of it. A time an agent didn't give is never made up: then there just isn't one.
import { spawn } from 'node:child_process'
import os from 'node:os'
import { AGENTS } from './agents.mjs'
import { cleanEnv } from './system.mjs'

const PATIENCE = 15_000
// Sends `input`, and gives what was printed: all of it, or up to when `enough` finds what it wants.
function ask(bin, args, input, enough) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd: os.tmpdir(), env: cleanEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
    let out = ''
    const done = () => { clearTimeout(late); resolve(out); child.kill('SIGKILL') }, late = setTimeout(done, PATIENCE)
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; if (enough?.(out, child.stdin)) done() })
    child.on('error', done).on('close', done)
    child.stdin.on('error', () => {})
    if (enough) child.stdin.write(input); else child.stdin.end(input)
  })
}

const minute = (ms) => (Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 60_000) * 60_000 : null)
// `windows` are limits that count at the same time, each { used, back }: usually one for a few hours and one for the week.
function together(windows, spare = false) {
  const all = windows.filter((w) => Number.isFinite(w?.used))
  if (!all.length) return null
  const full = all.filter((w) => w.used >= 100), out = full.length > 0 && !spare // `spare` means it can go on past its limit
  return { left: Math.max(0, Math.floor(100 - Math.max(...all.map((w) => w.used)))), out, back: out && full.every((w) => w.back) ? Math.max(...full.map((w) => w.back)) : null }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
// The time in words such as "resets Dec 30 at 3:30pm", "try again at 4:30 PM" or "resets in 2 hours 5 minutes", in this computer's own time.
export function timeIn(text, now = Date.now()) {
  const wait = /\b(?:in|after)\s+((?:\d+\s*(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|[dhms])(?![a-z])[\s,]*(?:and\s+)?)+)/i.exec(text)?.[1]
  if (wait) {
    const ms = [...wait.matchAll(/(\d+)\s*([dhms])/gi)].reduce((sum, [, n, unit]) => sum + n * { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }[unit.toLowerCase()], 0)
    return ms < 60_000 ? now + ms : minute(now + ms)
  }
  const m = /\b(?:resets?|again|back|until)\b[^\n]{0,12}?(?:\b([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?,?\s+(?:at )?)?\b(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\b/i.exec(text)
  if (!m) return null
  const [, month, day, year, hour, minutes = 0, half] = m, today = new Date(now), at = MONTHS.indexOf(month?.toLowerCase())
  if (month && at < 0) return null
  const when = new Date(year ?? today.getFullYear(), month ? at : today.getMonth(), day ?? today.getDate(), (hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0), minutes)
  if (!month && when <= now) when.setDate(when.getDate() + 1)
  if (month && !year && when < now - 180 * 86_400_000) when.setFullYear(when.getFullYear() + 1)
  return when.getTime()
}

const READS = {
  // Claude prints a page of text. Its other weekly limits, for single models, aren't about the one that's building.
  claude: async (bin) => {
    const text = JSON.parse(await ask(bin, ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json'], '/usage')).result
    const windows = [...text.matchAll(/^Current (?:session|week \(all models\)): (\d+)% used(.*)$/gm)].map(([, used, rest]) => ({ used: +used, back: timeIn(rest) }))
    return together(windows, /extra usage|usage credits/i.test(text))
  },
  codex: async (bin) => {
    const send = (stdin, message) => stdin.write(`${JSON.stringify(message)}\n`), answers = (out) => out.split('\n').slice(0, -1).map((l) => { try { return JSON.parse(l) } catch { return null } })
    let asked = false
    const out = await ask(bin, ['app-server'], `${JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'standout', version: '1' } } })}\n`, (out, stdin) => {
      if (!asked && answers(out).some((a) => a?.id === 1)) { asked = true; send(stdin, { method: 'initialized' }); send(stdin, { id: 2, method: 'account/rateLimits/read' }) }
      return answers(out).some((a) => a?.id === 2)
    })
    const { rateLimits: r } = answers(out).find((a) => a?.id === 2).result
    return together([r.primary, r.secondary].filter(Boolean).map((w) => ({ used: w.usedPercent, back: minute(w.resetsAt * 1000) })), !!(r.credits?.hasCredits || r.credits?.unlimited))
  },
  // Antigravity has a limit for each family of models.
  antigravity: async (bin, model) => {
    const { groups } = JSON.parse(await ask(bin, ['usage', '--json'], '')).command.data
    return together((groups.find((g) => g.description?.includes(model)) ?? groups[0]).buckets.map((b) => ({ used: 100 - b.remaining_fraction * 100, back: minute(Date.parse(b.reset_time)) })))
  },
}
// { left: 62, out: false, back: null }, or null if it doesn't say.
export async function readUsage(name, bin, level = 'best') {
  try { return await READS[AGENTS[name].runsAs ?? name](bin, AGENTS[name].models[level].name) } catch { return null }
}

const RAN_OUT = /(usage|session|weekly|monthly|5-hour) limit|hit your limit|credit balance|out of (credits|extra usage)/i
const MAYBE = /quota|resource.exhausted|rate limit|\b429\b/i // also what an agent says when it's only asked to slow down
// Whether a build ended because the agent ran out: { back }, with null if it gave no time. `ask` reads its usage.
export async function ranOut(why, ask) {
  if (!RAN_OUT.test(why) && !MAYBE.test(why)) return null
  const said = timeIn(why), now = await ask()
  if (!RAN_OUT.test(why) && !now?.out) return null
  return { back: (now?.out && now.back) || said }
}
