// Invoked by the ignored browser_to_windows Rust test. Only the mailbox is substituted.
// Exchange ephemeral credentials over pipes, without logging them or contacting the site.
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')

let step = 'open the page'

async function run() {
  const { link, offer } = JSON.parse(fs.readFileSync(0, 'utf8'))
  const browser = await chromium.launch({ channel: 'chrome', args: [
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  ] })
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 } })
    page.setDefaultTimeout(15000)
    const site = new URL(link).origin
    const headers = { 'access-control-allow-origin': site, 'access-control-allow-methods': 'GET,PUT,OPTIONS' }
    await page.route('**/*', route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === site) {
        const asset = path.join(__dirname, '../website/out', url.pathname === '/phone/' ? 'phone/index.html' : url.pathname)
        return fs.existsSync(asset) ? route.fulfill({ path: asset }) : route.abort()
      }
      if (url.origin !== 'https://minividcut-pair.zionstack.com') return route.abort()
      if (request.method() === 'GET') return route.fulfill({ headers, body: Buffer.from(offer, 'base64url') })
      if (request.method() === 'PUT') process.stdout.write(request.postDataBuffer().toString('base64url') + '\n')
      return route.fulfill({ status: 204, headers })
    })
    await page.goto(link)
    await page.getByText('Use a code instead').waitFor()
    step = 'start the camera'
    await page.getByText('Start camera').click()
    await page.getByText('● Recording').waitFor()
    step = 'send the size that was asked for'
    await page.getByText(/^\d+ × 480$/).waitFor()
    await page.waitForTimeout(1500)
    step = 'use the microphone'
    // Muted until it is tapped, then heard on the computer, and silent once muted again.
    await page.getByText('Unmute mic').click()
    await page.getByText('Mute mic', { exact: true }).waitFor()
    await page.waitForTimeout(3000)
    await page.getByText('Mute mic', { exact: true }).click()
    await page.getByText('Unmute mic').waitFor()
    step = 'choose a size'
    await page.getByLabel('Quality').selectOption('match')
    await page.waitForTimeout(500)
    step = 'stop'
    await page.getByText('Stop camera').click()
    await page.locator('input').waitFor()
  } finally { await browser.close() }
}

run().catch(error => { console.error('Phone check failed to ' + step, error.name); process.exitCode = 1 })
