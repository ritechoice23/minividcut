// What an issue filed from the app looks like, and how many may be filed.

/** Reports from one address in an hour. */
export const EACH = 5
/** Reports from everyone in a day. */
export const ALL = 50

export const LABELS = { bug: 'bug', feature: 'enhancement' }

/** Breaks what GitHub turns into a mention, a reference or a link. The words still read the same. */
const quiet = text => text
  .replace(/@/g, '@\u200b')
  .replace(/#(?=\d)/g, '#\u200b')
  .replace(/\bGH-(?=\d)/gi, '$&\u200b')
  .replace(/:\/\//g, ':\u200b//')
  .replace(/\bwww\./gi, 'www\u200b.')

/** Markdown that shows the text exactly as it was typed. */
export const literal = text => quiet(text)
  .replace(/[!-/:-@[-`{-~]/g, '\\$&')
  .replace(/^[ \t]+/gm, space => '&nbsp;'.repeat(Math.min(space.length, 8)))

export function issue({ kind, title, details, steps, system }) {
  const parts = [literal(details)]
  if (kind === 'bug' && steps) parts.push('### Steps to make it happen again', literal(steps))
  parts.push('---', `_Sent from the app without a GitHub account${system ? `, from ${system}` : ''}._`)
  return { title: quiet(title), body: parts.join('\n\n'), labels: [LABELS[kind]] }
}
