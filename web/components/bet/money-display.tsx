import { formatWithToken } from 'common/util/format'
import { NumberDisplayType } from '../widgets/token-number'

export function MoneyDisplay(props: {
  amount: number
  numberType?: NumberDisplayType
}) {
  const { amount, numberType } = props

  const toDecimal = numberType === 'toDecimal' ? 2 : undefined

  return (
    <>
      {formatWithToken({
        amount: amount,
        token: 'M$',
        toDecimal: toDecimal,
        short: numberType === 'short',
      })}
    </>
  )
}
