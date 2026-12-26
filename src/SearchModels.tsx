import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowDownToLine, ScanSearch } from 'lucide-react'
import { shotSearch, useShotSearch } from './shot-search.ts'
import { megabytes } from './recording/cutoutModel'

/** The models for search by picture, each with what can be done with it. */
export function SearchModelList() {
  const { models, download, problem } = useShotSearch()
  if (!models?.supported) return null
  return <div className="search-models">
    {models.models.map(model => <div className="search-model" key={model.id}>
      <div><b>{model.name}</b><small>{model.detail} · {megabytes(model.bytes)}</small></div>
      {download?.id === model.id ? <button type="button" className="button outline small" aria-label={`Cancel downloading ${model.name}`} onClick={shotSearch.cancel}>Cancel</button>
        : model.installed ? <span className="search-model-tools">
          {models.inUse === model.id ? <span className="ok-chip">In use</span>
            : <button type="button" className="button outline small" disabled={!!download} aria-label={`Use ${model.name}`} onClick={() => void shotSearch.choose(model.id)}>Use</button>}
          <button type="button" className="button ghost small" disabled={!!download} aria-label={`Remove ${model.name}`} onClick={() => void shotSearch.remove(model.id)}>Remove</button>
        </span>
          : <button type="button" className="button outline small" disabled={!!download} aria-label={`Download ${model.name}`} onClick={() => void shotSearch.install(model.id)}>
            <ArrowDownToLine size={14} aria-hidden="true" /> Download</button>}
      {download?.id === model.id && <div className="search-model-progress"><span className="thin-bar"><i style={{ width: `${download.percent ?? 0}%` }} /></span><small role="status">{download.text}</small></div>}
    </div>)}
    {problem && <p className="search-problem" role="alert">{problem}</p>}
  </div>
}

/** Search by picture in Settings: its models, and what they remember of the footage. */
export function SearchModelCard({ onChange }: { onChange: () => void }) {
  const { models, download, ready } = useShotSearch()
  const [bytes, setBytes] = useState(0)
  useEffect(() => { void shotSearch.refresh() }, [])
  // The engine is shared with background removal, whose card shows its size.
  useEffect(() => { if (!download) onChange() }, [download === null, models?.inUse])
  useEffect(() => { void invoke<number>('picture_index_bytes').then(size => setBytes(size ?? 0)).catch(() => {}) }, [ready, models?.inUse])
  if (!models?.supported) return null
  return <div className="model-card search-card">
    <span className="model-icon"><ScanSearch size={19} aria-hidden="true" /></span>
    <div className="settings-row-text"><b>Search by picture</b>
      <small>Find a shot in Edits by describing it, and let the AI do the same. Your footage stays on this computer.</small>
      <SearchModelList />
      {bytes > 0 && <div className="search-saved"><small>{megabytes(bytes)} saved from footage that was looked through</small>
        <button type="button" className="button ghost small" aria-label="Clear what was saved for search by picture" onClick={() => void shotSearch.clear().then(paths => { setBytes(0); shotSearch.want(paths) }).catch(() => {})}>Clear</button></div>}
    </div>
  </div>
}
