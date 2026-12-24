import { LoaderCircle, type LucideIcon } from 'lucide-react'
import './tool-rail.css'

export type RailItem = {
  id: string
  label: string
  icon: LucideIcon
  on: boolean
  onClick: () => void
  title?: string
  disabled?: boolean
  /** Work of this tool is running, so its icon turns. */
  busy?: boolean
  badge?: number
  /** The id of the panel it opens. */
  controls?: string
}

/** The slim column of tools down the left of Clips and Edits. Each one opens its panel beside it. */
export function ToolRail({ label, items, first }: {
  label: string
  items: readonly RailItem[]
  /** The tool set a little apart at the top: the one people start with. */
  first?: string
}) {
  return <nav className="tool-rail" aria-label={label}>
    {items.map(item => {
      const Icon = item.busy ? LoaderCircle : item.icon
      return <button type="button" key={item.id} id={`rail-${item.id}`} className={item.id === first ? 'first' : undefined} title={item.title}
        aria-pressed={item.on} aria-controls={item.controls} disabled={item.disabled} onClick={item.onClick}>
        <Icon size={18} className={item.busy ? 'spin' : undefined} aria-hidden="true" />
        <span>{item.label}</span>
        {item.badge !== undefined && <em>{item.badge}</em>}
      </button>
    })}
  </nav>
}
