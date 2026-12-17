import clsx from 'clsx'
import { BinaryContract, Contract } from 'common/contract'

import { MODAL_CLASS, Modal, SCROLLABLE_MODAL_CLASS } from '../layout/modal'
import { Row } from '../layout/row'
import { SkeletonRows } from 'web/components/widgets/skeleton'
import { UserPositionsTable } from 'web/components/contract/user-positions-table'
import { UncontrolledTabs } from 'web/components/layout/tabs'
import { Col } from 'web/components/layout/col'
import { Avatar } from '../widgets/avatar'
import { UserLink } from '../widgets/user-link'
import { Answer } from 'common/answer'
import { useUniqueBettorCountOnAnswer } from 'web/hooks/use-unique-bettor-count-on-answer'
import { UserHovercard } from '../user/user-hovercard'
import { useBountyAwardCount } from 'web/hooks/use-bounties'
import { shortenNumber } from 'common/util/formatNumber'
import { useBetsOnce } from 'client-common/hooks/use-bets'
import { api } from 'web/lib/api/api'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { BetsTabContent } from 'web/components/contract/bets-tab-content'

export function TradesNumber(props: {
  contract: Contract
  answer?: Answer
  shorten?: boolean
  className?: string
}) {
  const { contract, answer, shorten, className } = props

  const isBounty = contract.outcomeType === 'BOUNTIED_QUESTION'

  const { uniqueBettorCount: uniqueTraders } = contract
  const uniqueAnswerBettorCount = useUniqueBettorCountOnAnswer(contract.id, answer?.id)
  const uniqueBountyRewardCount = useBountyAwardCount(contract)
  const tradesNumber = isBounty
    ? uniqueBountyRewardCount
    : answer
      ? uniqueAnswerBettorCount
      : uniqueTraders || ''
  if (shorten) {
    return <div className={className}>{shortenNumber(+tradesNumber)}</div>
  }
  return <div className={className}>{tradesNumber}</div>
}

export function TradesModal(props: {
  contract: Contract
  modalOpen: boolean
  answer?: Answer
  setModalOpen: (open: boolean) => void
}) {
  const { contract, modalOpen, setModalOpen, answer } = props

  const isPoll = contract.outcomeType === 'POLL'

  const uniqueAnswerBettorCount = useUniqueBettorCountOnAnswer(contract.id, answer?.id)

  return (
    <Modal open={modalOpen} setOpen={setModalOpen} className={clsx(MODAL_CLASS)} size={'lg'}>
      {modalOpen && (
        <div className={clsx(SCROLLABLE_MODAL_CLASS, 'scrollbar-hide')}>
          {isPoll ? (
            <VotesModalContent contract={contract} />
          ) : (
            <BetsModalContent
              contract={contract}
              answerDetails={
                answer
                  ? {
                      answer,
                      totalPositions: uniqueAnswerBettorCount,
                    }
                  : undefined
              }
            />
          )}
        </div>
      )}
    </Modal>
  )
}

function VotesModalContent(props: { contract: Contract }) {
  const { contract } = props
  const { data: voters } = useAPIGetter('get-contract-voters', {
    contractId: contract.id,
  })

  return (
    <Col className="mt-4 gap-3">
      {!voters ? (
        <SkeletonRows rows={3} />
      ) : voters.length == 0 ? (
        'No votes yet...'
      ) : (
        voters.map((voter) => {
          return (
            <UserHovercard userId={voter.id} key={voter.id}>
              <Row className="items-center gap-2">
                <Avatar username={voter.username} avatarUrl={voter.avatarUrl} size={'sm'} />
                <UserLink user={voter} />
              </Row>
            </UserHovercard>
          )
        })
      )}
    </Col>
  )
}

function BetsModalContent(props: {
  contract: Contract
  answerDetails?: {
    answer: Answer
    totalPositions: number
  }
}) {
  const { contract, answerDetails } = props
  const answer = answerDetails?.answer
  const bets = useBetsOnce((params) => api('bets', params), {
    contractId: contract.id,
    answerId: answer?.id,
    filterRedemptions: true,
  })

  return (
    <UncontrolledTabs
      tabs={[
        {
          title: 'Holders',
          content: (
            <UserPositionsTable
              contract={contract as BinaryContract}
              answerDetails={answerDetails}
            />
          ),
        },
        {
          title: 'Recent bets',
          content: !bets ? (
            <SkeletonRows rows={3} />
          ) : (
            <Col className={'mt-2'}>
              <BetsTabContent contract={contract} bets={bets} totalBets={bets.length} />
            </Col>
          ),
        },
      ]}
    />
  )
}
