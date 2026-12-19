import clsx from 'clsx'
import type { ReactNode } from 'react'

/** The one look of a page's h1 (decision Q28). */
export const PAGE_TITLE_CLASS =
  'font-display text-ink-1000 text-[26px] font-extrabold leading-tight tracking-[-0.03em] wrap-anywhere sm:text-[32px]'

/**
 * A page's one h1, in sentence case: the page's name in the navigation, its
 * address and its tab title (pair it with `<SEO title>`). `tip` sits beside
 * the title, `children` (actions) at the end of the line. `sticky` keeps it
 * in view while the page scrolls, under the phone header.
 */
export function PageHeader(props: {
  title: ReactNode
  tip?: ReactNode
  children?: ReactNode
  sticky?: boolean
  className?: string
}) {
  const { title, tip, children, sticky, className } = props
  return (
    <header
      className={clsx(
        'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-3 pt-4 lg:pt-8',
        sticky && 'bg-canvas-0/95 sticky top-(--sticky-top) z-20 backdrop-blur-sm',
        className
      )}
    >
      {/* As tall as a button, so the title sits at the same height with or
          without actions beside it. */}
      <div className="flex min-h-11 min-w-0 items-center gap-1">
        <h1 className={PAGE_TITLE_CLASS}>{title}</h1>
        {tip}
      </div>
      {children}
    </header>
  )
}
