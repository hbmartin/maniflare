import { getUniqueBettorBonusAmount } from 'common/economy'
import { QUEST_DETAILS } from 'common/quest'
import { liquidityTiers } from 'common/tier'
import { formatMoney } from 'common/util/format'
import { useInstance } from 'web/lib/instance'
import { LearnLink, LearnLinks, LearnSection, LearnSubsection } from './learn-section'

/** Quests, streaks, bonuses and Leagues. */
export function RewardsSection() {
  const { timezone } = useInstance()
  // What a new trader earns the creator of a yes/no market at the starting liquidity.
  const bonus = getUniqueBettorBonusAmount(liquidityTiers[0], 0)
  return (
    <LearnSection id="rewards">
      <LearnSubsection title="Quests">
        <p>
          Quests are small tasks that pay mana. Each day, sharing a market pays{' '}
          {formatMoney(QUEST_DETAILS.SHARES.rewardAmount)}. Each week, creating a market pays{' '}
          {formatMoney(QUEST_DETAILS.MARKETS_CREATED.rewardAmount)}, and creating{' '}
          {QUEST_DETAILS.MARKETS_CREATED_3.requiredCount} pays another{' '}
          {formatMoney(QUEST_DETAILS.MARKETS_CREATED_3.rewardAmount)}. Polls don’t count.
        </p>
      </LearnSubsection>
      <LearnSubsection title="Streaks">
        <p>
          Your streak counts the days in a row you’ve bet at least once. Bet every day to keep it
          going; Home shows it.
        </p>
        <p>Days end at midnight, and weeks on Sunday night, in the club’s timezone ({timezone}).</p>
      </LearnSubsection>
      <LearnSubsection title="Bonuses">
        <p>
          When a member bets on your listed market for the first time, you get a bonus:{' '}
          {formatMoney(bonus)} on a market with the starting liquidity, and more on markets with
          more. Your own bets and unlisted markets don’t count.
        </p>
      </LearnSubsection>
      <LearnSubsection title="Leagues">
        <p>
          Each month is a league season. Bet on any market to join a division with other members,
          ranked by what you win on bets that month. At the end of the season, the top finishers get
          mana and move up a division, and the last ones move down.
        </p>
        <LearnLinks>
          <LearnLink href="/club/leagues">Leagues</LearnLink>
        </LearnLinks>
      </LearnSubsection>
    </LearnSection>
  )
}
