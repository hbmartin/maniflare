import clsx from 'clsx'
import { useState } from 'react'
import { Button } from '../buttons/button'
import { NO_OUTLINE, YES_OUTLINE } from './outcome-outline'
import { Col } from '../layout/col'
import { Row } from '../layout/row'
import { Modal, MODAL_CLASS } from '../layout/modal'
import { BuyPanel } from './bet-panel'
import { track } from 'web/lib/service/analytics'
import { BinaryContract, StonkContract } from 'common/contract'
import { User } from 'common/user'
import { goToSignIn } from 'web/lib/auth/client'
import { TRADE_TERM } from 'common/envs/constants'
import { capitalize } from 'lodash'

export function BetButton(props: {
  contract: BinaryContract | StonkContract
  user: User | null | undefined
  feedReason?: string
  className?: string
  labels?: { yes: string; no: string }
  questionTitle?: string
  // Analytics location for the bet. 'feed card' bets count toward the home
  // feed conversion rate, so callers outside the feed must pass their own.
  location?: string
}) {
  const {
    contract,
    labels,
    user,
    className,
    feedReason,
    questionTitle,
    location = 'feed card',
  } = props
  const { closeTime } = contract
  const isClosed = closeTime && closeTime < Date.now()
  const [dialogueThatIsOpen, setDialogueThatIsOpen] = useState<string | undefined>(undefined)
  if (isClosed) return null
  const open = dialogueThatIsOpen === 'YES' || dialogueThatIsOpen === 'NO'

  const handleBetButtonClick = (outcome: 'YES' | 'NO') => {
    if (!user) {
      goToSignIn()
      return
    }
    track('bet intent', {
      location,
      outcome,
      token: contract.token,
      contractId: contract.id,
    })
    setDialogueThatIsOpen(outcome)
  }

  return (
    <div className={className}>
      <Button
        color="none"
        size="xs"
        aria-label={`${labels?.yes ?? `${capitalize(TRADE_TERM)} Yes`} on ${
          questionTitle ?? contract.question
        }`}
        aria-haspopup="dialog"
        onClick={() => handleBetButtonClick('YES')}
        className={clsx(YES_OUTLINE, 'mr-2')}
      >
        {labels?.yes ?? `${capitalize(TRADE_TERM)} Yes`}
      </Button>

      <Button
        color="none"
        size="xs"
        className={NO_OUTLINE}
        aria-label={`${labels?.no ?? `${capitalize(TRADE_TERM)} No`} on ${
          questionTitle ?? contract.question
        }`}
        aria-haspopup="dialog"
        onClick={() => handleBetButtonClick('NO')}
      >
        {labels?.no ?? `${capitalize(TRADE_TERM)} No`}
      </Button>

      {open && (
        <Modal
          open={open}
          ariaLabel={`Bet on ${questionTitle ?? contract.question}`}
          setOpen={(open) => {
            setDialogueThatIsOpen(open ? dialogueThatIsOpen : undefined)
          }}
          className={clsx(MODAL_CLASS, 'pointer-events-auto max-h-128 overflow-auto')}
        >
          <Col>
            <h2 className="mb-4 mt-0 text-xl">{questionTitle ?? contract.question}</h2>
            <BuyPanel
              contract={contract}
              initialOutcome={dialogueThatIsOpen === 'YES' ? 'YES' : 'NO'}
              onBuySuccess={() => setTimeout(() => setDialogueThatIsOpen(undefined), 500)}
              location={location}
              inModal={true}
              feedReason={feedReason}
            />
            <Row className="mt-3 justify-end">
              <a
                href={`/${contract.creatorUsername}/${contract.slug}`}
                className="text-ink-600 hover:text-ink-900 inline-flex min-h-11 items-center text-sm transition-colors"
                onClick={() => setDialogueThatIsOpen(undefined)}
              >
                See market →
              </a>
            </Row>
          </Col>
        </Modal>
      )}
    </div>
  )
}
