import {
  FREE_LOAN_POSITION_PERCENT,
  MIN_AGE_HOURS_FOR_MARKET_LOAN,
  MIN_TRADERS_FOR_MARKET_LOAN,
} from 'common/loans'
import { formatPercent, formatPercentShort } from 'common/util/format'
import { LearnLink, LearnLinks, LearnSection, LearnSubsection } from './learn-section'

/** Limit orders and Loans. */
export function AdvancedSection() {
  return (
    <LearnSection id="advanced">
      <LearnSubsection title="Limit orders">
        <p>
          A limit order is a bet that waits for a chance you choose. Say a market is at{' '}
          {formatPercent(0.6)}, and you’d only bet Yes at {formatPercent(0.5)} or lower. Place one
          at {formatPercent(0.5)}: it fills when other members’ bets bring the chance there, and
          waits until then.
        </p>
        <p>
          To place one, choose Limit in the bet dialog. You can cancel it, or set it to expire, and
          My bets lists the ones still open.
        </p>
      </LearnSubsection>
      <LearnSubsection title="Loans">
        <p>
          Once a day, you can borrow mana against your open positions: up to{' '}
          {formatPercentShort(FREE_LOAN_POSITION_PERCENT)} of what they’re worth, with no interest.
          Only positions in open markets that are listed and ranked (a market’s details say whether
          it’s ranked), at least {MIN_AGE_HOURS_FOR_MARKET_LOAN} hours old, with more than{' '}
          {MIN_TRADERS_FOR_MARKET_LOAN} traders, count. A member banned from betting can’t take one.
        </p>
        <p>
          A loan is repaid from its position when you sell or the market resolves. Until then, it
          comes off your net worth. Claim one with Loan on My bets.
        </p>
        <LearnLinks>
          <LearnLink href="/me/bets">My bets</LearnLink>
        </LearnLinks>
      </LearnSubsection>
    </LearnSection>
  )
}
