// The Clips tab with no video open: open one, or go back home.
import { Scissors } from 'lucide-react'
import { setAppTab } from '../app-store'
import { clipActions } from './action-registry'
import { useProjectBusy } from './derived'
import { setVisibleHint } from './ui-store'

export function ClipsEmpty() {
  const projectBusy = useProjectBusy()
  const { chooseVideo } = clipActions
  return (
    <section className="tab-empty" aria-label="Clips">
      <Scissors size={30} aria-hidden="true" />
      <h2>No video open</h2>
      <p>Open a video to cut it into clips, or pick a project you worked on before.</p>
      <div className="tab-empty-actions">
        <button type="button" className="button primary" disabled={projectBusy} onClick={() => { setVisibleHint(null); void chooseVideo() }}>Open a video</button>
        <button type="button" className="button outline" onClick={() => setAppTab('projects')}>Go home</button>
      </div>
    </section>
  )
}
