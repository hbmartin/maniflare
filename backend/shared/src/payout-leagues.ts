import { convertUser } from 'common/db/convert'
import {
  getLeaguePrize,
  league_user_info,
  LeagueChangeNotificationData,
  SILICON_PRIZE_MIN_MANA_EARNED,
} from 'common/leagues'
import { afterCommand, command } from './coordinator/commands'
import { createSupabaseDirectClient } from './supabase/init'
import { createLeagueChangedNotifications } from './create-notification'
import { TxnData, insertTxns } from './txn/run-txn'
import { updateSeasonStatus } from './supabase/leagues'
import { bulkIncrementBalances } from './supabase/users'
import { hasFullBonusAccess } from 'common/user'

import { log } from './utils'

// The prizes for a season just ended, and the notifications of each User's
// new league. A command: the prizes are read, then paid in one batch that
// also marks the season complete, so they go out once: a rollover resumed
// after a failure pays what is left, and once the season is complete there
// is nothing left to do.
export const sendEndOfSeasonNotificationsAndBonuses = (
  prevSeason: number,
  newSeason: number
) => payLeaguePrizes({ prevSeason, newSeason })

type Seasons = { prevSeason: number; newSeason: number }

export const payLeaguePrizes = command(
  'league-prizes',
  async ({ prevSeason, newSeason }: Seasons) => {
    const pg = createSupabaseDirectClient()
    const status = await pg.oneOrNone<{
      status: string
      standings_published_at: number | null
    }>(
      `select status, standings_published_at from leagues_season_end_times where season = $1`,
      [prevSeason]
    )
    if (status?.status === 'complete') {
      log(`Season ${prevSeason} is complete: its prizes were paid.`)
      return
    }
    if (status?.standings_published_at == null) {
      log.warn(
        'League prizes skipped: no pre-cutoff standings were published',
        { season: prevSeason }
      )
      await updateSeasonStatus(pg, prevSeason, 'complete')
      return
    }
    const prevRows = (
      await pg.manyOrNone<league_user_info>(
        `select * from user_league_info
    where season = $1 and rank_snapshot is not null`,
        [prevSeason]
      )
    ).map((row) => ({ ...row, rank: row.rank_snapshot! }))
    const newRows = await pg.manyOrNone<league_user_info>(
      `select * from user_league_info
    where season = $1`,
      [newSeason]
    )
    const prevRowsByUserId = Object.fromEntries(
      prevRows.map((r) => [r.user_id, r])
    )

    // Fetch all users who already received prizes for this season
    const alreadyGotPrizeRows = await pg.manyOrNone<{ to_id: string }>(
      `select to_id from txns
     where category = 'LEAGUE_PRIZE'
     and data ->> '$.data.season' = $1`,
      [prevSeason]
    )
    // Create a Set for efficient lookups
    const alreadyGotPrizeUserIds = new Set(
      alreadyGotPrizeRows.map((row) => row.to_id)
    )

    const notificationData: LeagueChangeNotificationData[] = []

    const prizesToAward: Array<{
      userId: string
      prevRow: league_user_info
      newRow: league_user_info
      prize: number
    }> = []

    // Fetch all users who are prize candidates to check full bonus access
    const prizeUserIds = newRows
      .filter((row) => {
        const prevRow = prevRowsByUserId[row.user_id]
        if (!prevRow) return false
        const prize = getLeaguePrize(prevRow.division, prevRow.rank)
        return prize && prize > 0 && !alreadyGotPrizeUserIds.has(row.user_id)
      })
      .map((row) => row.user_id)

    // Fetch user data to check full bonus access
    const usersWithEligibility =
      prizeUserIds.length > 0
        ? await pg.manyOrNone(`SELECT * FROM users WHERE id in ($1:list)`, [
            prizeUserIds,
          ])
        : []

    const siliconUserIds = newRows
      .filter((row) => {
        const prevRow = prevRowsByUserId[row.user_id]
        return prevRow?.division === 0
      })
      .map((row) => row.user_id)

    // Everyone in good standing gets their prize — verification isn't needed.
    // Silicon (bots) is eligible regardless of bonus standing.
    const eligibleUserIds = new Set([
      ...usersWithEligibility
        .map((row) => convertUser(row))
        .filter((user) => hasFullBonusAccess(user))
        .map((user) => user.id),
      ...siliconUserIds,
    ])

    // Check eligibility for users in this chunk
    for (const newRow of newRows) {
      const prevRow = prevRowsByUserId[newRow.user_id]
      if (!prevRow) {
        notificationData.push({
          userId: newRow.user_id,
          previousLeague: undefined,
          newLeague: newRow,
          bonusAmount: 0,
        })
        continue
      }

      const prize = getLeaguePrize(prevRow.division, prevRow.rank)
      if (!prize || prize <= 0) {
        notificationData.push({
          userId: newRow.user_id,
          previousLeague: prevRow,
          newLeague: newRow,
          bonusAmount: 0,
        })
        continue
      }

      // Silicon (bots): require minimum mana earned so idle bots can't win by default.
      if (
        prevRow.division === 0 &&
        (prevRow.mana_earned ?? 0) < SILICON_PRIZE_MIN_MANA_EARNED
      ) {
        notificationData.push({
          userId: newRow.user_id,
          previousLeague: prevRow,
          newLeague: newRow,
          bonusAmount: 0,
          missedPrizeReason: 'silicon_min_mana_not_met',
        })
        continue
      }

      // Check if prize already awarded using our Set
      if (alreadyGotPrizeUserIds.has(newRow.user_id)) {
        log(
          `User ${newRow.user_id} already received prize for season ${prevSeason}`
        )
        continue
      }

      // Only award league bonus if user has full bonus access
      if (!eligibleUserIds.has(newRow.user_id)) {
        log(
          `User ${newRow.user_id} not eligible for league prize - not verified`
        )
        notificationData.push({
          userId: newRow.user_id,
          previousLeague: prevRow,
          newLeague: newRow,
          bonusAmount: 0,
        })
        continue
      }

      prizesToAward.push({
        userId: newRow.user_id,
        prevRow,
        newRow,
        prize,
      })
    }

    const balanceIncrements: Array<{
      id: string
      balance: number
      totalDeposits: number
    }> = []
    const txnDatas: TxnData[] = []
    const prizeNotifications: LeagueChangeNotificationData[] = []

    for (const prizeAward of prizesToAward) {
      const { userId, prevRow, newRow, prize } = prizeAward

      // Prepare balance increment data
      balanceIncrements.push({
        id: userId,
        balance: prize,
        totalDeposits: prize,
      })

      // Construct transaction data - including fromId now
      const txnData: TxnData = {
        fromId: 'BANK',
        fromType: 'BANK',
        toId: userId,
        toType: 'USER',
        amount: prize,
        token: 'M$',
        category: 'LEAGUE_PRIZE',
        data: { ...prevRow, season: prevSeason },
      }
      txnDatas.push(txnData)

      // Prepare notification data
      prizeNotifications.push({
        userId,
        previousLeague: prevRow,
        newLeague: newRow,
        bonusAmount: prize,
      })
    }

    await pg.tx(async (tx) => {
      if (balanceIncrements.length) {
        await bulkIncrementBalances(tx, balanceIncrements)
        await insertTxns(tx, txnDatas)
      }
      await updateSeasonStatus(tx, prevSeason, 'complete')
    })

    // Add notifications to the main list only if the transaction succeeds
    notificationData.push(...prizeNotifications)

    // Call the bulk notification function after collecting all data
    if (notificationData.length > 0) {
      log(`Sending ${notificationData.length} league change notifications.`)
      afterCommand(() => createLeagueChangedNotifications(pg, notificationData))
    } else {
      log(`No league change notifications to send for season ${prevSeason}.`)
    }
  }
)
