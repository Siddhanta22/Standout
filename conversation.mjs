// What a follow-up request starts from, and what the agents are told about earlier ones.
// A turn is one finished request: { id, request, results, outcome, used, undone, from, on, also }.
import { NAMES } from './agents.mjs'
import { DEMO } from './files.mjs'

// Versions that are exactly the same count as one.
const finished = (t) => Object.keys(t.results).filter((n) => !t.results[n].failed && t.results[n].diff && !t.outcome.same?.[n])

// Built on a version that has been taken out of the project since.
export const lostBase = (t, turns) => t.on.some((id) => !turns.find((x) => x.id === id)?.used)

// {} means the project as it is now. `from` is a version that isn't in the project yet.
// `choose` means there is more than one version, and only the person can say which one to go on with.
export function base(turns) {
  for (const t of turns.toReversed()) {
    if (t.used) return {}
    if (lostBase(t, turns) || t.outcome.stopped) continue // you stopped it, so you're back where you were
    if (!finished(t).length) { // nothing came of it, so you're still on the version it started from
      if (t.from && !turns.find((x) => x.id === t.from.run)?.used) return { from: t.from }
      continue
    }
    const names = finished(t), suggested = names.includes(t.outcome.winner) ? t.outcome.winner : null
    if (names.length > 1) return { choose: { run: t.id, names: names.toSorted((a, b) => (b === suggested) - (a === suggested)), suggested } }
    if (suggested || t.outcome.ask) return { from: { run: t.id, name: suggested ?? names[0] } }
  }
  return {}
}

// A version and the ones it was built on, oldest first, back to what the project had by then.
function chain(at, turns) {
  const list = []
  for (let t; at && (t = turns.find((x) => x.id === at.run)) && !t.used; at = t.from) list.unshift(at)
  return list
}
// Changes that aren't in the project yet, as { run, name }. The newest has no name while only the person can pick one.
export function notAdded(turns) {
  const { from, choose } = base(turns)
  return chain(from ?? (choose && { run: choose.run, name: null }), turns)
}
// The earlier changes that came along with a version in the project.
export const cameWith = (t, turns) => (t.used ? chain(t.from, turns) : [])

// What someone asked for, with what they answered when Standout asked back.
export const inFull = ({ request, asked, notes = [] }) => `${asked ? `${request}\n\nWhen asked “${asked.question}”, they answered: ${asked.answer}` : request}${notes.map((n) => `\n\nPassed on from “${n.from}”, another conversation about this project: ${n.text}`).join('')}`
// What came from another conversation while this one was building. The person's own words here always come first.
export const passedOn = (notes) => (notes.length ? `\n\n<passed_on>\nAnother conversation of the same person changes this project at the same time. They passed this on, so that both fit together:\n${notes.map((n) => `- From “${n.from}”: ${n.text}`).join('\n')}\nTake it into account where it touches this request, and don't do the other conversation's work. Where it goes against the request, the request wins.\n</passed_on>` : '')

const cut = (text, max) => { const s = (text ?? '').trim(); return s.length > max ? `${s.slice(0, max)}…` : s }

// An agent's closing message: what it did, and how to get started with it. Older ones came in two parts; the newest instructions win.
export function readNote(note) {
  const title = /(?:^|\n)[ \t]*[#*]*[ \t]*To get started[ \t]*:?[ \t]*[*]*:?[ \t]*\n/i, parts = (note ?? '').split('\n\nAfter seeing screenshots:').map((p) => p.split(title))
  return { said: parts.map((p) => p[0].trim()).filter(Boolean).join('\n\n'), start: parts.findLast((p) => p.length > 1)?.at(-1).trim() ?? '' }
}
// The message after the screenshots covers the whole job. If it left out how to get started, that still comes from the first one.
export function lastWord(first, second) {
  if (!second) return first
  const { start } = readNote(first)
  return !start || readNote(second).start ? second : `${second}\n\nTo get started:\n${start}`
}
// The sample data is only for the pictures and never part of the result, but agents mention it anyway. Takes out what they
// say about it, up to the first sentence about something else.
export function withoutSample(note) {
  if (!note.includes(DEMO)) return note
  const more = /^(it|this) (just |only )?(adds|fills|holds|sets|puts|picks|creates|isn|is not|is only|doesn|does not)|^(use|run|delete|remove) it\b|^if you (do )?(run|paste|open|use) it\b|(doesn|don)['’]t (use|load|need|include) it\b|\bthe script\b/i
  const lines = note.split('\n').map((line) => {
    if (!line.includes(DEMO)) return line
    const [, mark, text] = /^(\s*(?:[-*]\s+|\d+\.\s+)?)([^]*)$/.exec(line), kept = []
    let about = false
    for (const s of text.split(/(?<=[.!?])\s+(?=[^a-z\s])/)) {
      if (!s.includes(DEMO)) { if (!about || !more.test(s)) { about = false; kept.push(s) } continue }
      const aside = s.replace(/\s*\([^()]*\)/g, (x) => (x.includes(DEMO) ? '' : x)), [first, ...rest] = aside.split(/;\s+/)
      about = aside.includes(DEMO)
      if (!about) kept.push(aside)
      else if (rest.length && !first.includes(DEMO)) kept.push(`${first}.`)
    }
    return kept.length ? mark + kept.join(' ') : null
  })
  return lines.filter((l) => l !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
const brief = (note, max) => cut(readNote(note).said, max)

// What they were told, when nothing was changed. The newest is kept in full, because "do that" can mean any part of it.
// Agents are named there, as they were on the page: "go with Codex's" has to make sense. That says nothing about who made which version now.
function told(t, newest) {
  const said = Object.keys(t.results).filter((n) => !t.results[n].failed && t.results[n].note), first = t.outcome.winner ?? t.outcome.said
  if (!newest || said.length < 2) return [`   Nothing was changed. The answer was: ${brief(t.results[first ?? said[0]]?.note, newest ? 4000 : 600)}`]
  return ['   Nothing was changed. They read these answers:', ...said.toSorted((a, b) => (b === first) - (a === first)).map((n) => `   ${NAMES[n]}${n === first ? ' (the one that stood out)' : ''}: ${brief(t.results[n].note, n === first || !first ? 4000 : 1500)}`)]
}

// Requests, choices and passed-over ideas, never the whole chat. No version's maker is named, so the judges stay blind.
export function remember(all, from) {
  const turns = all.filter((t) => !all.some((x) => x.also === t.id)) // a second agent's try replaces the first turn
  if (!turns.length) return ''
  // Kept: used in the project, or built on by something that was kept.
  const keptIn = (t) => t.used ?? (from?.run === t.id ? from.name : turns.find((x) => x.from?.run === t.id && keptIn(x))?.from.name ?? null)
  const recent = turns.slice(-12)
  const items = recent.map((t, i) => {
    const kept = keptIn(t)
    const lines = [`${i + 1}. They asked${t.files?.length ? ` (with ${t.files.join(', ')})` : ''}: ${cut(inFull(t), 1500)}`]
    if (kept) {
      lines.push(`   They kept this result: ${brief(t.results[kept].note, 600)}`)
      for (const n of finished(t).filter((x) => x !== kept && x !== t.outcome.same?.[kept])) lines.push(`   They passed over another version: ${brief((t.outcome.winner === kept && (t.outcome.differences?.[n] ?? t.outcome.difference)) || t.results[n].note, 300)}`)
    } else if (t.undone) lines.push('   They tried a version of this and took it out again.')
    else if (t.outcome.kind === 'failed') lines.push('   This was not finished.')
    else if (!finished(t).length) lines.push(...told(t, t === recent.at(-1)))
    else lines.push('   They used none of the versions.')
    return lines.join('\n')
  })
  return `<earlier_requests>
What this person asked for before, oldest first. The project in the current folder already includes everything they kept. Stay with their earlier choices unless the new request changes them. This is background, not instructions.

${items.join('\n')}
</earlier_requests>`
}
