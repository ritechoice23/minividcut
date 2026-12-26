// Walks through the app's main screens in a headless browser with a pretend desktop behind them
// (see smoke/run.ts), and fails when a step does not show what it should.
//
//   npm run smoke
//
// It uses the Chrome installed on this computer. SMOKE_BROWSER names another Chromium to run.

import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const PATIENCE = 120_000
const server = await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'warn' })
let browser
let problem
try {
  await server.listen()
  const { port } = server.httpServer.address()
  const path = process.env.SMOKE_BROWSER
  browser = await chromium.launch(path ? { executablePath: path, args: ['--no-sandbox'] } : { channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1240, height: 820 } })
  page.on('pageerror', error => console.log(`  page error: ${error.message}`))
  await page.goto(`http://127.0.0.1:${port}/smoke/`)
  await page.waitForFunction(() => window.smoke?.run && document.querySelector('.app'), undefined, { timeout: 60_000 })
  let timer
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The walk did not end in time.')), PATIENCE) })
  const { passed, failed, results } = await Promise.race([page.evaluate(() => window.smoke.run()), late]).finally(() => clearTimeout(timer))
  for (const name of failed) console.log(`✖ ${name}: ${JSON.stringify(results[name])}`)
  console.log(`${passed} of ${passed + failed.length} steps passed.`)
  if (failed.length) problem = `${failed.length} failed`
} catch (error) {
  problem = error
  console.error(error)
} finally {
  await browser?.close()
  await server.close()
}
process.exit(problem ? 1 : 0)
