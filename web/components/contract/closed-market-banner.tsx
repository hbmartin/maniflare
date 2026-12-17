import { type Contract } from 'common/contract'
import { useAdmin, useTrusted } from 'web/hooks/use-admin'
import { useUser } from 'web/hooks/use-user'
import { Button } from '../buttons/button'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { DateTime } from '../widgets/date-time'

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
  // Members holding shares in an outcome not yet settled, if known.
  waitingHolders: number | undefined
  showResolver: boolean
  onResolve: () => void
}) {
  const { contract, isClosed, waitingHolders, showResolver, onResolve } = props
  const user = useUser()
  const isAdmin = useAdmin()
  const isMod = useTrusted()
  const { closeTime, isResolved, creatorId, creatorName } = contract
  if (!isClosed || isResolved || !closeTime || !canBeResolved(contract)) return null

  const isCreator = !!user && user.id === creatorId
  const closed = (
    <>
      Closed <DateTime time={closeTime} format="date" focusable />.
    </>
  )

  return (
    <div
      role="status"
      className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
    >
      {isCreator ? (
        <Row className="flex-wrap items-center justify-between gap-3">
          <Col className="gap-0.5">
            <p className="font-semibold">
              {closed} {waitingText(waitingHolders)}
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
            <Button color="gray-outline" size="sm" onClick={onResolve}>
              {isAdmin ? 'Admin resolve' : 'Mod resolve'}
            </Button>
          )}
        </Row>
      )}
    </div>
  )
}

/** "3 members are waiting for your answer." Nothing until the count loads. */
export function waitingText(waitingHolders: number | undefined) {
  if (waitingHolders === undefined) return ''
  if (waitingHolders === 0) return 'No one is holding shares in it.'
  if (waitingHolders === 1) return '1 member is waiting for your answer.'
  return `${waitingHolders} members are waiting for your answer.`
}
