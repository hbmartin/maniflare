import type { RowPosition } from 'common/api/market-row'
import { formatMoney, formatMoneyChange } from 'common/util/format'

/**
 * The Member's open Position, in words: "You hold Ṁ36 YES · +Ṁ6", "… YES on
 * Otters …" for one answer, or "… on 2 answers …" for several.
 */
export function positionWords(position: RowPosition) {
  const { value, profit, outcome, answer, answerCount } = position
  const held = [
    'You hold',
    formatMoney(value),
    outcome,
    answer !== undefined && 'on ' + answer,
    answerCount !== undefined && `on ${answerCount} answers`,
  ]
    .filter(Boolean)
    .join(' ')
  return `${held} · ${formatMoneyChange(profit)}`
}

/** What a resolved Market came to for the Member: "Your result +Ṁ20". */
export function resultWords(position: RowPosition, canceled: boolean) {
  return canceled ? 'Your bets were cancelled' : 'Your result ' + formatMoneyChange(position.profit)
}
