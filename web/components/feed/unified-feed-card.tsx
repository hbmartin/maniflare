import clsx from 'clsx'
import { memo, useState } from 'react'

import { Contract } from 'common/contract'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { FeedContractCard } from 'web/components/contract/feed-contract-card'

export const UnifiedFeedCard = memo(function UnifiedFeedCard(props: {
  contract: Contract
  reason: string
}) {
  const { contract, reason } = props
  const [hidden, setHidden] = useState(false)

  if (hidden) {
    return (
      <Col
        className={clsx(
          'bg-canvas-0 border-canvas-0 rounded-xl border drop-shadow-md'
        )}
      >
        <Row className={'text-ink-400 mb-4 px-4 pt-3 text-sm'}>
          <i>Market hidden</i>
        </Row>
      </Col>
    )
  }

  // Regular contract card
  return (
    <FeedContractCard
      trackingPostfix={'feed'}
      contract={contract}
      key={contract.id}
      hide={() => setHidden(true)}
      feedReason={reason}
    />
  )
})
