// Time that only counts while the computer is awake, so closing a laptop doesn't use up an agent's time limit.
const TICK = 1000, GAP = 5 * TICK // a longer gap between two ticks means it was asleep
let total = 0, last = Date.now()
const since = () => Math.min(Math.max(Date.now() - last, 0), GAP)
setInterval(() => { total += since(); last = Date.now() }, TICK).unref()

export const awake = () => total + since()

// Calls `fn` after `ms` of awake time. Returns a function that calls it off.
export function after(ms, fn) {
  const until = awake() + ms
  let timer
  const look = () => { const left = until - awake(); if (left <= 0) fn(); else timer = setTimeout(look, left) }
  timer = setTimeout(look, ms)
  return () => clearTimeout(timer)
}
