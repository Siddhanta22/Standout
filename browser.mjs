// A hidden browser for checking a version. It has a blank profile, so none of your tabs, passwords or logins are in it.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findBrowser } from './system.mjs'

export const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// Gives back a way to talk to one page, or null if this computer has no browser to use. `limit` is how long it may stay open, and
// `step` how long it may take to answer once, if that's shorter: now and then one gets stuck. `program` is the browser.
export async function openBrowser({ internet = false, limit = 60_000, step = 0, program = findBrowser() } = {}) {
  const browser = program
  if (!browser) return null
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `standout-chrome-${process.pid}-`))
  // It listens on a private pipe, not a port. When that pipe closes, for whatever reason, the browser closes itself.
  // Chrome on a Mac makes a copy of itself each time it starts, and closing it this fast would leave every one behind.
  // They pile up until macOS mixes them up with your real Chrome and calls it damaged. So this one makes none.
  const chrome = spawn(browser, ['--headless=new', '--disable-features=MacAppCodeSignClone', '--use-mock-keychain', '--password-store=basic', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run',
    ...(internet ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']), 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const [, , , to, from] = chrome.stdio
  const gone = new Promise((r) => chrome.once('exit', r).once('error', r))
  const stop = () => chrome.kill('SIGKILL')
  process.once('exit', stop) // so stopping early closes the browser too
  const giveUp = setTimeout(stop, limit)
  const close = async () => {
    clearTimeout(giveUp)
    stop()
    process.off('exit', stop)
    await Promise.race([gone, wait(3000)])
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  try {
    const waiting = new Map(), listeners = new Map()
    let id = 0, closed = false, buffer = '', session
    const read = (d) => {
      if (d.method) listeners.get(d.method)?.forEach((f) => f(d.params))
      waiting.get(d.id)?.(d); waiting.delete(d.id)
    }
    from.setEncoding('utf8').on('data', (text) => {
      const parts = (buffer + text).split('\0')
      buffer = parts.pop()
      parts.forEach((part) => read(JSON.parse(part)))
    })
    for (const s of [to, from]) s.on('error', () => {})
    const over = (why = 'the browser closed') => { closed = true; waiting.forEach((done) => done({ error: { message: why } })); waiting.clear() }
    gone.then(() => over())
    const on = (event, f) => listeners.set(event, [...(listeners.get(event) ?? []), f])
    const send = (method, params = {}) => new Promise((ok, no) => {
      if (closed) return no(new Error('the browser closed'))
      const since = Date.now(), late = step && setTimeout(() => { stop(); over(`no answer to ${method} after ${Math.round((Date.now() - since) / 1000)} s`) }, step) // without waiting for it to be gone
      waiting.set(++id, (d) => { clearTimeout(late); d.error ? no(new Error(d.error.message)) : ok(d.result) })
      to.write(`${JSON.stringify({ id, method, params, sessionId: session })}\0`)
    })
    const { targetInfos } = await send('Target.getTargets')
    const { targetId } = targetInfos.find((t) => t.type === 'page') ?? await send('Target.createTarget', { url: 'about:blank' })
    session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
    await send('Page.enable')
    let loaded = () => {}
    on('Page.loadEventFired', () => loaded())
    const go = async (url, pause = 1000) => {
      const done = new Promise((r) => (loaded = r))
      const { errorText } = await send('Page.navigate', { url })
      if (errorText) throw new Error(errorText)
      await Promise.race([done, wait(15_000)])
      await wait(pause) // time to draw itself
    }
    return { send, on, go, close }
  } catch (e) { await close(); throw e }
}

export const SIZES = { desktop: { width: 1280, height: 900, mobile: false }, phone: { width: 390, height: 844, mobile: true } }
const MAX_HEIGHT = 3000

export async function savePicture({ send }, view, file) {
  const { cssContentSize } = await send('Page.getLayoutMetrics')
  const height = Math.min(Math.max(Math.ceil(cssContentSize.height), view.height), MAX_HEIGHT)
  const { data } = await send('Page.captureScreenshot', { captureBeyondViewport: true, clip: { x: 0, y: 0, width: view.width, height, scale: 1 } })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.from(data, 'base64'))
}
