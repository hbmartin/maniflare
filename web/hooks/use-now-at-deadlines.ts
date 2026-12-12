import { useEffect, useMemo, useState } from 'react'
import { min } from 'lodash'

// setTimeout fires at once for a delay past 2^31 - 1 ms (about 24.8 days).
const MAX_DELAY_MS = 2 ** 31 - 1

/**
 * Date.now() as of the last of `deadlines` to pass. The component renders
 * again when the next one still ahead passes, so what's worked out from the
 * time (an order expired, a market closed) changes then, without a render in
 * between. Give `deadlines` a stable identity (useMemo): the next deadline is
 * found again whenever it changes.
 */
export function useNowAtDeadlines(deadlines: readonly number[]) {
  const [now, setNow] = useState(() => Date.now())
  const next = useMemo(
    () => min(deadlines.filter((time) => time > now)),
    [deadlines, now]
  )
  // On `now` too, so a deadline beyond the longest delay waits again.
  useEffect(() => {
    if (next === undefined) return
    const delay = Math.min(Math.max(next - Date.now(), 0), MAX_DELAY_MS)
    const timer = setTimeout(() => setNow(Date.now()), delay)
    return () => clearTimeout(timer)
  }, [next, now])
  return now
}
