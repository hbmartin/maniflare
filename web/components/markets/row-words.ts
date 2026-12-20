import type { RowPosition } from 'common/api/market-row'
import { formatMoney, formatMoneyChange } from 'common/util/format'

/** The held side or answer, current value, and change relative to the amount spent. */
export function positionWords(position: RowPosition) {
  const { value, profit, outcome, answer, answerCount } = position
  const held = [
    outcome ? outcome + ' position' : 'Position',
    answer !== undefined && 'on ' + answer,
    answerCount !== undefined && `on ${answerCount} answers`,
  ]
    .filter(Boolean)
    .join(' ')
  const change =
    profit > 0 ? 'up ' + formatMoney(profit) : profit < 0 ? 'down ' + formatMoney(-profit) : 'even'
  return `${held} · worth ${formatMoney(value)} · ${change}`
}

/** What a resolved Market came to for the Member: "Your result +Ṁ20". */
export function resultWords(position: RowPosition, canceled: boolean) {
  return canceled ? 'Your bets were cancelled' : 'Your result ' + formatMoneyChange(position.profit)
}
