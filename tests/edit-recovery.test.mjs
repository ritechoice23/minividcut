// E68 — recovery and privacy. What must survive a failed write, a moved
// source file and an assistant the person turned off while work was queued.
import test from 'node:test'
import assert from 'node:assert/strict'
import { editStorage } from '../src/edit-storage.ts'
import { addMedia, newEdit, placeMedia, relinkMedia, serializeEdit, splitAt } from '../src/edit-doc.ts'
import { mayDispatch } from '../src/edit-ai.ts'

function sample() {
  const raw = newEdit({ name: 'Interview', id: 'e1', now: 0 })
  const added = addMedia(raw, { kind: 'video', name: 'talk.mp4', path: '/old/talk.mp4', duration: 60, width: 1920, height: 1080 })
  return { doc: placeMedia(added.doc, added.id, { start: 0, track: 't1' }).doc, media: added.id }
}

function disk(fail = () => false) {
  const files = new Map()
  const writes = []
  return {
    files,
    writes,
    io: {
      async read(id) { return files.get(id) ?? null },
      async write(id, json) {
        writes.push(id)
        if (fail(id, json)) throw new Error('Disk is full')
        files.set(id, json)
      },
      async remove(id) { files.delete(id) },
    },
  }
}

test('a failed write leaves the last good edit in place, and a retry saves it', async () => {
  const { doc } = sample()
  let broken = true
  const backing = disk(() => broken)
  const store = editStorage(backing.io)

  backing.files.set('e1', serializeEdit(doc))
  const changed = { ...doc, name: 'Interview cut', updatedAt: 10 }
  await assert.rejects(store.save(changed), /Disk is full/)
  assert.equal(JSON.parse(backing.files.get('e1')).name, 'Interview')

  broken = false
  await store.save(changed)
  assert.equal(JSON.parse(backing.files.get('e1')).name, 'Interview cut')
  assert.equal((await store.load('e1')).name, 'Interview cut')
})

test('an edit that cannot be read is never overwritten, so nothing is lost', async () => {
  const { doc } = sample()
  const backing = disk()
  const store = editStorage(backing.io)
  backing.files.set('e1', '{"id":"e1","version":2,"items":[')

  await assert.rejects(store.save({ ...doc, updatedAt: 20 }), /unreadable/)
  assert.equal(backing.files.get('e1'), '{"id":"e1","version":2,"items":[')
  assert.equal(await store.load('e1'), null)
})

test('relinking keeps every occurrence where it was and refuses a file that is too short', () => {
  const { doc, media } = sample()
  const split = splitAt(doc, doc.items[0].id, 20)
  const before = split.items.map(item => [item.start, item.length, item.sourceStart])

  const short = { kind: 'video', name: 'talk.mov', path: '/new/talk.mov', duration: 30, width: 1920, height: 1080 }
  assert.throws(() => relinkMedia(split, media, short), /enough footage/)
  assert.throws(() => relinkMedia(split, media, { ...short, kind: 'audio', duration: 90 }), /same type/)

  const found = { kind: 'video', name: 'talk.mov', path: '/new/talk.mov', duration: 90, width: 1280, height: 720 }
  const relinked = relinkMedia({ ...split, media: split.media.map(m => ({ ...m, previewPath: '/old/proxy.mp4' })) }, media, found)
  assert.equal(relinked.media[0].path, '/new/talk.mov')
  assert.equal(relinked.media[0].previewPath, undefined)
  assert.deepEqual(relinked.items.map(item => [item.start, item.length, item.sourceStart]), before)
})

test('turning the assistant off, or picking another one, stops a request that was already queued', () => {
  const consented = { aiProvider: 'claude', aiConsent: { claude: true, codex: true, opencode: false } }
  assert.equal(mayDispatch(consented, 'claude'), true)
  assert.equal(mayDispatch({ ...consented, aiConsent: { ...consented.aiConsent, claude: false } }, 'claude'), false)
  assert.equal(mayDispatch({ ...consented, aiProvider: 'codex' }, 'claude'), false)
  assert.equal(mayDispatch({ ...consented, aiProvider: 'local' }, 'claude'), false)
  assert.equal(mayDispatch(consented, 'opencode'), false)
})
