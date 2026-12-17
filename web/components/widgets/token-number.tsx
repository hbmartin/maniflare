import {
  MINUS,
  formatMoneyNoMoniker,
  getMoneyNumber,
  getMoneyNumberToDecimal,
} from 'common/util/format'
import { ManaCoin } from 'web/public/custom-components/manaCoin'
import { Row } from '../layout/row'
import { useAnimatedNumber } from 'web/hooks/use-animated-number'
import { animated } from '@react-spring/web'
import clsx from 'clsx'
import { shortenNumber } from 'common/util/formatNumber'

export type NumberDisplayType = 'short' | 'animated' | 'toDecimal'

export function TokenNumber(props: {
  amount?: number
  numberType?: NumberDisplayType
  className?: string
  isInline?: boolean
  coinClassName?: string
  hideAmount?: boolean
  style?: React.CSSProperties
}) {
  const { hideAmount, amount, numberType, className, isInline, coinClassName, style } = props

  return (
    <Row
      className={clsx(
        'items-center whitespace-nowrap tabular-nums',
        isInline && 'inline-flex',
        className
      )}
      style={style}
    >
      {amount !== undefined && !hideAmount && getMoneyNumber(amount) < 0 && MINUS}
      <ManaCoin className={coinClassName} />

      {hideAmount ? (
        ''
      ) : amount == undefined ? (
        '---'
      ) : numberType == 'short' ? (
        shortenNumber(Math.abs(amount ?? 0))
      ) : numberType == 'animated' ? (
        <AnimatedNumber amount={Math.abs(amount ?? 0)} />
      ) : numberType == 'toDecimal' ? (
        getMoneyNumberToDecimal(Math.abs(amount ?? 0))
      ) : (
        formatMoneyNoMoniker(Math.abs(amount))
      )}
    </Row>
  )
}

function AnimatedNumber(props: { amount?: number }) {
  const { amount } = props
  const balance = useAnimatedNumber(amount ?? 0)
  return <animated.div>{balance.to((b) => formatMoneyNoMoniker(b))}</animated.div>
}
