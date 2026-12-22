// The pictures behind the edit styles. Every scene is drawn here for MiniVidCut, so there is
// nothing to download, credit or license, and each one suits the style it stands for.

const fade = (id: string, stops: string, turn = 'x2="0" y2="1"') =>
  `<linearGradient id="${id}" x1="0" y1="0" ${turn}>${stops.split(' ').map((color, at, all) => `<stop offset="${at / (all.length - 1)}" stop-color="${color}"/>`).join('')}</linearGradient>`
const glow = (id: string, color: string) =>
  `<radialGradient id="${id}"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`
const sky = (stops: string, extra = '') => `<defs>${fade('s', stops)}${extra}</defs><rect width="320" height="180" fill="url(#s)"/>`
const row = (count: number, draw: (at: number) => string) => Array.from({ length: count }, (_, at) => draw(at)).join('')
/** A person from the chest up, standing at x, with their shoulders resting on `floor`. */
const person = (x: number, floor: number, size: number, coat: string, skin: string, hair: string) =>
  `<g transform="translate(${x} ${floor}) scale(${size})"><path d="M-34 0c0-26 14-36 34-36s34 10 34 36z" fill="${coat}"/><path d="M-7-46h14v14q-7 7-14 0z" fill="${skin}"/><ellipse cy="-58" rx="14" ry="17" fill="${skin}"/><path d="M-15-58c-2-18 8-24 16-23 10 0 17 8 14 23-3-8-7-12-12-13-7 1-15 3-18 13z" fill="${hair}"/></g>`

type Scene = { art: string; /** Where the closer second shot looks: x, y and width of a 16:9 window. */ close: [number, number, number]; title: string; lines: [string, string] }

const scenes: Record<string, Scene> = {
  'Travel film': {
    title: 'The long way', lines: ['We left before sunrise', 'and took the long way home'], close: [96, 40, 170],
    art: sky('#2f3f6b #b9657a #f6b26b #ffe1a1', glow('g', '#fff3c4')) +
      '<circle cx="214" cy="78" r="60" fill="url(#g)"/><circle cx="214" cy="78" r="15" fill="#fff6d8"/>' +
      '<path d="M0 98l42-34 30 22 46-46 52 50 34-22 44 30 32-20 40 28v74H0z" fill="#6b4a6b"/><path d="M118 40l-15 15 9 5 7-6 8 7 9-4z" fill="#f4d9d0"/>' +
      '<path d="M0 122l60-26 60 22 70-26 60 24 70-20v84H0z" fill="#40344f"/><path d="M0 142q90-26 170-10t150-6v54H0z" fill="#241f30"/>' +
      '<path d="M120 180q22-24 48-30t20-12q-4-8-24-10 40 0 42 12t-22 18q-22 8-8 22z" fill="#55506a"/><path d="M146 178q14-16 34-22M186 148q8-5 6-10" fill="none" stroke="#ffe1a1" stroke-width="1.6" stroke-dasharray="6 5"/>',
  },
  'Beat sync': {
    title: 'Drop in', lines: ['Wait for the drop', 'now everybody move'], close: [70, 50, 180],
    art: sky('#12052e #3a0d63 #7a1577', glow('g', '#ff5fd2')) +
      row(5, at => `<path d="M${40 + at * 60} 0L${(at * 83) % 320 - 26} 150h52z" fill="${['#5ff2ff', '#ff5fd2', '#ffe45f', '#8a7bff', '#5ff2ff'][at]}" opacity=".28"/>`) +
      '<circle cx="160" cy="96" r="80" fill="url(#g)" opacity=".7"/>' +
      row(22, at => { const tall = 14 + ((at * 37) % 46); return `<rect x="${18 + at * 13}" y="${116 - tall}" width="8" height="${tall}" rx="2" fill="${at % 3 ? '#5ff2ff' : '#ffe45f'}" opacity=".85"/>` }) +
      '<path d="M128 116h64v12h-64z" fill="#0b0320"/>' + person(160, 118, .62, '#0b0320', '#0b0320', '#0b0320') +
      row(15, at => `<g fill="#0b0320"><circle cx="${8 + at * 22}" cy="${150 + (at % 3) * 6}" r="9"/><path d="M${-4 + at * 22} 180v-14q12-12 24 0v14z"/>${at % 2 ? `<path d="M${14 + at * 22} 168l5-34 5 2-3 34z"/>` : ''}</g>`),
  },
  Documentary: {
    title: 'The keeper', lines: ['For ninety years the light', 'never once went out'], close: [150, 14, 160],
    art: sky('#51687a #8fa3ab #cfd4cb', glow('g', '#fff2c0')) +
      '<path d="M0 116h320v64H0z" fill="#4c6470"/><path d="M0 122q40-5 80 0t80 0 80 0 80 0M0 136q40-5 80 0t80 0 80 0 80 0" stroke="#8ea4ab" stroke-width="1.5" fill="none" opacity=".6"/>' +
      '<circle cx="236" cy="46" r="52" fill="url(#g)" opacity=".85"/><path d="M236 46L60 22v34z" fill="#fff2c0" opacity=".3"/>' +
      '<path d="M320 90q-44 2-64 16-30 4-48 30-20 14-26 44h138z" fill="#2c3438"/><path d="M225 62h22l7 52h-36z" fill="#e8e4d8"/><path d="M223 76h26l2 12h-30z" fill="#a34434"/><path d="M226 40h20v20h-20z" fill="#fff2c0"/><path d="M222 40l14-12 14 12zM221 59h30v5h-30z" fill="#3a2a28"/>' +
      '<path d="M262 96h34v20h-34z" fill="#cfc8b8"/><path d="M258 97l21-14 21 14z" fill="#7a3a2e"/><path d="M60 60q6-6 11 0 5-6 11 0M96 44q5-5 9 0 4-5 9 0" fill="none" stroke="#2c3438" stroke-width="1.8"/>',
  },
  'Daily vlog': {
    title: 'Slow Tuesday', lines: ['Coffee first', 'then we will see about the rest'], close: [120, 70, 150],
    art: sky('#f2dcc3 #e8c4a2', fade('w', '#bfe3ee #f7f0d9') + fade('t', '#a8693f #7d4a2b')) +
      '<rect x="30" y="14" width="150" height="102" rx="3" fill="#fffaf0"/><rect x="37" y="21" width="66" height="88" fill="url(#w)"/><rect x="108" y="21" width="65" height="88" fill="url(#w)"/><path d="M37 92q26-22 66-6v23H37zM108 88q34-16 65 4v17h-65z" fill="#8fb58a"/>' +
      '<path d="M236 0v34" stroke="#6b4a35" stroke-width="2"/><path d="M212 52q0-20 24-20t24 20z" fill="#d96f4e"/><ellipse cx="236" cy="53" rx="13" ry="3" fill="#fff3c4"/>' +
      '<rect y="128" width="320" height="52" fill="url(#t)"/><path d="M262 82h34l-5 46h-24z" fill="#e9e2d6"/>' +
      row(7, at => `<path d="M279 84q${-34 + at * 11} ${-20 - (at % 2) * 12} ${-40 + at * 13} ${-46 + Math.abs(at - 3) * 12}q${14 - at * 2} 14 ${40 - at * 13} ${46 - Math.abs(at - 3) * 12}" fill="${at % 2 ? '#5d8a58' : '#79a86c'}"/>`) +
      '<ellipse cx="188" cy="146" rx="38" ry="7" fill="#fffaf0"/><path d="M166 112h44q0 32-22 32t-22-32z" fill="#fffdf7"/><path d="M210 118q15-2 13 9t-17 9" fill="none" stroke="#fffdf7" stroke-width="5"/><ellipse cx="188" cy="112" rx="22" ry="5" fill="#6b3f26"/><path d="M180 102q-7-9 0-17t0-16M194 102q-7-9 0-17t0-16" fill="none" stroke="#fff" stroke-width="2.5" opacity=".7"/><path d="M62 150l58-10 12 14-60 12z" fill="#d96f4e"/><path d="M66 149l54-9 2 2-55 10z" fill="#fff6e8"/>',
  },
  'Fast cuts': {
    title: 'No brakes', lines: ['One line, one take', 'do not blink'], close: [104, 48, 150],
    art: sky('#1b2a6b #f0563d #ffb545') +
      row(9, at => `<rect x="${at * 38 - 8}" y="${40 + ((at * 29) % 44)}" width="32" height="110" fill="#241a45"/>${row(4, floor => `<rect x="${at * 38 - 2 + (floor % 2) * 12}" y="${52 + ((at * 29) % 44) + floor * 13}" width="6" height="5" fill="#ffd27a" opacity="${(at + floor) % 3 ? .9 : .25}"/>`)}`) +
      '<path d="M0 140h320v40H0z" fill="#171029"/><path d="M0 180h96q40-2 74-40h150v40z" fill="#3a2b63"/><path d="M96 180q40-2 74-40" fill="none" stroke="#5ff2ff" stroke-width="3"/>' +
      row(6, at => `<path d="M${10 + at * 9} ${62 + at * 14}h${70 - at * 6}" stroke="#fff" stroke-width="2" opacity=".55"/>`) +
      '<g transform="translate(178 86) rotate(-22)"><path d="M-30 32h58" stroke="#ffe600" stroke-width="5" stroke-linecap="round"/><circle cx="-19" cy="38" r="4" fill="#fff"/><circle cx="17" cy="38" r="4" fill="#fff"/><path d="M-14 30l4-20 18-8 12 12-4 16" fill="none" stroke="#0e0a1c" stroke-width="9" stroke-linejoin="round" stroke-linecap="round"/><path d="M4 2l4-26" stroke="#ff3d6e" stroke-width="15" stroke-linecap="round"/><path d="M6-22l-26 6M9-20l22-14" stroke="#ff3d6e" stroke-width="6" stroke-linecap="round"/><circle cx="13" cy="-42" r="9" fill="#e8b08a"/><path d="M3-44q2-12 13-10 9 2 8 10z" fill="#ffe600"/></g>',
  },
  'Quiet moments': {
    title: 'Still water', lines: ['Nobody spoke', 'and nobody needed to'], close: [60, 40, 180],
    art: sky('#243750 #51708a #b9c4c0 #e9d9c4', glow('g', '#fffbe6')) +
      '<circle cx="110" cy="54" r="46" fill="url(#g)"/><circle cx="110" cy="54" r="13" fill="#fffbe6"/><path d="M0 104q50-28 100-10t90-16 130 20v10H0z" fill="#5a7484"/><path d="M0 108q80-14 160-6t160-8v14H0z" fill="#3a5162"/>' +
      '<rect y="106" width="320" height="74" fill="#8fa5ab"/><path d="M0 106h320v10q-80 14-160 4T0 122z" fill="#4b6575" opacity=".7"/>' +
      row(7, at => `<rect x="${98 - at * 2}" y="${114 + at * 9}" width="${24 + at * 4}" height="2.4" rx="1" fill="#fffbe6" opacity="${.8 - at * .1}"/>`) +
      '<path d="M186 142h62q-6 13-18 13h-27q-12 0-17-13z" fill="#2b2f38"/><path d="M216 142v-14" stroke="#2b2f38" stroke-width="6" stroke-linecap="round"/><circle cx="216" cy="122" r="5" fill="#2b2f38"/><path d="M182 157h70" stroke="#e9eee9" stroke-width="1.2" opacity=".6"/>' +
      row(12, at => `<path d="M${270 + at * 5} 180q${(at % 3) * 4 - 6} -40 ${(at % 4) * 4 - 4} ${-60 - (at % 5) * 9}" fill="none" stroke="#27343a" stroke-width="2"/><ellipse cx="${270 + at * 5 + (at % 4) * 4 - 4}" cy="${118 - (at % 5) * 9}" rx="2.4" ry="7" fill="#4a3a30"/>`),
  },
  'Podcast studio': {
    title: 'Episode 12', lines: ['So what did you do next', 'honestly, I panicked'], close: [84, 24, 160],
    art: sky('#1d2430 #2f3a48', glow('g', '#ffb766') + fade('m', '#e4e7ea #7d858d', 'x2="1" y2="0"')) +
      row(24, at => `<path d="M${(at % 8) * 40} ${Math.floor(at / 8) * 40}h40v40z" fill="#fff" opacity=".045"/>`) +
      '<circle cx="268" cy="58" r="78" fill="url(#g)" opacity=".75"/><path d="M254 58h28l8 26h-44z" fill="#ffd9a3"/><path d="M266 84h4v48h-4z" fill="#0f141b"/>' +
      person(66, 150, 1.05, '#4b6a78', '#c98f6b', '#241a17') + '<path d="M44 86q22-32 44 0" fill="none" stroke="#0f141b" stroke-width="5"/><rect x="40" y="82" width="9" height="17" rx="4" fill="#0f141b"/><rect x="83" y="82" width="9" height="17" rx="4" fill="#0f141b"/>' +
      '<rect y="144" width="320" height="36" fill="#5a3b28"/><path d="M0 144h320v3H0z" fill="#8a5d3d"/><path d="M320 30L214 48l-32 26" fill="none" stroke="#0f141b" stroke-width="5" stroke-linejoin="round"/>' +
      '<g transform="translate(160 86) rotate(-24)"><rect x="-17" y="-30" width="34" height="46" rx="17" fill="url(#m)"/><path d="M-17-16h34M-17-7h34M-17 2h34" stroke="#59616a" stroke-width="2"/><path d="M-19 14h38v9h-38z" fill="#12171e"/><path d="M-9 23h18l-4 22h-10z" fill="#39414b"/></g>',
  },
  'Vertical pop': {
    title: 'Get ready', lines: ['Three looks', 'thirty seconds'], close: [80, 20, 160],
    art: sky('#ff4f9a #ff8a5f #ffd23f') +
      '<circle cx="56" cy="40" r="48" fill="#7b3dff"/><circle cx="276" cy="140" r="56" fill="#17c9c3"/><path d="M0 150l70-24-14 70H0zM250 0h70v54z" fill="#ffe600"/>' +
      row(20, at => `<circle cx="${216 + (at % 5) * 14}" cy="${26 + Math.floor(at / 5) * 14}" r="3" fill="#fff" opacity=".8"/>`) +
      '<circle cx="160" cy="84" r="66" fill="none" stroke="#fff" stroke-width="11"/><circle cx="160" cy="84" r="66" fill="none" stroke="#ffe9f3" stroke-width="4"/>' +
      person(160, 180, 1.45, '#5b21d9', '#8f5a3c', '#1c1020') + '<path d="M147 98h11v7h-11zM162 98h11v7h-11z" fill="#17c9c3"/><path d="M158 100h4" stroke="#1c1020" stroke-width="2"/><path d="M153 115q7 6 14 0" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/><path d="M22 96q14-20 28 0t28 0" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>',
  },
  'Talking head': {
    title: 'Ask me anything', lines: ['Here is the honest answer', 'it took two years'], close: [82, 26, 156],
    art: sky('#e9e4da #cfc6b6', glow('g', '#fff')) +
      '<rect x="196" y="16" width="112" height="116" fill="#b89a76"/>' +
      row(3, shelf => `<rect x="202" y="${22 + shelf * 37}" width="100" height="32" fill="#8c6f50"/>` + row(8 - shelf, at => `<rect x="${205 + at * 9}" y="${28 + shelf * 37 + (at % 3) * 3}" width="7" height="${26 - (at % 3) * 3}" fill="${['#c8553d', '#2f6f73', '#e8c468', '#5b6b8c', '#f1ede4'][(at + shelf) % 5]}"/>`)) +
      '<path d="M284 128h18v-13q-9-8-18 0z" fill="#e9e2d6"/><rect x="18" y="22" width="58" height="44" fill="#fff"/><path d="M22 62l16-20 12 12 10-14 12 22z" fill="#8fb5b0"/><circle cx="62" cy="34" r="5" fill="#e8c468"/><circle cx="40" cy="20" r="90" fill="url(#g)" opacity=".5"/>' +
      person(150, 180, 1.62, '#2f6f73', '#d9a07c', '#4a2f22') + '<circle cx="144" cy="86" r="2" fill="#2a1a14"/><circle cx="157" cy="86" r="2" fill="#2a1a14"/><path d="M143 99q8 6 15 0" fill="none" stroke="#8a4a3a" stroke-width="2.5" stroke-linecap="round"/><path d="M140 126l10 14 10-14" fill="none" stroke="#f1ede4" stroke-width="4"/>',
  },
  'Product showcase': {
    title: 'Pure sound', lines: ['Forty hours', 'on a single charge'], close: [84, 30, 152],
    art: sky('#0f2f3f #1f6378 #0f2f3f', glow('g', '#a8f0ff') + fade('p', '#f4fbfc #a9c6ce')) +
      '<path d="M118 0h84l60 150H58z" fill="#d8f8ff" opacity=".13"/><circle cx="160" cy="84" r="86" fill="url(#g)" opacity=".5"/><ellipse cx="160" cy="152" rx="104" ry="18" fill="#0a222d"/><path d="M84 140h152v12q-76 24-152 0z" fill="#c4dbe1"/><ellipse cx="160" cy="140" rx="76" ry="12" fill="url(#p)"/>' +
      '<path d="M116 100q-4-66 44-66t44 66" fill="none" stroke="#15202a" stroke-width="10"/><path d="M121 96q0-54 39-54t39 54" fill="none" stroke="#ff8a5f" stroke-width="3"/><rect x="102" y="86" width="26" height="46" rx="12" fill="#15202a"/><rect x="192" y="86" width="26" height="46" rx="12" fill="#15202a"/><rect x="122" y="90" width="12" height="38" rx="6" fill="#ff8a5f"/><rect x="186" y="90" width="12" height="38" rx="6" fill="#ff8a5f"/><path d="M108 96v24M212 96v24" stroke="#4b6270" stroke-width="3" stroke-linecap="round"/>',
  },
  'Educational tutorial': {
    title: 'Step 1', lines: ['Start with the shape', 'then measure the angle'], close: [24, 14, 170],
    art: sky('#d9c7a6 #c4ad86') +
      '<rect x="24" y="12" width="212" height="112" rx="4" fill="#8a5f3a"/><rect x="30" y="18" width="200" height="100" fill="#23493f"/>' +
      '<g fill="none" stroke="#f3f6ea" stroke-width="2.4" stroke-linecap="round"><path d="M50 98h70L50 42zM50 88h10v10"/><path d="M98 98q0-8 6-13" stroke="#ffd76a"/><path d="M146 40h62M146 54h44M146 68h54" opacity=".8"/><path d="M148 96q12-24 24 0t24 0 20-8" stroke="#8fe3ff"/></g><path d="M34 66h10M82 108h12M88 64h10" stroke="#ffd76a" stroke-width="3" stroke-linecap="round"/>' +
      '<rect y="142" width="320" height="38" fill="#9b6b42"/>' + person(272, 146, 1.12, '#d9694a', '#7a4a30', '#17100d') +
      '<path d="M250 116L214 92" stroke="#7a4a30" stroke-width="7" stroke-linecap="round"/><path d="M215 93l-9-7" stroke="#fff" stroke-width="4" stroke-linecap="round"/><rect x="42" y="132" width="50" height="11" rx="2" fill="#2f6f73"/><rect x="47" y="123" width="42" height="9" rx="2" fill="#e8c468"/><path d="M126 144l5-26M136 144v-28M146 144l-5-25" stroke="#c8553d" stroke-width="4"/><path d="M120 128h30l-3 17h-24z" fill="#f1ede4"/>',
  },
  'Gameplay montage': {
    title: 'Final round', lines: ['One life left', 'watch this'], close: [80, 44, 160],
    art: sky('#0b0630 #35107a #ff3d9a', fade('g', '#ffe45f #ff3d9a')) +
      row(26, at => `<circle cx="${(at * 53) % 320}" cy="${(at * 31) % 76}" r="${at % 4 ? .9 : 1.7}" fill="#fff"/>`) +
      '<circle cx="160" cy="84" r="44" fill="url(#g)"/>' + row(5, at => `<rect x="112" y="${84 + at * 8}" width="96" height="${2 + at * .8}" fill="#7a1a86"/>`) +
      '<path d="M0 112l52-34 34 22 30-18 26 30zM320 112l-46-38-30 24-34-16-30 30z" fill="#1b0a4a" stroke="#5ff2ff" stroke-width="1.4"/><rect y="112" width="320" height="68" fill="#12063a"/>' +
      `<g stroke="#5ff2ff" stroke-width="1.3" opacity=".8">${row(15, at => `<path d="M${160 + (at - 7) * 14} 112L${160 + (at - 7) * 62} 180"/>`)}${row(6, at => `<path d="M0 ${113 + at * at * 2.6}h320"/>`)}</g>` +
      '<path d="M112 128q4-20 26-18h44q22-2 26 18l7 26q2 16-12 14-8-2-18-20h-50q-10 18-18 20-14 2-12-14z" fill="#f2f0ff"/><path d="M134 120v16M126 128h16" stroke="#35107a" stroke-width="6"/><circle cx="184" cy="121" r="4" fill="#ff3d9a"/><circle cx="184" cy="135" r="4" fill="#17c9c3"/><circle cx="177" cy="128" r="4" fill="#ffb545"/><circle cx="191" cy="128" r="4" fill="#7b3dff"/>',
  },
  'Motivational speech': {
    title: 'Get back up', lines: ['You have fallen before', 'you know how to stand'], close: [90, 36, 148],
    art: sky('#170c08 #4a2413 #b8621f', glow('g', '#ffe0a0')) +
      '<path d="M140 0h40l70 150H70z" fill="#ffe0a0" opacity=".3"/><circle cx="160" cy="74" r="74" fill="url(#g)" opacity=".85"/>' +
      row(9, at => `<path d="M160 74L${160 + Math.cos(at / 8 * Math.PI) * 240} ${74 - Math.sin(at / 8 * Math.PI) * 240}" stroke="#ffe0a0" stroke-width="7" opacity=".09"/>`) +
      '<path d="M40 142h240l24 14H16z" fill="#2a140b"/><path d="M16 156h288v24H16z" fill="#120806"/>' +
      '<g fill="#120806"><circle cx="160" cy="68" r="10"/><path d="M144 142v-46q2-15 16-15t16 15v46h-12v-28h-8v28z"/><path d="M174 90l26-34 6 5-24 40zM146 90l-20 18-14-12 5-5 9 6 16-16z"/></g>' +
      row(18, at => `<g fill="#0a0403"><circle cx="${6 + at * 18.5}" cy="${168 + (at % 2) * 5}" r="7.5"/><path d="M${-5 + at * 18.5} 190v-8q11-10 22 0v8z"/></g>`),
  },
}

const svg = (view: string, art: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="${view}">${art}</svg>`)}`

export type StyleArt = { pictures: readonly [string, string, string]; title: string; lines: readonly [string, string] }
const made = new Map<string, StyleArt>()
export const hasArt = (name: string) => Object.hasOwn(scenes, name)

/** The three shots, title and words that show a style: its scene, a closer look, and the scene from the other side. */
export function styleArt(name: string): StyleArt {
  const known = made.get(name)
  if (known) return known
  const { art, close: [x, y, width], title, lines } = scenes[name] ?? scenes['Daily vlog']
  const result: StyleArt = {
    title, lines,
    pictures: [svg('0 0 320 180', art), svg(`${x} ${y} ${width} ${width * 9 / 16}`, art), svg('16 8 288 162', `<g transform="translate(320 0) scale(-1 1)">${art}</g>`)],
  }
  made.set(name, result)
  return result
}
