import { type RefObject, useLayoutEffect } from 'react'

/**
 * Keeps what was typed (or filled in by the browser) in a controlled field
 * before the page hydrated. React leaves that text in the box but never calls
 * `onChange` for it, so the page would take the field as empty, and the next
 * render could wipe it. A layout effect runs before that render.
 */
export function useEarlyInput(
  ref: RefObject<HTMLInputElement | null>,
  value: string,
  onChange: (value: string) => void
) {
  useLayoutEffect(() => {
    const shown = ref.current?.value
    if (shown !== undefined && shown !== value) onChange(shown)
    // Once, as the field mounts: from then on React reports every change.
  }, [])
}
