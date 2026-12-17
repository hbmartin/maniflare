import { MINUTES_ALLOWED_TO_UNRESOLVE } from 'common/contract'
import { formatMoney, formatPercent } from 'common/util/format'
import { LearnSection } from './learn-section'

/** Closing and resolution, including Cancellation. */
export function ClosingSection() {
  const share = formatMoney(1)
  return (
    <LearnSection id="closing">
      <p>
        Every market has a close date. When it passes, betting stops, and the market waits for its
        creator to resolve it. If the answer is known sooner, the creator can resolve it early.
      </p>
      <p>A market can resolve to:</p>
      <ul className="flex list-disc flex-col gap-2 pl-6">
        <li>
          <strong className="text-ink-1000">Yes or No.</strong> Each winning share pays {share}, and
          the others pay nothing.
        </li>
        <li>
          <strong className="text-ink-1000">An answer,</strong> on a multiple-choice market. Each
          share in that answer pays {share}.
        </li>
        <li>
          <strong className="text-ink-1000">Several answers,</strong> on a multiple-choice market
          whose answers add up to 100%, when more than one turned out right. Each gets a weight, and
          each of its shares pays that part of {share}: at {formatPercent(0.6)} and{' '}
          {formatPercent(0.4)}, shares in the first answer pay {formatPercent(0.6)} of {share}, and
          shares in the second {formatPercent(0.4)}.
        </li>
        <li>
          <strong className="text-ink-1000">A partial percentage,</strong> rarely, when the answer
          is partly true. At {formatPercent(0.3)}, each Yes share pays {formatPercent(0.3)} of{' '}
          {share} and each No share {formatPercent(0.7)}.
        </li>
        <li>
          <strong className="text-ink-1000">Cancelled,</strong> when the market can’t be resolved
          fairly: it was based on a mistake, say, or its rules don’t cover what happened. A
          cancellation undoes the market. Each member gets back the mana they spent on it, less what
          they got from selling, and liquidity goes back to whoever added it.
        </li>
      </ul>
      <p>
        Payouts go straight into your balance, and your Inbox tells you how you did. A resolution
        made by mistake can be undone: by a Mod or an Admin at any time, or by the market’s creator
        within {MINUTES_ALLOWED_TO_UNRESOLVE} minutes of resolving it, unless a Mod resolved it
        last.
      </p>
    </LearnSection>
  )
}
