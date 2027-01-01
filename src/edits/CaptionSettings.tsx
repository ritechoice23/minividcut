import type { ReactNode } from 'react'
import { CAPTION_ALIGNS, CAPTION_BOXES, CAPTION_EMPHASIS, CAPTION_FITS, CAPTION_GROWS, CAPTION_MOTIONS, CAPTION_SPLITS, captionLook, type CaptionLook } from '../edit-caption-look'
import { FONTS, ranges, WEIGHTS, type Numeric, type Props } from '../edit-properties'
import { fontLabel } from '../styles/font-names'
import { Choice, Segmented, Slider, Toggle } from '../ui/controls'

const LETTERS: { value: CaptionLook['letters']; label: string }[] = [
  { value: 'As written', label: 'As is' }, { value: 'Uppercase', label: 'ABC' }, { value: 'Lowercase', label: 'abc' }, { value: 'Title case', label: 'Abc' },
]
const PLACES = [{ value: '13', label: 'Top' }, { value: '50', label: 'Middle' }, { value: '84', label: 'Bottom' }]
const plain = (list: readonly string[]) => list.map(value => ({ value, label: value }))

export function ColourField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="caption-colour"><input type="color" value={value} onChange={event => onChange(event.target.value)} /><span>{label}</span></label>
}
const Group = ({ name, children }: { name: string; children: ReactNode }) => <fieldset className="caption-group"><legend>{name}</legend>{children}</fieldset>

/** Every setting of how captions look, on top of a caption style. What is shown is what is drawn, whether the style or the person set it. */
export function CaptionSettings({ props, fonts = [], onChange, onCommit }: {
  props: Props
  /** Names of fonts from files that can be used here. */
  fonts?: readonly string[]
  /** `key` names the control being dragged, so one drag is one undo step. */
  onChange: (patch: Props, key: string) => void
  onCommit?: () => void
}) {
  const look = captionLook(props)
  const slider = (name: Numeric, label: string, value: number, unit = '', step = 1) => {
    const [min, max] = ranges[name]
    return <Slider label={label} shown={+value.toFixed(1) + unit} min={min} max={max} step={step} value={value} onCommit={onCommit}
      onChange={next => onChange({ [name]: next }, name)} onReset={() => onChange({ [name]: undefined }, name)} title="Double-click to go back to the style" />
  }
  const choice = (name: keyof Props, label: string, value: string, list: readonly string[]) =>
    <Choice label={label} value={value} options={list.map(entry => ({ value: entry, label: entry === 'Colour' ? 'Color' : fontLabel(entry) }))} onChange={next => onChange({ [name]: next }, name)} />
  return <div className="caption-settings">
    <Group name="Letters">
      <Segmented label="Capitals" wide value={look.letters} options={LETTERS} onChange={captionCase => onChange({ captionCase }, 'captionCase')} />
      {slider('captionSize', 'Size', props.captionSize ?? 100, '%', 5)}
      <div className="caption-pair">
        {choice('captionFont', 'Typeface', look.font, [...FONTS, ...fonts])}
        {choice('captionWeight', 'Weight', look.weight, WEIGHTS)}
      </div>
      <Toggle label="Slanted" on={look.italic} onChange={captionItalic => onChange({ captionItalic }, 'captionItalic')} />
      {slider('captionSpacing', 'Letter spacing', look.spacing)}
    </Group>
    <Group name="Place and amount">
      <Segmented label="Place" wide value={String(look.y)} options={PLACES} onChange={y => onChange({ captionY: Number(y) }, 'captionY')} />
      {slider('captionY', 'Height on the picture', look.y, '%')}
      <Segmented label="Side" wide value={look.align} options={plain(CAPTION_ALIGNS)} onChange={captionAlign => onChange({ captionAlign }, 'captionAlign')} />
      {slider('captionMargin', 'Kept free at the sides', look.margin, '%')}
      <Segmented label="Letters" wide value={look.fit} options={plain(CAPTION_FITS)} onChange={captionFit => onChange({ captionFit }, 'captionFit')} />
      <Segmented label="A new caption" wide value={look.split} options={CAPTION_SPLITS.map(value => ({ value, label: value === 'Count' ? 'Every six words' : 'Where they pause' }))} onChange={captionSplit => onChange({ captionSplit }, 'captionSplit')} />
      {choice('captionGrow', 'More rows go', look.grow, CAPTION_GROWS)}
      {slider('captionLeading', 'Space between rows', look.leading, '%')}
      <Slider label="Words at a time" shown={look.words ? String(look.words) : 'Whole line'} min={0} max={ranges.captionWords[1]} step={1} value={look.words} onCommit={onCommit} onChange={captionWords => onChange({ captionWords }, 'captionWords')} />
      {choice('captionMotion', 'How they arrive', look.motion, CAPTION_MOTIONS)}
    </Group>
    <Group name="Color">
      <div className="caption-colours">
        <ColourField label="Letters" value={look.color} onChange={captionColor => onChange({ captionColor }, 'captionColor')} />
        {look.emphasis !== 'None' && <ColourField label="Spoken word" value={look.accent} onChange={captionAccent => onChange({ captionAccent }, 'captionAccent')} />}
        {look.outline > 0 && <ColourField label="Outline" value={look.outlineColor} onChange={captionOutlineColor => onChange({ captionOutlineColor }, 'captionOutlineColor')} />}
        {look.shadow > 0 && <ColourField label="Shadow" value={look.shadowColor} onChange={captionShadowColor => onChange({ captionShadowColor }, 'captionShadowColor')} />}
        {look.box > 0 && <ColourField label="Box" value={look.boxColor} onChange={captionBoxColor => onChange({ captionBoxColor }, 'captionBoxColor')} />}
      </div>
      {choice('captionEmphasis', 'The word being said', look.emphasis, CAPTION_EMPHASIS)}
      {slider('captionRest', 'Words still to come', look.rest, '%')}
      {slider('captionOutline', 'Outline', look.outline)}
      {slider('captionShadow', 'Shadow or glow', look.shadow)}
    </Group>
    <Group name="Box behind">
      {slider('captionBox', 'Solid', look.box, '%')}
      {look.box > 0 && <>
        {slider('captionRound', 'Rounded corners', look.round)}
        <Segmented label="Shape of the box" wide value={look.boxShape} options={CAPTION_BOXES.map(value => ({ value, label: value === 'Block' ? 'One block' : 'Each line' }))} onChange={captionBoxShape => onChange({ captionBoxShape }, 'captionBoxShape')} />
      </>}
    </Group>
  </div>
}
