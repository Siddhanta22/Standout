import test from 'node:test'
import assert from 'node:assert/strict'
import { ranOut, timeIn } from '../usage.mjs'

const now = new Date(2026, 11, 30, 14, 0).getTime(), at = (...when) => new Date(...when).getTime()

test('finds the time in what each agent says, and never makes one up', () => {
  for (const [text, time] of [
    ['You’ve hit your limit · resets 3:30pm (America/New_York)', at(2026, 11, 30, 15, 30)],
    ['resets Dec 30 at 3:30pm (America/New_York)', at(2026, 11, 30, 15, 30)],
    ['resets Jan 1, 2027 at 11am', at(2027, 0, 1, 11)],
    ['resets Jan 2 at 9am', at(2027, 0, 2, 9)], // next year, though it doesn't say
    ['You’ve hit your usage limit. Try again at 4:30 PM.', at(2026, 11, 30, 16, 30)],
    ['try again at 9:00 AM', at(2026, 11, 31, 9)], // that's tomorrow by now
    ['Try again in 3 days 2 hours 5 minutes.', at(2027, 0, 2, 16, 5)],
    ['Quota reached. Resets in 4h32m', at(2026, 11, 30, 18, 32)],
    ['resets 12am', at(2026, 11, 31, 0)],
    ['usage limit reached', null],
    ['Edited page at 3:30pm', null],
  ]) assert.equal(timeIn(text, now), time, text)
})

test('only counts as out when it says so, or when its own numbers do', async () => {
  const left = async () => ({ left: 40, out: false, back: null }), none = async () => null, out = async () => ({ left: 0, out: true, back: 5 })
  assert.deepEqual(await ranOut('usage limit reached', none), { back: null })
  assert.deepEqual(await ranOut('usage limit reached', out), { back: 5 })
  assert.equal(await ranOut('429 quota exceeded, slow down', left), null)
  assert.deepEqual(await ranOut('quota exceeded', out), { back: 5 })
  assert.equal(await ranOut('it stopped unexpectedly', out), null)
})
