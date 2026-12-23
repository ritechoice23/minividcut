import { useEffect, useRef, useState } from 'react'

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** How much of a text is written out so far. It keeps up with what arrives, whether that comes word by word or all at once. */
function useWriting(text: string, live: boolean) {
  const [shown, show] = useState(live && !calm() ? 0 : text.length)
  const goal = useRef(text)
  const at = useRef(shown)
  // An answer that is begun again is written again.
  if (shown && !text.startsWith(goal.current.slice(0, Math.min(goal.current.length, text.length, shown)))) { at.current = 0; show(0) }
  goal.current = text
  const behind = shown < text.length
  useEffect(() => {
    if (!behind) return
    let frame = 0
    let last = performance.now()
    const step = (now: number) => {
      const left = Math.max(0, goal.current.length - at.current)
      // Faster the more there is to catch up with, so it is never more than about two seconds behind.
      at.current += Math.min(left, (now - last) / 1000 * Math.max(90, left * 1.6))
      last = now
      show(Math.floor(at.current))
      if (at.current < goal.current.length) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [behind])
  // Whole words, so nothing changes place while a word is being written.
  const cut = behind ? text.slice(0, shown).replace(/\S+$/, '') : text
  return { cut, writing: behind }
}

const BULLET = /^\s*(?:[-•*]|(\d+)[.)])\s+/

/** What the assistant says, written out line by line while it works. Lists get their marks. */
export function StreamText({ text, live = false, className = '' }: { text: string; live?: boolean; className?: string }) {
  const { cut, writing } = useWriting(text, live)
  // Only text that is being written has its words faded in, one by one.
  const moving = useRef(live).current
  return <div className={`stream-text ${className}`}>
    <span className="sr-only" aria-live="off">{text}</span>
    <div aria-hidden="true">
      {cut.split('\n').map((line, at, all) => {
        const mark = line.match(BULLET)
        const said = mark ? line.slice(mark[0].length) : line
        if (!said.trim() && at === all.length - 1) return null
        return <p key={at} className={mark ? 'listed' : said.trim() ? undefined : 'gap'} data-mark={mark ? mark[1] ? `${mark[1]}.` : '•' : undefined}>
          {moving ? said.split(/(?<=\s)/).map((word, index) => <span key={index}>{word}</span>) : said}
          {writing && at === all.length - 1 && <i className="stream-caret" />}
        </p>
      })}
    </div>
  </div>
}
