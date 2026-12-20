import { weekHolders, type ClubBadges } from 'common/club-badges'
import { rankScores } from 'common/club-leaderboard'
import { rankClubMembers } from './club-leaderboard'
import { getRankedMembersMoney } from './member-money'
import type { SupabaseDirectClient } from './supabase/init'

// The Club's standings value every ranked Member's portfolio. Home's rank
// and the avatars' crown and spoon only need them about right, so each
// isolate keeps them this long, and requests meanwhile share one read. A
// Member's own Net worth is still read live.
const STANDINGS_MS = 60_000

type Held<T> = { key: string; at: number; value: Promise<T> }
const forgetters: (() => void)[] = []

function memoized<T>(load: (pg: SupabaseDirectClient, key: string) => Promise<T>) {
  let held: Held<T> | undefined
  forgetters.push(() => {
    held = undefined
  })
  return (pg: SupabaseDirectClient, key: string) => {
    const now = Date.now()
    if (held && held.key === key && now - held.at < STANDINGS_MS) return held.value
    const entry: Held<T> = { key, at: now, value: load(pg, key) }
    held = entry
    // A failed read isn't kept: the next request tries again.
    entry.value.catch(() => {
      if (held === entry) held = undefined
    })
    return entry.value
  }
}

/**
 * Each ranked Member's place in the Club by Net worth (1 is the top;
 * Members with the same Net worth share a place), and how many are ranked.
 */
export const getNetWorthStandings = (pg: SupabaseDirectClient) => netWorthStandings(pg, 'all')

const netWorthStandings = memoized(async (pg) => {
  const money = await getRankedMembersMoney(pg)
  const ranked = rankScores(
    Object.values(money).map((m) => ({ userId: m.userId, score: m.netWorth }))
  )
  return {
    places: Object.fromEntries(ranked.map((r) => [r.userId, r.rank])) as Record<string, number>,
    members: ranked.length,
  }
})

const weekHoldersFrom = memoized(async (pg, key): Promise<Pick<ClubBadges, 'crown' | 'spoon'>> => {
  const { entries } = await rankClubMembers(pg, {
    kind: 'profit',
    since: Number(key),
    now: Date.now(),
  })
  return weekHolders(entries)
})

/**
 * The week's crown and spoon: the Leaderboard's Betting profit since
 * `weekStart`, so a Member with no history from then isn't ranked on their
 * lifetime profit.
 */
export const getWeekHolders = (pg: SupabaseDirectClient, weekStart: number) =>
  weekHoldersFrom(pg, String(weekStart))

/** Drops the standings each isolate keeps: for tests that change them. */
export function forgetClubStandings() {
  for (const forget of forgetters) forget()
}
