import { useEffect, useMemo, useState } from 'react'
import { BookmarkPlus, History, Lock, Play, Sparkles, X } from 'lucide-react'
import { mediaUrl } from './edit-url'
import { editDuration, isVisual, mediaById, trackWords, type EditDocument as Doc, type Item } from './edit-doc'
import { findMatches } from './tighten'
import { filters } from './edit-properties'
import { recipes, type Recipe } from './edit-styles'
import { ReferenceStyle } from './EditAnalysis'
import { sceneName, scenes, presetKey, presets, protections, type Pin } from './edit-director'
import type { Director } from './useDirector'
import './director.css'

const clock = (n: number) => [Math.floor(n / 60), Math.floor(n % 60)].map((v) => String(v).padStart(2, '0')).join(':')
const duration = (d: Doc) => Number(editDuration(d).toFixed(2)) + 's'
type Props = { d: Director; doc: Doc; scope?: string; styles: boolean; select: (id: string | null) => void }
function Thumb({ doc, item, r }: { doc: Doc; item?: Item; r?: Recipe }) {
  const media = item && isVisual(item) && mediaById(doc, item.media)
  // Only tiles near the viewport keep a live <video>: scrolling a long scene list used
  // to accumulate one decoder per scene for the whole session.
  const [near, setNear] = useState(false)
  const [el, ref] = useState<HTMLSpanElement | null>(null)
  useEffect(() => {
    if (!el) return
    const watcher = new IntersectionObserver(
      (entries) => setNear(entries.some((e) => e.isIntersecting)),
      { rootMargin: '240px' },
    )
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [el])
  return (
    <span ref={ref} className="cut-thumb" style={{ filter: r ? filters[r.filter as keyof typeof filters] : undefined }}>
      {near &&
        media &&
        (media.kind === 'image' ? (
          <img alt="" src={mediaUrl(media.path)} />
        ) : (
          <video
            muted
            preload="metadata"
            src={mediaUrl(media.previewPath || media.path) + '#t=' + (item.kind === 'clip' ? item.sourceStart + 0.01 : 0.01)}
          />
        ))}
    </span>
  )
}
export function Conversation({
  d,
  doc,
  scope,
  styles,
  keep,
  add,
}: {
  d: Director
  doc: Doc
  scope?: string
  styles: boolean
  keep: () => void
  add: () => void
}) {
  const { run, playback: p } = d
  return (
    <div className="cut-chat">
      {!d.log.length && !run && !d.error && (
        <>
          <h2>What should we make?</h2>
          <p>
            {doc.items.length ? 'Describe your cut, or type / for tools.' : 'Add footage to start editing.'}
          </p>
          <div className="cut-row">
            {!doc.items.length && <button onClick={add}>Add media</button>}
            {styles && doc.items.length > 0 && (
              <button onClick={() => d.ask('Give me 3 different cuts', scope)}>
                <Sparkles size={14} /> Try 3 cuts
              </button>
            )}
          </div>
        </>
      )}
      {d.log.map((line, i) => (
        <p key={i} className={line.startsWith('✓') ? 'cut-reply' : 'cut-message'}>
          {line}
        </p>
      ))}
      {run && (
        <>
          <b className="cut-author">
            <Sparkles size={16} /> MiniVidCut
          </b>
          {!!run.versions.length && (
            <>
              <p>Compare cuts{run.target ? ' · ' + run.target + 's target' : ''}</p>
              {run.versions.map(({ recipe, draft }, i) => (
                <button
                  key={i}
                  disabled={!!run.stream}
                  className="cut-version"
                  aria-pressed={run.index === i}
                  onClick={() => {
                    if (d.choose(i)) p.play()
                  }}
                >
                  <Thumb doc={draft} item={scenes(draft)[i] ?? scenes(draft)[0]} r={recipe} />
                  <span>
                    <b>
                      {'ABC'[i]}　{recipe.name}
                    </b>
                    <small>
                      {recipe.filter} · {recipe.title}
                    </small>
                  </span>
                  <small>{run.index === i && p.playing ? 'Playing' : duration(draft)}</small>
                  <Play size={13} />
                </button>
              ))}
              <div className="cut-row">
                <button disabled={!!run.stream} onClick={() => d.more(scope)}>
                  Try 3 more
                </button>
                <button disabled={!!run.stream} onClick={() => d.ask('Keep A’s title and music. Use B’s pacing.', scope)}>
                  A’s look + B’s pace
                </button>
              </div>
            </>
          )}
          <div role="status">
            {run.stream
              ? (run.paused || run.before ? 'Paused' : 'Editing now') +
                ' · ' +
                run.step +
                (run.step === 1 ? ' change' : ' changes')
              : run.label + ' · ' + duration(doc) + ' → ' + duration(run.draft)}
          </div>
          {run.recipe && !run.beats && run.recipe.beats && (
            <small>No beat grid detected. Using shot timing.</small>
          )}
          {run.stream && <progress aria-label="Updating preview" className="cut-progress" />}
          {run.frame && (
            <small>
              {clock(run.frame.at)} – {clock(run.frame.until)}　{run.frame.label}
            </small>
          )}
          <div className="cut-row">
            {run.stream ? (
              <button disabled={run.before} onClick={d.toggle}>
                {run.paused ? 'Resume' : 'Pause edits'}
              </button>
            ) : (
              <>
                <button className="cut-keep" disabled={run.before} onClick={keep}>
                  Keep edit
                </button>
                <button
                  disabled={run.before}
                  onClick={() => {
                    p.seek(run.frame?.at ?? 0)
                    p.play()
                  }}
                >
                  Play changes
                </button>
              </>
            )}
            <button onClick={d.compare}>{run.before ? 'Back to preview' : 'Compare'}</button>
            <button onClick={d.stop}>{run.stream ? 'Stop' : 'Discard'}</button>
          </div>
        </>
      )}
      {d.error && <p role="alert">{d.error}</p>}
    </div>
  )
}
/** How a lock is named to the person: the same words in both modes. */
export const pinName = (doc: Doc, pin: Pin) =>
  pin === 'Mix'
    ? 'Music'
    : pin.startsWith('scene:')
      ? 'Scene ' + (scenes(doc).findIndex((i) => i.id === pin.slice(6)) + 1)
      : pin

/** Locks are shown and removable beside the timeline, so nothing is protected invisibly. */
export function PinChips({ d, doc }: { d: Director; doc: Doc }) {
  if (!d.pins.length) return null
  return (
    <span className="edit-pins" role="group" aria-label="Locked from AI changes">
      {d.pins.map((pin) => (
        <button key={pin} type="button" title="Remove this lock" onClick={() => d.lock(d.pins.filter((v) => v !== pin))}>
          <Lock size={11} /> {pinName(doc, pin)} <X size={11} />
        </button>
      ))}
    </span>
  )
}

export function Scope({ d, doc, scope, select }: Omit<Props, 'styles'>) {
  const shot = doc.items.find((i) => i.id === scope)
  const options: Pin[] = scope ? [...protections, ('scene:' + scope) as Pin] : [...protections]
  const name = (pin: Pin) => pinName(doc, pin)
  return (
    <div className="cut-row cut-scope">
      {shot && (
        <button type="button" onClick={() => select(null)}>
          {sceneName(doc, shot)} · {clock(shot.start)} <X size={12} />
        </button>
      )}
      {d.pins.map((pin) => (
        <button key={pin} type="button" onClick={() => d.lock(d.pins.filter((v) => v !== pin))}>
          <Lock size={11} />
          {name(pin)} <X size={12} />
        </button>
      ))}
      <select
        aria-label="Lock elements"
        value=""
        disabled={!!d.run?.stream}
        onChange={(e) => d.lock([...d.pins, e.target.value as Pin])}
      >
        <option disabled value="">
          Lock…
        </option>
        {options
          .filter((pin) => !d.pins.includes(pin))
          .map((pin) => (
            <option value={pin} key={pin}>
              {name(pin)}
            </option>
          ))}
      </select>
    </div>
  )
}

export function PreviewActions({ d }: { d: Director }) {
  const r = d.run
  if (!r) return null
  return (
    <>
      <button onClick={d.compare} title={r.before ? 'Show preview' : 'Before this edit'} aria-label={r.before ? 'Show preview' : 'Before this edit'}>
        <History size={14} />
        <span className="preview-action-label">{r.before ? 'Show preview' : 'Before this edit'}</span>
      </button>
      {r.recipe && !r.stream && (
        <button disabled={r.before} onClick={() => d.open('Save')} title="Save as preset" aria-label="Save as preset">
          <BookmarkPlus size={14} /> <span className="preview-action-label">Save as preset</span>
        </button>
      )}
    </>
  )
}

export function Strip({
  d,
  doc,
  scope,
  styles,
  select,
  history,
  add,
  transcribe,
  picked,
  onPickWord,
  only,
}: {
  /** Show just the transcript, as the pane of its own. */
  only?: boolean
  history: readonly Doc[]
  add: () => void
  transcribe: (id: string) => void
  /** Words picked on the timeline's word track, as a time range; shown selected here too. */
  picked?: { start: number; end: number } | null
  onPickWord?: (start: number, extend: boolean) => void
} & Props) {
  const { open, playback: p, run } = d
  // The transcript pane always shows the words, whatever the preview strip was last on.
  const tab = only ? 'Transcript' : d.tab
  const shots = useMemo(() => scenes(doc), [doc])
  const [expanded, expand] = useState(false)
  const [editing, edit] = useState<Recipe>()
  const [name, rename] = useState('')
  const [saved, reload] = useState(presets)
  const [status, note] = useState('')
  useEffect(() => {
    note('')
    expand(false)
    edit(undefined)
    rename(run?.recipe?.name ?? '')
    reload(presets())
  }, [tab, run?.recipe])
  const store = (list: Recipe[]) => {
    try {
      localStorage.setItem(presetKey, JSON.stringify(list))
      reload(presets())
      edit(undefined)
      open('My presets')
      note('')
    } catch {
      note('Could not write presets on this device.')
    }
  }
  const save = () => {
    const r = editing ?? run?.recipe
    if (!r || !name.trim()) return
    if (saved.some((a) => a !== editing && a.name.toLowerCase() === name.trim().toLowerCase())) {
      note('That name is taken.')
      return
    }
    if (saved.length >= 30 && !editing) {
      note('Remove a preset first.')
      return
    }
    store([{ ...r, name: name.trim(), category: 'Saved' }, ...saved.filter((a) => a !== editing)])
  }
  const words = useMemo(
    () => (tab === 'Transcript' ? doc.tracks.flatMap((t) => trackWords(doc, t.id)).sort((a, b) => a.start - b.start) : []),
    [doc, tab],
  )
  const current = shots.find((i) => p.time >= i.start && p.time < i.start + i.length)
  const [find, setFind] = useState('')
  const [hit, setHit] = useState(-1)
  const matches = only ? findMatches(words, find) : []
  const goTo = (step: number) => {
    if (!matches.length) return
    const next = hit < 0 ? 0 : (hit + step + matches.length) % matches.length
    setHit(next)
    const word = words[matches[next]]
    onPickWord?.(word.start, false)
    p.seek(word.start)
  }
  const library = tab === 'My presets' ? saved : recipes
  return (
    <div className={'cut-strip' + (expanded ? ' expanded' : '')}>
      {!only && <div className="cut-tabs">
        {(styles ? ['Styles', 'My presets', 'Transcript'] : ['Transcript']).map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => open(t)}>
            {t}
            {t === 'Scenes' ? '　' + shots.length : ''}
          </button>
        ))}
        {styles && (
          <button className="cut-reference" onClick={() => open('Reference')}>
            Match a reference
          </button>
        )}
        {tab === 'Styles' && <button onClick={() => expand(!expanded)}>{expanded ? 'Collapse' : 'Browse all'}</button>}
      </div>}
      {only && words.length > 0 && <div className="cut-find">
        <input type="search" aria-label="Find words" placeholder="Find words" value={find}
          onChange={(e) => { setFind(e.target.value); setHit(-1) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); goTo(e.shiftKey ? -1 : 1) } }} />
        <small role="status">{find.trim() ? (matches.length ? `${Math.max(hit, 0) + 1} of ${matches.length}` : 'No matches') : 'Click a word, Shift-click to stretch, Delete to cut'}</small>
      </div>}
      <div className="cut-items">
        {tab === 'Scenes' &&
          (shots.length ? (
            shots.map((i, n) => (
              <button
                key={i.id}
                aria-pressed={scope === i.id}
                className={'cut-tile' + (current === i ? ' current' : '')}
                onClick={() => {
                  select(i.id === scope ? null : i.id)
                  p.seek(i.start)
                }}
              >
                <Thumb doc={doc} item={i} />
                <time>{clock(i.start)}</time>
                <span>
                  {n + 1}　{sceneName(doc, i)}
                </span>
              </button>
            ))
          ) : (
            <button disabled={!!run} onClick={add}>
              Add media
            </button>
          ))}
        {tab === 'Transcript' && (
          <div className="cut-words">
            {words.length
              ? words.map((w, i) => (
                  <button
                    key={i}
                    className={picked && w.start >= picked.start - 1e-6 && w.end <= picked.end + 1e-6 ? 'picked' : undefined}
                    aria-pressed={p.time >= w.start && p.time < w.end}
                    onClick={(e) => {
                      onPickWord?.(w.start, e.shiftKey)
                      p.seek(w.start)
                    }}
                  >
                    {w.text}
                  </button>
                ))
              : doc.media.some((m) => m.kind === 'video')
                ? doc.media
                    .filter((m) => m.kind === 'video')
                    .map((m) => (
                      <button disabled={!!run} key={m.id} onClick={() => transcribe(m.id)}>
                        Transcribe {m.name}
                      </button>
                    ))
                : 'Add a video with speech to use the transcript.'}
          </div>
        )}
        {tab === 'History' &&
          (!history.length
            ? 'Accepted changes will appear here.'
            : history
                .slice(-12)
                .reverse()
                .map((v, i) => (
                  <button
                    key={i}
                    disabled={!!run}
                    className="cut-tile"
                    onClick={() => d.revisit(v, 'Version ' + (history.length - i))}
                  >
                    <Thumb doc={v} item={scenes(v)[0]} />
                    Version {history.length - i} · {duration(v)}
                  </button>
                )))}
        {styles && tab === 'Reference' && <ReferenceStyle preview={(r) => d.style(r, scope)} />}
        {styles && (tab === 'Save' || editing) && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <input aria-label="Preset name" maxLength={60} value={name} onChange={(e) => rename(e.target.value)} />
            <button disabled={!name.trim() || (!editing && !run?.recipe)}>Save preset</button>
            <button
              type="button"
              onClick={() => {
                edit(undefined)
                open('Scenes')
              }}
            >
              Cancel
            </button>
          </form>
        )}
        {status && <span role="alert">{status}</span>}
        {styles &&
          !editing &&
          (tab === 'Styles' || tab === 'My presets') &&
          (!library.length
            ? 'Preview a style and save it as a preset to use it here.'
            : library.map((r, i) => (
                <div key={r.name} className="cut-style">
                  <button
                    className="cut-tile"
                    title={'Preview ' + r.name}
                    aria-pressed={run?.recipe?.name === r.name}
                    onClick={() => d.style(r, scope)}
                  >
                    <Thumb doc={doc} item={shots[i % shots.length]} r={r} />
                    <em className={'look-' + (i % 4)}>
                      {['Journey', 'PULSE', 'THE STORY', 'Day one', 'GO!', 'S T I L L'][i % 6]}
                    </em>
                    <span>{r.name}</span>
                  </button>
                  {tab === 'My presets' && (
                    <div>
                      <button
                        onClick={() => {
                          edit(r)
                          rename(r.name)
                        }}
                      >
                        Rename
                      </button>
                      <button
                        onClick={() => {
                          if (confirm('Delete ' + r.name + '?')) store(saved.filter((a) => a !== r))
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              )))}
      </div>
    </div>
  )
}
