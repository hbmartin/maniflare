import {
  displayUserColumns,
  toDisplayUser,
  type DisplayUserRow,
} from 'common/db/display-user'
import { likeContains, likeStartsWith } from 'shared/helpers/search'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  from,
  join,
  limit,
  orderBy,
  renderSql,
  select,
  where,
} from 'shared/supabase/sql-builder'
import { type APIHandler } from './helpers/endpoint'

export const searchContractPositions: APIHandler<
  'search-contract-positions'
> = async (props) => {
  const { term, contractId, limit } = props
  const pg = createSupabaseDirectClient()
  const query = getSearchUserSQL(term, limit, contractId)
  return await pg.map(query, null, (r: DisplayUserRow) => toDisplayUser(r))
}

function getSearchUserSQL(term: string, lim: number, contractId: string) {
  // Substring matching works better for names and usernames than full-text
  // search, which splits and stems them. LIKE ignores ASCII case.
  return renderSql(
    select(displayUserColumns('users')),
    from('users'),
    join('user_contract_metrics ucm on ucm.user_id = users.id'),
    where('ucm.contract_id = $1', [contractId]),
    where('ucm.answer_id is null'),
    term
      ? [
          where(`(name like $1 escape '\\' or username like $1 escape '\\')`, [
            likeContains(term),
          ]),
          orderBy(
            `
            case when username like $1 escape '\\' then 0 else 1 end,
            case when name like $1 escape '\\' then 0 else 1 end,
            users.data ->> '$.lastBetTime' desc nulls last
          `,
            [likeStartsWith(term)]
          ),
        ]
      : orderBy(`users.data ->> '$.creatorTraders.allTime' desc nulls last`),
    limit(lim)
  )
}
