import type { Row } from 'common/db/types'
import { canSendMana } from 'common/can-send-mana'
import { APIError, APIHandler } from './helpers/endpoint'
import { getActiveUserBans } from './helpers/rate-limit'
import { runTxn } from 'shared/txn/run-txn'
import {
  createSupabaseDirectClient,
  SupabaseTransaction,
} from 'shared/supabase/init'
import { getUser } from 'shared/utils'

export const claimmanalink: APIHandler<'claimmanalink'> = async (
  props,
  auth
) => {
  const { slug } = props

  // In the write coordinator, so concurrent claims of the same link run one
  // at a time: each one then counts the claims committed before it.
  const run = async (tx: SupabaseTransaction) => {
    const manalink = await tx.oneOrNone<Row<'manalinks'>>(
      `select * from manalinks where id = $1`,
      [slug]
    )

    if (!manalink) {
      throw new APIError(404, 'Manalink not found')
    }

    const { amount, creator_id, expires_time, max_uses } = manalink

    // The claimant is the txn's to_id column; txn data holds only the description.
    const claimedUserIds = await tx.map(
      `select txns.to_id from manalink_claims
         join txns on txns.id = manalink_claims.txn_id
         where manalink_id = $1`,
      [slug],
      (r: { to_id: string }) => r.to_id
    )

    if (auth.uid === creator_id)
      throw new APIError(403, `You can't claim your own manalink`)

    // Only permit one redemption per user per link
    if (claimedUserIds.includes(auth.uid)) {
      throw new APIError(403, `You already redeemed manalink ${slug}`)
    }

    // Disallow expired or maxed out links
    if (expires_time != null && expires_time < Date.now()) {
      throw new APIError(
        403,
        `Manalink ${slug} expired on ${new Date(expires_time).toLocaleString()}`
      )
    }
    if (max_uses != null && max_uses <= claimedUserIds.length) {
      throw new APIError(
        403,
        `Manalink ${slug} has reached its max uses of ${max_uses}`
      )
    }

    const fromUser = await getUser(creator_id, tx)
    if (!fromUser) {
      throw new APIError(500, `User ${creator_id} not found`)
    }

    // Fetch bans for the sender
    const fromUserBans = await getActiveUserBans(creator_id, tx)

    const { canSend, message } = canSendMana(fromUser, fromUserBans)
    if (!canSend) {
      throw new APIError(403, message)
    }

    const toUser = await getUser(auth.uid, tx)
    if (!toUser) {
      throw new APIError(401, 'Your account was not found')
    }

    const data = {
      fromId: creator_id,
      fromType: 'USER',
      toId: auth.uid,
      toType: 'USER',
      amount,
      token: 'M$',
      category: 'MANALINK',
      // The slug is a bearer secret, so keep it out of the description.
      description: `Manalink claimed: ${amount} by ${toUser.username}`,
    } as const

    const txn = await runTxn(tx, data)
    await tx.none(
      `insert into manalink_claims (txn_id, manalink_id) values ($1, $2)`,
      [txn.id, slug]
    )
  }

  await createSupabaseDirectClient().tx(run)
  return { message: 'Manalink claimed' }
}
