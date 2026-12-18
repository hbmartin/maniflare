import { useEffect, useId, useState } from 'react'
import clsx from 'clsx'

import { Input } from './input'

/**
 * A percentage from 0 to 100, to one decimal place, as a partial resolution
 * takes, with a point or a comma before the decimal. The text stays as
 * typed: anything that isn't such a percentage, such as "1e-2", "-1" or
 * "101", is shown with an error and reported as no percentage, never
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
  const errorId = useId()
  // The text as typed, so "12." can stand on the way to "12.5".
  const [text, setText] = useState(() => percentText(percent))

  // A percentage set from outside, such as the default filled in on
  // choosing a partial resolution. A draft that reads as no percentage is
  // kept while the percentage is unset.
  useEffect(() => {
    setText((current) =>
      parsePercentText(current).percent === percent ? current : percentText(percent)
    )
  }, [percent])

  const { invalid } = parsePercentText(text)

  const onTextChange = (next: string) => {
    setText(next)
    onChange(parsePercentText(next).percent)
  }

  return (
    <div className={clsx('flex flex-col gap-1', className)}>
      <div className="relative self-start">
        <Input
          className={clsx('pr-8 text-lg', inputClassName)}
          type="text"
          inputMode="decimal"
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          error={invalid}
          placeholder="0"
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
        />
        <span className="text-ink-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
          %
        </span>
      </div>
      {invalid && (
        <p id={errorId} role="alert" className="text-error text-sm">
          From 0 to 100, to one decimal place
        </p>
      )}
    </div>
  )
}

// Up to three digits, then a point or comma and up to one digit.
const PERCENT_TEXT = /^\d{0,3}([.,]\d?)?$/

/**
 * The percentage the text reads as. Empty, or a lone point on the way to
 * ".5", is no percentage yet; anything else that isn't one is invalid.
 */
function parsePercentText(text: string): { percent?: number; invalid: boolean } {
  const trimmed = text.trim()
  if (!PERCENT_TEXT.test(trimmed)) return { invalid: true }
  if (!/\d/.test(trimmed)) return { invalid: false }
  const percent = Number(trimmed.replace(',', '.'))
  return percent > 100 ? { invalid: true } : { percent, invalid: false }
}

const percentText = (percent: number | undefined) => (percent === undefined ? '' : `${percent}`)
