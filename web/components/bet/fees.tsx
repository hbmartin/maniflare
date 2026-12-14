import { TRADE_TERM } from 'common/envs/constants'
import { InfoTip } from '../widgets/info-tip'
import { MoneyDisplay } from './money-display'

export const FeeDisplay = (props: { totalFees: number; amount: number | undefined }) => {
  const { totalFees, amount } = props
  return (
    <span>
      <span className="text-ink-700 font-semibold">
        <MoneyDisplay amount={totalFees} numberType="toDecimal" />
      </span>
      <InfoTip title="Trading fees">
        {`${(amount ? (100 * totalFees) / amount : 0).toFixed(
          2
        )}% fee. Fees range from 0% to 7% of your ${TRADE_TERM} amount increasing the more unlikely your ${TRADE_TERM} is to pay out.`}
      </InfoTip>
    </span>
  )
}
