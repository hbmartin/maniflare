import clsx from 'clsx'
import { Linkify } from 'web/components/widgets/linkify'
import { Tooltip } from 'web/components/widgets/tooltip'

export const AnswerLabel = (props: {
  text: string
  className?: string
  truncate?: 'short' | 'long' | 'none' //  | medium (30)
}) => {
  const { text, truncate = 'none', className } = props

  const ELLIPSES_LENGTH = 3
  const maxLength = { short: 20, long: 75, none: undefined }[truncate]
  const truncated =
    maxLength && text.length > maxLength + ELLIPSES_LENGTH ? text.slice(0, maxLength) + '...' : text

  const answerTextTooltip = truncated === text ? false : text

  return (
    <Tooltip text={answerTextTooltip}>
      <Linkify text={truncated} className={clsx('[&_a]:text-primary-800', className)} />
    </Tooltip>
  )
}
