import { Placement } from '@floating-ui/react'
import clsx from 'clsx'

import { Contract, isMultiCpmm } from 'common/contract'
import { getTierIndexFromLiquidity, getTierIndexFromLiquidityAndAnswers } from 'common/tier'
import { formatWithToken } from 'common/util/format'
import { DropletIcon } from 'web/components/icons/droplet-icon'
import { Tooltip } from '../widgets/tooltip'

export function LiquidityTooltip(props: {
  contract: Contract
  className?: string
  placement?: Placement
  iconClassName?: string
}) {
  const { contract, className, placement = 'bottom', iconClassName } = props
  const { mechanism } = contract

  const hasAnswers = isMultiCpmm(contract)
  const totalLiquidity = 'totalLiquidity' in contract ? contract.totalLiquidity : 0
  const liquidityTier = hasAnswers
    ? getTierIndexFromLiquidityAndAnswers(totalLiquidity, contract.answers.length) - 1
    : getTierIndexFromLiquidity(totalLiquidity)
  if (!isMultiCpmm(contract) && mechanism !== 'cpmm-1') return <></>
  const amount = totalLiquidity
  return (
    <Tooltip
      text={`${formatWithToken({
        amount,
        token: 'M$',
      })} of liquidity${
        hasAnswers
          ? ` (${formatWithToken({
              amount: amount / contract.answers.length,
              token: 'M$',
              short: true,
            })} per answer)`
          : ''
      }`}
      placement={placement}
      className={clsx('flex flex-row items-center gap-0.5', className)}
      tooltipClassName="z-40"
    >
      <DropletIcon
        className={clsx('h-4 w-4', iconClassName)}
        level={liquidityTier < 1 ? 'empty' : liquidityTier < 2 ? 'half' : 'full'}
        aria-hidden
      />
      <span className="sr-only">Liquidity </span>
      {formatWithToken({
        amount,
        token: 'M$',
        short: true,
      })}
    </Tooltip>
  )
}
