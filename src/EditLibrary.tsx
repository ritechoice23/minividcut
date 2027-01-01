import type { MediaPart } from './media-drag.ts'
import type { MouseEvent } from 'react'
import { EditShelf, type PickAsset, type Shelf } from './EditShelf'
import { MediaShelf } from './edits/MediaShelf'
import type { Recipe } from './edit-styles'
import type { EditDocument, Item, Media } from './edit-doc.ts'

export type WordSelection = { anchor: number; focus: number }

/** The panel beside the rail: the files of this edit, or one of the libraries. */
export function EditLibrary({ panel: shelf, doc, selectedItem, pick, onStyle, onTake, apply, endRun, seek, time, fromClips, transcribing, missing, adding, onAddFiles, onUseClips, onPlace, onMenu, onTranscribe }: {
  panel: Shelf
  doc: EditDocument
  /** Changes the edit on screen. */
  apply: (next: EditDocument, label: string, key?: string) => boolean
  /** A drag of a control has ended, so the next one is a step of its own. */
  endRun?: () => void
  seek: (time: number) => void
  time: number
  selectedItem: Item | undefined
  pick: PickAsset
  onStyle: (recipe: Recipe) => void
  onTake: (path: string, credit?: string) => void
  /** The video open in Clips, offered as a quick way to bring it in. */
  fromClips: { name: string } | null
  transcribing: Readonly<Record<string, number>>
  missing: ReadonlySet<string>
  /** True while files are being read. */
  adding: boolean
  onAddFiles: () => void
  onUseClips: () => void
  onPlace: (media: string, part?: MediaPart) => void
  onMenu: (media: Media, event: MouseEvent) => void
  onTranscribe: (media: string) => void
}) {
  return <aside className="edit-library" aria-label="Library">
    <div className="studio-bin">
      {shelf === 'Media'
        ? <MediaShelf doc={doc} fromClips={fromClips} transcribing={transcribing} missing={missing} adding={adding} onAddFiles={onAddFiles} onUseClips={onUseClips} onPlace={onPlace} onMenu={onMenu} />
        : <EditShelf key={shelf} tab={shelf} doc={doc} apply={apply} seek={seek} time={time} item={selectedItem} pick={pick} add={onAddFiles} transcribe={onTranscribe} transcribing={transcribing} onTake={onTake} onStyle={onStyle} />}
    </div>
  </aside>
}
