import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { KainoLibrary } from './KainoLibrary'
import type { KainoTrack } from './KainoLibrary'
import type { KainoCollection } from './music'

/**
 * The free music and sound-effect library, inside an edit. A track that is chosen is
 * downloaded if needed, then placed on a new track at the playhead like any other sound.
 */
export function EditMusic({ onUse }: { onUse: (path: string) => void }) {
  const [open, setOpen] = useState(false)
  const [collection, setCollection] = useState<KainoCollection>('music')
  const [saved, setSaved] = useState<Record<KainoCollection, KainoTrack[]>>({ music: [], sfx: [] })
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      const [music, sfx] = await Promise.all([
        invoke<KainoTrack[]>('local_kaino_tracks', { collection: 'music' }),
        invoke<KainoTrack[]>('local_kaino_tracks', { collection: 'sfx' }),
      ])
      setSaved({ music, sfx })
    } catch (reason) {
      setError(String(reason))
    }
  }, [])
  useEffect(() => { if (open) void load() }, [open, load])
  const use = async (track: KainoTrack) => {
    setError('')
    try {
      const path = await invoke<string>('open_music', { track: { kind: 'kaino', id: track.id, name: track.title, collection } })
      onUse(path)
    } catch (reason) {
      setError(String(reason))
    }
  }
  return (
    <div className="edit-music">
      <button type="button" className="shelf-chip" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        {open ? 'Hide free music' : 'Free music and sound effects'}
      </button>
      {open && (
        <KainoLibrary enabled collection={collection} onCollectionChange={setCollection} canUse
          saved={saved[collection]}
          onSaved={update => setSaved(current => ({ ...current, [collection]: typeof update === 'function' ? update(current[collection]) : update }))}
          onUse={track => void use(track)} onCacheChange={() => void load()} />
      )}
      {error && <p className="edit-hint" role="alert">{error}</p>}
    </div>
  )
}
