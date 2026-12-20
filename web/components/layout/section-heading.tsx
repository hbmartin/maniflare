import clsx from 'clsx'
import type { ReactNode } from 'react'

/** The one look of a section's heading on a page (decision Q28). */
export const SECTION_HEADING_CLASS =
  'font-display text-ink-1000 text-lg font-extrabold leading-snug tracking-[-0.02em]'

/** A section's h2, in sentence case, with what sits at the end of its line. */
export function SectionHeading(props: {
  id?: string
  children: ReactNode
  /** At the end of the heading's line: "See all", an action. */
  end?: ReactNode
  className?: string
}) {
  const { id, children, end, className } = props
  const heading = (
    <h2 id={id} className={clsx(SECTION_HEADING_CLASS, !end && className)}>
      {children}
    </h2>
  )
  if (!end) return heading
  return (
    <div className={clsx('flex items-center justify-between gap-3', className)}>
      {heading}
      {end}
    </div>
  )
}
