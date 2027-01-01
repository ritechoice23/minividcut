// Walks through the app's main screens in a headless browser with a pretend desktop behind them
// (see smoke/run.ts), and fails when a step does not show what it should.
//
//   npm run smoke
//
// It uses the Chrome installed on this computer. SMOKE_BROWSER names another Chromium to run.

import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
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

  // Exercise the smallest supported desktop window with all workspace tabs available.
  await page.setViewportSize({ width: 760, height: 440 })
  await page.goto(`http://127.0.0.1:${port}/smoke/?record`)
  const project = page.locator('.kind-short .project-card-body').first()
  await project.waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.ok((await project.boundingBox()).y < 440, 'Home shows the first project')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.locator('.settings-card').first()
  await settings.waitFor()
  assert.ok((await settings.boundingBox()).y < 440, 'Settings opens with controls in view')
  await page.keyboard.press('Escape')
  await project.click()
  await page.locator('.viewer video').waitFor({ state: 'attached' })
  await page.locator('.timeline-grid').waitFor()
  assert.ok((await page.locator('.viewer .stage').boundingBox()).height > 0, 'Clips keeps a visible preview')
  for (const scale of [1, 2]) {
    if (scale === 2) {
      await page.addStyleTag({ content: '.topbar { font-size: 200% !important } .topbar * { font-size: inherit !important }' })
    }
    for (const width of [760, 1080, 1101, 1201, 1440]) {
      await page.setViewportSize({ width, height: 440 })
      const fits = await page.locator('.topbar').evaluate(bar => {
        const controls = bar.querySelector('.window-controls').getBoundingClientRect()
        return bar.scrollWidth <= bar.clientWidth && [...bar.querySelectorAll('button')].every(button => {
          const rect = button.getBoundingClientRect()
          return rect.bottom <= bar.getBoundingClientRect().bottom &&
            (button.closest('.window-controls') || rect.right <= controls.left || rect.top >= controls.bottom)
        })
      })
      assert.ok(fits, `Title bar fits at ${width}px with ${scale * 100}% text`)
    }
  }
  console.log('Desktop layout checks passed.')
} catch (error) {
  problem = error
  console.error(error)
} finally {
  await browser?.close()
  await server.close()
}
process.exit(problem ? 1 : 0)
