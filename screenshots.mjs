// Takes a desktop and a phone picture of a page that is already running.
import path from 'node:path'
import { SIZES, openBrowser, savePicture, wait } from './browser.mjs'

// Returns the saved image paths, or [] if it didn't work out.
// `demo` is optional JavaScript that fills the page with sample data first.
export async function screenshots(url, outDir, label, { demo, internet } = {}) {
  let browser
  try {
    browser = await openBrowser({ internet })
    if (!browser) return []
    const files = []
    for (const [size, view] of Object.entries(SIZES)) {
      await browser.send('Emulation.setDeviceMetricsOverride', { ...view, deviceScaleFactor: 1 })
      await browser.go(url)
      if (demo && size === 'desktop') { await browser.send('Runtime.evaluate', { expression: demo, awaitPromise: true }); await wait(1000) }
      const file = path.join(outDir, `${label}-${size}.png`)
      await savePicture(browser, view, file)
      files.push(file)
    }
    return files
  } catch (e) {
    console.log(`  (no screenshots: ${e.message})`)
    return []
  } finally { await browser?.close() }
}
