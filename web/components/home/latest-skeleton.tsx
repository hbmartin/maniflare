/** The Club's latest while it loads: its shape, so the list below doesn't move. */
export function LatestSkeleton() {
  return (
    <div aria-hidden className="bg-canvas-0 border-ink-200 rounded-2xl border px-4 py-3">
      <div className="motion-shimmer bg-ink-100 my-1.5 h-4 w-40 rounded-sm" />
      {[1, 2, 3].map((n) => (
        <div key={n} className="flex h-11 items-center gap-2">
          <div className="motion-shimmer bg-ink-100 h-6 w-6 shrink-0 rounded-full" />
          <div className="motion-shimmer bg-ink-100 h-3.5 w-3/4 rounded-sm" />
        </div>
      ))}
    </div>
  )
}
