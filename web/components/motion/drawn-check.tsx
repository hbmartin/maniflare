import clsx from 'clsx'
import { type CSSProperties, useState } from 'react'

// Where each spark flies to, from the check's centre.
const SPARKS = [
  [1, -15],
  [14, -6],
  [11, 11],
  [-13, 8],
  [-12, -10],
]

/**
 * A done step's check (decision Q34). Fresh when it first shows, it draws
 * itself, stroke by stroke, with a small sparkle; one already fresh when
 * the page has shown it still only sparkles. motion.css draws both, and
 * with reduced motion neither: the check is simply there.
 */
export function DrawnCheck(props: { fresh: boolean; className?: string }) {
  const { fresh, className } = props
  // Drawn only if it was fresh when it first showed.
  const [draw] = useState(fresh)
  return (
    <span
      aria-hidden
      className={clsx('motion-check relative inline-flex', className)}
      data-draw={draw ? '' : undefined}
    >
      <svg viewBox="0 0 20 20" className="h-full w-full">
        <circle cx="10" cy="10" r="9" className="fill-primary-500" />
        <g
          transform="translate(5.6 10.4) rotate(45)"
          className="stroke-white"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <line x1="0" y1="0" x2="3.8" y2="0" />
        </g>
        <g
          transform="translate(8.3 13.1) rotate(-50)"
          className="stroke-white"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <line x1="0" y1="0" x2="8.4" y2="0" />
        </g>
      </svg>
      {fresh && (
        <span className="motion-sparkle">
          {SPARKS.map(([x, y], i) => (
            <i key={i} style={{ '--x': `${x}px`, '--y': `${y}px` } as CSSProperties} />
          ))}
        </span>
      )}
    </span>
  )
}
