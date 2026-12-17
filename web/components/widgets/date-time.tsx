import { useContext } from 'react'
import { Placement } from '@floating-ui/react'

import { DateFormat, formatFullDateTime } from 'common/util/dates'
import { DateContext } from 'web/lib/member-timezone'
import { useDateText } from './date-text'
import { Tooltip } from './tooltip'

export { useDateText } from './date-text'

/**
 * A date or time by the date rule (dev-docs/ui-style-guide.md): "2h ago" for
 * a past one, "in 9 days" for a deadline, in the Member's timezone, with the
 * full date and time on hover and focus. A relative time keeps itself up to
 * date, waking only when its text changes.
 */
export function DateTime(props: {
  time: number
  format?: DateFormat
  className?: string
  placement?: Placement
}) {
  const { time, format = 'past', className, placement } = props
  const { timeZone } = useContext(DateContext)
  const text = useDateText(time, format)
  // Nothing to show for a time that isn't one, rather than throwing.
  if (!Number.isFinite(time)) return null
  return (
    <Tooltip text={formatFullDateTime(time, timeZone)} placement={placement} className={className}>
      <time dateTime={new Date(time).toISOString()} className="whitespace-nowrap">
        {text}
      </time>
    </Tooltip>
  )
}
