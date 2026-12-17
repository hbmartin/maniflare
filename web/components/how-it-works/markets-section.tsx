import { formatMoney } from 'common/util/format'
import { LearnLink, LearnLinks, LearnSection } from './learn-section'

/** What a market is, and how it resolves. */
export function MarketsSection() {
  return (
    <LearnSection id="markets">
      <p>
        A market asks about something that will be settled later, like “Will the bakery on Elm
        Street open before June?” Members bet mana on what happens, and the market’s chance shows
        what the club expects.
      </p>
      <p>
        Most markets are yes or no. A multiple-choice market has several answers, each with its own
        chance. Number and date markets work the same way, with ranges for answers.
      </p>
      <p>
        Each market has rules, written by its creator, that say how the answer will be decided. When
        the answer is known, the creator resolves the market: they pick what happened. A Mod can
        resolve it too. Every winning share then pays {formatMoney(1)}, and the others pay nothing.
      </p>
      <LearnLinks>
        <LearnLink href="/">Browse open markets</LearnLink>
        <LearnLink href="/create">Create a market</LearnLink>
      </LearnLinks>
    </LearnSection>
  )
}
