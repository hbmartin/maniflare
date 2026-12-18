import { Contract, BinaryContract, CPMMMultiContract, isMultiCpmm } from 'common/contract'
import { User } from 'common/user'
import { useEffect, useState } from 'react'
import { goToSignIn } from 'web/lib/auth/client'
import { BetDialog, MultiBetDialog } from '../bet/bet-dialog'
import { Button } from '../buttons/button'
import { MODAL_CLASS, Modal } from '../layout/modal'
import { Row } from '../layout/row'
import { NumericResolutionPanel } from '../numeric-resolution-panel'
import { ResolutionPanel } from '../resolution-panel'
import { isClosed } from 'web/components/contract/contract-status-label'
import {
  AnswersResolvePanel,
  IndependentAnswersResolvePanel,
} from '../answers/answer-resolve-panel'
import { useUser } from 'web/hooks/use-user'
import { track } from 'web/lib/service/analytics'
import { PollPanel } from '../poll/poll-panel'
import { BinaryOutcomes } from '../bet/bet-panel'

export function Action(props: { contract: Contract }) {
  const { contract } = props
  return (
    <Row className="h-min flex-wrap gap-2 align-top">
      <VoteButton contract={contract} />
      <BetButton contract={contract} />
      <ResolveButton contract={contract} />
    </Row>
  )
}

const VoteButton = (props: { contract: Contract }) => {
  const user = useUser()
  const [open, setOpen] = useState(false)

  if (props.contract.outcomeType === 'POLL') {
    return (
      <>
        <Button
          size="sm"
          color="gray-outline"
          className="min-h-11 lg:min-h-0"
          aria-label={`Vote on ${props.contract.question}`}
          aria-haspopup="dialog"
          onClick={() => {
            if (!user) {
              goToSignIn()
              return
            }
            setOpen(true)
          }}
        >
          Vote
        </Button>
        {open && (
          <Modal open={open} setOpen={setOpen} size="md" className={MODAL_CLASS}>
            <PollPanel contract={props.contract} />
          </Modal>
        )}
      </>
    )
  }

  return <></>
}

function BetButton(props: {
  contract: Contract
  user?: User | null
  initialOutcome?: BinaryOutcomes
  questionTitle?: string
}) {
  const { contract, initialOutcome, questionTitle } = props
  const user = useUser()
  const [open, setOpen] = useState(false)
  const [openMC, setOpenMC] = useState(false)
  if (
    !isClosed(contract) &&
    !contract.isResolved &&
    (contract.mechanism === 'cpmm-1' || isMultiCpmm(contract))
  ) {
    return (
      <>
        <Button
          size="sm"
          color="gray-outline"
          className="min-h-11 lg:min-h-0"
          aria-label={`Bet on ${questionTitle ?? contract.question}`}
          aria-haspopup="dialog"
          onClick={() => {
            track('bet intent', {
              location: 'contract table',
              token: contract.token,
              contractId: contract.id,
              outcome: initialOutcome,
              signedOut: !user,
            })
            if (!user) {
              goToSignIn()
              return
            }
            if (contract.mechanism === 'cpmm-1') {
              setOpen(true)
            } else {
              setOpenMC(true)
            }
          }}
        >
          Bet
        </Button>
        {openMC && (
          <MultiBetDialog
            contract={contract as CPMMMultiContract}
            open={openMC}
            setOpen={setOpenMC}
          />
        )}
        {open && (
          <BetDialog
            contract={contract as BinaryContract}
            open={open}
            setOpen={setOpen}
            trackingLocation="contract table"
            initialOutcome={initialOutcome}
            questionPseudonym={questionTitle}
          />
        )}
      </>
    )
  }
  return <></>
}

function ResolveButton(props: { contract: Contract }) {
  const { contract } = props
  const user = useUser()
  const [open, setOpen] = useState(false)
  const isClosed = contract.closeTime && contract.closeTime < Date.now()
  const canResolve = !!(
    user &&
    isClosed &&
    !contract.isResolved &&
    contract.creatorId === user?.id &&
    (contract.outcomeType === 'PSEUDO_NUMERIC' ||
      contract.outcomeType === 'BINARY' ||
      contract.outcomeType === 'QUADRATIC_FUNDING' ||
      contract.outcomeType === 'MULTIPLE_CHOICE')
  )

  // The panel closes once the market can no longer be resolved from here:
  // resolved, or open to trading again with a later close time. It shows the
  // market that closed it once first, which is what a batch reports on
  // closing reads.
  useEffect(() => {
    if (!canResolve) setOpen(false)
  }, [canResolve])

  if (!canResolve && !open) return <></>
  return (
    <>
      {canResolve && (
        <Button
          size="sm"
          color="indigo"
          className="min-h-11 lg:min-h-0"
          aria-label={`Resolve ${contract.question}`}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          Resolve
        </Button>
      )}
      {open && (
        <Modal open={open} setOpen={setOpen} className={MODAL_CLASS} size="md">
          <SmallResolutionPanel contract={contract} setOpen={setOpen} />
        </Modal>
      )}
    </>
  )
}

function SmallResolutionPanel(props: { contract: Contract; setOpen: (open: boolean) => void }) {
  const { contract, setOpen } = props
  const outcomeType = contract.outcomeType
  return outcomeType === 'PSEUDO_NUMERIC' ? (
    <NumericResolutionPanel contract={contract} onClose={() => setOpen(false)} inModal />
  ) : outcomeType === 'BINARY' ? (
    <ResolutionPanel contract={contract} onClose={() => setOpen(false)} inModal />
  ) : outcomeType === 'MULTIPLE_CHOICE' && !contract.shouldAnswersSumToOne ? (
    <IndependentAnswersResolvePanel
      contract={contract as CPMMMultiContract}
      onClose={() => setOpen(false)}
      inModal
    />
  ) : outcomeType === 'MULTIPLE_CHOICE' ? (
    <AnswersResolvePanel
      contract={contract as CPMMMultiContract}
      onClose={() => setOpen(false)}
      inModal
    />
  ) : (
    <></>
  )
}
