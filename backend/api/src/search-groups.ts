import { convertGroup } from 'common/db/convert'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { type APIHandler } from './helpers/endpoint'
import {
  renderSql,
  select,
  from,
  limit,
  orderBy,
  where,
} from 'shared/supabase/sql-builder'
import {
  likeContains,
  likeStartsWith,
  searchWords,
} from 'shared/helpers/search'
import { LiteGroup } from 'common/group'

export const searchGroups: APIHandler<'search-groups'> = async (
  props,
  auth
) => {
  const { term, offset, limit, addingToContract, type, memberGroupsOnly } =
    props

  const pg = createSupabaseDirectClient()
  const uid = auth?.uid

  const searchGroupSQL = getSearchGroupSQL({
    term,
    offset,
    limit,
    uid,
    addingToContract,
    // An alternative would be to create a topics view with only these lite group columns
    fieldSet:
      type === 'full'
        ? '*'
        : 'id, name, slug, total_members, privacy_status, creator_id',
    memberGroupsOnly,
  })

  const groups = await pg.map(searchGroupSQL, null, convertGroup)
  return {
    full: type === 'full' ? groups : [],
    lite: type === 'lite' ? (groups as LiteGroup[]) : [],
  }
}

function getSearchGroupSQL(props: {
  term: string
  offset: number
  limit: number
  uid?: string
  addingToContract?: boolean
  memberGroupsOnly?: boolean
  fieldSet?: string
}) {
  const { term, fieldSet, memberGroupsOnly, uid, addingToContract } = props
  const isMember = (roles?: string) =>
    `exists (select 1 from group_members gm
      where gm.group_id = groups.id and gm.member_id = $1
      ${roles ? `and gm.role in (${roles})` : ''})`
  // Topics are few, so names are matched by substring, every word of the
  // term somewhere in the name; a name starting with the term ranks first.
  const words = searchWords(term)

  return renderSql(
    select(fieldSet ?? '*'),
    from('groups'),
    memberGroupsOnly &&
      where(
        `${isMember()} or exists (select 1 from users where id = $1 and role = 'admin')`,
        [uid]
      ),

    addingToContract &&
      where(
        `privacy_status != 'curated' or ${isMember(`'admin', 'moderator'`)}`,
        [uid]
      ),

    term
      ? [
          words.length
            ? words.map((w) =>
                where(`name like $1 escape '\\'`, [likeContains(w)])
              )
            : where('0'),
          orderBy(`name like $1 escape '\\' desc, importance_score desc`, [
            likeStartsWith(term),
          ]),
        ]
      : !uid
      ? orderBy('importance_score desc')
      : orderBy(
          `importance_score * (case when ${isMember()} then 1 else 0.5 end) desc`,
          [uid]
        ),

    limit(props.limit, props.offset)
  )
}

export const searchMyGroups: APIHandler<'search-my-groups'> = async (
  props,
  ...rest
) => {
  return searchGroups({ ...props, memberGroupsOnly: true }, ...rest)
}
