import { ChevronDoubleDownIcon } from '@heroicons/react/solid'
import clsx from 'clsx'
import { ENV_CONFIG, TRADE_TERM, TRADING_TERM } from 'common/envs/constants'
import Link from 'next/link'
import React from 'react'
import { GoGraph } from 'react-icons/go'
import { TbTargetArrow } from 'react-icons/tb'
import { track } from 'web/lib/service/analytics'
import { useInstance } from 'web/lib/instance'
import { Col } from './layout/col'
import { Row } from './layout/row'
import { Card } from './widgets/card'

import { ManaCoin } from 'web/public/custom-components/manaCoin'

export const ExplainerPanel = (props: {
  className?: string
  showWhatIsManifold?: boolean
  showAccuracy?: boolean
}) => {
  const { className, showWhatIsManifold = true, showAccuracy = true } = props
  const handleSectionClick = (sectionTitle: string) => {
    track('explainer section click', { sectionTitle })
  }
  return (
    <Col className={clsx('max-w-xl', className)}>
      {showWhatIsManifold && <WhatIsManifold onClick={handleSectionClick} />}
      {showAccuracy && <Accuracy onClick={handleSectionClick} />}
      <PlayMoney onClick={handleSectionClick} />
    </Col>
  )
}

export const ExpandSection = (props: {
  title: React.ReactNode
  children: React.ReactNode
  onClick?: () => void
}) => {
  const { title, children, onClick } = props

  return (
    <Card className="my-2">
      <details className="group flex flex-col gap-2">
        <summary className="flex list-none items-center justify-between px-4 py-3 [&::-webkit-details-marker]:hidden">
          <Row className="items-center text-lg font-semibold">{title}</Row>
          <span className="ml-auto inline-block h-4 w-4 flex-shrink-0">
            <ChevronDoubleDownIcon
              className="h-full w-full transition group-open:-rotate-180"
              aria-hidden
              onClick={onClick}
            />
          </span>
        </summary>
        <div className="text-ink-900 px-4 pb-3">{children}</div>
      </details>
    </Card>
  )
}

const WhatIsManifold = ({
  onClick,
}: {
  onClick: (sectionTitle: string) => void
}) => {
  const { name } = useInstance()
  return (
    <ExpandSection
      title={
        <>
          <GoGraph className="mr-2  " /> What is {name}?
        </>
      }
      onClick={() => onClick('What is this?')}
    >
      <div className="pb-2">
        {name} is a prediction market for its members. Ask a question, and
        members {TRADING_TERM} on the answer; the price of each answer is the
        group's forecast of how likely it is.
      </div>
    </ExpandSection>
  )
}

const Accuracy = ({ onClick }: { onClick: (sectionTitle: string) => void }) => (
  <ExpandSection
    title={
      <>
        <TbTargetArrow className="mr-2" /> Are the predictions accurate?
      </>
    }
    onClick={() => onClick('Are our forecasts accurate?')}
  >
    <div className="pb-2">
      Markets with more traders tend to be better calibrated. The{' '}
      <Link className="text-primary-700 hover:underline" href="/calibration">
        calibration page
      </Link>{' '}
      compares the forecasts here with how their markets resolved.
    </div>
  </ExpandSection>
)

const PlayMoney = ({
  onClick,
}: {
  onClick: (sectionTitle: string) => void
}) => {
  const { name } = useInstance()
  return (
    <ExpandSection
      title={
        <>
          <ManaCoin className="!mr-2 h-4 w-4 grayscale" />
          Why use play money?
        </>
      }
      onClick={() => onClick('Why play money?')}
    >
      <div className="pb-2">
        Mana ({ENV_CONFIG.moneyMoniker}) is the play-money currency used to{' '}
        {TRADE_TERM} on {name}. It cannot be converted to cash.
      </div>
      <div className="pb-2">
        Play money means anyone can try forecasting without any risk, and
        there's more freedom to ask and {TRADE_TERM} on any question.
      </div>
    </ExpandSection>
  )
}
