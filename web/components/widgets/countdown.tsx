import { Placement } from '@floating-ui/react'

import { useDateText, useHasPassed } from './date-text'
import { DateTimeTooltip } from './datetime-tooltip'

export { useHasPassed } from './date-text'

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
