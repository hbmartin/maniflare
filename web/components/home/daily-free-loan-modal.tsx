import { BanknotesIcon, CheckCircleIcon } from '@heroicons/react/24/outline'
import { useState } from 'react'

import { FREE_LOAN_POSITION_PERCENT, nextInstanceMidnightMs } from 'common/loans'
import { User } from 'common/user'
import { formatMoney } from 'common/util/format'
import { Col } from 'web/components/layout/col'
import { Modal } from 'web/components/layout/modal'
import { Row } from 'web/components/layout/row'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { DateTime } from 'web/components/widgets/date-time'
import { Tooltip } from 'web/components/widgets/tooltip'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useInstance } from 'web/lib/instance'

export function DailyFreeLoanModal(props: {
  isOpen: boolean
  setOpen: (open: boolean) => void
  user: User
}) {
  const { isOpen, setOpen, user } = props

  const { data: freeLoanData } = useAPIGetter('get-free-loan-available', {
    userId: user.id,
  })

  if (!freeLoanData) {
    return (
      <Modal open={isOpen} setOpen={setOpen}>
        <Col className="bg-canvas-0 items-center justify-center rounded-md p-8">
          <LoadingIndicator />
        </Col>
      </Modal>
    )
  }

  const canClaim = freeLoanData.canClaim
  const freeLoanAvailable = freeLoanData.available
  const currentFreeLoan = freeLoanData.currentFreeLoan ?? 0
  const currentMarginLoan = freeLoanData.currentMarginLoan ?? 0
  const totalLoan = freeLoanData.totalLoan ?? 0
  const todaysClaim = freeLoanData.todaysFreeLoan ?? 0

  // Determine the reason for ineligibility
  const alreadyClaimedToday = todaysClaim > 0
  const atMaxLoanLimit = freeLoanData.totalLoan >= freeLoanData.maxLoan && freeLoanData.maxLoan > 0
  const noEligiblePositions = !alreadyClaimedToday && !atMaxLoanLimit && freeLoanAvailable < 1
  const claimable = canClaim && freeLoanAvailable >= 1
  const Icon = alreadyClaimedToday ? CheckCircleIcon : BanknotesIcon

  return (
    <Modal open={isOpen} setOpen={setOpen} size="md">
      <Col className="bg-canvas-0 text-ink-1000 overflow-hidden rounded-xl">
        <Row className="border-ink-200 items-center gap-4 border-b px-6 py-5">
          <div className="bg-primary-50 text-primary-700 flex h-12 w-12 shrink-0 items-center justify-center rounded-full">
            <Icon aria-hidden className="h-7 w-7" />
          </div>
          <Col className="gap-0.5">
            <h2 className="text-ink-1000 text-xl font-bold">Daily loan</h2>
            <p className="text-ink-600 text-sm">A free loan against your positions, once a day</p>
          </Col>
        </Row>

        <div className="border-ink-200 border-b px-6 py-4">
          <dl className="grid grid-cols-2 gap-4">
            <div className="bg-canvas-50 rounded-lg p-3">
              <dt className="text-ink-600 text-sm">Claimed today</dt>
              <dd className="text-ink-1000 text-xl font-bold tabular-nums">
                {formatMoney(todaysClaim)}
              </dd>
            </div>
            <div className="bg-canvas-50 rounded-lg p-3">
              <dt className="text-ink-600 text-sm">Total loan</dt>
              <dd className="text-ink-1000 text-xl font-bold tabular-nums">
                {formatMoney(totalLoan)}
              </dd>
            </div>
          </dl>
          <p className="text-ink-600 mt-2 text-sm tabular-nums">
            {totalLoan > 0 && (
              <>
                Free {formatMoney(currentFreeLoan)} · Margin {formatMoney(currentMarginLoan)} ·{' '}
              </>
            )}
            Maximum {formatMoney(freeLoanData.maxLoan)}
          </p>
        </div>

        <div className="bg-canvas-50 px-6 py-3">
          <p className="text-ink-700 text-sm">
            {claimable ? (
              <>Select Loan on the stats bar to claim {formatMoney(freeLoanAvailable)}.</>
            ) : atMaxLoanLimit ? (
              <>
                You’ve reached the maximum loan of {formatMoney(freeLoanData.maxLoan)}. Repay some
                to borrow more.
              </>
            ) : noEligiblePositions ? (
              <>
                Hold positions in{' '}
                <Tooltip text="Listed, ranked markets with 10 or more traders that are at least a day old">
                  <span className="cursor-help underline decoration-dotted">eligible markets</span>
                </Tooltip>{' '}
                to start earning daily loans.
              </>
            ) : (
              <>
                Your next loan is available <NextLoanTime />.
              </>
            )}
          </p>
        </div>

        <Col className="gap-3 px-6 py-4">
          <h3 className="text-ink-1000 font-semibold">How it works</h3>
          <ul className="text-ink-700 list-disc space-y-1 pl-5 text-sm">
            <li>
              Each day you can borrow{' '}
              <span className="tabular-nums">{Math.round(FREE_LOAN_POSITION_PERCENT * 100)}%</span>{' '}
              of your positions’ value.
            </li>
            <li>Loans charge no interest.</li>
            <li>A loan is repaid from the position when its market resolves.</li>
          </ul>
        </Col>
      </Col>
    </Modal>
  )
}

// Loans reset at midnight in the instance timezone, which may not be the
// Member's: "tomorrow" in theirs could be hours early or late.
function NextLoanTime() {
  const { timezone } = useInstance()
  const [at] = useState(() => nextInstanceMidnightMs(new Date(), timezone))
  return <DateTime time={at} format="deadline" focusable />
}
