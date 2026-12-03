import { LinkIcon } from '@heroicons/react/outline'
import clsx from 'clsx'
import { Contract, isMultiCpmm } from 'common/contract'
import { getShareUrl } from 'common/util/share'
import toast from 'react-hot-toast'
import { trackShareEvent } from 'web/lib/service/analytics'
import { copyToClipboard } from 'web/lib/util/copy'
import { Button } from '../buttons/button'
import { TweetButton } from '../buttons/tweet-button'
import { Row } from '../layout/row'
import { GradientContainer } from '../widgets/gradient-container'
import { AddBountyButton, CancelBountyButton } from './bountied-question'
import { formatMoney } from 'common/util/format'
import { getUniqueBettorBonusAmount } from 'common/economy'
import { Col } from '../layout/col'
import { useUser } from 'web/hooks/use-user'

export function CreatorSharePanel(props: { contract: Contract }) {
  const { contract } = props
  return (
    <GradientContainer className="mt-4 flex w-full">
      <Col className="w-full gap-4">
        <Row className="flex-wrap items-center gap-2">
          {contract.outcomeType == 'BOUNTIED_QUESTION' && (
            <AddBountyButton contract={contract} />
          )}
          <ShareLinkButton contract={contract} preferLink={true} />
          <TweetButton
            tweetText={
              'I created a question. ' +
              getShareUrl(contract, contract.creatorUsername)
            }
          />
          {contract.outcomeType == 'BOUNTIED_QUESTION' && (
            <CancelBountyButton contract={contract} />
          )}
        </Row>

        {(contract.mechanism === 'cpmm-1' || isMultiCpmm(contract)) && (
          <div className="text-ink-500 text-base">
            Earn{' '}
            {formatMoney(
              getUniqueBettorBonusAmount(
                contract.totalLiquidity,
                'answers' in contract ? contract.answers.length : 0
              )
            )}{' '}
            for each new trader.
          </div>
        )}
      </Col>
    </GradientContainer>
  )
}

export function NonCreatorSharePanel(props: {
  contract: Contract
  children?: React.ReactNode
}) {
  const { contract, children } = props

  return (
    <Row className="my-4 flex-wrap items-center gap-2">
      {contract.outcomeType == 'BOUNTIED_QUESTION' && (
        <AddBountyButton contract={contract} />
      )}
      {children}
      <ShareLinkButton contract={contract} />
      <TweetButton
        tweetText={getShareUrl(contract, contract.creatorUsername)}
        className="hidden sm:flex"
      />
    </Row>
  )
}

const ShareLinkButton = (props: {
  contract: Contract
  preferLink?: boolean
  className?: string
}) => {
  const { contract, preferLink, className } = props
  const user = useUser()
  const url = getShareUrl(contract, user?.username)

  const onClick = () => {
    if (!url) return
    copyToClipboard(url)
    toast.success('Link copied!')

    trackShareEvent('copy market link', url, { contractId: contract.id })
  }

  return (
    <Button
      color="gray-outline"
      size="sm"
      onClick={onClick}
      className={clsx('gap-1.5', className)}
    >
      <LinkIcon className={'h-4 w-4'} aria-hidden />
      {preferLink ? (
        <span>Link</span>
      ) : (
        <>
          <span className="sm:hidden">Share</span>
          <span className="hidden sm:inline">Link</span>
        </>
      )}
    </Button>
  )
}
