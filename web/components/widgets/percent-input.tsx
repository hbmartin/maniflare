import { useEffect, useState } from 'react'
import clsx from 'clsx'

import { Input } from './input'

/**
 * A percentage from 0 to 100, to one decimal place, as a partial resolution
 * takes. The whole text is read as typed: a keystroke that would make it
 * anything else, such as "1e-2", "-1" or "101", is refused rather than
 * stripped into some other number.
 */
export function PercentInput(props: {
  percent: number | undefined
  onChange: (percent: number | undefined) => void
  ariaLabel: string
  className?: string
  inputClassName?: string
}) {
  const { percent, onChange, ariaLabel, className, inputClassName } = props
  // The text as typed, so "12." can stand on the way to "12.5".
  const [text, setText] = useState(() => percentText(percent))

  // A percentage set from outside, such as the default filled in on
  // choosing a partial resolution.
  useEffect(() => {
    setText((current) => (readPercentText(current) === percent ? current : percentText(percent)))
  }, [percent])

  const onTextChange = (next: string) => {
    if (!PERCENT_TEXT.test(next)) return
    const value = readPercentText(next)
    if (value !== undefined && value > 100) return
    setText(next)
    onChange(value)
  }

  return (
    <div className={clsx('relative', className)}>
      <Input
        className={clsx('pr-8 text-lg', inputClassName)}
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        placeholder="0"
        value={text}
        onChange={(e) => onTextChange(e.target.value)}
      />
      <span className="text-ink-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
        %
      </span>
    </div>
  )
}

// Up to three digits, then up to one decimal place.
const PERCENT_TEXT = /^\d{0,3}(\.\d?)?$/

const readPercentText = (text: string) => (text === '' || text === '.' ? undefined : Number(text))

const percentText = (percent: number | undefined) => (percent === undefined ? '' : `${percent}`)
