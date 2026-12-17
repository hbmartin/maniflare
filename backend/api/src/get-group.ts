import { convertGroup } from 'common/db/convert'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError } from 'common/api/utils'

// A slug that collided with an existing Topic's got a 12-character suffix.
// Some of those Topics were deleted since, so their links lead to the
// original Topic.
const COLLISION_SUFFIX = /-\w{12}$/

export const getGroup = async (props: { id: string } | { slug: string }) => {
  const pg = createSupabaseDirectClient()
  const find = (column: 'id' | 'slug', value: string) =>
    pg.oneOrNone(`select * from groups where ${column} = $1`, [value], (r) =>
      r ? convertGroup(r) : null
    )
  const group =
    'id' in props
      ? await find('id', props.id)
      : ((await find('slug', props.slug)) ??
        (COLLISION_SUFFIX.test(props.slug)
          ? await find('slug', props.slug.replace(COLLISION_SUFFIX, ''))
          : null))
  if (!group) throw new APIError(404, 'Topic not found')

  return group
}
