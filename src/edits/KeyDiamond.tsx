import type { ReactNode } from 'react'
import { Diamond } from 'lucide-react'
import type { Item } from '../edit-doc.ts'
import { channelAt, channelOf, channelsFor, dropKeys, putKey, SAME_KEY } from '../edit-keys.ts'
import type { Props } from '../edit-properties'

/** Puts a diamond beside the control of a property: it sets or takes away a keyframe of just that property here. */
export function Keyed({ item, name, at, update, children }: {
  item: Item; name: string
  /** Seconds into the item. */
  at: number
  update: (props: Props, key?: string) => void
  children: ReactNode
}) {
  if (!channelsFor(item).includes(name)) return <>{children}</>
  const keys = item.props?.keys
  const here = !!keys?.[name]?.some(key => Math.abs(key.at - at) < SAME_KEY)
  const what = channelOf(name)!.label.toLowerCase()
  const label = here ? `Remove the keyframe for ${what}` : `Add a keyframe for ${what}`
  return <div className="keyed">{children}
    <button type="button" className={`key-diamond${keys?.[name]?.length ? ' moving' : ''}`} aria-pressed={here} aria-label={label} title={label}
      onClick={() => update({ keys: here ? dropKeys(keys, at, [name]) : putKey(keys, name, { at, v: channelAt(item, name, at) }) })}><Diamond size={11} aria-hidden="true" fill={here ? 'currentColor' : 'none'} /></button>
  </div>
}
