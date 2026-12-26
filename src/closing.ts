// What has to happen before the window goes away: the latest changes are saved, and then a
// downloaded update may be put in place. closing.rs asks for this each time the window is closed.

/** Saves what is not saved yet. False when that did not work. */
type Saver = () => boolean | Promise<boolean>

const savers = new Set<Saver>()
const running = new Set<Promise<unknown>>()
let lastStep: (() => Promise<void>) | undefined

/** Asked each time the app is about to close or restart. */
export function beforeClosing(save: Saver) {
  savers.add(save)
  return () => { savers.delete(save) }
}

/** Closing waits for this save, even when the screen that started it is gone. */
export function closingWaitsFor<T>(save: Promise<T>) {
  running.add(save)
  const done = () => { running.delete(save) }
  save.then(done, done)
  return save
}

/** Runs once everything is saved, just before the window closes. */
export function lastBeforeClosing(step: () => Promise<void>) {
  lastStep = step
  return () => { if (lastStep === step) lastStep = undefined }
}

/** Saves everything. False when something could not be saved or took too long. */
export async function settleWork(patience = 10_000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), patience) })
  const work = (async () => {
    const saved = await Promise.all([...savers].map(async save => { try { return await save() } catch { return false } }))
    await Promise.allSettled([...running])
    return saved.every(Boolean)
  })()
  try { return await Promise.race([work, late]) } finally { clearTimeout(timer) }
}

export type Window = {
  /** Says that the window is alive and saving, so it is not closed from outside. */
  heard: () => Promise<unknown>
  /** Asks whether to close although something is not saved. */
  closeAnyway: () => Promise<boolean>
  leave: () => Promise<unknown>
}

let leaving = false
/** One request to close. Asking again while the first is still saving changes nothing. */
export async function closeWindow({ heard, closeAnyway, leave }: Window, patience?: number) {
  await heard()
  if (leaving) return
  leaving = true
  try {
    if (!await settleWork(patience) && !await closeAnyway()) return
    // An update that cannot be put in place is tried again another day.
    await lastStep?.().catch(() => {})
    await leave()
  } finally { leaving = false }
}
