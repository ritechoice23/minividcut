import { Pause, Play } from 'lucide-react'
import { useState } from 'react'
import type { Recipe } from '../edit-styles'
import { stillPreferred, StyleSample } from '../StyleSample'

/** A style on a wide and a tall video beside each other. One moves at a time; the other shows a still. */
export function BothShapes({ recipe }: { recipe: Recipe }) {
  const [moving, move] = useState<'wide' | 'tall' | undefined>(() => stillPreferred() ? undefined : 'wide')
  return <div className="style-shapes">
    {(['wide', 'tall'] as const).map(shape => <div key={shape} className="style-stage">
      <StyleSample recipe={recipe} format={shape === 'tall' ? 'portrait' : 'landscape'} playing={moving === shape} onStop={() => move(now => now === shape ? undefined : now)} />
      <button type="button" className="icon-button" aria-label={`${moving === shape ? 'Pause' : 'Play'} the ${shape} sample`} title={moving === shape ? 'Pause' : 'Play'} onClick={() => move(moving === shape ? undefined : shape)}>
        {moving === shape ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}</button>
    </div>)}
  </div>
}
