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

// What each version fails that another one does. Changing nothing never breaks anything, and proves nothing about the others.
function behind(results, before) {
  const all = Object.fromEntries(Object.keys(results).filter((n) => !results[n].failed && results[n].diff).map((n) => [n, checked(results[n], before)]))
  return Object.fromEntries(Object.entries(all).map(([n, mine]) => [n, Object.keys(mine).filter((what) => mine[what].worked === 'no' && Object.values(all).some((x) => x[what]?.worked === 'yes'))]))
}
// Versions with exactly the same change are one version, so nobody has to compare or choose. The one that was seen to work best stands for them.
function merge(results, before) {
  const count = (n, worked) => Object.values(checked(results[n], before)).filter((t) => t.worked === worked).length
  const groups = Object.values(Object.groupBy(Object.keys(results).filter((n) => !results[n].failed && results[n].diff), (n) => results[n].diff)), same = {}
  for (const group of groups) {
    const [first, ...rest] = group.toSorted((a, b) => count(a, 'no') - count(b, 'no') || count(b, 'yes') - count(a, 'yes'))
    for (const n of rest) same[n] = first
  }
  return { same, different: Object.fromEntries(Object.entries(results).filter(([n]) => !same[n])) }
}

// Working comes first: a version that fails something another one does can't win, whatever the judges would like better.
// If that's true of all of them, they're all still in it.
export function contenders(all, before) {
  const results = merge(all, before).different
  const lost = behind(results, before), finished = Object.keys(results).filter((n) => !results[n].failed), left = finished.filter((n) => !lost[n]?.length)
  return left.length ? left : finished
}
// Only one left, so there is nothing to judge. `lost` is what works in it and not in the others.
export function settled(results, before) {
  const finished = Object.keys(results).filter((n) => !results[n].failed), left = contenders(results, before)
  if (finished.length < 2 || left.length !== 1) return null
  const [winner] = left, works = checked(results[winner], before), found = {}
  for (const [n, list] of Object.entries(behind(results, before))) {
    for (const what of list) if (works[what]?.worked === 'yes') (found[what] ??= { what, saw: checked(results[n], before)[what].saw, in: [] }).in.push(n)
  }
  return { winner, lost: Object.values(found).slice(0, 3) }
}

// When no version opens, suggesting one would only mislead, so there is nothing to judge either.
const opens = (r) => r.tried?.find((t) => t.what === 'It opens')?.worked
export const noneOpen = (results) => { const all = Object.values(results).filter((r) => !r.failed && r.diff); return all.length > 1 && all.every((r) => opens(r) === 'no') }

// Turns the results and the judges' answers into the one thing the user sees.
export function decide(results, verdicts = {}, before = {}) {
  const { same, different } = merge(results, before), left = Object.keys(different).filter((n) => !results[n].failed), matched = Object.keys(same).length > 0
  const o = { ...(matched && left.length === 1 ? { kind: 'same', winner: left[0] } : pick(different, verdicts, before)), ...(matched && { same }) }, broken = o.winner && !o.answers ? failures(results[o.winner], before) : []
  return { ...o, ...(broken.length && { broken }), ...(Object.values(results).some((r) => !r.failed && r.packages) && { packages: true }) }
}
// Nobody changed anything, so what they said is the result. `answers` means it was a question. If they were asked for
// a change instead, your project already does it, and `said` is whoever explained that best.
function whatTheySaid(finished, verdicts) {
  const heard = Object.keys(verdicts).filter((n) => !verdicts[n].error)
  if (!heard.length) return Object.keys(verdicts).length ? { kind: 'unjudged', answers: true } : { kind: 'nochange' }
  const { same = [], ...votes } = Object.groupBy(heard, (n) => verdicts[n].winner), most = Math.max(0, ...Object.values(votes).map((x) => x.length)), leaders = Object.keys(votes).filter((n) => votes[n].length === most)
  if (heard.filter((n) => verdicts[n].asked).length * 2 < heard.length) return { kind: 'nochange', said: leaders[0] ?? finished[0] }
  if (same.length > most) return { kind: 'equal', answers: true, winner: leaders[0] ?? finished[0] }
  const voice = (n) => { const v = verdicts[votes[n].find((judge) => judge !== n) ?? votes[n][0]]; return { reasons: v.reasons.slice(0, 3), concern: v.concern } }
  if (leaders.length > 1) return { kind: 'near', answers: true, for: Object.fromEntries(leaders.map((n) => [n, voice(n)])) }
  return { kind: 'best', answers: true, winner: leaders[0], judges: heard.length - same.length, ...voice(leaders[0]) }
}
function pick(results, verdicts, before) {
  const finished = Object.keys(results).filter((n) => !results[n].failed)
  if (finished.length === 0) return { kind: 'failed' }
  if (Object.keys(results).length === 1) return results[finished[0]].diff ? { kind: 'single', winner: finished[0] } : { kind: 'nochange' }
  if (finished.length === 1) return { kind: 'only', winner: finished[0] }
  if (finished.every((n) => !results[n].diff)) return whatTheySaid(finished, verdicts)
  if (finished.some((n) => results[n].packages)) return { kind: 'unjudged' } // comparing starts once they are installed
  if (noneOpen(results)) return { kind: 'unjudged', unopened: true }
  const sure = settled(results, before)
  if (sure) return { kind: 'best', winner: sure.winner, judges: 0, lost: sure.lost, reasons: [], concern: '', difference: '' }
  const unread = contenders(results, before).flatMap((n) => (results[n].made ?? []).filter((m) => m.unread).map((m) => m.path))
  if (unread.length) return { kind: 'unjudged', unread: [...new Set(unread)] } // nobody could look inside them, so naming a best one would be a guess
  const short = (v) => ({ reasons: v.reasons.slice(0, 3), concern: v.concern, difference: v.difference ?? '', ...(v.differences && { differences: v.differences }) })
  const answered = Object.keys(verdicts).filter((n) => !verdicts[n].error)
  if (answered.length === 0) return Object.values(verdicts).some((v) => v.skipped) ? { kind: 'unjudged', skipped: true } : { kind: 'unjudged' }
  // The one with less that doesn't work, then the smaller change. Changing nothing is never suggested.
  const simplest = (among) => among.filter((n) => results[n].diff).toSorted((a, b) => failures(results[a], before).length - failures(results[b], before).length || results[a].diff.length - results[b].diff.length)[0]
  // Being close or equal doesn't mean they are good. `working` is only what was seen to work, with nothing failing.
  const failing = finished.filter((n) => failures(results[n], before).length)
  const working = finished.filter((n) => results[n].diff && !failing.includes(n) && Object.values(checked(results[n], before)).some((t) => t.worked === 'yes'))
  const { same = [], ...votes } = Object.groupBy(answered, (n) => verdicts[n].winner), most = Math.max(0, ...Object.values(votes).map((x) => x.length)), leaders = Object.keys(votes).filter((n) => votes[n].length === most)
  if (same.length > most) {
    const among = contenders(results, before)
    return { kind: 'equal', winner: simplest(among) ?? simplest(finished), among, working, failing, concern: verdicts[same[0]].concern }
  }
  // The reasons come from a rival's judge if one agrees, rather than from the winner's own.
  const voice = (n) => short(verdicts[votes[n].find((judge) => judge !== n) ?? votes[n][0]])
  if (leaders.length > 1) {
    // Each has something going for it.
    return { kind: 'near', winner: simplest(leaders) ?? simplest(finished), working, failing, for: Object.fromEntries(leaders.map((n) => [n, voice(n)])) }
  }
  return { kind: 'best', winner: leaders[0], judges: answered.length - same.length, ...voice(leaders[0]) }
}

// Everything the judges said about one version, for someone who wants more than the advice. `judged` are the versions they compared.
export function points(verdicts, name, judged) {
  const good = new Set(), watch = new Set()
  for (const v of Object.values(verdicts ?? {})) {
    if (v.error) continue
    if (v.winner === name) { v.reasons.forEach((r) => good.add(r)); if (v.concern) watch.add(v.concern) }
    else if (v.winner !== 'same') { const text = v.differences ? v.differences[name] : judged.includes(name) && v.difference; if (text) good.add(text) }
  }
  return { good: [...good], watch: [...watch] }
}
