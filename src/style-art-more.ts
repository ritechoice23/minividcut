// More scenes for the edit styles, drawn for MiniVidCut like the ones in style-art.ts.

import { fade, glow, person, row, sky, type Scene } from './style-art-parts.ts'

export const moreScenes: Record<string, Scene> = {
  'Sunday message': {
    title: 'Hold on to hope', lines: ['When the night feels long', 'morning is on its way'], close: [92, 40, 150],
    art: sky('#2b1d4a #6a3f73 #e2a15f', glow('g', '#fff0c0')) +
      '<path d="M60 180V74q0-62 100-68 100 6 100 68v106z" fill="#3a2653"/><path d="M118 126V62q0-34 42-40 42 6 42 40v64z" fill="#f6c86e"/>' +
      row(5, at => `<path d="M${118 + at * 17} 126V${[62, 34, 24, 26, 40][at]}h15v${[64, 92, 102, 100, 86][at]}z" fill="${['#d9574a', '#f3b23f', '#4f8fc0', '#69a86b', '#a55fb5'][at]}" opacity=".85"/>`) +
      '<circle cx="160" cy="70" r="70" fill="url(#g)" opacity=".7"/><path d="M157 40h6v22h16v6h-16v36h-6V68h-16v-6h16z" fill="#fff6dc"/>' +
      person(160, 156, .92, '#1f2740', '#7a4a30', '#17100d') + '<path d="M128 142h64l-8 38h-48z" fill="#7d4a2b"/><path d="M134 136h52v8h-52z" fill="#a8693f"/>' +
      row(12, at => `<g fill="#170f28"><circle cx="${10 + at * 27.5}" cy="${164 + (at % 2) * 5}" r="9"/><path d="M${-5 + at * 27.5} 190v-10q15-14 30 0v10z"/></g>`),
  },
  'Kitchen story': {
    title: 'One pan supper', lines: ['Start with hot oil', 'then the garlic goes in'], close: [96, 62, 150],
    art: sky('#f3e3cf #e7c9a2', fade('p', '#3c4046 #1d2024') + glow('g', '#ffd98a')) +
      row(24, at => `<rect x="${(at % 8) * 40 + 1}" y="${Math.floor(at / 8) * 26 + 1}" width="38" height="24" rx="2" fill="#fffaf0" opacity=".75"/>`) +
      '<rect y="104" width="320" height="76" fill="#8a5a38"/><path d="M0 104h320v5H0z" fill="#b57b4f"/><circle cx="160" cy="120" r="70" fill="url(#g)" opacity=".5"/>' +
      '<ellipse cx="156" cy="136" rx="72" ry="24" fill="url(#p)"/><path d="M224 128l74-20 4 9-74 24z" fill="#2a1c14"/><ellipse cx="156" cy="132" rx="62" ry="17" fill="#6b3a1e"/>' +
      row(9, at => `<circle cx="${108 + at * 12}" cy="${128 + (at * 7) % 10}" r="${5 + at % 3}" fill="${['#e2482f', '#f3b23f', '#5f9a4a'][at % 3]}"/>`) +
      '<path d="M128 104q-9-13 0-24t0-22M156 100q-9-13 0-26t0-24M184 104q-9-13 0-24t0-22" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".7"/>' +
      '<g fill="#5f9a4a"><path d="M30 150q-20-26 4-40 18 16 4 40zM44 152q2-28 26-28 2 24-20 32z"/></g><circle cx="270" cy="152" r="14" fill="#e2482f"/><path d="M264 139l6 5 6-5" stroke="#3f6b34" stroke-width="3" fill="none"/>',
  },
  'Street interview': {
    title: 'What would you change?', lines: ['Honestly, everything', 'and nothing at all'], close: [84, 34, 164],
    art: sky('#7fb6d6 #cfe3ea #f3e7cf') +
      row(8, at => `<rect x="${at * 42 - 8}" y="${24 + (at * 23) % 40}" width="38" height="120" fill="${['#c98f6b', '#9fb0b8', '#d9b48a', '#7f929c'][at % 4]}"/>${row(8, pane => `<rect x="${at * 42 - 2 + (pane % 2) * 16}" y="${32 + (at * 23) % 40 + Math.floor(pane / 2) * 18}" width="9" height="10" fill="#fff6d8" opacity=".75"/>`)}`) +
      '<rect y="134" width="320" height="46" fill="#5c6468"/><path d="M0 158h40M70 158h40M140 158h40M210 158h40M280 158h40" stroke="#f3e7cf" stroke-width="4"/>' +
      person(112, 172, 1.25, '#d96f4e', '#8f5a3c', '#1c1020') + person(212, 174, 1.3, '#2f6f73', '#e0ad88', '#6b3f26') +
      '<path d="M142 150l22-34" stroke="#17201f" stroke-width="7" stroke-linecap="round"/><rect x="156" y="98" width="17" height="24" rx="8" fill="#17201f"/><rect x="153" y="110" width="22" height="9" rx="2" fill="#f04a3a"/>',
  },
  'News update': {
    title: 'Water back on in Ward 4', lines: ['Good evening', 'here is what we know tonight'], close: [70, 18, 170],
    art: sky('#0c1f4a #16408a #0c1f4a', glow('g', '#7fc4ff')) +
      '<circle cx="230" cy="72" r="66" fill="#1c56b0"/><circle cx="230" cy="72" r="66" fill="none" stroke="#7fc4ff" stroke-width="1.5"/><path d="M164 72h132M230 6v132M178 32q52 26 104 0M178 112q52-26 104 0M230 6q-52 66 0 132M230 6q52 66 0 132" fill="none" stroke="#7fc4ff" stroke-width="1.2" opacity=".7"/>' +
      '<circle cx="110" cy="70" r="90" fill="url(#g)" opacity=".25"/>' + person(112, 146, 1.35, '#1a2238', '#c98f6b', '#2b1a14') + '<path d="M102 100l10 14 10-14 4 32h-28z" fill="#f4f7fb"/><path d="M109 112h6l3 28-6 6-6-6z" fill="#c22f3a"/>' +
      '<path d="M0 140h320v40H0z" fill="#e9eff7"/><path d="M0 140h320v5H0z" fill="#c22f3a"/><rect x="176" y="126" width="46" height="16" rx="2" fill="#0c1f4a"/>',
  },
  'Old tape': {
    title: 'Summer, 1994', lines: ['Is it recording', 'wave to the camera'], close: [70, 46, 170],
    art: sky('#e58b6a #f3c07a #f7e3a8', glow('g', '#fff4cc')) +
      '<circle cx="244" cy="54" r="54" fill="url(#g)"/><circle cx="244" cy="54" r="17" fill="#fff4cc"/><path d="M0 96h320v30H0z" fill="#3f8f9b"/><path d="M0 104q20-6 40 0t40 0 40 0 40 0 40 0 40 0 40 0 40 0" fill="none" stroke="#bfe6e0" stroke-width="2"/>' +
      '<path d="M0 122q90-12 170 0t150-4v62H0z" fill="#e6c48a"/><path d="M60 150V88" stroke="#8a4a3a" stroke-width="4"/><path d="M12 92q10-38 48-40 38 2 48 40-12-9-24 0-12-9-24 0-12-9-24 0-12-9-24 0z" fill="#d9483b"/><path d="M36 92q2-30 24-40 22 10 24 40-12-9-24 0-12-9-24 0z" fill="#fff4e0"/>' +
      person(158, 176, .95, '#2f7d8c', '#d9a07c', '#5a3220') + person(212, 178, .7, '#f0c23b', '#d9a07c', '#8a4a22') + '<path d="M184 140l22-34" stroke="#d9a07c" stroke-width="7" stroke-linecap="round"/><circle cx="268" cy="158" r="14" fill="#fff"/><path d="M268 144q-9 14 0 28 9-14 0-28z" fill="#d9483b"/>',
  },
  'Night drive': {
    title: 'After midnight', lines: ['No map tonight', 'just the road'], close: [80, 54, 160],
    art: sky('#050418 #1b0f4a #6a1b7a', glow('g', '#ff5fd2') + glow('y', '#ffe08a')) +
      row(9, at => `<rect x="${at * 38 - 6}" y="${30 + (at * 31) % 44}" width="32" height="90" fill="#0b0828"/>${row(9, pane => (at * 3 + pane) % 4 ? `<rect x="${at * 38 - 1 + (pane % 3) * 9}" y="${36 + (at * 31) % 44 + Math.floor(pane / 3) * 12}" width="5" height="6" fill="${['#5ff2ff', '#ff5fd2', '#ffe08a'][(at + pane) % 3]}"/>` : '')}`) +
      '<ellipse cx="160" cy="112" rx="180" ry="24" fill="url(#g)" opacity=".5"/><path d="M0 112h320v68H0z" fill="#0c0a1e"/><path d="M150 112h20l90 68H60z" fill="#1a1636"/><path d="M159 116h2l2 12h-6zM156 134h8l3 16h-14zM151 158h18l5 22h-28z" fill="#ffe08a"/>' +
      '<path d="M206 146q2-20 24-20h22q20 0 24 20l12 4v18h-94v-18z" fill="#c22f5f"/><path d="M216 144q3-12 15-12h20q11 0 14 12z" fill="#0b0828"/><circle cx="204" cy="158" r="18" fill="url(#y)"/><circle cx="278" cy="158" r="18" fill="url(#y)"/><circle cx="204" cy="157" r="4" fill="#fff6d0"/><circle cx="278" cy="157" r="4" fill="#fff6d0"/>',
  },
  Workout: {
    title: 'Ten more', lines: ['Your legs will lie to you', 'keep going'], close: [82, 30, 152],
    art: sky('#20242a #3a424c #f04a3a', glow('g', '#ff8a5f')) +
      row(6, at => `<path d="M${at * 60 - 20} 0h26l-60 180h-26z" fill="#fff" opacity=".05"/>`) + '<circle cx="160" cy="86" r="84" fill="url(#g)" opacity=".65"/><rect y="150" width="320" height="30" fill="#15181c"/>' +
      '<path d="M66 46h188" stroke="#cfd6dd" stroke-width="5"/>' + row(2, at => `<g transform="translate(${at ? 250 : 70} 46)"><rect x="-6" y="-32" width="12" height="64" rx="4" fill="#0f1114"/><rect x="${at ? 8 : -18}" y="-24" width="10" height="48" rx="4" fill="#0f1114"/></g>`) +
      '<path d="M126 48l12 38 6 22v30l-14 34h16l14-30 14 30h16l-14-34v-30l6-22 12-38" fill="none" stroke="#7a4a30" stroke-width="13" stroke-linejoin="round"/><path d="M138 84h44l-6 44h-32z" fill="#17c9c3"/><path d="M142 126h36l6 26h-18l-6-12-6 12h-18z" fill="#15181c"/><circle cx="160" cy="64" r="14" fill="#7a4a30"/><path d="M146 62q0-14 14-14t14 14z" fill="#17100d"/>',
  },
  'Wedding day': {
    title: 'Ada and Tobi', lines: ['I knew it at the bus stop', 'before I knew your name'], close: [90, 44, 150],
    art: sky('#f6d9cf #fbeee2 #e8efdc', glow('g', '#ffffff')) +
      '<path d="M0 126q80-22 160-10t160-8v72H0z" fill="#b9cfa4"/><path d="M92 156V70q0-54 68-54t68 54v86" fill="none" stroke="#f7efe6" stroke-width="9"/>' +
      row(19, at => { const angle = Math.PI * at / 18; return `<circle cx="${(160 - Math.cos(angle) * 68).toFixed(1)}" cy="${(76 - Math.sin(angle) * 60).toFixed(1)}" r="${8 + at % 3 * 2}" fill="${['#f29bb0', '#fff', '#e8768f', '#8fb27a'][at % 4]}"/>` }) +
      '<circle cx="160" cy="90" r="62" fill="url(#g)" opacity=".6"/>' + person(142, 162, .95, '#26304a', '#6b4028', '#17100d') + person(182, 162, .9, '#ffffff', '#7a4a30', '#17100d') + '<path d="M168 94q14-18 30 0l10 60q-14-8-18-30z" fill="#fff" opacity=".75"/><circle cx="163" cy="146" r="8" fill="#e8768f"/><circle cx="155" cy="149" r="6" fill="#fff"/><circle cx="170" cy="150" r="6" fill="#f3c25f"/>' +
      row(16, at => `<ellipse cx="${(at * 47) % 320}" cy="${20 + (at * 37) % 150}" rx="4" ry="2" transform="rotate(${at * 40} ${(at * 47) % 320} ${20 + (at * 37) % 150})" fill="#f29bb0"/>`),
  },
  'Dark trailer': {
    title: 'It never left', lines: ['Do not open the door', 'it already knows'], close: [100, 40, 130],
    art: sky('#05070a #141c22 #25302f', glow('g', '#ffb84d')) +
      '<circle cx="246" cy="38" r="17" fill="#cfd8cf"/><path d="M0 134q90-18 180-4t140-8v58H0z" fill="#0a0e10"/><path d="M104 140V66l56-40 56 40v74z" fill="#0d1215"/><path d="M96 70l64-48 64 48-6 6-58-43-58 43z" fill="#05070a"/>' +
      '<circle cx="160" cy="110" r="52" fill="url(#g)" opacity=".6"/><rect x="147" y="98" width="26" height="42" fill="#ffb84d"/><path d="M155 140v-24q0-9 6-9t6 9v24z" fill="#05070a"/><rect x="118" y="76" width="18" height="18" fill="#1d282c"/><rect x="184" y="76" width="18" height="18" fill="#ffb84d" opacity=".55"/>' +
      '<path d="M40 150V48M40 84l-26-26M40 72l24-26M40 100l22-14M14 58l-4-16M64 46l12-6M290 156V62M290 92l-22-20M290 82l20-26" stroke="#05070a" stroke-width="5" stroke-linecap="round" fill="none"/>' +
      '<path d="M0 152q80-14 160 0t160-4v32H0z" fill="#3b4a49" opacity=".55"/>',
  },
  'Birthday party': {
    title: 'She is five!', lines: ['Make a wish', 'do not tell us what it is'], close: [92, 40, 140],
    art: sky('#ffd6e4 #ffe9b8', glow('g', '#fff7d0')) +
      '<path d="M0 12q80 40 160 12t160 6" fill="none" stroke="#a55fb5" stroke-width="2"/>' + row(11, at => `<path d="M${10 + at * 29} ${20 + Math.round(12 * Math.sin(at / 1.6))}h20l-10 20z" fill="${['#ff5f8a', '#4d8dff', '#5fd38a', '#ffb02e'][at % 4]}"/>`) +
      row(5, at => { const x = [34, 66, 256, 290, 272][at], y = [84, 62, 66, 92, 116][at]; return `<path d="M${x} ${y + 18}q6 24-2 50" stroke="#9a7a86" fill="none"/><ellipse cx="${x}" cy="${y}" rx="15" ry="19" fill="${['#ff5f8a', '#5fd38a', '#4d8dff', '#ffb02e', '#a55fb5'][at]}"/><ellipse cx="${x - 5}" cy="${y - 7}" rx="3" ry="5" fill="#fff" opacity=".6"/>` }) +
      '<rect y="150" width="320" height="30" fill="#fff"/><circle cx="160" cy="80" r="60" fill="url(#g)"/><rect x="106" y="112" width="108" height="42" rx="6" fill="#ff9ac1"/><rect x="124" y="84" width="72" height="32" rx="6" fill="#fff3e2"/><path d="M106 122q9 14 18 0t18 0 18 0 18 0 18 0 18 0v-10H106z" fill="#fff"/>' +
      row(5, at => `<rect x="${132 + at * 13}" y="66" width="5" height="20" fill="${['#4d8dff', '#ff5f8a', '#5fd38a', '#a55fb5', '#ffb02e'][at]}"/><path d="M${134.5 + at * 13} 50q7 9 0 15-7-6 0-15z" fill="#ff9a2e"/>`),
  },
  'House tour': {
    title: 'Three rooms, one garden', lines: ['Come on in', 'this light is all day'], close: [40, 30, 170],
    art: sky('#f4f1ea #e3dccd', fade('w', '#a9d8ee #e9f5ee') + fade('f', '#c79b6d #a87a4e')) +
      '<path d="M0 132h320v48H0z" fill="url(#f)"/><path d="M0 132h320v3H0z" fill="#fff"/><rect x="176" y="16" width="124" height="104" fill="#fff"/><path d="M182 22h54v92h-54zM240 22h54v92h-54z" fill="url(#w)"/><path d="M182 96q26-16 54 0v18h-54zM240 92q28-14 54 4v18h-54z" fill="#7fae78"/>' +
      '<path d="M182 132l70 48h68v-48z" fill="#fff" opacity=".22"/><rect x="30" y="92" width="122" height="38" rx="9" fill="#3f6f78"/><rect x="22" y="104" width="20" height="38" rx="8" fill="#355f67"/><rect x="140" y="104" width="20" height="38" rx="8" fill="#355f67"/><rect x="38" y="116" width="106" height="24" rx="5" fill="#4c838d"/><rect x="52" y="96" width="24" height="22" rx="4" fill="#f0b45a" transform="rotate(-8 64 107)"/>' +
      '<rect x="62" y="26" width="58" height="42" fill="#fff"/><path d="M66 64V46q14-14 26 0t24-8v26z" fill="#d98a6a"/><circle cx="82" cy="38" r="5" fill="#f0b45a"/><path d="M164 30v110" stroke="#3a2f28" stroke-width="3"/><path d="M150 34h28l-6-20h-16z" fill="#f7e3a8"/><ellipse cx="110" cy="158" rx="70" ry="10" fill="#efe6d6"/>',
  },
  'Bedtime tale': {
    title: 'The fox who could count', lines: ['One star, two stars', 'three stars and a yawn'], close: [96, 62, 140],
    art: sky('#1b2a5a #3f4f8f #8a7fb8', glow('g', '#fff7d0')) +
      '<circle cx="66" cy="46" r="50" fill="url(#g)" opacity=".8"/><path d="M74 20a28 28 0 1 0 18 44A30 30 0 0 1 74 20z" fill="#fff3c4"/>' +
      row(18, at => `<path d="M${(at * 61) % 320} ${8 + (at * 29) % 84}l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6z" fill="#fff7d0" opacity="${at % 3 ? .6 : 1}"/>`) +
      '<path d="M0 120q70-30 150-6t170-14v80H0z" fill="#3c5a5f"/><path d="M0 144q100-22 190-6t130-6v48H0z" fill="#27424a"/>' + row(4, at => `<path d="M${[20, 48, 276, 302][at]} ${[140, 146, 138, 144][at]}l16-46 16 46z" transform="translate(-16 0)" fill="#1c3038"/>`) +
      '<path d="M206 150q40-6 34-40-4 16-26 18z" fill="#e8803a"/><path d="M236 118q4-10 4-8t-6 14z" fill="#fff"/><path d="M142 152q-4-42 30-44 36 2 40 44z" fill="#e8803a"/><path d="M160 152q0-24 14-26 14 2 14 26z" fill="#fff3e2"/><path d="M146 106l-6-28 20 12h20l20-12-6 28q-4 16-24 20-20-4-24-20z" fill="#e8803a"/><path d="M152 104q8 2 18 20 10-18 18-20-4 16-18 20-14-4-18-20z" fill="#fff3e2"/><circle cx="170" cy="121" r="3.4" fill="#241a17"/><path d="M155 101q4 4 8 0M177 101q4 4 8 0" fill="none" stroke="#241a17" stroke-width="2" stroke-linecap="round"/>',
  },
}
