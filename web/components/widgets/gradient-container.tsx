import clsx from 'clsx'
import { useEffect, useRef } from 'react'

/**
 * A bordered card that sets a panel apart from the page around it. A
 * market's resolve panel scrolls into view when its container mounts.
 */
export function GradientContainer(props: {
  children: React.ReactNode
  className?: string
  resolvePanel?: boolean
}) {
  const { children, className, resolvePanel } = props
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!resolvePanel) return
    const panel = ref.current
    const frame = requestAnimationFrame(() => {
      panel?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [resolvePanel])

  return (
    <div
      ref={ref}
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
