import clsx from 'clsx'
import { useState } from 'react'

import { formatPercent } from 'common/util/format'
import { RollingNumber } from './rolling-number'

/**
 * The market page's Chance (decision Q34): it rolls to its new value, with
 * a brief flash in the colour of the side it moved toward. It moves only
 * when the whole percent shown changes.
 */
export function ChanceRoll(props: { prob: number; className?: string }) {
  const { prob, className } = props
  const text = formatPercent(prob)
  const [shown, setShown] = useState({ text, prob, moves: 0, up: true })
  if (shown.text !== text) setShown({ text, prob, moves: shown.moves + 1, up: prob > shown.prob })
  return (
    <span className={clsx('relative inline-block', className)}>
      {shown.moves > 0 && (
        // A new key each move, so the flash plays again.
        <span
          key={shown.moves}
          aria-hidden
          className="motion-flash"
          data-move={shown.up ? 'up' : 'down'}
        />
      )}
      <RollingNumber text={text} />
    </span>
  )
}
