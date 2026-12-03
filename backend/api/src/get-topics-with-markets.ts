import { convertContract } from 'common/db/convert'
import { APIHandler } from 'api/helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { Contract } from 'common/contract'
import { getMemberTopics } from 'shared/supabase/groups'
import { orderAndDedupeGroupContracts } from 'api/helpers/groups'

const CONTRACTS_PER_TOPIC = 5
export const getGroupsWithTopContracts: APIHandler<
  'get-groups-with-top-contracts'
> = async (_, auth) => {
  const pg = createSupabaseDirectClient()

  const [groupContracts, topics] = await Promise.all([
    pg.map(
      // Each of the User's Topics' most important listed Markets.
      `
      select slug, data, importance_score from (
        select g.slug, c.data, c.importance_score,
          row_number() over (
            partition by g.id order by c.importance_score desc
          ) as n
        from group_members as gm
        join groups as g on g.id = gm.group_id
        join group_contracts as gc on gc.group_id = g.id
        join contracts as c on c.id = gc.contract_id
        where gm.member_id = $1
          and c.visibility = 'public'
          and c.deleted = 0
      )
      where n <= $2
      order by slug, importance_score desc
      `,
      [auth.uid, CONTRACTS_PER_TOPIC * 4],
      (row) => [row.slug, convertContract(row)] as [string, Contract]
    ),
    getMemberTopics(auth.uid, pg),
  ])

  const marketsByTopicSlug = orderAndDedupeGroupContracts(
    topics,
    groupContracts,
    CONTRACTS_PER_TOPIC
  )

  return topics.map((topic) => ({
    topic,
    contracts: (marketsByTopicSlug[topic.slug] ?? []).slice(
      0,
      CONTRACTS_PER_TOPIC
    ),
  }))
}
