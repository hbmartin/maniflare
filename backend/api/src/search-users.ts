import { convertUser } from 'common/db/convert'
import { ftsQuery, searchWords } from 'shared/helpers/search'
import { from, join, limit, orderBy, renderSql, select, where } from 'shared/supabase/sql-builder'
import { type APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { toUserAPIResponse } from 'common/api/user-types'
import { uniqBy } from 'lodash'

export const searchUsers: APIHandler<'search-users'> = async (props, auth) => {
  const { term, page, limit, activeOnly } = props

  const pg = createSupabaseDirectClient()

  const offset = page * limit
  const userId = auth.uid
  const searchFollowersSQL = getSearchUserSQL({ term, offset, limit, activeOnly, userId })
  const searchAllSQL = getSearchUserSQL({ term, offset, limit, activeOnly })
  const [followers, all] = await Promise.all([
    pg.map(searchFollowersSQL, null, convertUser),
    pg.map(searchAllSQL, null, convertUser),
  ])

  return uniqBy([...followers, ...all], 'id')
    .map((u) => toUserAPIResponse(u))
    .slice(0, limit)
}

function getSearchUserSQL(props: {
  term: string
  offset: number
  limit: number
  activeOnly?: boolean
  userId?: string // search only this user's followers
}) {
  const { term, activeOnly, userId } = props
  // The last word can match a username prefix.
  const query = ftsQuery(searchWords(term), {
    prefix: true,
    column: 'username',
  })

  return renderSql(
    select('users.*'),
    from('users'),
    userId && [
      join('user_follows on user_follows.follow_id = users.id'),
      where('user_follows.user_id = $1', [userId]),
    ],
    activeOnly && where('users.deactivated_time is null'),
    term
      ? query
        ? [
            join('users_fts on users_fts.user_id = users.id'),
            where('users_fts match $1', [query]),
            orderBy(`users_fts.rank, users.data ->> '$.lastBetTime' desc nulls last`),
          ]
        : where('0')
      : orderBy(`users.data ->> '$.creatorTraders.allTime' desc nulls last`),
    limit(props.limit, props.offset)
  )
}
