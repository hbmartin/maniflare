import { ClockIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'

import { Contract, NO_CLOSE_TIME_TYPES } from 'common/contract'
import { maybePluralize, shortFormatNumber } from 'common/util/format'
import { DAY_MS } from 'common/util/time'
import { DateTime } from 'web/components/widgets/date-time'
import { InfoTip } from 'web/components/widgets/info-tip'
import { isBlocked, usePrivateUser, useUser } from 'web/hooks/use-user'
import { BountyLeft } from './bountied-question'
import { DeadlineText } from 'web/components/widgets/countdown'
import { ReactButton } from './react-button'

export function ContractSummaryStats(props: { contract: Contract; isClosed: boolean }) {
  const { contract, isClosed } = props
  const { isResolved, resolutionTime, closeTime, outcomeType, uniqueBettorCount } = contract
  const privateUser = usePrivateUser()
  const user = useUser()
  const neverCloses =
    !closeTime ||
    (NO_CLOSE_TIME_TYPES.includes(outcomeType) &&
      closeTime - contract.createdTime > 900 * 365 * DAY_MS)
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
                Each member who has bet on this market counts once, even if they placed several
                bets.
              </InfoTip>
            )}
          </span>
        )
      )}
      <div className="order-last flex w-full flex-wrap items-center gap-x-1.5 gap-y-1 sm:order-0 sm:w-auto">
        <ClockIcon className="h-4 w-4 shrink-0" aria-hidden />
        {isResolved ? (
          <span>Resolved {resolutionTime != null && <DateTime time={resolutionTime} />}</span>
        ) : neverCloses || !closeTime ? (
          <span>No deadline</span>
        ) : (
          <DeadlineText
            time={closeTime}
            verbs={['Closes', 'Closed']}
            withTime
            className={clsx(isClosed && 'font-semibold')}
          />
        )}
      </div>
      {!isBlocked(privateUser, contract.creatorId) && (
        <div className="-my-2 ml-auto">
          <ReactButton
            user={user}
            size="xs"
            className="min-h-11 min-w-11"
            heartClassName="h-5! w-5!"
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
