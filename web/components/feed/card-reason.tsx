import clsx from 'clsx'
import { HiSparkles } from 'react-icons/hi'
import { Row } from '../layout/row'
import { shortenedFromNow } from 'web/lib/util/shortenedFromNow'
import { FireIcon, UserIcon } from '@heroicons/react/outline'
import { FaGem } from 'react-icons/fa'

export function CardReason(props: {
  reason: 'importance' | 'freshness' | 'conversion' | 'followed'
  probChange?: number
  since?: number
  className?: string
}) {
  const { reason, probChange, since, className } = props

  if (probChange) {
    return <ProbabilityChange probChange={probChange} since={since} />
  } else if (reason === 'freshness') {
    return (
      <Row
        className={clsx('text-ink-400 items-center gap-1 text-sm', className)}
      >
        <HiSparkles className={'h-4 w-4 text-yellow-400'} />
        trending
      </Row>
    )
  } else if (reason === 'conversion') {
    return (
      <Row
        className={clsx('text-ink-400 items-center gap-1.5 text-sm', className)}
      >
        <FaGem className="h-3 w-3 text-blue-400" />
        interesting
      </Row>
    )
  } else if (reason === 'importance') {
    return (
      <span className={clsx('text-ink-400 text-sm', className)}>
        <Row className={'items-center gap-1'}>
          <FireIcon className="text-ink-400 h-4 w-4" />
          popular
        </Row>
      </span>
    )
  } else if (reason === 'followed') {
    return (
      <span className={clsx('text-ink-400 text-sm', className)}>
        <Row className={'items-center gap-1'}>
          <UserIcon className="text-ink-400 h-4 w-4" />
          following
        </Row>
      </span>
    )
  }

  return null
}

function ProbabilityChange(props: { probChange: number; since?: number }) {
  const { probChange, since } = props
  const positiveChange = probChange && probChange > 0
  return (
    <span
      className={clsx(
        'text-ink-500 my-auto items-center gap-1 text-sm',
        positiveChange ? 'text-teal-600' : 'text-scarlet-600'
      )}
    >
      <span className="font-bold">
        {positiveChange ? '+' : ''}
        {probChange}%
      </span>{' '}
      {since
        ? shortenedFromNow(since) === '1d'
          ? 'today'
          : shortenedFromNow(since)
        : 'today'}
    </span>
  )
}
