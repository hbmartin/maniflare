import { type Contract } from 'common/contract'
import { instanceTimezone } from 'common/instance-timezone'
import { dateTimeFormat } from 'common/util/intl'
import { useAdmin, useTrusted } from 'web/hooks/use-admin'
import { useUser } from 'web/hooks/use-user'
import { Button } from '../buttons/button'
import { Col } from '../layout/col'
import { Row } from '../layout/row'

/** Whether someone resolves this market: not a poll, bounty or stock. */
export function canBeResolved(contract: Contract) {
  // Polls and bounties have no mechanism.
  return contract.mechanism !== 'none' && contract.outcomeType !== 'STONK'
}

/**
 * A market that closed and hasn't resolved: tells its creator the Members
 * are waiting on them, and everyone else who they're waiting for.
 */
export function ClosedMarketBanner(props: {
  contract: Contract
  isClosed: boolean
  showResolver: boolean
  onResolve: () => void
}) {
  const { contract, isClosed, showResolver, onResolve } = props
  const user = useUser()
  const isAdmin = useAdmin()
  const isMod = useTrusted()
  const { closeTime, isResolved, creatorId, creatorName, uniqueBettorCount } = contract
  if (!isClosed || isResolved || !closeTime || !canBeResolved(contract)) return null

  const isCreator = !!user && user.id === creatorId
  const closed = `Closed ${formatCloseDate(closeTime)}.`
  const traders = uniqueBettorCount ?? 0

  return (
    <div
      role="status"
      className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
    >
      {isCreator ? (
        <Row className="flex-wrap items-center justify-between gap-3">
          <Col className="gap-0.5">
            <p className="font-semibold">
              {closed}{' '}
              {traders === 0
                ? 'No one bet on it.'
                : traders === 1
                  ? '1 Member is waiting for your answer.'
                  : `${traders} Members are waiting for your answer.`}
            </p>
            <p className="text-sm">
              Resolve it to pay out, or extend the close date if it closed too early.
            </p>
          </Col>
          {!showResolver && (
            <Button color="indigo" onClick={onResolve}>
              Resolve
            </Button>
          )}
        </Row>
      ) : (
        <Row className="flex-wrap items-center justify-between gap-3">
          <p>
            <span className="font-semibold">{closed}</span> Waiting for {creatorName} to resolve it.
            Bets pay out when it does.
          </p>
          {(isAdmin || isMod) && !showResolver && (
            <Button color="purple" size="sm" onClick={onResolve}>
              {isAdmin ? 'Admin resolve' : 'Mod resolve'}
            </Button>
          )}
        </Row>
      )}
    </div>
  )
}

/** "Dec 24", with the year when it isn't this year's. */
function formatCloseDate(time: number) {
  const timeZone = instanceTimezone()
  const year = (t: number) => dateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(t)
  return dateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    ...(year(time) === year(Date.now()) ? {} : { year: 'numeric' }),
  }).format(time)
}
