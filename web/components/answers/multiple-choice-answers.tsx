import clsx from 'clsx'
import { useEffect, useState } from 'react'

// Compact percent field for setting an answer's starting probability. Keeps its
// own text while you type so half-finished values like "1" or "12." don't get
// clobbered by the number we hand back to the parent.
export const AnswerProbInput = (props: {
  prob: number
  label?: string
  onChange: (prob: number) => void
  disabled?: boolean
  className?: string
}) => {
  const { prob, onChange, disabled, className } = props
  const [text, setText] = useState(formatAnswerProb(prob))

  useEffect(() => {
    if (parseFloat(text) !== prob) setText(formatAnswerProb(prob))
    // Only resync when the parent changes the value out from under us.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prob])

  return (
    <label
      className={clsx(
        'border-ink-300 bg-canvas-0 focus-within:border-primary-500 focus-within:ring-primary-500 text-ink-900 flex items-center rounded-md border pr-1.5 text-base focus-within:ring-1',
        disabled && 'text-ink-500 bg-canvas-50',
        className
      )}
    >
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={text}
        onChange={(e) => {
          const value = e.target.value
          if (value !== '' && !/^\d{0,3}(\.\d{0,2})?$/.test(value)) return
          setText(value)
          const parsed = parseFloat(value)
          if (isFinite(parsed)) onChange(parsed)
        }}
        onBlur={() => setText(formatAnswerProb(prob))}
        className="w-9 border-none bg-transparent p-0 text-right font-semibold focus:outline-hidden focus:ring-0"
        aria-label={props.label ?? 'Starting probability'}
      />
      <span className="text-ink-500 font-semibold">%</span>
    </label>
  )
}

// Trims the float noise that comes out of rescaling an even split.
const formatAnswerProb = (prob: number) => (isFinite(prob) ? `${Math.round(prob * 10) / 10}` : '')
