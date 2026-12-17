import clsx from 'clsx'
import type { CSSProperties } from 'react'

/**
 * A figure, already formatted ("Ṁ1,040", "63%"), whose digits roll to their
 * new values when it changes, like an odometer (decision Q34). The figure's
 * own text stays in place, unseen, so it reads, copies and matches as one
 * word; over it, a copy drawn by motion.css from data attributes rolls each
 * digit's column. Digits are matched from the right, so the units keep
 * rolling when the figure gains a digit.
 */
export function RollingNumber(props: { text: string; className?: string }) {
  const { text, className } = props
  const chars = [...text]
  return (
    <span className={clsx('motion-number', className)}>
      {text}
      <span aria-hidden className="motion-roll">
        {chars.map((char, i) => {
          const digit = /\d/.test(char)
          return (
            <span
              key={chars.length - i}
              data-c={char}
              className={digit ? 'motion-digit' : undefined}
              style={digit ? ({ '--d': char } as CSSProperties) : undefined}
            />
          )
        })}
      </span>
    </span>
  )
}
