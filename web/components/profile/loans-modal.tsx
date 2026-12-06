import { useEffect } from 'react'

import { User } from 'common/user'
import { formatMoney } from 'common/util/format'
import { Modal } from 'web/components/layout/modal'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { PayBackLoanForm } from 'web/components/bet/pay-back-loan-form'
import { useIsEligibleForLoans } from 'web/hooks/use-is-eligible-for-loans'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { api } from 'web/lib/api/api'

export function LoansModal(props: {
  user: User
  isOpen: boolean
  setOpen: (open: boolean) => void
  refreshPortfolio?: () => void
}) {
  const { isOpen, user, setOpen, refreshPortfolio } = props
  const { latestPortfolio } = useIsEligibleForLoans(user.id)
  const { data: loanData, refresh: refetchLoanData } = useAPIGetter(
    'get-next-loan-amount',
    { userId: user.id }
  )
  const { refresh: refetchTotalLoan } = useAPIGetter(
    'get-total-loan-amount',
    {}
  )

  const hasOutstandingLoan = (latestPortfolio?.loanTotal ?? 0) > 0
  const totalLoan =
    (loanData?.currentFreeLoan ?? 0) + (loanData?.currentMarginLoan ?? 0)

  // Check if user has lots of money to determine slider size
  const hasLotsOfMoney =
    !!latestPortfolio &&
    latestPortfolio.balance + latestPortfolio.investmentValue > 10000

  useEffect(() => {
    if (isOpen && !user.hasSeenLoanModal)
      api('me/update', { hasSeenLoanModal: true })
  }, [isOpen, user.hasSeenLoanModal])

  return (
    <Modal open={isOpen} setOpen={setOpen} size="mdlg">
      <Col className="bg-canvas-0 text-ink-1000 max-h-[85vh] overflow-y-auto">
        {/* Header */}
        <Col className="border-ink-200 gap-3 border-b px-6 pb-4 pt-6">
          <Row className="items-center gap-3">
            <div className="text-4xl">🏦</div>
            <Col className="gap-0.5">
              <h2 className="text-ink-900 text-xl font-semibold">Loans</h2>
              <p className="text-ink-600 text-sm">
                Free daily loans against your positions
              </p>
            </Col>
          </Row>
        </Col>

        {/* Key Metrics */}
        <Row className="border-ink-100 gap-3 border-b px-6 py-4">
          <Col className="flex-1 gap-1">
            <span className="text-ink-500 text-xs font-medium uppercase tracking-wide">
              Total outstanding loan
            </span>
            <span className="text-ink-900 text-2xl font-semibold">
              {formatMoney(totalLoan)}
            </span>
          </Col>
        </Row>

        {/* Information Section */}
        <Col className="gap-4 px-6 py-5">
          <Col className="text-ink-700 gap-3 text-sm">
            <h3 className="text-ink-900 text-sm font-semibold">How it works</h3>
            <p>
              Free loans are claimed daily via the golden chest and are
              interest-free. They are distributed proportionally across your
              unresolved positions.
            </p>
            <p className="text-ink-500 text-xs">
              All loans are deducted when the question resolves.
            </p>
          </Col>
        </Col>

        {/* Repayment Section */}
        {hasOutstandingLoan && (
          <PayBackLoanForm
            user={user}
            totalLoan={totalLoan}
            hasLotsOfMoney={hasLotsOfMoney}
            onSuccess={() => {
              refetchTotalLoan()
              refetchLoanData()
              if (refreshPortfolio) {
                setTimeout(refreshPortfolio, 1000)
              }
            }}
          />
        )}
      </Col>
    </Modal>
  )
}
