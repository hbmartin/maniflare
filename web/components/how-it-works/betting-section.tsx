import { formatMoney, formatPercent, formatShares } from 'common/util/format'
import { initialScenario, simulateBet } from 'web/lib/bet-simulator'
import { BetSimulator } from './bet-simulator'
import { LearnSection } from './learn-section'

// The simulator's starting bet, worked out by the simulator itself, so the
// example in the text and the one in the simulator always agree.
const example = simulateBet(initialScenario, 'YES')

/** Betting, Payout and Liquidity, with the Bet simulator. */
export function BettingSection() {
  return (
    <LearnSection id="betting">
      <p>
        To bet, open a market, choose Bet YES or Bet NO, and enter an amount. Your mana buys shares
        in that outcome: the lower its chance, the more shares each mana buys. What you bet is the
        most you can lose.
      </p>
      <p>
        A position’s payout is what it pays if its outcome wins: {formatMoney(1)} a share. Until
        then, its value now is its shares times the current chance.
      </p>
      {'shares' in example && <Example {...example} />}
      <p>
        You can sell your shares at any time before the market closes. If the chance has moved your
        way, selling locks in what you’ve gained.
      </p>
      <p>
        Liquidity is the mana a market holds to take the other side of bets. The more it has, the
        less each bet moves the chance. Its creator puts in the first liquidity, and any member can
        add more from the market’s menu.
      </p>
      <BetSimulator />
    </LearnSection>
  )
}

function Example(props: { before: number; after: number; shares: number }) {
  const { before, after, shares } = props
  const amount = Number(initialScenario.amount)
  return (
    <p>
      For example, on a new market at {formatPercent(before)}, {formatMoney(amount)} on Yes buys{' '}
      <span className="tabular-nums">{formatShares(shares)}</span> shares and moves the chance to{' '}
      {formatPercent(after)}. If Yes wins, they pay {formatMoney(shares)},{' '}
      {formatMoney(shares - amount)} more than the bet.
    </p>
  )
}
