import { useContext, useEffect, useState } from 'react'
import { Placement } from '@floating-ui/react'

import { DateContext } from 'web/lib/member-timezone'
import { useDateText } from './date-time'
import { DateTimeTooltip } from './datetime-tooltip'

// setTimeout fires at once for a delay past 2^31 - 1 ms (about 24.8 days).
const MAX_DELAY_MS = 2 ** 31 - 1

/**
 * Whether `time` has passed: as of the page's render at first, so the
 * browser hydrates with the server's answer, then kept current.
 */
export function useHasPassed(time: number) {
  const { renderedAt } = useContext(DateContext)
  const [passed, setPassed] = useState(() => time <= renderedAt)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      const left = time - Date.now()
      setPassed(left <= 0)
      if (left > 0) timer = setTimeout(check, Math.min(left, MAX_DELAY_MS))
    }
    check()
    return () => clearTimeout(timer)
  }, [time])
  return passed
}

/**
 * A deadline with its verb, by the date rule (dev-docs/ui-style-guide.md):
 * "Closes in 9 days", and once it has passed, "Closed Dec 25". `withTime`
 * adds the exact time while it's ahead: "Closes in 9 days · Dec 25, 11:59 PM".
 * The full date and time show on hover and focus.
 */
export function DeadlineText(props: {
  time: number
  verbs: readonly [ahead: string, passed: string]
  withTime?: boolean
  className?: string
  placement?: Placement
}) {
  const { time, verbs, withTime, className, placement } = props
  const passed = useHasPassed(time)
  const deadline = useDateText(time, 'deadline')
  const date = useDateText(time, 'date')
  const dateAndTime = useDateText(time, 'date-time')
  // Past 30 days away the deadline is the date, which the exact time repeats.
  const when = passed
    ? date
    : !withTime
      ? deadline
      : deadline === date
        ? dateAndTime
        : `${deadline} · ${dateAndTime}`
  return (
    <DateTimeTooltip time={time} placement={placement} className={className}>
      {passed ? verbs[1] : verbs[0]}{' '}
      <time dateTime={new Date(time).toISOString()} className="whitespace-nowrap">
        {when}
      </time>
    </DateTimeTooltip>
  )
}
