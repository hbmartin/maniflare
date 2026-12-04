import { instanceTimezone } from 'common/instance-timezone'
import { SupabaseDirectClient } from 'shared/supabase/init'
import {
  SeasonEndTimeInfo,
  SeasonStatus,
  getSeasonEndTimeRow,
  insertSeasonEndTime,
  updateSeasonStatus,
  getEffectiveCurrentSeason,
} from 'shared/supabase/leagues'
import { LEAGUES_START } from 'common/leagues'
import { generateNextSeason, insertBots } from 'shared/generate-leagues'
import { sendEndOfSeasonNotificationsAndBonuses } from 'shared/payout-leagues'
import { updateLeague } from './update-league'
import { updateLeagueRanks } from './update-league-ranks'
import { log } from 'shared/utils'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { HOUR_MS } from 'common/util/time'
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
    const randomEndTime = calculateRandomEndTime(currentSeason, now)
    await insertSeasonEndTime(pg, currentSeason, randomEndTime) // Inserts with status 'active'
    await generateNextSeason(pg, currentSeason)
    await insertBots(pg, currentSeason)
    seasonInfo = await getSeasonEndTimeRow(pg, currentSeason) // Re-fetch
    if (!seasonInfo) {
      log.error(
        `Failed to create and fetch row for season ${currentSeason}! Aborting.`
      )
      return
    }
    log(
      `Created row for season ${currentSeason} with end time ${dayjs(
        seasonInfo.end_time
      )
        .tz(instanceTimezone())
        .toISOString()}`
    )
  }

  log(
    `Found season info for ${currentSeason}: end_time=${dayjs(
      seasonInfo.end_time
    )
      .tz(instanceTimezone())
      .toISOString()}, status=${seasonInfo.status}`
  )

  // Check if the season end time has passed and it is currently active.
  if (now >= seasonInfo.end_time && seasonInfo.status === 'active') {
    log(`Season ${currentSeason} end time has passed. Processing rollover...`)
    await rollOver(pg, currentSeason)
  } else if (seasonInfo.status === 'complete') {
    log(
      `Season ${currentSeason} has already been completed. Waiting for next active season.`
    )
    // If getEffectiveCurrentSeason returns this one, there's an issue there or in state management.
    log.warn(
      `getEffectiveCurrentSeason returned ${currentSeason}, but its status is 'complete'. Check logic.`
    )
  } else {
    log(`Season ${currentSeason} end time has not yet passed.`)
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
    // The season's final scores, up to its end.
    await updateLeague(season, pg, { final: true })
    await updateLeagueRanks(season, pg)

    // The next season's leagues, from this one's ranks.
    await generateNextSeason(pg, next)
    await insertBots(pg, next)
    // Its row, as 'active': from here on, it is the current season.
    await insertSeasonEndTime(
      pg,
      next,
      calculateRandomEndTime(next, Date.now())
    )
    await updateLeague(next, pg)
    await updateLeagueRanks(next, pg)
  }

  // The prizes, in the write coordinator, and the season complete.
  log(`Paying the prizes of season ${season}...`, { season })
  await sendEndOfSeasonNotificationsAndBonuses(season, next)
  log(`Season ${season} is complete; season ${next} is active.`)
}

// Helper to calculate a random end time for a *given* season
const calculateRandomEndTime = (season: number, now: number): Date => {
  // Calculate the start date of the given season
  const seasonStartDate = dayjs(LEAGUES_START)
    .tz(instanceTimezone())
    .add(season - 1, 'month')

  // Calculate the start of the month *after* the season month
  const minEndTime = seasonStartDate
    .add(1, 'month')
    .startOf('month')
    .tz(instanceTimezone())

  // Calculate the latest possible end time (start of the day after the offset)
  const latestEndTime = minEndTime
    .add(1, 'day')
    .startOf('day')
    .tz(instanceTimezone())

  // If the calculated latest end time is somehow *before* the minimum required time,
  if (latestEndTime.isBefore(minEndTime)) {
    log.warn(
      `Calculated latest end time ${latestEndTime.toISOString()} is before minimum end time ${minEndTime.toISOString()} for season ${season}. Using minimum time.`
    )
    return minEndTime.toDate()
  }

  // Generate a random timestamp between min and max end times
  const randomEndTimeMillis =
    minEndTime.valueOf() +
    Math.random() * (latestEndTime.valueOf() - minEndTime.valueOf())

  // Return as a JS Date object
  return dayjs(randomEndTimeMillis).tz(instanceTimezone()).toDate()
}
