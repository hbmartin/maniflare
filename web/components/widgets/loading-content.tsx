import { createPortal } from 'react-dom'

/**
 * What a lazily loaded part shows while its code loads, or if it couldn't:
 * a way to try again. `floating` puts it at the top of the screen, for a
 * dialog: on the page itself, above its header and clear of a phone's
 * notch, wherever the part that opened it sits (the market toolbar is its
 * own layer, under the header).
 */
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
  const content = (
    <span
      role="status"
      className={
        floating
          ? 'bg-canvas-0 text-ink-900 border-ink-200 fixed left-1/2 top-[calc(env(safe-area-inset-top,0px)+1rem)] z-60 -translate-x-1/2 rounded-xl border px-4 py-3 text-sm shadow-lg'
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
  // Only ever shown once a Member opens something, so never on the server.
  return floating && typeof document !== 'undefined'
    ? createPortal(content, document.body)
    : content
}
