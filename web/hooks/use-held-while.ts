import { useEffect, useState } from 'react'

/**
 * `value`, except while `hold` is true: then the value it had when the hold
 * began. Once released, it is the current value again at once. For a
 * primitive, since it is compared as an effect dependency.
 */
export function useHeldWhile<T extends string | number | boolean | null | undefined>(
  value: T,
  hold: boolean
): T {
  const [held, setHeld] = useState(value)
  useEffect(() => {
    if (!hold) setHeld(value)
  }, [value, hold])
  return hold ? held : value
}
