import { useState } from 'react'
import {
  Captions,
  FolderOpen,
  Music2,
  Type,
  WandSparkles,
  Blend,
  SlidersHorizontal,
  Sticker,
  PanelsTopLeft,
  Heart,
  Search,
} from 'lucide-react'
import { captions, filters, stickers, symbols, titles } from './edit-properties'
import { recipes } from './edit-styles'
import { EFFECTS, TRANSITIONS, type EditDocument, type Item, isVisual } from './edit-doc'
import { mediaUrl } from './edit-url'

const tabs = {
  Media: FolderOpen,
  Styles: PanelsTopLeft,
  Audio: Music2,
  Text: Type,
  Captions,
  Effects: WandSparkles,
  Transitions: Blend,
  Filters: SlidersHorizontal,
  Stickers: Sticker,
}
export type Shelf = keyof typeof tabs
export type PickAsset = (tab: Shelf, label: string) => void
export function EditRail({ tab, choose }: { tab: Shelf; choose: (name: Shelf) => void }) {
  return (
    <nav className="studio-rail" aria-label="Edit library">
      {(Object.keys(tabs) as Shelf[]).map((name) => {
        const Icon = tabs[name]
        return (
          <button type="button" key={name} aria-pressed={name === tab} onClick={() => choose(name)}>
            <Icon size={20} />
            {name}
          </button>
        )
      })}
    </nav>
  )
}
export function EditShelf({
  tab,
  doc,
  item,
  pick,
  add,
  transcribe,
}: {
  tab: Shelf
  doc: EditDocument
  item?: Item
  pick: PickAsset
  add: () => void
  transcribe: (id: string) => void
}) {
  const [query, search] = useState('')
  const [category, filter] = useState('All')
  const [saved, setSaved] = useState<string[]>(() => {
    try {
      const list = JSON.parse(localStorage.getItem('minividcut.saved.' + tab) ?? '[]')
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  })
  const visual = item && isVisual(item) ? item : doc.items.find(isVisual)
  const source = doc.media.find((m) => m.id === visual?.media)
  const video =
    doc.media.find((m) => m.id === visual?.media && m.kind === 'video') ?? doc.media.find((m) => m.kind === 'video')
  const list =
    tab === 'Styles'
      ? recipes.map((s) => s.name)
      : tab === 'Text'
        ? titles
        : tab === 'Captions'
          ? captions
          : tab === 'Stickers'
            ? stickers
            : tab === 'Filters'
              ? Object.keys(filters)
              : tab === 'Effects'
                ? EFFECTS.map((e) => e.label)
                : TRANSITIONS.map((t) => t.label)
  const match = (name: string) => name.toLowerCase().includes(query.toLowerCase())
  const sound = doc.media.filter((m) => m.kind === 'audio' && match(m.name))
  return (
    <div className="edit-panel-body studio-shelf">
      <header>
        <b>{tab}</b>
        <button
          className="icon-button compact"
          title="Favorites"
          aria-pressed={category === 'Saved'}
          onClick={() => filter(category === 'Saved' ? 'All' : 'Saved')}
        >
          <Heart size={16} />
        </button>
      </header>
      {tab === 'Text' && (
        <button className="button primary" onClick={() => pick(tab, 'Bold')}>
          + Add text
        </button>
      )}
      {tab === 'Captions' && video && (
        <button
          className="button primary"
          onClick={() => (video.transcript.length ? pick(tab, 'Highlight') : transcribe(video.id))}
        >
          {video.transcript.length ? 'Highlight speech' : 'Generate captions'}
        </button>
      )}
      <label className="studio-search">
        <Search size={15} />
        <input
          type="search"
          placeholder={'Search ' + tab.toLowerCase()}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      {tab === 'Audio' ? (
        <>
          <button className="button outline" onClick={add}>
            + Import audio
          </button>
          {!sound.length && (
            <p className="edit-hint">Import music, sound effects or a voiceover. Preview a track here before adding it.</p>
          )}
          {sound.map((m) => (
            <div className="studio-sound" key={m.id}>
              <button className="text-button" onClick={() => pick(tab, m.id)}>
                + {m.name}
              </button>
              <audio controls preload="metadata" src={mediaUrl(m.path)} />
            </div>
          ))}
        </>
      ) : (
        <>
          {tab === 'Styles' && (
            <div className="studio-pills">
              {['All', 'Travel', 'Social', 'Story'].map((s) => (
                <button key={s} aria-pressed={category === s} onClick={() => filter(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}
          {category === 'Saved' && <small>Favorites</small>}
          <div className="studio-tiles">
            {list.map((label, j) => {
              if (
                !match(label) ||
                (category === 'Saved'
                  ? !saved.includes(label)
                  : tab === 'Styles' && category !== 'All' && recipes[j].category !== category)
              )
                return null
              const look = tab === 'Styles' ? recipes[j].filter : label
              const effect = tab === 'Effects' ? EFFECTS[j].kind : null
              const selected =
                tab === 'Effects'
                  ? visual?.effects.includes(EFFECTS[j].kind)
                  : tab === 'Transitions'
                    ? visual?.transition?.kind === TRANSITIONS[j].kind
                    : [item?.props?.title, item?.props?.filter, item?.props?.sticker, item?.props?.caption].includes(label)
              const usePhoto = source && !['Stickers', 'Text'].includes(tab)
              const css =
                filters[look as keyof typeof filters] ??
                (effect === 'black-white'
                  ? 'grayscale(1)'
                  : effect === 'colour-pop'
                    ? 'saturate(1.8)'
                    : effect === 'glow'
                      ? 'brightness(1.45) blur(1px)'
                      : '')
              const url = usePhoto ? mediaUrl(source.previewPath || source.path) : ''
              return (
                <div key={label} className="studio-tile">
                  <button
                    aria-pressed={!!selected}
                    onClick={() => pick(tab, label)}
                    title={tab === 'Styles' ? 'Preview ' + label : label}
                  >
                    <span className={'studio-sample ' + (effect ?? '')} style={{ filter: css }}>
                      {usePhoto &&
                        (source.kind === 'image' ? (
                          <img src={url} alt="" />
                        ) : (
                          <video muted preload="metadata" src={url + '#t=' + (0.15 + (source.duration * (j % 7)) / 8)} />
                        ))}
                      {tab === 'Transitions' && <span className={'studio-transition ' + TRANSITIONS[j].kind} />}
                      {tab === 'Stickers' ? (
                        j === 0 ? (
                          <strong className="stamp">
                            DOLOMITES
                            <br />⛰<br />
                            ITALIA
                          </strong>
                        ) : (
                          <strong>{symbols[j]}</strong>
                        )
                      ) : ['Text', 'Captions', 'Styles'].includes(tab) ? (
                        <b className={'sample-' + (tab === 'Styles' ? recipes[j].title : label).split(' ')[0]}>
                          {tab === 'Captions' ? 'Stay wild' : tab === 'Text' ? 'Alpine' : label}
                        </b>
                      ) : !usePhoto ? (
                        <Blend size={24} />
                      ) : null}
                      {tab === 'Styles' && <small>▶ Preview</small>}
                    </span>
                    {label}
                  </button>
                  <button
                    className="studio-heart"
                    aria-label={'Favorite ' + label}
                    aria-pressed={saved.includes(label)}
                    onClick={() => {
                      const next = saved.includes(label) ? saved.filter((s) => s !== label) : [...saved, label]
                      setSaved(next)
                      try {
                        localStorage.setItem('minividcut.saved.' + tab, JSON.stringify(next))
                      } catch {
                        /* keep this session */
                      }
                    }}
                  >
                    <Heart size={12} />
                  </button>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
