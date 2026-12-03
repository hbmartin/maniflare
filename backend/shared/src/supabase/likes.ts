import { SupabaseDirectClient } from 'shared/supabase/init'

export async function getRecentContractLikes(
  pg: SupabaseDirectClient,
  since: number
) {
  const counts = await pg.manyOrNone<{ contract_id: string; n: number }>(
    `select content_id as contract_id, count(*) as n
     from user_reactions
     where content_type = 'contract' and created_time > $1
     group by content_id`,
    [since]
  )
  return Object.fromEntries(counts.map((c) => [c.contract_id, c.n]))
}
