import { useState } from 'react'
import { YesNoCancelSelector } from './bet/yes-no-selector'
import { Spacer } from './layout/spacer'
import { ResolveConfirmationButton } from './buttons/confirmation-button'
import { celebrate } from 'web/lib/celebrate'
import { APIError, api } from 'web/lib/api/api'
import { getProbability } from 'common/calculate'
import { BinaryContract, Contract, resolution } from 'common/contract'
import { Row } from 'web/components/layout/row'
import { ProbabilityInput } from './widgets/probability-input'
import { Button } from './buttons/button'

import { Col } from './layout/col'

import { useUser } from 'web/hooks/use-user'
import { EditCloseTimeModal } from 'web/components/contract/contract-details'
import { XMarkIcon } from '@heroicons/react/20/solid'
import { ModActionBadge, ModActionTag } from 'web/components/moderation/mod-action'

function getResolveButtonColor(outcome: resolution | undefined) {
  return outcome === 'YES'
    ? 'green'
    : outcome === 'NO'
      ? 'red'
      : outcome === 'CANCEL'
        ? 'yellow'
        : outcome === 'MKT'
          ? 'blue'
          : 'indigo'
}

function getResolveButtonLabel(outcome: resolution | undefined, prob: number | undefined) {
  return outcome === 'CANCEL' ? 'N/A' : outcome === 'MKT' ? `${prob ?? ''}%` : (outcome ?? '')
}

export function ResolutionPanel(props: {
  contract: BinaryContract
  inModal?: boolean
  onClose: () => void
}) {
  const { contract, inModal, onClose } = props
  const isCreator = useUser()?.id === contract.creatorId

  const [outcome, setOutcome] = useState<resolution | undefined>()

  const [prob, setProb] = useState<number | undefined>(Math.round(getProbability(contract) * 100))

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const resolve = async () => {
    if (!outcome) return

    setIsSubmitting(true)

    try {
      await api('market/:contractId/resolve', {
        outcome,
        contractId: contract.id,
        probabilityInt: prob,
      })
      if (outcome !== 'CANCEL') celebrate('resolution')
      onClose()
    } catch (e) {
      if (e instanceof APIError) {
        const message = e.message.toString()
        // Check for serialization errors and display friendly message
        if (
          message.toLowerCase().includes('could not serialize access') ||
          message.toLowerCase().includes('serialize access due to read/write dependencies')
        ) {
          setError('The server is busy. Please try resolving again in a moment.')
        } else {
          setError(message)
        }
      } else {
        // Also check non-APIError cases (raw database errors)
        const errorMessage = String(e)
        if (
          errorMessage.toLowerCase().includes('could not serialize access') ||
          errorMessage.toLowerCase().includes('serialize access due to read/write dependencies')
        ) {
          setError('The server is busy. Please try resolving again in a moment.')
        } else {
          console.error(e)
          setError('Error resolving market')
        }
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <>
      <ResolveHeader
        contract={contract}
        isCreator={isCreator}
        onClose={onClose}
        fullTitle={inModal}
      />

      <YesNoCancelSelector selected={outcome} onSelect={setOutcome} />

      <Spacer h={4} />
      {!!error && <div className="text-scarlet-500">{error}</div>}

      <Row className={'items-center justify-between gap-3'}>
        <div className="text-sm">
          {outcome === 'YES' ? (
            <>Pay out members who bought YES.</>
          ) : outcome === 'NO' ? (
            <>Pay out members who bought NO.</>
          ) : outcome === 'CANCEL' ? (
            <>Cancel all bets and refund the mana members spent. You repay earned fees.</>
          ) : outcome === 'MKT' ? (
            <Col className="gap-2">
              <Col className=" gap-2">
                <span>Pay out at this chance:</span>{' '}
                <ProbabilityInput prob={prob} onChange={setProb} className="h-11! w-28" />
              </Col>
              <div className="text-ink-500">
                Members with Yes shares get this percent of the payout, and those with No shares get
                the rest.
              </div>
            </Col>
          ) : (
            <ResolutionExplainer />
          )}
        </div>
        {!inModal && (
          <ResolveConfirmationButton
            size="xl"
            color={getResolveButtonColor(outcome)}
            label={getResolveButtonLabel(outcome, prob)}
            marketTitle={contract.question}
            disabled={!outcome}
            onResolve={resolve}
            isSubmitting={isSubmitting}
          />
        )}
        {inModal && (
          <Button
            color={getResolveButtonColor(outcome)}
            disabled={!outcome || isSubmitting}
            loading={isSubmitting}
            onClick={resolve}
          >
            Resolve to {getResolveButtonLabel(outcome, prob)}
          </Button>
        )}
      </Row>
    </>
  )
}

export function ResolveHeader(props: {
  fullTitle?: boolean
  contract: Contract
  isCreator: boolean
  onClose: () => void
}) {
  const { fullTitle, contract, isCreator, onClose } = props
  const { closeTime } = contract
  const [isEditingCloseTime, setIsEditingCloseTime] = useState(false)
  const setNewCloseTime = (newCloseTime: number) => {
    if (newCloseTime > Date.now()) onClose()
  }
  return (
    <Col>
      <Row className="justify-end">
        <Button onClick={onClose} color="gray-white">
          <XMarkIcon className="mr-2 h-4 w-4" />
          Close
        </Button>
      </Row>
      <Row className="mb-6 items-start justify-between">
        {closeTime && closeTime < Date.now() ? (
          <Col>
            <span className="mb-2 text-lg">
              {!isCreator && <ModActionTag className="mr-2" />}
              If {isCreator ? 'your' : 'this'} market closed too early{' '}
            </span>
            <Button
              color={isCreator ? 'gray' : 'purple-outline'}
              onClick={() => setIsEditingCloseTime(true)}
            >
              {!isCreator && <ModActionBadge className="mr-1" />}
              Extend the close time
            </Button>
          </Col>
        ) : (
          <div />
        )}
      </Row>
      <div className="mb-2 text-lg">
        {!isCreator && <ModActionTag className="mr-2" />}
        If you know the answer, resolve{' '}
        {fullTitle
          ? `"${contract.question}"`
          : isCreator
            ? 'your market'
            : contract.creatorName + `'s market`}
      </div>
      <EditCloseTimeModal
        contract={contract}
        isOpen={isEditingCloseTime}
        setOpen={setIsEditingCloseTime}
        setNewCloseTime={setNewCloseTime}
      />
    </Col>
  )
}

export const ResolutionExplainer = (props: {
  independentMulti?: boolean
  pseudoNumeric?: boolean
}) => {
  const { independentMulti, pseudoNumeric } = props
  const answerOrQuestion = independentMulti ? 'answer' : 'market'
  return (
    <div className="text-ink-500 text-sm">
      {!pseudoNumeric && (
        <>
          Resolves the {answerOrQuestion} and pays out members who got it right. <br />{' '}
        </>
      )}
      If you need help, ask in the comments section below.
    </div>
  )
}
