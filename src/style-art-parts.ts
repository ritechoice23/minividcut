// What the scenes behind the edit styles are put together from.

export const fade = (id: string, stops: string, turn = 'x2="0" y2="1"') =>
  `<linearGradient id="${id}" x1="0" y1="0" ${turn}>${stops.split(' ').map((color, at, all) => `<stop offset="${at / (all.length - 1)}" stop-color="${color}"/>`).join('')}</linearGradient>`
export const glow = (id: string, color: string) =>
  `<radialGradient id="${id}"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`
export const sky = (stops: string, extra = '') => `<defs>${fade('s', stops)}${extra}</defs><rect width="320" height="180" fill="url(#s)"/>`
export const row = (count: number, draw: (at: number) => string) => Array.from({ length: count }, (_, at) => draw(at)).join('')
/** A person from the chest up, standing at x, with their shoulders resting on `floor`. */
export const person = (x: number, floor: number, size: number, coat: string, skin: string, hair: string) =>
  `<g transform="translate(${x} ${floor}) scale(${size})"><path d="M-34 0c0-26 14-36 34-36s34 10 34 36z" fill="${coat}"/><path d="M-7-46h14v14q-7 7-14 0z" fill="${skin}"/><ellipse cy="-58" rx="14" ry="17" fill="${skin}"/><path d="M-15-58c-2-18 8-24 16-23 10 0 17 8 14 23-3-8-7-12-12-13-7 1-15 3-18 13z" fill="${hair}"/></g>`

export type Scene = { art: string; /** Where the closer second shot looks: x, y and width of a 16:9 window. */ close: [number, number, number]; title: string; lines: [string, string] }
