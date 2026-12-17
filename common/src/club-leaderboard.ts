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
  /** Betting profit or Total gain over the period, in Mana. */
  score: number
  /** 1 for the best; Members who show the same whole Mana share a rank. */
  rank: number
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
 * Ranks of `scores` sorted best first: one more than the number of Members
 * whose whole-Mana score is higher, so Members who show the same amount
 * share a rank (as shared/member-money's rankAt does).
 */
export function rankScores<T extends { userId: string; score: number }>(scores: T[]) {
  const sorted = [...scores].sort((a, b) => b.score - a.score || a.userId.localeCompare(b.userId))
  const shown = sorted.map((s) => Math.round(s.score))
  return sorted.map((s, i) => {
    // The first index showing this amount: everyone before it shows more.
    let first = i
    while (first > 0 && shown[first - 1] === shown[i]) first--
    return { ...s, rank: first + 1 }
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
