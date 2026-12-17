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
 *
 * The full date and time is also the date's accessible description. A date
 * that stands on its own (a market's close, a profile's join date) passes
 * `focusable`, so a keyboard can open its tooltip; dates in repeated rows
 * don't, which keeps a long list from filling the tab order.
 */
export function DateTime(props: {
  time: number
  format?: DateFormat
  className?: string
  placement?: Placement
  focusable?: boolean
}) {
  const { time, format = 'past', className, placement, focusable } = props
  const { timeZone } = useContext(DateContext)
  const text = useDateText(time, format)
  // Nothing to show for a time that isn't one, rather than throwing.
  if (!Number.isFinite(time)) return null
  const full = formatFullDateTime(time, timeZone)
  return (
    <Tooltip
      text={full}
      description={full}
      focusable={focusable}
      placement={placement}
      className={className}
    >
      <time dateTime={new Date(time).toISOString()} className="whitespace-nowrap">
        {text}
      </time>
    </Tooltip>
  )
}
