import { DateTimeTooltip } from './widgets/datetime-tooltip'
import { fromNow } from 'client-common/lib/time'

import { Placement } from '@floating-ui/react'

export function RelativeTimestamp(props: {
  time: number
  className?: string
  placement?: Placement
  shortened?: boolean
}) {
  const { time, className, placement, shortened } = props
  return (
    <DateTimeTooltip
      className="text-ink-400 ml-1 whitespace-nowrap"
      time={time}
      placement={placement}
    >
      <span className={className}>{shortened ? shortenedFromNow(time) : fromNow(time)}</span>
    </DateTimeTooltip>
  )
}

import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { shortenedFromNow } from 'web/lib/util/shortenedFromNow'

dayjs.extend(relativeTime)
