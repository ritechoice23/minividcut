import { useState } from 'react'
import { Plus } from 'lucide-react'
import { chooseFont, FONT_NOTE } from './fonts'

/** Adds a font from a file. What is done with it is up to the place it is used in. */
export function OwnFontButton({ keep, onFont }: { keep?: Parameters<typeof chooseFont>[0]; onFont: (font: NonNullable<Awaited<ReturnType<typeof chooseFont>>>) => void }) {
  const [note, say] = useState('')
  const add = async () => {
    say('')
    try { const font = await chooseFont(keep); if (font) { onFont(font); say(FONT_NOTE) } } catch (error) { say(error instanceof Error ? error.message : String(error)) }
  }
  return <>
    <button type="button" className="text-button" title={`Adds a TTF, OTF or WOFF2 file. ${FONT_NOTE}`} onClick={() => void add()}><Plus size={13} aria-hidden="true" /> Font from a file</button>
    {note && <p className="edit-hint" role="status">{note}</p>}
  </>
}
