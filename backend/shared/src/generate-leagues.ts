import {
  getCohortSize,
  getDemotionAndPromotionCount,
  getDivisionChange,
  getDivisionNumber,
  league_user_info,
  MASTERS_DEMOTION_PERCENT,
  MAX_COHORT_SIZE,
} from 'common/leagues'
import { genNewAdjectiveAnimal } from 'common/util/adjective-animal'
import { groupBy, shuffle } from 'lodash'
import { createLeagueChangedNotifications } from 'shared/create-notification'
import { getCurrentPortfolio } from './helpers/portfolio'
import { insertSql } from './db/write'
import { SupabaseDirectClient } from './supabase/init'
import { getEffectiveCurrentSeason, getSeasonStartAndEnd } from './supabase/leagues'
import { log } from './utils'

export async function generateNextSeason(pg: SupabaseDirectClient, season: number) {
  log(`Generating season ${season}`)
  const prevSeason = season - 1
  const prevBoundaries = await getSeasonStartAndEnd(pg, prevSeason)
  if (!prevBoundaries) {
    // The instance's first season: Users join as they sign up and bet.
    log(`No season ${prevSeason}, so nobody to place in season ${season}`)
    return
  }
  const startDate = new Date(prevBoundaries.seasonStart)
  // const startDate = new Date('2025-01-01')
  const rows = await pg.manyOrNone<league_user_info>(
    `select * from user_league_info
    where season = $1
    order by mana_earned desc, user_id`,
    [prevSeason]
  )

  const activeUserIds = await pg.manyOrNone<{ user_id: string }>(
    `with active_user_ids as (
      select distinct user_id
      from contract_bets
      where contract_bets.created_time > $1 and contract_bets.created_time < $2
    )
    select user_id from active_user_ids
    join users on users.id = user_id
    where coalesce(users.data ->> '$.isBannedFromPosting', 0) = 0
    and coalesce(users.data ->> '$.userDeleted', 0) = 0
    and users.is_bot = false
    `,
    [startDate.getTime(), prevBoundaries.seasonEnd]
  )
  const activeUserIdsSet = new Set(activeUserIds.map((u) => u.user_id))

  const usersByDivision = generateDivisions(
    rows,
    activeUserIdsSet,
    prevBoundaries.standingsPublishedAt != null
  )
  log(`usersByDivision`, { usersByDivision })

  const userCohorts = generateCohorts(usersByDivision)
  log(`user cohorts`, { userCohorts })

  const leagueInserts = Object.entries(userCohorts).map(([userId, { division, cohort }]) => ({
    user_id: userId,
    season,
    division,
    cohort,
  }))
  log(`league inserts`, { leagueInserts })
  log(`Inserting ${leagueInserts.length} cohort rows`)
  if (leagueInserts.length === 0) return

  // Bulk insert leagues.
  await pg.runStatements(
    insertSql('leagues', leagueInserts, {
      onConflict: `conflict (user_id, season) do update set
        division = excluded.division,
        cohort = excluded.cohort`,
    })
  )
}

const generateDivisions = (
  rows: league_user_info[],
  activeUserIds: Set<string>,
  hasPublishedStandings: boolean
) => {
  const usersByNewDivision: Record<number, string[]> = {}

  const rowsByCohort = groupBy(rows, 'cohort')
  const activeRows = rows.filter((r) => activeUserIds.has(r.user_id))
  log(`rows: ${rows.length}, active rows: ${activeRows.length}`)

  for (const row of activeRows) {
    const { user_id, division, cohort, rank_snapshot, mana_earned } = row

    const cohortRows = rowsByCohort[cohort]

    let change =
      hasPublishedStandings && rank_snapshot != null
        ? getDivisionChange(
            division,
            rank_snapshot,
            mana_earned,
            cohortRows.filter((r) => r.rank_snapshot != null).length
          )
        : 0
    if (change > 0 && mana_earned <= 0) change = 0

    const newDivision = division + change

    if (!usersByNewDivision[newDivision]) usersByNewDivision[newDivision] = []
    usersByNewDivision[newDivision].push(user_id)
  }

  return usersByNewDivision
}

const generateCohorts = (usersByDivision: { [division: number]: string[] }) => {
  const nextSeasonMastersCount = usersByDivision[getDivisionNumber('Masters')]?.length ?? 0
  let totalMastersDemotions = 0
  if (nextSeasonMastersCount > 0) {
    const mastersCohortSize = getCohortSize(getDivisionNumber('Masters'))
    const mastersNumCohorts = Math.ceil(nextSeasonMastersCount / mastersCohortSize)
    log(`mastersNumCohorts`, { mastersNumCohorts })
    const mastersUsersPerCohort = Math.ceil(nextSeasonMastersCount / Math.max(1, mastersNumCohorts))
    log(`mastersUsersPerCohort`, { mastersUsersPerCohort })
    const mastersCohortsWithOneLess =
      mastersUsersPerCohort * mastersNumCohorts - nextSeasonMastersCount
    log(`mastersCohortsWithOneLess`, { mastersCohortsWithOneLess })
    for (let i = 0; i < mastersNumCohorts; i++) {
      const size = i < mastersCohortsWithOneLess ? mastersUsersPerCohort - 1 : mastersUsersPerCohort
      totalMastersDemotions += Math.round(size * MASTERS_DEMOTION_PERCENT)
    }
    log(`totalMastersDemotions`, { totalMastersDemotions })
  }
  const promotionsPerDiamondCohort =
    getDemotionAndPromotionCount(getDivisionNumber('Diamond'), 0).promotion || 2
  const targetDiamondCohorts = Math.max(
    1,
    Math.round(totalMastersDemotions / Math.max(1, promotionsPerDiamondCohort))
  )

  const userCohorts: {
    [userId: string]: { division: number; cohort: string }
  } = {}
  const cohortSet = new Set<string>()

  for (const divisionStr in usersByDivision) {
    const divisionUserIds = usersByDivision[divisionStr]
    const division = Number(divisionStr)
    const cohortSize = getCohortSize(division)
    let numCohorts = Math.ceil(divisionUserIds.length / cohortSize)

    // Override Diamond cohort count to target sustainable Masters size
    if (division === getDivisionNumber('Diamond')) {
      if (targetDiamondCohorts > 0) {
        numCohorts = Math.max(
          1,
          Math.min(targetDiamondCohorts, Math.max(1, divisionUserIds.length))
        )
      }
    }
    const usersPerCohort = Math.ceil(divisionUserIds.length / numCohorts)
    const cohortsWithOneLess = usersPerCohort * numCohorts - divisionUserIds.length
    log(
      `division users: ${divisionUserIds.length}, numCohorts: ${numCohorts}, usersPerCohort: ${usersPerCohort}, cohortsWithOneLess: ${cohortsWithOneLess}`
    )

    let remainingUserIds = shuffle(divisionUserIds.concat())
    let i = 0
    while (remainingUserIds.length > 0) {
      const cohortSize = i < cohortsWithOneLess ? usersPerCohort - 1 : usersPerCohort
      const cohortOfUsers = remainingUserIds.slice(0, cohortSize)

      const cohort = genNewAdjectiveAnimal(cohortSet)
      cohortSet.add(cohort)

      for (const userId of cohortOfUsers) {
        userCohorts[userId] = { division, cohort }
      }
      remainingUserIds = remainingUserIds.filter((uid) => !userCohorts[uid])
      i++
      log(`cohort: ${cohort}, cohortOfUsers: ${cohortOfUsers.length}`)
    }
  }

  return userCohorts
}

export const insertBots = async (pg: SupabaseDirectClient, season: number) => {
  const prevSeason = season - 1

  const prevBoundaries = await getSeasonStartAndEnd(pg, prevSeason)
  if (!prevBoundaries) {
    log(`No season ${prevSeason}, so no bots to place in season ${season}`)
    return
  }
  const startDate = new Date(prevBoundaries.seasonStart)
  const botIds = await pg.map(
    `with active_user_ids as (
        select distinct user_id
        from contract_bets
        where contract_bets.created_time > $1 and contract_bets.created_time < $2
      )
      select id from users
      where users.is_bot = true
      and users.username != 'acc'
      and id in (select user_id from active_user_ids)
    `,
    [startDate.getTime(), prevBoundaries.seasonEnd],
    (r) => r.id
  )

  console.log('botIds', botIds)
  const botInserts = botIds.map((id) => ({
    user_id: id,
    season,
    division: 0,
    cohort: 'prophetic-programs',
  }))
  console.log('botInserts', botInserts)
  // A rollover resumed after a failure inserts them again.
  await pg.runStatements(
    insertSql('leagues', botInserts, {
      onConflict: 'conflict (user_id, season) do nothing',
    })
  )
}

const getSmallestCohort = async (pg: SupabaseDirectClient, season: number, division: number) => {
  return await pg.oneOrNone<{ cohort: string; count: number }>(
    `select cohort, count(user_id) as count from leagues
    where season = $1
      and division = $2
    group by cohort
    order by count(user_id) ASC
    limit 1`,
    [season, division]
  )
}

const generateNewCohortName = async (pg: SupabaseDirectClient, season: number) => {
  // A season's first cohort has no others to avoid.
  const cohortData = await pg.manyOrNone<{ cohort: string }>(
    `select distinct cohort from leagues where season = $1`,
    [season]
  )
  const cohortSet = new Set(cohortData.map((d) => d.cohort))
  return genNewAdjectiveAnimal(cohortSet)
}

const addUserToLeague = async (
  pg: SupabaseDirectClient,
  userId: string,
  season: number,
  division: number
) => {
  // A division with no cohort yet (every division of a new instance's first
  // season, and one nobody has reached before) starts one, rather than
  // leaving the bettor out of the season.
  const smallest = await getSmallestCohort(pg, season, division)
  const cohort =
    !smallest || smallest.count >= MAX_COHORT_SIZE
      ? await generateNewCohortName(pg, season)
      : smallest.cohort

  log('Inserting user', userId, 'into division', division, 'cohort', cohort)

  // Two bets at once may both get here: the second inserts nothing, and
  // reports the place the first one stored, not the one it proposed.
  const { rowCount } = await pg.result(
    `insert into leagues (user_id, season, division, cohort)
      values ($1, $2, $3, $4)
      on conflict (user_id, season) do nothing`,
    [userId, season, division, cohort]
  )
  if (rowCount > 0) return { league: { season, division, cohort }, joined: true }
  const stored = await pg.one<{ season: number; division: number; cohort: string }>(
    `select season, division, cohort from leagues where user_id = $1 and season = $2`,
    [userId, season]
  )
  return { league: stored, joined: false }
}

const portfolioToDivision = (portfolio: { balance: number; investmentValue: number }) => {
  const value = portfolio.balance + portfolio.investmentValue
  if (value < 1500) return 1
  if (value < 5000) return 2
  return 3
}

export const addToLeagueIfNotInOne = async (pg: SupabaseDirectClient, userId: string) => {
  log('Adding user to league', userId)
  const season = await getEffectiveCurrentSeason()

  const existingLeague = await pg.oneOrNone<{
    season: number
    division: number
    cohort: string
  }>(`select season, division, cohort from leagues where user_id = $1 and season = $2`, [
    userId,
    season,
  ])
  if (existingLeague) {
    return existingLeague
  }

  const portfolio = await getCurrentPortfolio(pg, userId)
  const division = portfolio ? portfolioToDivision(portfolio) : 1
  const { league, joined } = await addUserToLeague(pg, userId, season, division)
  // Only the join that placed them tells them where they landed.
  if (joined)
    await createLeagueChangedNotifications(pg, [
      { userId, previousLeague: undefined, newLeague: league, bonusAmount: 0 },
    ])
  return league
}

/**
 * Places the Members who bet this season but aren't in a league: those who
 * bet before their division had a cohort (a new instance's first season), or
 * whose bet's follow-up failed. At most `limit` a run.
 */
export const placeSeasonBettors = async (
  pg: SupabaseDirectClient,
  season: number,
  seasonStart: number,
  limit = 100
) => {
  const userIds = await pg.map(
    `select distinct b.user_id as id
    from contract_bets b
    join users u on u.id = b.user_id
    where b.created_time >= $1
      and u.is_bot = false
      and coalesce(u.data ->> '$.userDeleted', 0) = 0
      and not exists (
        select 1 from leagues l where l.user_id = b.user_id and l.season = $2
      )
    limit $3`,
    [seasonStart, season, limit],
    (r: { id: string }) => r.id
  )
  for (const userId of userIds) await addToLeagueIfNotInOne(pg, userId)
  return userIds.length
}
