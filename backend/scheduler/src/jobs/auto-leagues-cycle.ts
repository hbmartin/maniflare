import { instanceTimezone } from 'common/instance-timezone'
import { seasonCalendarDay } from 'common/leagues'
import { SupabaseDirectClient } from 'shared/supabase/init'
import {
  getSeasonEndTimeRow,
  insertSeasonEndTime,
  updateSeasonStatus,
  getEffectiveCurrentSeason,
  getSeasonStartAndEnd,
} from 'shared/supabase/leagues'
import { generateNextSeason, insertBots, placeSeasonBettors } from 'shared/generate-leagues'
import { sendEndOfSeasonNotificationsAndBonuses } from 'shared/payout-leagues'
import { updateLeague } from './update-league'
import { log } from 'shared/utils'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
dayjs.extend(utc)
dayjs.extend(timezone)

export async function autoLeaguesCycle() {
  const pg = createSupabaseDirectClient()

  // A rollover that stopped partway is finished first.
  const unfinished = await pg.oneOrNone<{ season: number }>(
    `select season from leagues_season_end_times
     where status = 'processing' order by season limit 1`
  )
  if (unfinished) {
    log(`Resuming the unfinished rollover of season ${unfinished.season}.`)
    await rollOver(pg, unfinished.season)
    return
  }

  const currentSeason = await getEffectiveCurrentSeason()

  log(`Running autoLeaguesCycle for active season: ${currentSeason}`)

  let seasonInfo = await getSeasonEndTimeRow(pg, currentSeason)
  const now = Date.now()

  // Initialization: Ensure the active season has an end time row.
  if (!seasonInfo) {
    log(`No row found for active season ${currentSeason}. Creating one.`)
    const randomEndTime = calculateRandomEndTime(currentSeason)
    await insertSeasonEndTime(pg, currentSeason, randomEndTime) // Inserts with status 'active'
    await generateNextSeason(pg, currentSeason)
    await insertBots(pg, currentSeason)
    seasonInfo = await getSeasonEndTimeRow(pg, currentSeason) // Re-fetch
    if (!seasonInfo) {
      log.error(`Failed to create and fetch row for season ${currentSeason}! Aborting.`)
      return
    }
    log(
      `Created row for season ${currentSeason} with end time ${dayjs(seasonInfo.end_time)
        .tz(instanceTimezone())
        .toISOString()}`
    )
  }

  log(
    `Found season info for ${currentSeason}: end_time=${dayjs(seasonInfo.end_time)
      .tz(instanceTimezone())
      .toISOString()}, status=${seasonInfo.status}`
  )

  // Check if the season end time has passed and it is currently active.
  if (now >= seasonInfo.end_time && seasonInfo.status === 'active') {
    log(`Season ${currentSeason} end time has passed. Processing rollover...`)
    await rollOver(pg, currentSeason)
  } else if (seasonInfo.status === 'complete') {
    log(`Season ${currentSeason} has already been completed. Waiting for next active season.`)
    // If getEffectiveCurrentSeason returns this one, there's an issue there or in state management.
    log.warn(
      `getEffectiveCurrentSeason returned ${currentSeason}, but its status is 'complete'. Check logic.`
    )
  } else {
    log(`Season ${currentSeason} end time has not yet passed.`)
    const boundaries = await getSeasonStartAndEnd(pg, currentSeason)
    if (boundaries) {
      const placed = await placeSeasonBettors(pg, currentSeason, boundaries.seasonStart)
      if (placed) log(`Placed ${placed} of season ${currentSeason}'s bettors in leagues.`)
    }
  }
}

/**
 * Ends `season` and starts the next. The season is 'processing' until its
 * prizes are paid, which marks it complete in the same batch. Every step
 * can run again, so a rollover that fails partway is resumed on the next
 * run (autoLeaguesCycle looks for a 'processing' season first); once the
 * next season has started, only the prizes are left.
 */
async function rollOver(pg: SupabaseDirectClient, season: number) {
  const next = season + 1
  await updateSeasonStatus(pg, season, 'processing')

  if (!(await getSeasonEndTimeRow(pg, next))) {
    // The next season's leagues, from this one's ranks.
    await generateNextSeason(pg, next)
    await insertBots(pg, next)
    // Its row, as 'active': from here on, it is the current season.
    await insertSeasonEndTime(pg, next, calculateRandomEndTime(next))
    await updateLeague(next, pg)
  }

  // The prizes, in the write coordinator, and the season complete.
  log(`Paying the prizes of season ${season}...`, { season })
  await sendEndOfSeasonNotificationsAndBonuses(season, next)
  log(`Season ${season} is complete; season ${next} is active.`)
}

// A random cutoff on the first local calendar day of the following month.
const calculateRandomEndTime = (season: number): Date => {
  const start = seasonCalendarDay(season + 1)
  const end = seasonCalendarDay(season + 1, 2)
  return new Date(start + Math.random() * (end - start))
}
