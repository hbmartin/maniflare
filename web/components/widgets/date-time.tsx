import { useContext, useEffect, useState } from 'react'
import { Placement } from '@floating-ui/react'

import { DateFormat, formatAs, formatFullDateTime, msUntilChange } from 'common/util/dates'
import { DateContext, isHydrated } from 'web/lib/member-timezone'
import { Tooltip } from './tooltip'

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

/**
 * The text of a date, kept current. While the page hydrates, the first render
 * uses the time the page was rendered, so the browser writes the server's
 * text; a date that mounts later starts from now.
 */
export function useDateText(time: number, format: DateFormat = 'past') {
  const { timeZone, renderedAt } = useContext(DateContext)
  const [text, setText] = useState(() =>
    Number.isFinite(time)
      ? formatAs(format, time, isHydrated() ? Date.now() : renderedAt, timeZone)
      : ''
  )
  useEffect(() => {
    if (!Number.isFinite(time)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      const now = Date.now()
      setText(formatAs(format, time, now, timeZone))
      const wait = msUntilChange(format, time, now)
      if (wait !== undefined) timer = setTimeout(update, wait)
    }
    update()
    return () => clearTimeout(timer)
  }, [time, format, timeZone])
  return text
}
