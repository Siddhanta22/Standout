// Takes desktop and phone screenshots of a plain web page (index.html at the top of the project).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { findBrowser } from './system.mjs'

const SIZES = { desktop: { width: 1280, height: 900, mobile: false }, phone: { width: 390, height: 844, mobile: true } }
const MAX_HEIGHT = 3000
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// Returns the saved image paths, or [] if there is no page to show.
// `demo` is optional JavaScript that fills the page with sample data first.
export async function screenshots(folder, outDir, label, demo) {
  const page = path.join(folder, 'index.html')
  const browser = findBrowser()
  if (!fs.existsSync(page) || !browser) return []
  fs.mkdirSync(outDir, { recursive: true })
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'both-chrome-')) // never your own Chrome profile
  const chrome = spawn(browser, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND', 'about:blank'], { stdio: 'ignore' }) // the page can't reach the internet
  const stopChrome = () => chrome.kill('SIGKILL')
  process.once('exit', stopChrome) // so stopping the script early closes Chrome too
  const giveUp = setTimeout(stopChrome, 45_000)
  let socket
  try {
    const portFile = path.join(profile, 'DevToolsActivePort')
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await wait(100)
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0]
    const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page')
    socket = new WebSocket(tab.webSocketDebuggerUrl)
    await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no })
    const waiting = new Map()
    let id = 0
    socket.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id) }
    socket.onclose = () => waiting.forEach((done) => done({ error: { message: 'Chrome closed' } }))
    const send = (method, params = {}) => new Promise((ok, no) => {
      waiting.set(++id, (d) => (d.error ? no(new Error(d.error.message)) : ok(d.result)))
      socket.send(JSON.stringify({ id, method, params }))
    })
    await send('Page.enable')
    const files = []
    for (const [size, view] of Object.entries(SIZES)) {
      await send('Emulation.setDeviceMetricsOverride', { ...view, deviceScaleFactor: 1 })
      await send('Page.navigate', { url: pathToFileURL(page).href })
      await wait(1000)
      if (demo && size === 'desktop') { await send('Runtime.evaluate', { expression: demo, awaitPromise: true }); await wait(1000) }
      const { cssContentSize } = await send('Page.getLayoutMetrics')
      const height = Math.min(Math.max(Math.ceil(cssContentSize.height), view.height), MAX_HEIGHT)
      const { data } = await send('Page.captureScreenshot', { captureBeyondViewport: true, clip: { x: 0, y: 0, width: view.width, height, scale: 1 } })
      const file = path.join(outDir, `${label}-${size}.png`)
      fs.writeFileSync(file, Buffer.from(data, 'base64'))
      files.push(file)
    }
    return files
  } catch (e) {
    console.log(`  (no screenshots: ${e.message})`)
    return []
  } finally {
    clearTimeout(giveUp)
    socket?.close()
    const closed = new Promise((r) => chrome.once('exit', r))
    stopChrome()
    process.off('exit', stopChrome)
    await Promise.race([closed, wait(3000)])
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
