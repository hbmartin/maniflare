export function LoadingContent({
  error,
  retry,
  pastDelay,
  floating,
}: {
  error?: Error | null
  retry?: () => void
  pastDelay?: boolean
  floating?: boolean
}) {
  if (!error && !pastDelay) return null
  return (
    <span
      role="status"
      className={
        floating
          ? 'bg-canvas-0 text-ink-900 border-ink-200 fixed left-1/2 top-4 z-[60] -translate-x-1/2 rounded-xl border px-4 py-3 text-sm shadow-lg'
          : 'text-ink-600 text-sm'
      }
    >
      {error ? (
        <button type="button" onClick={retry} className="text-primary-700 min-h-11 font-semibold">
          Couldn’t load. Try again
        </button>
      ) : (
        'Loading…'
      )}
    </span>
  )
}
