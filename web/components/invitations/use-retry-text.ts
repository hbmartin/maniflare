import { useDateText, useHasPassed } from 'web/components/widgets/date-text'

/**
 * When a refused email can go out again, kept current as the page stays open:
 * "in 4m", then "now" once the cooldown is over. Undefined without a time.
 */
export function useRetryText(retryAt: number | undefined) {
  const time = retryAt ?? Number.NaN
  const text = useDateText(time, 'deadline')
  const passed = useHasPassed(time)
  if (retryAt === undefined || !text) return undefined
  return passed ? 'now' : text
}
