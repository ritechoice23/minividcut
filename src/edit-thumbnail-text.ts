/** Letters smaller than this cannot be read when the thumbnail is shown on a phone, about 170 points wide. */
export const SMALLEST = 76
const LARGEST = 150

/** The largest letters, and the lines, with which a title fits a box. Lines are filled evenly. */
export function fitTitle(title: string, width: number, height: number, measure: (text: string, size: number) => number): { lines: string[]; size: number } {
  const words = title.trim().split(/\s+/).filter(Boolean)
  for (let size = LARGEST; ; size -= 4) {
    const lines: string[] = []
    for (const word of words) {
      const longer = lines.length ? `${lines[lines.length - 1]} ${word}` : word
      if (lines.length && measure(longer, size) <= width) lines[lines.length - 1] = longer
      else lines.push(word)
    }
    const fits = lines.every(line => measure(line, size) <= width) && lines.length * size * 1.08 <= height
    if (fits) return { lines, size }
    if (size - 4 < SMALLEST) throw Error('These words are too long to read on a phone. Use fewer or shorter ones.')
  }
}
