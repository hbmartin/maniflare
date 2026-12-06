import { convertUser } from 'common/db/convert'
import { APIError, APIHandler } from 'api/helpers/endpoint'
import { APIPath } from 'common/api/schema'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
} from 'shared/supabase/init'
import { UserBan } from 'common/user'
import {
  isUserBanned,
  getUserBanMessage,
  getBanTypesForAction,
} from 'common/ban-utils'
import { NOW_MS } from 'shared/db/sql'

// Ban checks for endpoints. (Manifold's in-memory rate limits were here; a
// Worker isolate's memory is per isolate, so they limited nothing.)

// Get active bans for a user from the database
// Accepts optional pg client for use within transactions
export async function getActiveUserBans(
  userId: string,
  pg?: SupabaseDirectClient
): Promise<UserBan[]> {
  const client = pg ?? createSupabaseDirectClient()
  return client.manyOrNone<UserBan>(
    `SELECT * FROM user_bans
     WHERE user_id = $1
       AND ended_at IS NULL
       AND (end_time IS NULL OR end_time > ${NOW_MS})`,
    [userId]
  )
}

export const onlyUnbannedUsers = <N extends APIPath>(f: APIHandler<N>) => {
  return async (props: any, auth: any, req: any) => {
    const pg = createSupabaseDirectClient()
    const results = await pg.multi(
      `select * from users where id = $1;
       select * from user_bans where user_id = $1 and ended_at is null and (end_time is null or end_time > ${NOW_MS});`,
      [auth.uid]
    )
    const user = results[0][0] ? convertUser(results[0][0]) : null
    const activeBans = results[1] as UserBan[]

    if (!user) {
      throw new APIError(404, 'User not found')
    }
    if (user.userDeleted) {
      throw new APIError(403, 'Your account has been deleted')
    }

    if (activeBans.length > 0) {
      throw new APIError(403, 'You are banned from posting')
    }

    return f(props, auth, req)
  }
}

// Map action names to human-readable descriptions for error messages
const getActionDisplayName = (action: string): string => {
  const actionNames: Record<string, string> = {
    comment: 'commenting',
    post: 'posting',
    message: 'messaging',
    createMarket: 'creating markets',
    updateMarket: 'editing markets',
    resolveMarket: 'resolving markets',
    editAnswer: 'editing answers',
    createAnswer: 'creating answers',
    hideComment: 'hiding comments',
    trade: 'trading',
    bet: 'betting',
    managram: 'sending managrams',
    addLiquidity: 'adding liquidity',
    removeLiquidity: 'removing liquidity',
    boost: 'boosting markets',
    review: 'leaving reviews',
    addTopic: 'adding topics',
    pollVote: 'voting in polls',
  }
  return actionNames[action] || action
}

// New granular ban check - uses pg.multi for single roundtrip
export const onlyUsersWhoCanPerformAction = <N extends APIPath>(
  action: string,
  f: APIHandler<N>
) => {
  return async (props: any, auth: any, req: any) => {
    const pg = createSupabaseDirectClient()
    const results = await pg.multi(
      `select * from users where id = $1;
       select * from user_bans where user_id = $1 and ended_at is null and (end_time is null or end_time > ${NOW_MS});`,
      [auth.uid]
    )
    const user = results[0][0] ? convertUser(results[0][0]) : null
    const activeBans = results[1] as UserBan[]

    if (!user) {
      throw new APIError(404, 'User not found')
    }
    if (user.userDeleted) {
      throw new APIError(403, 'Your account has been deleted')
    }

    // Check all relevant ban types for this action
    const banTypes = getBanTypesForAction(action)
    for (const banType of banTypes) {
      if (isUserBanned(activeBans, banType)) {
        const message = getUserBanMessage(activeBans, banType)
        const displayName = getActionDisplayName(action)
        const errorMsg = message
          ? `You are banned from ${displayName}. Reason: ${message}`
          : `You are banned from ${displayName}`
        throw new APIError(403, errorMsg)
      }
    }

    return f(props, auth, req)
  }
}

// The same ban check for a handler that performs the action only sometimes,
// such as a Yap removal that also deletes a market comment.
export const throwIfBannedFromAction = async (
  pg: SupabaseDirectClient,
  userId: string,
  action: string
) => {
  const activeBans = await pg.manyOrNone<UserBan>(
    `select * from user_bans where user_id = $1 and ended_at is null and (end_time is null or end_time > ${NOW_MS})`,
    [userId]
  )
  for (const banType of getBanTypesForAction(action)) {
    if (isUserBanned(activeBans, banType)) {
      const message = getUserBanMessage(activeBans, banType)
      const displayName = getActionDisplayName(action)
      throw new APIError(
        403,
        message
          ? `You are banned from ${displayName}. Reason: ${message}`
          : `You are banned from ${displayName}`
      )
    }
  }
}
