import test, { mock } from 'node:test'
import assert from 'node:assert/strict'

test('a time limit doesn’t count the time the computer was asleep', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 })
  const { after, awake } = await import('../awake.mjs')
  const run = (seconds) => { for (let i = 0; i < seconds; i++) mock.timers.tick(1000) }
  let ended = 0
  after(60_000, () => ended++)
  const stop = after(30_000, () => assert.fail('it was called off'))
  run(20)
  stop()
  const before = awake()
  mock.timers.setTime(Date.now() + 3 * 3600_000) // closed for three hours
  assert.ok(awake() - before < 10_000)
  run(20)
  assert.equal(ended, 0)
  run(25)
  assert.equal(ended, 1)
  mock.timers.reset()
})
