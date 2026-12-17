import { Placement } from '@floating-ui/react'

import { DateTime } from './widgets/date-time'

/** When something happened, "2h ago", after the text it follows. */
export function RelativeTimestamp(props: {
  time: number
  className?: string
  placement?: Placement
}) {
  const { time, className, placement } = props
  return (
    <span className="text-ink-400 ml-1 whitespace-nowrap">
      <DateTime time={time} placement={placement} className={className} />
    </span>
  )
}
