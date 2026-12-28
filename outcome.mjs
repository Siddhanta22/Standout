// Everything that was checked in a version, as { what: 'yes' | 'no' | 'unsure' }. A build or tests that weren't
// passing before the change prove nothing about it, so they are left out.
function checked(r, before) {
  const all = Object.fromEntries((r.tried ?? []).map((t) => [t.what, t]))
  for (const [name, what] of [['build', 'The project still builds'], ['test', 'The project’s tests still pass']]) {
    if (before?.[name] === 'passed' && r.checks?.[name]) all[what] = { worked: { passed: 'yes', failed: 'no' }[r.checks[name]] ?? 'unsure', saw: '' }
  }
  return all
}
const failures = (r, before) => Object.entries(checked(r, before)).filter(([, t]) => t.worked === 'no').map(([what]) => what)

// Working comes first: if only one version fails something the other one does, the other one wins, whatever the judges would like better.
export function settled(results, before) {
  const names = Object.keys(results)
  if (names.length !== 2 || names.some((n) => results[n].failed || !results[n].diff)) return null // changing nothing never breaks anything
  const lost = Object.fromEntries(names.map((n, i) => {
    const mine = checked(results[n], before), theirs = checked(results[names[1 - i]], before)
    return [n, Object.keys(mine).filter((what) => mine[what].worked === 'no' && theirs[what]?.worked === 'yes').map((what) => ({ what, saw: mine[what].saw }))]
  }))
  const loser = names.filter((n) => lost[n].length)
  if (loser.length !== 1) return null // neither, or each fails something: that needs judging
  return { winner: names.find((n) => n !== loser[0]), lost: lost[loser[0]].slice(0, 3) }
}

// When no version opens, suggesting one would only mislead, so there is nothing to judge either.
const opens = (r) => r.tried?.find((t) => t.what === 'It opens')?.worked
export const noneOpen = (results) => { const all = Object.values(results).filter((r) => !r.failed && r.diff); return all.length > 1 && all.every((r) => opens(r) === 'no') }

// Turns the two results and the two judges' answers into the one thing the user sees.
export function decide(results, verdicts = {}, before = {}) {
  const o = pick(results, verdicts, before), broken = o.winner ? failures(results[o.winner], before) : []
  return broken.length ? { ...o, broken } : o
}
function pick(results, verdicts, before) {
  const finished = Object.keys(results).filter((n) => !results[n].failed)
  if (finished.length === 0) return { kind: 'failed' }
  if (Object.keys(results).length === 1) return results[finished[0]].diff ? { kind: 'single', winner: finished[0] } : { kind: 'nochange' }
  if (finished.length === 1) return { kind: 'only', winner: finished[0] }
  if (finished.every((n) => !results[n].diff)) return { kind: 'nochange' }
  if (noneOpen(results)) return { kind: 'unjudged', unopened: true }
  const sure = settled(results, before)
  if (sure) return { kind: 'best', winner: sure.winner, judges: 0, lost: sure.lost, reasons: [], concern: '', difference: '' }
  const short = (v) => ({ reasons: v.reasons.slice(0, 3), concern: v.concern, difference: v.difference ?? '' })
  const answered = Object.keys(verdicts).filter((n) => !verdicts[n].error)
  if (answered.length === 0) return Object.values(verdicts).some((v) => v.skipped) ? { kind: 'unjudged', skipped: true } : { kind: 'unjudged' }
  const { claude, codex } = verdicts
  if (answered.length === 2 && claude.winner !== codex.winner) {
    // Both have something going for them, so suggest the one with less that doesn't work, then the smaller change.
    const [winner] = finished.filter((n) => results[n].diff).toSorted((a, b) => failures(results[a], before).length - failures(results[b], before).length || results[a].diff.length - results[b].diff.length)
    // Close doesn't mean both are good. `working` is only what was seen to work, with nothing failing.
    const failing = finished.filter((n) => failures(results[n], before).length)
    const working = finished.filter((n) => results[n].diff && !failing.includes(n) && Object.values(checked(results[n], before)).some((t) => t.worked === 'yes'))
    return { kind: 'near', winner, working, failing, for: { [claude.winner]: short(claude), [codex.winner]: short(codex) } }
  }
  const winner = verdicts[answered[0]].winner
  // When both agree, the reasons come from the rival's judge.
  const voice = answered.length === 1 ? answered[0] : winner === 'claude' ? 'codex' : 'claude'
  return { kind: 'best', winner, judges: answered.length, ...short(verdicts[voice]) }
}
