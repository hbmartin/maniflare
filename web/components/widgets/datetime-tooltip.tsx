import { Placement } from '@floating-ui/react'
import { ReactNode } from 'react'

import { formatFullDateTime } from 'common/util/dates'
import { useMemberTimezone } from 'web/lib/member-timezone'
import { Tooltip } from './tooltip'

/** Shows the full date and time of `time`, in the Member's timezone, on hover. */
export function DateTimeTooltip(props: {
  time: number
  text?: string
  className?: string
  children: ReactNode
  noTap?: boolean
  noFade?: boolean
  placement?: Placement
}) {
  const { time, text, ...rest } = props
  const formattedTime = formatFullDateTime(time, useMemberTimezone())
  const toolTip = text ? `${text} ${formattedTime}` : formattedTime

  return <Tooltip text={toolTip} tooltipClassName="z-40" {...rest} />
}
