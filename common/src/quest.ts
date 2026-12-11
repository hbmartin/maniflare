import { uniq } from 'lodash'
import { instanceTimezone } from 'common/instance-timezone'
import { startOfDayMs } from 'common/streak-snapshot'
import { DAY_MS, HOUR_MS } from 'common/util/time'
import { dateTimeFormat } from 'common/util/intl'

export const QUEST_TYPES = [
  'BETTING_STREAK',
  'SHARES',
  'MARKETS_CREATED',
  'MARKETS_CREATED_3',
] as const
export type QuestType = (typeof QUEST_TYPES)[number]

export const QUEST_DETAILS: Record<
  QuestType,
  {
    requiredCount: number
    rewardAmount: number
    scoreId: string
    title: string
  }
> = {
  BETTING_STREAK: {
    requiredCount: 1,
    rewardAmount: 25,
    scoreId: 'currentBettingStreak',
    title: 'Prediction Streak',
  },
  SHARES: {
    requiredCount: 1,
    rewardAmount: 5,
    scoreId: 'sharesToday',
    title: 'Sharing',
  },
  MARKETS_CREATED: {
    requiredCount: 1,
    rewardAmount: 100,
    scoreId: 'marketsCreatedThisWeek',
    title: 'Question Creation',
  },
  MARKETS_CREATED_3: {
    requiredCount: 3,
    rewardAmount: 100,
    scoreId: 'marketsCreatedThisWeek',
    title: 'Three Questions',
  },
}
export const QUEST_SCORE_IDS = uniq(
  QUEST_TYPES.map((t) => QUEST_DETAILS[t].scoreId)
)

// Weekly quests counted from the questions a user created this week, not
// counting polls. Each pays at most once per week, as soon as the count
// reaches its requiredCount.
export const MARKET_CREATION_QUESTS: QuestType[] = [
  'MARKETS_CREATED',
  'MARKETS_CREATED_3',
]

// Quest payout notifications name the 3-question quest MARKETS_CREATED with
// questCount 3. Web clients loaded before that quest existed look the
// notification's questType up in their QUEST_DETAILS, which has no
// MARKETS_CREATED_3, and would throw. The reward txn keeps MARKETS_CREATED_3.
export const toNotificationQuestType = (questType: QuestType): QuestType =>
  questType === 'MARKETS_CREATED_3' ? 'MARKETS_CREATED' : questType

// The quest a payout notification is for (see toNotificationQuestType).
// Creation rewards before the 3-question quest all had questCount 1.
export const fromNotificationQuestType = (
  questType: QuestType,
  questCount: number | undefined
): QuestType =>
  questType === 'MARKETS_CREATED' &&
  (questCount ?? 0) >= QUEST_DETAILS.MARKETS_CREATED_3.requiredCount
    ? 'MARKETS_CREATED_3'
    : questType

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/**
 * Monday 00:00 in the instance timezone of the week containing `now`, in
 * epoch ms: the period of the weekly quests, matching the scheduler's
 * Monday-midnight reset-weekly-quests-stats job. A day is 23 or 25 hours long
 * on the DST transitions, so stepping back whole days only gets near
 * Monday's midnight; step to Monday midday instead and snap to that day's
 * start.
 */
export function getQuestWeekStart(
  now: Date = new Date(),
  timeZone: string = instanceTimezone()
): number {
  const weekday = dateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
  }).format(now)
  const dayIndex = WEEKDAYS.indexOf(weekday)
  if (dayIndex === -1) throw new Error(`Unexpected weekday: ${weekday}`)
  const daysSinceMonday = (dayIndex + 6) % 7
  const todayStart = startOfDayMs(now, timeZone)
  return startOfDayMs(
    new Date(todayStart - daysSinceMonday * DAY_MS + 12 * HOUR_MS),
    timeZone
  )
}

/** The Monday 00:00 that ends the quest week starting at `weekStart`. */
export function getNextQuestWeekStart(weekStart: number): number {
  return getQuestWeekStart(new Date(weekStart + 8 * DAY_MS))
}
