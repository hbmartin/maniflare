import clsx from 'clsx'
import { Contract, contractPath } from 'common/contract'
import { TRADED_TERM } from 'common/envs/constants'
import { formatDate, formatDeadline, formatPast } from 'common/util/dates'
import { formatWithToken } from 'common/util/format'
import Link from 'next/link'
import { useIsClient } from 'web/hooks/use-is-client'
import { useMemberTimezone } from 'web/lib/member-timezone'
import { track } from 'web/lib/service/analytics'
import { ContractStatusLabel } from 'web/components/contract/contract-status-label'
import { getTextColor } from './text-color'
import { LogoIcon } from '../icons/logo-icon'

export function ContractMention(props: {
  contract: Contract
  probChange?: string
  className?: string
  textClassName?: string
  trackingLocation?: string
}) {
  const { contract, probChange, className, textClassName, trackingLocation } = props
  const probTextColor = getTextColor(contract)
  const isClient = useIsClient()
  const timeZone = useMemberTimezone()

  return (
    <Link
      href={contractPath(contract)}
      className={clsx('group/mention inline whitespace-nowrap rounded-xs', className)}
      title={isClient ? tooltipLabel(contract, timeZone) : undefined}
      onClick={() => {
        track('contract mention click', {
          contractId: contract.id,
          trackingLocation,
        })
      }}
      // target={getIsNative() ? '_self' : '_blank'}
    >
      <LogoIcon
        aria-hidden
        className="mr-1 inline h-[1em] w-[1em] stroke-indigo-700 align-text-bottom dark:stroke-white"
      />
      <span
        className={clsx(
          'break-anywhere group-hover/mention:text-primary-500 group-focus/mention:text-primary-500 text-primary-800  mr-0.5 whitespace-normal font-medium transition-colors',
          textClassName
        )}
      >
        {contract.question}
      </span>
      {contract.outcomeType === 'BINARY' && (
        <span
          className={clsx(
            probTextColor,
            'ring-primary-100 group-hover/mention:ring-primary-200 inline-flex rounded-full px-2 align-bottom font-semibold ring-1 ring-inset transition-colors',
            textClassName
          )}
        >
          <ContractStatusLabel contract={contract} />
        </span>
      )}
      {!contract.resolution && probChange && (
        <span className="text-ink-500 ml-0.5 text-xs">{probChange}</span>
      )}
      &zwnj;{/* cursor positioning hack */}
    </Link>
  )
}

// Only in the browser (the title waits for the client), so it may read the clock.
function tooltipLabel(contract: Contract, timeZone: string) {
  const { resolutionTime, creatorName, volume, closeTime } = contract
  const now = Date.now()
  const dateFormat = resolutionTime
    ? `Resolved ${formatPast(resolutionTime, now, timeZone)}`
    : closeTime == null
      ? 'Never closes'
      : closeTime < now
        ? `Closed ${formatDate(closeTime, now, timeZone)}`
        : `Closes ${formatDeadline(closeTime, now, timeZone)}`

  return `By ${creatorName}. ${formatWithToken({
    amount: volume,
    token: 'M$',
  })} ${TRADED_TERM}. ${dateFormat}`
}
