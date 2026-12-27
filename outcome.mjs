// Turns the two results and the two judges' answers into the one thing the user sees.
export function decide(results, verdicts = {}) {
  const finished = Object.keys(results).filter((n) => !results[n].failed)
  if (finished.length === 0) return { kind: 'failed' }
  if (Object.keys(results).length === 1) return results[finished[0]].diff ? { kind: 'single', winner: finished[0] } : { kind: 'nochange' }
  if (finished.length === 1) return { kind: 'only', winner: finished[0] }
  if (finished.every((n) => !results[n].diff)) return { kind: 'nochange' }
  const short = (v) => ({ reasons: v.reasons.slice(0, 3), concern: v.concern, difference: v.difference ?? '' })
  const answered = Object.keys(verdicts).filter((n) => !verdicts[n].error)
  if (answered.length === 0) return Object.values(verdicts).some((v) => v.skipped) ? { kind: 'unjudged', skipped: true } : { kind: 'unjudged' }
  const { claude, codex } = verdicts
  if (answered.length === 2 && claude.winner !== codex.winner) {
    return { kind: 'close', for: { [claude.winner]: short(claude), [codex.winner]: short(codex) } }
  }
  const winner = verdicts[answered[0]].winner
  // When both agree, the reasons come from the rival's judge.
  const voice = answered.length === 1 ? answered[0] : winner === 'claude' ? 'codex' : 'claude'
  return { kind: 'best', winner, judges: answered.length, ...short(verdicts[voice]) }
}
