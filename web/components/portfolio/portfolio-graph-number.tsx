import clsx from 'clsx'
import { Col } from '../layout/col'
import { TokenNumber } from '../widgets/token-number'
import { PortfolioMode } from './portfolio-graph'

export const PortfolioGraphNumber = (props: {
  numberType: 'balance' | 'investment' | 'profit'
  descriptor: string
  portfolioFocus: PortfolioMode
  displayedAmount: number | undefined
  onClick: () => void
  className?: string
}) => {
  const {
    portfolioFocus,
    numberType,
    descriptor,
    displayedAmount,
    onClick,
    className,
  } = props

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      className={clsx(
        'group cursor-pointer select-none rounded px-2 py-1 transition-colors',
        portfolioFocus !== 'all' && portfolioFocus !== numberType
          ? 'opacity-50 hover:opacity-[0.75]'
          : portfolioFocus == numberType
          ? 'opacity-100'
          : 'opacity-[0.75] hover:opacity-100',
        className
      )}
      onClick={onClick}
    >
      <Col>
        <TokenNumber
          amount={displayedAmount}
          className={clsx('font-bold transition-all', className)}
          coinType="mana"
        />

        <div
          className={clsx(
            portfolioFocus == numberType ? 'text-white/80' : 'text-ink-600',
            ' mx-auto -mt-1 text-xs transition-all'
          )}
        >
          {descriptor}
        </div>
      </Col>
    </div>
  )
}
