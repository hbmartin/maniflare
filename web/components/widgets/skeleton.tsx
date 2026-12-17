import clsx from 'clsx'

/**
 * A placeholder in the shape of what is loading, shimmering while it does
 * (decision Q34). Size and round it with `className`; it is ink-100 until
 * then. With reduced motion it stays still.
 */
export function Skeleton(props: { className?: string }) {
  return <span aria-hidden className={clsx('motion-shimmer bg-ink-100 block', props.className)} />
}

/**
 * A list loading, in its shape: rows of a face and two lines. It says
 * "Loading" to assistive tech, as the spinner it replaces did.
 */
export function SkeletonRows(props: { rows?: number; className?: string }) {
  const { rows = 3, className } = props
  return (
    <div role="status" className={clsx('flex flex-col', className)}>
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 py-3">
          <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className={clsx('h-3.5 rounded-sm', i % 2 ? 'w-2/3' : 'w-5/6')} />
            <Skeleton className="h-3 w-1/3 rounded-sm" />
          </div>
        </div>
      ))}
    </div>
  )
}
