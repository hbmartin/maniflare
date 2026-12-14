import { APIError } from 'common/api/utils'
import type { ManalinkInfo } from 'common/manalink'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// A manalink and how often it was claimed, and the caller's own manalinks.

const toInfo = (r: {
  id: string
  creator_id: string
  expires_time: number | null
  max_uses: number | null
  amount: number
  message: string | null
}): ManalinkInfo => ({
  slug: r.id,
  creatorId: r.creator_id,
  expiresTime: r.expires_time,
  maxUses: r.max_uses,
  amount: r.amount,
  message: r.message ?? '',
})

export const getManalink: APIHandler<'get-manalink'> = async ({ slug }, auth) => {
  const row = await createSupabaseDirectClient().oneOrNone(
    `select m.*, (select count(*) from manalink_claims c
       where c.manalink_id = m.id) as num_claims,
       exists(select 1 from manalink_claims c join txns t on t.id = c.txn_id
              where c.manalink_id = m.id and t.to_id = $2) as claimed_by_me
     from manalinks m where m.id = $1`,
    [slug, auth.uid]
  )
  if (!row) throw new APIError(404, 'Manalink not found')
  return { ...toInfo(row), numClaims: row.num_claims, claimedByMe: Boolean(row.claimed_by_me) }
}

export const getMyManalinks: APIHandler<'get-my-manalinks'> = async (_, auth) => {
  const [manalinks, claims] = await createSupabaseDirectClient().multi(
    `select * from manalinks where creator_id = $1
     order by created_time desc;
     select c.manalink_id, t.to_id, t.created_time
     from manalink_claims c
       join manalinks m on m.id = c.manalink_id
       join txns t on t.id = c.txn_id
     where m.creator_id = $1
     order by t.created_time desc;`,
    [auth.uid]
  )
  return {
    manalinks: manalinks.map(toInfo),
    claims: claims.map((c) => ({
      manalinkId: c.manalink_id as string,
      userId: c.to_id as string,
      ts: c.created_time as number,
    })),
  }
}
