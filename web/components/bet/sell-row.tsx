import clsx from 'clsx'
import { CPMMContract, MultiContract } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { getStonkDisplayShares } from 'common/stonk'
import { User } from 'common/user'
import { formatShares } from 'common/util/format'
import { useEffect, useState } from 'react'
import { useAnswer } from 'web/hooks/use-answers'
import { Button } from '../buttons/button'
import { Col } from '../layout/col'
import { Modal } from '../layout/modal'
import { Row } from '../layout/row'
import { ModActionTag } from '../moderation/mod-action'
import { OutcomeLabel } from '../outcome-label'
import { MoneyDisplay } from './money-display'
import { SellPanel } from './sell-panel'

export type SellQuoteStatus = 'loading' | 'ready' | 'failed'

export function SellRow(props: {
  metric: ContractMetric
  contract: CPMMContract
  user: User | null | undefined
  className?: string
  hideStatus?: boolean
  quote?: { status: SellQuoteStatus; refresh: () => void }
}) {
  const { className, contract, user, hideStatus, metric, quote } = props
  const isStonk = contract.outcomeType === 'STONK'

  const { totalShares, maxSharesOutcome } = metric
  const sharesOutcome = maxSharesOutcome as 'YES' | 'NO' | null
  const shares = totalShares[sharesOutcome ?? 'YES'] ?? 0
  const [showSellModal, setShowSellModal] = useState(false)
  useEffect(() => {
    if (shares <= 0) setShowSellModal(false)
  }, [shares])

  const { mechanism } = contract

  if (sharesOutcome && shares > 0 && user && mechanism === 'cpmm-1') {
    return (
      <Col className={className}>
        <Row className="items-center justify-between gap-4">
          {!hideStatus && (
            <div>
              {isStonk ? (
                <>You have {getStonkDisplayShares(contract, shares, 2)} shares of </>
              ) : (
                <>
                  You'll get <MoneyDisplay amount={shares} /> on{' '}
                </>
              )}
              <OutcomeLabel outcome={sharesOutcome} contract={contract} truncate={'short'} />{' '}
            </div>
          )}

          <Button
            className="py-1!"
            size="xs"
            color="gray-outline"
            onClick={(e) => {
              quote?.refresh()
              setShowSellModal(true)
              // Necessary in the profile page to prevent the row from being toggled
              e.stopPropagation()
            }}
          >
            Sell
          </Button>
          {showSellModal && (
            <SellSharesModal
              contract={contract}
              metric={metric}
              user={user}
              shares={shares}
              sharesOutcome={sharesOutcome}
              setOpen={setShowSellModal}
              quote={quote}
            />
          )}
        </Row>
      </Col>
    )
  }

  return null
}

export function SellSharesModal(props: {
  className?: string
  contract: CPMMContract | MultiContract
  metric: ContractMetric | undefined
  shares: number
  sharesOutcome: 'YES' | 'NO'
  user: User
  setOpen: (open: boolean) => void
  quote?: { status: SellQuoteStatus; refresh: () => void }
  answerId?: string
  binaryPseudonym?: {
    YES: {
      pseudonymName: string
      pseudonymColor: string
    }
    NO: {
      pseudonymName: string
      pseudonymColor: string
    }
  }
  sellForUserId?: string // Admin-only: sell for another user
}) {
  const {
    className,
    contract,
    shares,
    sharesOutcome,
    metric,
    user,
    setOpen,
    quote,
    answerId,
    binaryPseudonym,
    sellForUserId,
  } = props
  const isStonk = contract.outcomeType === 'STONK'
  const { answer } = useAnswer(answerId)

  return (
    <Modal open={true} setOpen={setOpen}>
      <Col className={clsx('bg-canvas-0 rounded-xl px-6 py-5 sm:px-8 sm:py-6', className)}>
        <h2 className="text-ink-900 mb-4 text-xl font-semibold">
          {sellForUserId && <ModActionTag admin className="mr-2" />}
          {sellForUserId ? 'Sell member’s position' : 'Sell position'}
        </h2>

        {quote?.status === 'loading' ? (
          <p role="status" className="text-ink-600 text-sm">
            Loading current position and chance…
          </p>
        ) : quote?.status === 'failed' ? (
          <div role="alert" className="text-ink-600 text-sm">
            Couldn’t load current position and chance.{' '}
            <button type="button" className="min-h-11 underline" onClick={quote.refresh}>
              Try again
            </button>
          </div>
        ) : (
          <>
            <p className="text-ink-600 mb-5 text-sm leading-relaxed">
              {isStonk ? (
                <>
                  {sellForUserId ? 'This member has' : 'You have'}{' '}
                  <span className="text-ink-900 font-medium">
                    {getStonkDisplayShares(contract, shares)} shares
                  </span>{' '}
                  of{' '}
                </>
              ) : (
                <>
                  {sellForUserId ? 'This member has' : 'You have'}{' '}
                  <span className="text-ink-900 font-medium">{formatShares(shares)} shares</span>{' '}
                  worth{' '}
                  <span className="text-ink-900 font-medium">
                    <MoneyDisplay amount={shares} />
                  </span>{' '}
                  if this {answerId ? 'answer' : 'market'} resolves{' '}
                </>
              )}
              <OutcomeLabel
                outcome={sharesOutcome}
                contract={contract}
                truncate={'short'}
                answer={answer}
                pseudonym={binaryPseudonym}
              />
              .
            </p>

            <SellPanel
              contract={contract}
              shares={shares}
              sharesOutcome={sharesOutcome}
              user={user}
              metric={metric}
              onSellSuccess={() => {
                setOpen(false)
                quote?.refresh()
              }}
              answerId={answerId}
              binaryPseudonym={binaryPseudonym}
              sellForUserId={sellForUserId}
            />
          </>
        )}
      </Col>
    </Modal>
  )
}
