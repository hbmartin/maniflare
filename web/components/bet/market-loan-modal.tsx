import { BanknotesIcon } from '@heroicons/react/24/outline'
import { useEffect } from 'react'
import { Modal } from 'web/components/layout/modal'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { User } from 'common/user'
import { LOAN_DAILY_INTEREST_RATE } from 'common/loans'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { formatMoney } from 'common/util/format'
import { api } from 'web/lib/api/api'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'

export function MarketLoanModal(props: {
  user: User
  isOpen: boolean
  setOpen: (open: boolean) => void
  contractId: string
  answerId?: string
}) {
  const { isOpen, user, setOpen, contractId, answerId } = props
  const { data: loanData } = useAPIGetter('get-market-loan-max', {
    contractId,
    answerId,
  })

  useEffect(() => {
    if (isOpen && !user.hasSeenLoanModal) api('me/update', { hasSeenLoanModal: true })
  }, [isOpen, user.hasSeenLoanModal])

  const currentFreeLoan = loanData?.currentFreeLoan ?? 0
  const currentMarginLoan = loanData?.currentMarginLoan ?? 0
  const totalOutstandingLoan = currentFreeLoan + currentMarginLoan

  return (
    <Modal open={isOpen} setOpen={setOpen} size="md">
      <Col className="bg-canvas-0 text-ink-1000 max-h-[85vh] overflow-y-auto">
        <Col className="border-ink-200 gap-1 border-b px-6 pb-4 pt-6">
          <Row className="items-center gap-3">
            <BanknotesIcon className="text-ink-700 h-8 w-8 shrink-0" aria-hidden />
            <h2 className="text-ink-900 text-xl font-semibold">Loans on this market</h2>
          </Row>
          <p className="text-ink-600 text-sm">What you have borrowed against this position</p>
        </Col>

        {!loanData ? (
          <Col className="items-center justify-center p-8">
            <LoadingIndicator />
          </Col>
        ) : (
          <>
            <Col className="border-ink-200 gap-3 border-b px-6 py-5">
              <LoanRow title="Daily loan" detail="No interest" amount={currentFreeLoan} />
              <LoanRow
                title="Margin loans"
                detail={`${LOAN_DAILY_INTEREST_RATE * 100}% interest a day`}
                amount={currentMarginLoan}
              />
              <Row className="border-ink-200 items-center justify-between border-t pt-3">
                <span className="text-ink-700 font-medium">Total outstanding</span>
                <span className="text-ink-900 text-2xl font-bold tabular-nums">
                  {formatMoney(totalOutstandingLoan)}
                </span>
              </Row>
            </Col>

            <Col className="gap-1 px-6 py-5">
              <p className="text-ink-900 font-semibold">Loans are repaid automatically</p>
              <p className="text-ink-700 text-sm">
                When you sell or the market resolves, your loans are repaid first. Margin loans are
                repaid before the daily loan, so they stop costing interest.
              </p>
            </Col>
          </>
        )}
      </Col>
    </Modal>
  )
}

function LoanRow(props: { title: string; detail: string; amount: number }) {
  const { title, detail, amount } = props
  return (
    <Row className="items-center justify-between gap-4">
      <Col>
        <span className="text-ink-900 font-semibold">{title}</span>
        <span className="text-ink-600 text-sm">{detail}</span>
      </Col>
      <Col className="items-end">
        <span className="text-ink-900 text-xl font-bold tabular-nums">{formatMoney(amount)}</span>
        <span className="text-ink-600 text-xs">Outstanding</span>
      </Col>
    </Row>
  )
}
