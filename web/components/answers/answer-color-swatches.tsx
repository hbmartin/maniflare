import clsx from 'clsx'
import { range } from 'lodash'

import { nthColor } from 'web/components/charts/contract/answer-colors'

// The first colors answers get by default, offered as quick picks. Read when
// rendering: the palette's module is in an import cycle with this one's
// callers, so it may not be initialized yet when this module loads.
const SWATCH_COUNT = 16

export function AnswerColorSwatches(props: {
  selected: string
  onSelect: (color: string) => void
}) {
  const { selected, onSelect } = props
  const swatches = range(SWATCH_COUNT).map(nthColor)
  return (
    <div className="grid grid-cols-8 gap-1.5" role="group" aria-label="Colors">
      {swatches.map((color) => {
        const isSelected = color.toLowerCase() === selected.toLowerCase()
        return (
          <button
            key={color}
            type="button"
            aria-label={color}
            aria-pressed={isSelected}
            title={color}
            className={clsx(
              'focus-visible:ring-primary-500 ring-offset-canvas-0 h-6 w-6 rounded-full ring-offset-2 transition-transform hover:scale-110 focus-visible:outline-hidden focus-visible:ring-2',
              isSelected && 'ring-ink-900 ring-2'
            )}
            style={{ background: color }}
            onClick={() => onSelect(color)}
          />
        )
      })}
    </div>
  )
}
