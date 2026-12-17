import { startOfDayMs } from 'common/streak-snapshot'
import { dateTimeFormat } from 'common/util/intl'
import { DAY_MS, HOUR_MS } from 'common/util/time'

// The Club's Leaderboard: every Member, ranked by live Betting profit or Total
// gain, over all time or this month, with how far each moved this week.

export const CLUB_LEADERBOARD_KINDS = ['profit', 'total-gain'] as const
export type ClubLeaderboardKind = (typeof CLUB_LEADERBOARD_KINDS)[number]

export const CLUB_LEADERBOARD_PERIODS = ['all-time', 'month'] as const
export type ClubLeaderboardPeriod = (typeof CLUB_LEADERBOARD_PERIODS)[number]

export type ClubLeaderboardEntry = {
  userId: string
  username: string
  avatarUrl?: string
  /**
   * Betting profit or Total gain over the period, in Mana. Null when the
   * Member had bet before the period began but no figure from then exists:
   * they are listed after everyone ranked.
   */
  score: number | null
  /** 1 for the best; only Members with the same score, to a millionth of a Mana, share a rank. */
  rank: number | null
  /** Whether the Member has bet at all (in the topic, with one). */
  hasBets: boolean
  /**
   * Places moved since 7 days ago: up is positive. Null when they weren't
   * ranked then (they joined since, or the period started since).
   */
  rankChange: number | null
}

export type ClubLeaderboard = {
  entries: ClubLeaderboardEntry[]
  /** When the period began: the month's start, or null for all time. */
  since: number | null
}

/**
 * A score in millionths of a Mana, as a whole number: scores are the same
 * when these are. Sums of Mana in floating point can differ in their last
 * bits. Unlike a tolerance between neighbours, equal keys can't chain a run
 * of scores, each close to the next, into one tie.
 */
const scoreKey = (score: number) => Math.round(score * 1e6)

/**
 * `scores` sorted best first, each with its rank: one more than the number of
 * Members with a higher score. Only Members with the same score, to a
 * millionth of a Mana, share a rank (1, 1, 3); Ṁ10.4 ranks above Ṁ10.1
 * although both show as Ṁ10.
 */
export function rankScores<T extends { userId: string; score: number }>(scores: T[]) {
  const sorted = scores
    .map((s) => ({ s, key: scoreKey(s.score) }))
    .sort((a, b) => b.key - a.key || a.s.userId.localeCompare(b.s.userId))
  let rank = 0
  return sorted.map(({ s, key }, i) => {
    if (i === 0 || sorted[i - 1].key !== key) rank = i + 1
    return { ...s, rank }
  })
}

/**
 * Each Member's places moved between the `past` ranking and now: positive
 * when they rose. Members absent from `past` get null.
 */
export function rankChanges(
  now: { userId: string; rank: number }[],
  past: { userId: string; rank: number }[]
): Record<string, number | null> {
  const pastRanks = Object.fromEntries(past.map((p) => [p.userId, p.rank]))
  return Object.fromEntries(
    now.map((n) => [n.userId, n.userId in pastRanks ? pastRanks[n.userId] - n.rank : null])
  )
}

/**
 * Midnight on the first of the month that `now` falls in, in `timeZone`, in
 * epoch ms. Steps back by days from today's midnight and lands at midday,
 * so a DST change in between can't move it onto the wrong day.
 */
export function startOfMonthMs(now: Date, timeZone: string): number {
  const dayOfMonth = Number(dateTimeFormat('en-US', { timeZone, day: 'numeric' }).format(now))
  const today = startOfDayMs(now, timeZone)
  return startOfDayMs(new Date(today - (dayOfMonth - 1) * DAY_MS + 12 * HOUR_MS), timeZone)
}

/** The month `now` falls in, in `timeZone`, as YYYY-MM: a "This month" request names it. */
export function monthOf(now: Date, timeZone: string) {
  return dateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).format(now)
}

/** Midnight on the first of `month` (YYYY-MM) in `timeZone`, in epoch ms. */
export function startOfNamedMonthMs(month: string, timeZone: string) {
  return startOfMonthMs(new Date(`${month}-15T12:00:00Z`), timeZone)
}
