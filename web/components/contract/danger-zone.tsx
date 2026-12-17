import { Contract, isMultiCpmm, MINUTES_ALLOWED_TO_UNRESOLVE } from 'common/contract'
import { WEEK_MS } from 'common/util/time'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import { useEffect } from 'react'
import { useAdmin, useTrusted } from 'web/hooks/use-admin'
import { useUser } from 'web/hooks/use-user'
import { Button } from '../buttons/button'
import { DeleteMarketButton } from '../buttons/delete-market-button'
import { UnresolveButton } from '../buttons/unresolve-button'
import { ModActionBadge } from '../moderation/mod-action'
import { Row } from '../layout/row'

dayjs.extend(utc)

export function DangerZone(props: {
  contract: Contract
  setShowResolver: (showResolver: boolean) => void
  showUnresolver: boolean
  setShowUnresolver: (showUnresolver: boolean) => void
  showReview: boolean
  setShowReview: (showReview: boolean) => void
  userHasBet: boolean
  hasReviewed?: boolean
}) {
  const {
    contract,
    setShowResolver,
    showUnresolver,
    setShowUnresolver,
    showReview,
    setShowReview,
    userHasBet,
    hasReviewed,
  } = props
  const {
    creatorId,
    outcomeType,
    mechanism,
    isResolved,
    resolution,
    resolutionTime,
    resolverId,
    uniqueBettorCount,
  } = contract

  const isAdmin = useAdmin()
  const isMod = useTrusted()
  const user = useUser()
  const isCreator = user?.id === creatorId

  const canReview =
    !!user &&
    !isCreator &&
    isResolved &&
    resolverId === creatorId &&
    outcomeType !== 'STONK' &&
    mechanism !== 'none' &&
    !hasReviewed

  const canUpdateReview =
    !!user &&
    !isCreator &&
    isResolved &&
    resolverId === creatorId &&
    outcomeType !== 'STONK' &&
    mechanism !== 'none' &&
    hasReviewed

  const canDelete =
    isCreator &&
    isResolved &&
    resolution === 'CANCEL' &&
    (!uniqueBettorCount || uniqueBettorCount < 2)

  const now = dayjs().utc()
  const creatorCanUnresolve =
    isCreator &&
    resolutionTime &&
    now.diff(dayjs(resolutionTime), 'minute') < MINUTES_ALLOWED_TO_UNRESOLVE

  const isIndependentMulti =
    (outcomeType === 'MULTIPLE_CHOICE' ||
      outcomeType === 'MULTI_NUMERIC' ||
      outcomeType === 'DATE') &&
    isMultiCpmm(contract) &&
    'shouldAnswersSumToOne' in contract &&
    !contract.shouldAnswersSumToOne
  const hasResolvedIndependentAnswers =
    isIndependentMulti &&
    'answers' in contract &&
    contract.answers.some((answer) => !!answer.resolution)

  const canUnresolve =
    isResolved && !isIndependentMulti && (isAdmin || isMod || (isCreator && creatorCanUnresolve))

  const canUnresolveIndependentAnswers =
    hasResolvedIndependentAnswers && (isAdmin || isMod || isCreator)

  useEffect(() => {
    if (canReview && userHasBet && Date.now() - (contract.resolutionTime ?? 0) < WEEK_MS) {
      setShowReview(true)
    } else {
      setShowReview(false)
    }
  }, [canReview, userHasBet, contract.resolutionTime])

  // Close the resolve panel once the market resolves. Resolve itself is on
  // the Manage menu and, once the market closes, the banner above it.
  useEffect(() => {
    if (isResolved) setShowResolver(false)
  }, [isResolved])

  if (!user) return null
  if (
    !canReview &&
    !canUpdateReview &&
    !canDelete &&
    !canUnresolve &&
    !canUnresolveIndependentAnswers
  )
    return null

  return (
    <Row className="my-2 w-full flex-wrap justify-end gap-2">
      {canReview && !showReview && (
        <Button
          color="gray-outline"
          size="2xs"
          className="self-end"
          onClick={() => setShowReview(true)}
        >
          Review
        </Button>
      )}

      {canUpdateReview && !showReview && (
        <Button
          color="gray-outline"
          size="2xs"
          className="self-end"
          onClick={() => setShowReview(true)}
        >
          Update review
        </Button>
      )}

      {canDelete && <DeleteMarketButton contractId={contract.id} />}
      {canUnresolve && (
        <UnresolveButton contractId={contract.id} modAction={!(isCreator && creatorCanUnresolve)} />
      )}
      {canUnresolveIndependentAnswers && (
        <>
          <Button
            size="2xs"
            color="gray-outline"
            onClick={() => {
              setShowResolver(false)
              setShowUnresolver(!showUnresolver)
            }}
          >
            {!isCreator && <ModActionBadge className="mr-1" />}
            Unresolve
          </Button>
        </>
      )}
    </Row>
  )
}
