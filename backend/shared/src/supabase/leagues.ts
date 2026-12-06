import { convertLeague } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { APIError } from 'common/api/utils'

import { instanceDateString } from 'common/instance-timezone'
import { startOfDayMs } from 'common/streak-snapshot'
import { HOUR_MS } from 'common/util/time'
import { LEAGUES_START, seasonAt } from 'common/leagues'
import { log } from '../utils'
import { createSupabaseDirectClient, SupabaseDirectClient } from './init'

export async function getLeaguesForUser(
  pg: SupabaseDirectClient,
  filters: {
    userId?: string
    cohort?: string
    season?: number
  }
) {
  const { userId, cohort, season } = filters

  if (!userId && !season && !cohort)
    throw new APIError(400, 'Must provide userId, season, or cohort')

  const rows = await pg.manyOrNone<Row<'leagues'>>(
    `select * from leagues
     where ($(userId) is null or user_id = $(userId))
       and ($(cohort) is null or cohort = $(cohort))
       and ($(season) is null or season = $(season))
     order by created_time desc`,
    { userId: userId ?? null, cohort: cohort ?? null, season: season ?? null }
  )
  return rows.map(convertLeague)
}

/** A calendar day in the season's month, at midnight in the instance. */
export const seasonCalendarDay = (season: number, day = 1) => {
  const [year, month] = instanceDateString(LEAGUES_START).split('-').map(Number)
  const target = Date.UTC(year, month + season - 2, day)
  const noon = target + 12 * HOUR_MS
  // At UTC noon, far eastern timezones may already be on the following day.
  const localDateAtNoon = Date.parse(instanceDateString(new Date(noon)))
  return startOfDayMs(new Date(noon + target - localDateAtNoon))
}

export type SeasonStatus = 'active' | 'processing' | 'complete'

export type SeasonEndTimeInfo = {
  season: number
  end_time: number
  standings_published_at: number | null
  status: SeasonStatus
}

export const getSeasonEndTimeRow = async (
  pg: SupabaseDirectClient,
  season: number
): Promise<SeasonEndTimeInfo | null> => {
  const row = await pg.oneOrNone(
    `SELECT season, end_time, status, standings_published_at
     FROM leagues_season_end_times
     WHERE season = $1`,
    [season]
  )
  return row as SeasonEndTimeInfo | null
}

export const insertSeasonEndTime = async (
  pg: SupabaseDirectClient,
  season: number,
  endTime: Date
): Promise<void> => {
  await pg.none(
    // Inserts with default status 'active'
    `INSERT INTO leagues_season_end_times (season, end_time)
     VALUES ($1, $2)
     ON CONFLICT (season) DO NOTHING`,
    [season, endTime.getTime()]
  )
}

export const updateSeasonStatus = async (
  pg: SupabaseDirectClient,
  season: number,
  status: SeasonStatus
): Promise<void> => {
  await pg.none(
    `UPDATE leagues_season_end_times
     SET status = $2
     WHERE season = $1`,
    [season, status]
  )
}

export const getEffectiveCurrentSeason = async (): Promise<number> => {
  const pg = createSupabaseDirectClient()
  // Find the season marked as active
  const activeSeason = await pg.oneOrNone<{ season: number }>(
    `SELECT season FROM leagues_season_end_times WHERE status = 'active' LIMIT 1`
  )

  if (activeSeason?.season) {
    return activeSeason.season
  }

  // If no season is active (between seasons, or an error), the one after
  // the latest completed. This *shouldn't* happen once leagues have started.
  const latestCompleted = await pg.oneOrNone<{ season: number }>(
    `SELECT max(season) as season FROM leagues_season_end_times WHERE status = 'complete'`
  )

  if (latestCompleted?.season) {
    log.error(
      'No active season found in leagues_season_end_times! Falling back to latest completed + 1.'
    )
    return latestCompleted.season + 1
  }

  // A new instance's leagues start with the season of the current month.
  return seasonAt(Date.now())
}

export type SeasonBoundaries = {
  seasonStart: number
  seasonEnd: number
  standingsPublishedAt: number | null
  status: SeasonStatus
}

/**
 * Gets the authoritative start and end times for a season.
 *
 * - Season start: Previous season's end_time (or its calendar start, for the
 *   first season on record)
 * - Season end: Current season's end_time from leagues_season_end_times table
 */
export const getSeasonStartAndEnd = async (
  pg: SupabaseDirectClient,
  season: number
): Promise<SeasonBoundaries | null> => {
  const seasonInfo = await getSeasonEndTimeRow(pg, season)
  if (!seasonInfo) {
    return null
  }

  // A season starts when the one before it ended. The first season on
  // record (season 1, or the first season of an instance started later)
  // starts on its calendar start.
  const prevSeasonInfo =
    season > 1 ? await getSeasonEndTimeRow(pg, season - 1) : null
  const seasonStart = prevSeasonInfo?.end_time ?? seasonCalendarDay(season)

  return {
    seasonStart,
    seasonEnd: seasonInfo.end_time,
    standingsPublishedAt: seasonInfo.standings_published_at,
    status: seasonInfo.status,
  }
}
