import clsx from 'clsx'

/**
 * A bordered card that sets a panel apart from the page around it. A
 * market's resolve panel is marked, so the page can bring it into view
 * wherever its market type places it.
 */
export function GradientContainer(props: {
  children: React.ReactNode
  className?: string
  resolvePanel?: boolean
}) {
  const { children, className, resolvePanel } = props
  return (
    <div
      data-resolve-panel={resolvePanel || undefined}
      className={clsx(
        'border-ink-200 bg-canvas-0 relative rounded-lg border p-3',
        // Clear the sticky header and the market's toolbar when scrolled to.
        resolvePanel && 'scroll-mt-[calc(var(--sticky-top,0px)+4rem)]',
        className
      )}
    >
      {children}
    </div>
  )
}
