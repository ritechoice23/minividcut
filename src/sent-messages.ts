// Up and Down in the message box go through what was sent before, newest first, as in a terminal.

/** Where the person is in what they sent. `draft` is what they were writing before they went back. */
export type Recall = { at: number; text: string; draft: string }
export type Caret = { start: number; end: number }

/** What was sent, oldest first. The same thing sent twice in a row counts once. */
export const sentMessages = (lines: readonly object[]): string[] =>
  lines.flatMap(line => 'who' in line && line.who === 'me' && 'text' in line && typeof line.text === 'string' && line.text ? [line.text] : [])
    .filter((text, index, all) => text !== all[index - 1])

/**
 * The message to show for one press, or null when the key should move the caret as usual. A message
 * that was changed after it came back is a draft of its own, so it is never lost.
 */
export function recallMessage(sent: readonly string[], now: Recall | null, text: string, caret: Caret, step: 'up' | 'down'): Recall | null {
  const back = now && now.text === text && sent[now.at] === text ? now : null
  if (caret.start !== caret.end) return null
  if (step === 'down') {
    if (!back || caret.end !== text.length) return null
    const at = back.at + 1
    return at < sent.length ? { ...back, at, text: sent[at] } : { ...back, at, text: back.draft }
  }
  // Inside a text of several lines, Up goes up a line.
  const edge = caret.start === 0 || (caret.end === text.length && (!!back || !text.includes('\n')))
  const at = (back ? back.at : sent.length) - 1
  return edge && at >= 0 ? { at, text: sent[at], draft: back ? back.draft : text } : null
}
