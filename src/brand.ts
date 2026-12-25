// MiniVidCut itself, as an assistant may present it in a video: what it is, where it is found and how it looks.
// Keep the facts in step with website/lib/site.ts.

export const BRAND = {
  name: 'MiniVidCut',
  line: 'The smartest way to work on video, with or without AI.',
  about: 'A free AI video editor that runs on your computer. Record, edit with AI or take control by hand, make captioned shorts and publish to YouTube. No watermark.',
  facts: ['Free, with no account, no watermark and no paid plan.', 'Windows, macOS and Linux.', 'Open source under the MIT license.'],
  /** How the address is written on screen. */
  address: 'minividcut.zionstack.com',
  home: 'https://minividcut.zionstack.com/',
  download: 'https://minividcut.zionstack.com/download/',
  source: 'https://github.com/ritechoice23/minividcut',
  lime: '#cefa72',
  dark: '#101010',
} as const

export const aboutBrand = () => [
  `${BRAND.name}: ${BRAND.line}`, BRAND.about, ...BRAND.facts,
  `Home page: ${BRAND.home}`, `Download page: ${BRAND.download}`, `Source code: ${BRAND.source}`,
  `On screen, write the address as ${BRAND.address}.`,
  `Colours: lime ${BRAND.lime} and near-black ${BRAND.dark}, with white text. The logo is a lime square with round corners and dark scissors.`,
  'add-logo puts the logo on the timeline. add-end-card makes the whole closing frame. The addresses are the official ones, so there is no need to look them up.',
].join('\n')
