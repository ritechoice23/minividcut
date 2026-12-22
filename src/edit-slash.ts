// "/" in the AI box brings up the tools. What is typed after it narrows the list.

/** The words typed after "/", or null when the box is not asking for a tool. */
export function slashQuery(text: string): string | null {
  if (!text.startsWith('/') || text.includes('\n') || /^\/translate\s/i.test(text)) return null
  return text.slice(1).trim().toLowerCase()
}

/** The tools whose name or description holds every word typed, names that start with it first. */
export function slashMatches<T extends { name: string; hint: string }>(tools: readonly T[], query: string): T[] {
  const words = query.split(/\s+/).filter(Boolean)
  const found = tools.filter(tool => words.every(word => (tool.name + ' ' + tool.hint).toLowerCase().includes(word)))
  const first = (tool: T) => (tool.name.toLowerCase().startsWith(query) ? 0 : 1)
  return found.sort((a, b) => first(a) - first(b))
}

/** The language asked for by "/translate French"; empty when none was typed, null when it is another request. */
export function translateLanguage(text: string): string | null {
  const match = /^\/translate(?:\s+(.*))?$/i.exec(text.trim())
  return match ? (match[1] ?? '').trim().slice(0, 48) : null
}
