import { convertContract } from 'common/db/convert'
import { APIError } from 'common/api/utils'
import { isMultiCpmm, MarketContract } from 'common/contract'
import { BanType, MANIFOLD_USER_USERNAME } from 'common/user'
import { DAY_MS, WEEK_MS } from 'common/util/time'
import { trackPublicEvent } from 'shared/analytics'
import { resolveMarketHelper } from 'shared/resolve-market-helpers'
import { updateContract } from 'shared/supabase/contracts'
import { createSupabaseDirectClient, SupabaseDirectClient } from 'shared/supabase/init'
import { updateUser } from 'shared/supabase/users'
import { getUser, getUserByUsername, log } from 'shared/utils'
import { getUserRole } from 'shared/helpers/auth'
import { NOW_MS } from 'shared/db/sql'
import { UnsupportedMarketCurrencyError } from './mana-market'

const SUPER_BAN_TYPES: BanType[] = ['posting', 'marketControl', 'trading']

async function endBansByType(
  pg: SupabaseDirectClient,
  userId: string,
  banType: BanType,
  endedBy: string
) {
  await pg.none(
    `update user_bans
     set ended_by = $1, ended_at = ${NOW_MS}
     where user_id = $2
       and ban_type = $3
       and ended_at is null`,
    [endedBy, userId, banType]
  )
}

async function createPermanentBan(
  pg: SupabaseDirectClient,
  userId: string,
  banType: BanType,
  reason: string,
  createdBy: string
) {
  await pg.none(
    `insert into user_bans (user_id, ban_type, reason, created_by, end_time)
     values ($1, $2, $3, $4, null)`,
    [userId, banType, reason, createdBy]
  )
}

async function applyPermanentSuperBans(
  pg: SupabaseDirectClient,
  userId: string,
  bannedByUserId: string,
  reason: string
) {
  for (const banType of SUPER_BAN_TYPES) {
    await endBansByType(pg, userId, banType, bannedByUserId)
    await createPermanentBan(pg, userId, banType, reason, bannedByUserId)
  }
}

async function getResolverUser(bannedByUserId: string) {
  const bannedByUser = await getUser(bannedByUserId)
  if (bannedByUser) return bannedByUser

  const manifoldUser = await getUserByUsername(MANIFOLD_USER_USERNAME)
  if (manifoldUser) return manifoldUser

  throw new APIError(500, 'Resolver not found')
}

export async function superBanUserCore(userId: string, bannedByUserId: string, reason: string) {
  if ((await getUserRole(createSupabaseDirectClient(), userId)) === 'admin') {
    throw new APIError(403, 'Admins cannot be banned')
  }

  const resolver = await getResolverUser(bannedByUserId)
  const creator = await getUser(userId)
  if (!creator) {
    throw new APIError(500, "The market's creator was not found")
  }

  const pg = createSupabaseDirectClient()

  await updateUser(pg, userId, {
    bonusEligibility: 'ineligible',
  })
  log(`Set bonusEligibility to 'ineligible' for user ${userId}`)

  const contracts = await pg.map(
    `select * from contracts where creator_id = $1`,
    [userId],
    convertContract
  )

  const activeBanCount = await pg.one<{ count: number }>(
    `select count(distinct ban_type) as count from user_bans
     where user_id = $1
       and ban_type in ('posting', 'trading', 'marketControl')
       and ended_at is null
       and (end_time is null or end_time > ${NOW_MS})`,
    [userId]
  )
  const alreadyBanned = activeBanCount.count >= 3
  const skippedMarketCleanup = contracts.length > 5

  if (skippedMarketCleanup) {
    log(
      `User ${userId} has ${contracts.length} markets; skipping market cleanup but applying permanent bans.`
    )
  } else if (!alreadyBanned) {
    for (const contract of contracts) {
      if (contract.visibility === 'unlisted') continue
      await updateContract(pg, contract.id, {
        visibility: 'unlisted',
      })
    }

    for (const contract of contracts.filter(
      (c) => (c.mechanism === 'cpmm-1' || isMultiCpmm(c)) && !c.isResolved
    )) {
      try {
        await resolveMarketHelper(contract as MarketContract, resolver, creator, {
          outcome: 'CANCEL',
        })
      } catch (error) {
        if (error instanceof UnsupportedMarketCurrencyError) {
          log.warn('Skipped cancellation for unsupported market currency', {
            contractId: contract.id,
          })
          continue
        }
        log.error('Error resolving contracts:', { error })
        throw new APIError(500, 'Failed to update one or more markets.')
      }
    }
  } else {
    log(`User ${userId} already has all bans active, skipping market operations.`)
  }

  const isNewUser = creator.createdTime > Date.now() - WEEK_MS

  try {
    const { count } = await pg.one<{ count: number }>(
      `select count(*) as count
       from contract_comments
       where user_id = $1`,
      [userId]
    )

    const commentLimit = isNewUser ? 200 : 30
    if (count > commentLimit) {
      log(`Not deleting comments (>${commentLimit}).`)
    } else if (count > 0) {
      await pg.none(
        `update contract_comments
         set data = json_set(data,
           '$.deleted', json('true'),
           '$.deletedTime', $2,
           '$.deleterId', $3)
         where user_id = $1`,
        [userId, Date.now(), bannedByUserId]
      )
      log(`Deleted ${count} comments for user ${userId}.`)
    } else {
      log('No comments found for this user.')
    }
  } catch (error) {
    log.error('Error bulk deleting comments:', { error })
  }

  if (!alreadyBanned && !skippedMarketCleanup) {
    const threeDaysAgo = Date.now() - 3 * DAY_MS
    // Awaited: a Worker may stop work still running after the response.
    await pg
      .result(
        `with affected_users as (
        select distinct follow_id as uid
        from contract_follows
        where contract_id in (
          select distinct contract_id from contract_comments where user_id = $1
        )
        union
        select distinct creator_id as uid
        from contracts
        where id in (
          select distinct contract_id from contract_comments where user_id = $1
        )
      )
      delete from user_notifications
      where user_id in (select uid from affected_users)
        and data ->> 'createdTime' > $3
        and data ->> 'sourceUserUsername' = $2`,
        [userId, creator.username, threeDaysAgo]
      )
      .then(({ rowCount }) => {
        log(`Deleted ${rowCount} spam notifications for user ${userId}.`)
      })
      .catch((error) => {
        log.error('Error cleaning up spam notifications:', { error })
      })
  }

  await applyPermanentSuperBans(pg, userId, bannedByUserId, reason)
  await updateUser(pg, userId, {
    bonusEligibility: 'ineligible',
    canChangeUsername: false,
    isBannedFromPosting: true,
  })

  await trackPublicEvent(bannedByUserId, 'ban user', {
    userId,
    bans: SUPER_BAN_TYPES,
    reason,
  })
  log('superbanned user', userId, { reason, added: SUPER_BAN_TYPES })

  return { skippedMarketCleanup }
}
