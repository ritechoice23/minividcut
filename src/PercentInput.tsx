import { Figure } from './ui/controls'

/**
 * A typed percentage in the shared number field: arrows and Shift-arrows step it, Enter keeps what
 * was typed, Escape puts the old value back, and an out-of-range number is held to its bounds.
 */
export function PercentInput({ value, min, max, step = 1, label, disabled, onCommit }: {
  value: number
  min: number
  max: number
  step?: number
  label: string
  disabled?: boolean
  onCommit: (value: number) => void
}) {
  return <span className="percent-input">
    <Figure label={label} value={value} unit="%" min={min} max={max} step={step} disabled={disabled}
      onChange={next => { if (next !== value) onCommit(next) }} />
  </span>
}
