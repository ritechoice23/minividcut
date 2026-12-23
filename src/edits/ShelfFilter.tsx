import { Search } from 'lucide-react'

/** Search and family buttons above a long list of tiles. */
export function ShelfFilter({ what, families, family, choose, query, search }: {
  what: string; families: readonly string[]; family: string; choose: (family: string) => void; query: string; search: (query: string) => void
}) {
  return <div className="look-filter">
    <label className="shelf-find"><Search size={14} aria-hidden="true" />
      <input type="search" placeholder={`Search ${what}`} aria-label={`Search ${what}`} value={query} onChange={event => search(event.target.value)} /></label>
    {families.length > 1 && <div className="look-families" role="group" aria-label={`Kinds of ${what}`}>
      {['All', ...families].map(name => <button type="button" key={name} aria-pressed={family === name} onClick={() => choose(name)}>{name}</button>)}
    </div>}
  </div>
}
