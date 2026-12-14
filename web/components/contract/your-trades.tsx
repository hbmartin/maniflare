import { useBetsOnce, useUnfilledBets } from 'client-common/hooks/use-bets'
import { Bet, LimitBet } from 'common/bet'
import { Contract } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { sortBy, uniqBy } from 'lodash'
import { ContractBetsTable } from 'web/components/bet/contract-bets-table'
import { LoanButton } from 'web/components/bet/loan-button'
import { YourOrders } from 'web/components/bet/order-book'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'

export function YourTrades(props: {
  contract: Contract
  contractMetric: ContractMetric | undefined
  yourNewBets: Bet[]
}) {
  const { contract, contractMetric, yourNewBets } = props
  const user = useUser()

  const isCpmm1 = contract.mechanism === 'cpmm-1'
  const unfilledBets = useUnfilledBets(
    contract.id,
    (params) => api('bets', params),
    useIsPageVisible,
    { enabled: isCpmm1 }
  )
  const allLimitBets = (isCpmm1 && unfilledBets) || []
  const userLimitBets = allLimitBets.filter((bet) => bet.userId === user?.id) as LimitBet[]

  // Open orders can exist before the first fill. Keep listening for them,
  // but don't request a trade ledger with no position to display.
  return (
    <>
      {isCpmm1 && userLimitBets.length > 0 && (
        <YourOrders contract={contract} bets={userLimitBets} />
      )}
      {contractMetric && (
        <TradeHistory
          contract={contract}
          contractMetric={contractMetric}
          yourNewBets={yourNewBets}
        />
      )}
    </>
  )
}

function TradeHistory(props: {
  contract: Contract
  contractMetric: ContractMetric
  yourNewBets: Bet[]
}) {
  const { contract, contractMetric, yourNewBets } = props
  const user = useUser()
  const staticBets = useBetsOnce((params) => api('bets', params), {
    contractId: contract.id,
    userId: contractMetric.userId,
    order: 'asc',
  })

  const userBets = sortBy(uniqBy([...yourNewBets, ...(staticBets ?? [])], 'id'), 'createdTime')
  const visibleUserBets = userBets.filter((bet) => !bet.isRedemption && bet.amount !== 0)

  if (!visibleUserBets.length) return null
  const showLoanButton = user && contract.token === 'MANA' && !contract.isResolved

  return (
    <Col className="bg-canvas-0 overflow-hidden">
      <Row className="items-center justify-between px-4 pb-1 pt-3">
        <span className="text-ink-900 text-base font-semibold">Your trades</span>
        {showLoanButton && <LoanButton contractId={contract.id} user={user} />}
      </Row>
      <div className="overflow-x-auto px-4 pb-2">
        <ContractBetsTable
          contractMetric={contractMetric}
          contract={contract}
          bets={userBets}
          isYourBets
        />
      </div>
    </Col>
  )
}
