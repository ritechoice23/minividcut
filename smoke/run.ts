// A scripted walk through the main Clips flows on the smoke page. Run it from the browser console, or a test
// driver, on a fresh load of /smoke/: `await window.smoke.run()`. Each check records what it saw; `failed` lists
// the checks whose answer was not what the app should show. It changes the seeded project, so reload before
// running it again.

type Smoke = { calls: { command: string; args: any }[]; accept: boolean; exportDelay: number; speechDelay: number; breakSettings: boolean }

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function until<T>(test: () => T, ms = 10000): Promise<T> {
  for (let elapsed = 0; elapsed < ms && !test(); elapsed += 100) await wait(100)
  return test()
}
const buttons = (root: ParentNode = document) => [...root.querySelectorAll<HTMLButtonElement>('button')]
const button = (text: string, root?: ParentNode) => buttons(root).find(item => item.innerText.trim() === text)
const startsWith = (text: string, root?: ParentNode) => buttons(root).find(item => item.innerText.trim().startsWith(text))
const labelled = (label: string) => [...document.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`)]
  .find(item => !(item as HTMLButtonElement).disabled)
const rail = (name: string) => buttons(document.querySelector('nav[aria-label="Tools"]') ?? document)
  .find(item => item.innerText.trim() === name)
const rows = () => [...document.querySelectorAll<HTMLElement>('#clips-panel [data-clip-id]')]
const selectRow = (index: number) => rows()[index]?.querySelector('button')?.click()
const inOut = () => [...document.querySelectorAll<HTMLInputElement>('[aria-label="In time"], [aria-label="Out time"]')]
  .map(input => input.value).join(' – ')
const video = () => document.querySelector<HTMLVideoElement>('.viewer video')
const moveTo = (time: number) => {
  const player = video()
  if (!player) return
  player.currentTime = time
  player.dispatchEvent(new Event('timeupdate'))
}
const press = (key: string, options: KeyboardEventInit = {}) =>
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }))
const bodyText = () => document.body.innerText
const tab = () => buttons(document.querySelector('header nav') ?? document).find(item => item.getAttribute('aria-pressed') === 'true')?.innerText.trim()

export async function runSmoke() {
  const smoke = (window as unknown as { smoke: Smoke }).smoke
  const results: Record<string, unknown> = {}
  const failed: string[] = []
  const check = (name: string, value: unknown, ok: boolean) => {
    results[name] = value
    if (!ok) failed.push(name)
  }
  smoke.accept = true

  // Open the seeded project from Home.
  await until(() => buttons().some(item => item.innerText.includes('talk.mp4')))
  buttons().find(item => item.innerText.includes('talk.mp4'))?.click()
  check('opens the project', await until(() => rows().length === 1), rows().length === 1)
  check('shows the transcript on the timeline', await until(() => document.querySelector('section.timeline')?.textContent?.includes('Today I want')), true)

  // Playback and seeking.
  labelled('Play')?.click(); await wait(800)
  check('plays', video() ? !video()!.paused : null, Boolean(video() && !video()!.paused))
  labelled('Pause')?.click(); await wait(200)
  moveTo(10); await wait(200)
  labelled('Seek forward 5 seconds')?.click(); await wait(300)
  const afterSeek = video()?.currentTime ?? 0
  check('seeks forward 5 seconds', afterSeek.toFixed(1), Math.abs(afterSeek - 15) < 0.6)

  // Mute.
  labelled('Mute')?.click(); await wait(200)
  check('mutes', video()?.muted, video()?.muted === true)
  labelled('Unmute')?.click(); await wait(200)

  // In and Out, add a clip, undo it. The seeded clip is selected and In cannot pass its Out, so Out goes first.
  moveTo(30); await wait(300); press('o'); await wait(200)
  moveTo(20); await wait(300); press('i'); await wait(300)
  check('marks In and Out', inOut(), inOut() === '00:00:20.000 – 00:00:30.000')
  startsWith('Add clip')?.click(); await wait(400)
  check('adds a clip', rows().length, rows().length === 2)
  labelled('Undo')?.click(); await wait(400)
  check('undoes adding it', rows().length, rows().length === 1)

  // Selecting a clip sets In and Out to it.
  selectRow(0); await wait(400)
  check('selects a clip', inOut(), inOut() === '00:00:02.000 – 00:00:12.000')

  // A marker at the playhead.
  const markers = () => document.querySelectorAll('section.timeline [class*="mark"]').length
  const markersBefore = markers()
  press('m'); await wait(300)
  check('adds a marker', [markersBefore, markers()], markers() === markersBefore + 1)

  // Zoom in and back to fit.
  const panWidth = () => document.querySelector('.timeline-pan')?.scrollWidth ?? 0
  labelled('Zoom in timeline')?.click(); await wait(300)
  const zoomed = panWidth()
  labelled('Fit entire timeline')?.click(); await wait(300)
  check('zooms the timeline and fits it again', [zoomed, panWidth()], zoomed > 0 && panWidth() === 0)

  // Captions for the selected clip keep going while their panel is closed.
  selectRow(0); await wait(300)
  rail('Captions')?.click(); await wait(400)
  smoke.speechDelay = 1500
  const generate = startsWith('Download & generate') ?? startsWith('Generate')
  generate?.click()
  await wait(300)
  rail('Frame')?.click(); await wait(200)
  const captioned = await until(() => !rows()[0]?.innerText.includes('No captions yet'), 12000)
  smoke.speechDelay = 0
  check('captions a clip while its panel is closed', Boolean(captioned), Boolean(captioned))
  rail('Captions')?.click(); await wait(300)
  const captionLines = () => {
    const editor = document.querySelector('[aria-label="Caption editor"]')
    return [...(editor?.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input') ?? [])].map(field => field.value).join(' ')
  }
  const shown = await until(() => captionLines().includes('start that again'), 4000)
  check('shows the caption lines', shown, shown)

  // Find Clips adds the clips the assistant picks.
  rail('Find Clips')?.click(); await wait(400)
  const find = document.getElementById('find-panel')
  const ask = find?.querySelector<HTMLTextAreaElement | HTMLInputElement>('[aria-label="Describe the clips to find"]')
  if (ask) {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ask), 'value')!.set!.call(ask, 'useful tips')
    ask.dispatchEvent(new Event('input', { bubbles: true }))
  }
  await wait(200)
  if (find) button('Find clips', find)?.click()
  const found = await until(() => /Add \d clips?/.test(find?.innerText ?? ''), 12000)
  check('finds clips', found, found)
  if (find) startsWith('Add ', find)?.click()
  await wait(500)
  check('adds the found clips', rows().length, rows().length === 3)

  // Review mode.
  startsWith('Review clips')?.click(); await wait(400)
  check('opens review', /1\/3|Keep/.test(document.getElementById('clips-panel')?.innerText ?? ''), true)
  press('Escape'); await wait(200)
  startsWith('Exit review')?.click(); await wait(300)

  // A design layer on the selected clip.
  selectRow(0); await wait(300)
  rail('Design')?.click(); await wait(400)
  buttons().find(item => item.innerText.trim() === 'Text' && item.offsetParent)?.click(); await wait(400)
  check('adds a design layer', !rows()[0]?.innerText.includes('No design layers'), !rows()[0]?.innerText.includes('No design layers'))

  // Export, with the status line reporting it while it runs and its result after.
  smoke.exportDelay = 1200
  startsWith('Export all')?.click(); await wait(500)
  const dialog = document.querySelector<HTMLElement>('[role=dialog]')
  if (dialog) startsWith('Export ', dialog)?.click()
  const running = await until(() => /Exporting clips|Preparing artwork/.test(bodyText()), 4000)
  check('shows the export running', running, running)
  const saved = await until(() => /Saved \d of \d clips/.test(bodyText()), 15000)
  smoke.exportDelay = 0
  check('reports the export result', saved, saved)
  press('Escape'); await wait(300)

  // Settings opens and closes back to Clips.
  labelled('Settings')?.click(); await wait(400)
  const settings = Boolean([...document.querySelectorAll('h1, h2')].find(item => /Settings|General/.test((item as HTMLElement).innerText)))
  press('Escape'); await wait(300)
  check('opens Settings and returns', settings && Boolean(document.querySelector('main.workspace:not([hidden])')), settings)

  // The Edits tab and back.
  const header = document.querySelector('header') ?? document
  button('Edits', header)?.click(); await wait(500)
  const editsShown = tab() === 'Edits' && Boolean(document.querySelector('main.workspace[hidden]'))
  button('Clips', header)?.click(); await wait(500)
  check('switches to Edits and back', editsShown && rows().length === 3, editsShown && rows().length === 3)

  // Home shows the clip count; duplicate the project and open the copy.
  button('Home', header)?.click(); await wait(800)
  const homeCount = buttons().find(item => item.innerText.includes('talk.mp4'))?.innerText.match(/\d+ clips?/)?.[0]
  // Projects are named by date, so the seeded one is found by what its button says.
  const duplicate = document.querySelector<HTMLElement>('[aria-label^="Duplicate "]')
  const original = duplicate?.getAttribute('aria-label')?.replace('Duplicate ', '') ?? ''
  check('Home shows the clip count', homeCount, homeCount === '3 clips')
  duplicate?.click(); await wait(1200)
  buttons().find(item => item.innerText.includes(`${original} copy`))?.click()
  const reopened = await until(() => document.querySelector('header')?.textContent?.includes(`${original} copy`))
  check('opens a duplicated project', [Boolean(reopened), rows().length], Boolean(reopened) && rows().length === 3)

  // Open a clip in Edits.
  selectRow(0); await wait(300)
  document.querySelector<HTMLElement>('#clips-panel [aria-label^="Open "][aria-label$=" in Edits"]')?.click()
  const inEdits = await until(() => tab() === 'Edits')
  check('opens a clip in Edits', inEdits, inEdits)

  // Search by picture: get a model, wait for the footage, find a shot and put it on the timeline.
  // An edit that is still opening puts its first panel back, so Media is pressed until it stays open.
  await until(() => {
    const media = button('Media', document.querySelector('.edits-view') ?? undefined)
    if (media?.getAttribute('aria-pressed') === 'false') media.click()
    return button('Set up')
  })
  button('Set up')?.click()
  ;(await until(() => labelled('Download SigLIP 2')))?.click()
  const box = await until(() => document.querySelector<HTMLInputElement>('[aria-label="Search shots and files"]'))
  if (box) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'a red car')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const tiles = () => document.querySelectorAll('.shot-tile').length
  check('finds a shot by its picture', await until(() => tiles() > 0) && tiles(), tiles() > 0)
  document.querySelector<HTMLElement>('.shot-tile .media-tools button')?.click()
  const cut = await until(() => smoke.calls.some(call => call.command === 'project_save' && /"sourceStart":2\b/.test(JSON.stringify(call.args).replaceAll('\\', ''))))
  check('puts just that shot on the timeline', cut, cut)

  // A caption line becomes a card, and a style of one's own is saved with the cards in it.
  const view = document.querySelector('.edits-view') ?? undefined
  button('Captions', view)?.click()
  ;(await until(() => startsWith('Text ·', view)))?.click()
  const asCard = await until(() => document.querySelector<HTMLButtonElement>('.line-card button'))
  asCard?.click(); await wait(200)
  ;[...document.querySelectorAll<HTMLElement>('[role=option]')].find(option => option.innerText.trim() === 'Scripture')?.click()
  const savedText = (command: string, words: RegExp) => smoke.calls.some(call => call.command === command && words.test(call.args.json ?? ''))
  const card = await until(() => savedText('project_save', /"as":"scripture"/), 4000)
  check('shows a caption line as a Scripture card', card, card)
  button('Styles', view)?.click()
  ;(await until(() => startsWith('New style')))?.click()
  ;(await until(() => button('Save style')))?.click()
  const kept = await until(() => savedText('style_save', /"version": ?2/), 4000)
  check('saves a style of your own', kept, kept)

  // A change made in Edits is on disk before the window closes, however soon it is closed.
  const { emit } = await import('@tauri-apps/api/event')
  await wait(1000)
  const from = smoke.calls.length
  labelled('Add text at the playhead')?.click()
  await wait(50)
  await emit('app-closing', 1)
  const left = await until(() => smoke.calls.some(call => call.command === 'app_leave'))
  const since = smoke.calls.slice(from).map(call => call.command)
  const order = ['app_leaving', 'project_save', 'app_leave'].map(command => since.indexOf(command))
  check('saves the last change before it closes', order, left && order[0] > -1 && order[1] > -1 && order[1] < order[2])

  // A screen that fails shows an error in its own place, and the others go on working.
  smoke.breakSettings = true
  labelled('Settings')?.click()
  const caught = await until(() => bodyText().includes('Something went wrong in Settings'), 4000)
  check('shows an error screen for a broken screen', caught, caught)
  check('notes the problem', smoke.calls.some(call => call.command === 'problem_note'), smoke.calls.some(call => call.command === 'problem_note'))
  button('Send a report')?.click()
  const filled = await until(() => Boolean([...document.querySelectorAll<HTMLTextAreaElement>('.feedback-dialog textarea')].find(area => area.value.includes('Pretend problem'))), 4000)
  check('fills in a report for a broken screen', filled, filled)
  labelled('Close feedback')?.click()
  smoke.breakSettings = false
  button('Clips', header)?.click()
  const alive = await until(() => rows().length === 3 && !bodyText().includes('Something went wrong'), 4000)
  check('keeps the other screens working', alive, alive)
  labelled('Settings')?.click(); await wait(300)
  button('Try again')?.click()
  const again = await until(() => Boolean([...document.querySelectorAll('h1')].find(item => item.innerText === 'Settings')), 4000)
  check('recovers with Try again', again, again)

  const errors = bodyText().match(/Cannot [^\n]*|is not a function[^\n]*|undefined is not[^\n]*/)?.[0] ?? null
  check('shows no script errors', errors, errors === null)
  return { passed: Object.keys(results).length - failed.length, failed, results }
}
