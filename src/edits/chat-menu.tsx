import { Copy, CornerDownLeft, Eraser, SquareDashedMousePointer } from 'lucide-react'
import type { MouseEvent } from 'react'
import type { MenuState } from '../ContextMenu'
import { groups, keepsSystemMenu } from './edit-menus'

/** What a right-click offers on a message, and on the empty part of the chat. */
export function chatMenu(event: MouseEvent, { reuse, clear, empty }: { reuse: (text: string) => void; clear: () => void; empty: boolean }): MenuState | undefined {
  const target = event.target as HTMLElement
  if (keepsSystemMenu(target)) return undefined
  const line = target.closest<HTMLElement>('[data-message]')
  const text = line?.innerText.trim() ?? ''
  const mine = !!line?.classList.contains('me')
  return { x: event.clientX, y: event.clientY, title: line ? (mine ? 'Your message' : 'Answer') : 'Chat', items: groups(
    text ? [
      { label: mine ? 'Copy the message' : 'Copy the answer', icon: <Copy size={14} />, run: () => void navigator.clipboard.writeText(text) },
      { label: 'Select its text', icon: <SquareDashedMousePointer size={14} />, run: () => window.getSelection()?.selectAllChildren(line!) },
      mine && { label: 'Ask again…', icon: <CornerDownLeft size={14} />, run: () => reuse(text) },
    ] : [],
    [{ label: 'Clear the chat…', icon: <Eraser size={14} />, danger: true, disabled: empty, run: () => { if (window.confirm('Clear this chat? The edit stays as it is.')) clear() } }],
  ) }
}
