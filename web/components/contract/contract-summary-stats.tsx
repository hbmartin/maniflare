import { ClockIcon, PencilIcon } from '@heroicons/react/outline'
import clsx from 'clsx'
import { useState } from 'react'

import { Contract, NO_CLOSE_TIME_TYPES } from 'common/contract'
import { instanceTimezone } from 'common/instance-timezone'
import { maybePluralize, shortFormatNumber } from 'common/util/format'
import { dateTimeFormat } from 'common/util/intl'
import { DAY_MS } from 'common/util/time'
import { InfoTip } from 'web/components/widgets/info-tip'
import { isBlocked, usePrivateUser, useUser } from 'web/hooks/use-user'
import { MOD_ACTION_TEXT_CLASS } from '../moderation/mod-action'
import { BountyLeft } from './bountied-question'
import { EditCloseTimeModal } from './contract-details'
import { ReactButton } from './react-button'

export function ContractSummaryStats(props: {
  contract: Contract
  isClosed: boolean
  editable?: boolean
  modAction?: boolean
}) {
  const { contract, isClosed, editable, modAction } = props
  const { isResolved, resolutionTime, closeTime, outcomeType, uniqueBettorCount } = contract
  const privateUser = usePrivateUser()
  const user = useUser()
  const [editing, setEditing] = useState(false)
  const neverCloses =
    !closeTime ||
    (NO_CLOSE_TIME_TYPES.includes(outcomeType) &&
      closeTime - contract.createdTime > 900 * 365 * DAY_MS)
  const time = isResolved ? resolutionTime : neverCloses ? undefined : closeTime
  const label = isResolved
    ? 'Resolved'
    : neverCloses
      ? 'No deadline'
      : isClosed
        ? 'Closed'
        : 'Closes'
  const canEdit = editable && !isResolved && outcomeType !== 'STONK'
  return (
    <>
      {outcomeType === 'BOUNTIED_QUESTION' ? (
        <BountyLeft bountyLeft={contract.bountyLeft} totalBounty={contract.totalBounty} inEmbed />
      ) : (
        !!uniqueBettorCount && (
          <span className="inline-flex items-center gap-1">
            {shortFormatNumber(uniqueBettorCount)}{' '}
            {maybePluralize(outcomeType === 'POLL' ? 'voter' : 'trader', uniqueBettorCount)}
            {outcomeType !== 'POLL' && (
              <InfoTip title="Traders">
                Each person who has traded on this market counts once, even if they placed several
                bets.
              </InfoTip>
            )}
          </span>
        )
      )}
      <div className="order-last flex w-full flex-wrap items-center gap-x-1.5 gap-y-1 sm:order-none sm:w-auto">
        <ClockIcon className="h-4 w-4 shrink-0" aria-hidden />
        <span className={clsx(isClosed && !isResolved && 'font-semibold')}>{label}</span>
        {time != null && (
          <time dateTime={new Date(time).toISOString()}>{formatMarketDeadline(time)}</time>
        )}
        {canEdit && (
          <button
            aria-label="Edit close time"
            onClick={() => setEditing(true)}
            className={clsx(
              'hover:bg-ink-100 -my-2 rounded-lg p-2',
              modAction && MOD_ACTION_TEXT_CLASS
            )}
          >
            <PencilIcon className="h-4 w-4" aria-hidden />
          </button>
        )}
        {editing && canEdit && (
          <EditCloseTimeModal contract={contract} isOpen setOpen={setEditing} />
        )}
      </div>
      {!isBlocked(privateUser, contract.creatorId) && (
        <div className="-my-2 ml-auto">
          <ReactButton
            user={user}
            size="xs"
            className="min-h-11 min-w-11"
            heartClassName="!h-5 !w-5"
            contentId={contract.id}
            contentType="contract"
            contentCreatorId={contract.creatorId}
            contentText={contract.question}
            trackingLocation="contract page"
          >
            <span className="sr-only">Like this market</span>
          </ReactButton>
        </div>
      )}
    </>
  )
}

const formatMarketDeadline = (time: number) =>
  dateTimeFormat('en-US', {
    timeZone: instanceTimezone(),
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(time)
