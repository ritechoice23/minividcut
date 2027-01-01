// Fonts from a file. Their name begins with Own- and has only letters, digits and dashes, so it can
// stand in a font setting and can never be taken for an installed font.

export type OwnFont = { name: string; path: string }
export const MAX_OWN_FONTS = 20
export const isOwnFont = (name: string) => /^Own-[A-Za-z0-9-]{1,60}$/.test(name)
/** The name a font file gets in the settings. */
export const fontName = (file: string) => `Own-${file.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'Font'}`
/** What the person reads for it. */
export const fontLabel = (name: string) => isOwnFont(name) ? name.slice(4).replaceAll('-', ' ') : name
export function readFonts(raw: unknown): OwnFont[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const fonts = raw.slice(0, MAX_OWN_FONTS).flatMap((entry): OwnFont[] => {
    const { name, path } = (entry ?? {}) as Record<string, unknown>
    return typeof name === 'string' && isOwnFont(name) && typeof path === 'string' && /\.(ttf|otf|woff2)$/i.test(path) && path.length <= 1000 ? [{ name, path }] : []
  }).filter((font, at, all) => all.findIndex(other => other.name === font.name) === at)
  return fonts.length ? fonts : undefined
}
/** The fonts of an edit with more added. One of the same name gives way to the new file. */
export const withFonts = (old: readonly OwnFont[] | undefined, more: readonly OwnFont[]): OwnFont[] => [...(old ?? []).filter(font => !more.some(other => other.name === font.name)), ...more].slice(-MAX_OWN_FONTS)
