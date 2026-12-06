import { convertGroup } from 'common/db/convert'
import { randomString } from 'common/util/random'
import { slugify } from 'common/util/slugify'
import { log, getUser } from 'shared/utils'
import { APIError, APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { bulkInsert } from 'shared/supabase/utils'
import type { Row } from 'common/db/types'
import { isAdmin } from 'shared/helpers/auth'

export const creategroup: APIHandler<'creategroup'> = async (props, auth) => {
  const { name, about, memberIds, privacyStatus } = props

  const creator = await getUser(auth.uid)
  if (!creator) throw new APIError(401, 'Your account was not found')

  // Reserve the official Manifold Sports topic namespace. These groups are
  // created server-side (ensureOfficialGroup), never through this endpoint, so
  // only admins are allowed to create anything under the prefix here.
  if (/^ms-official(-|$)/.test(slugify(name)) && !isAdmin(auth)) {
    throw new APIError(
      403,
      'Topics starting with "ms-official" are reserved for official Manifold Sports topics.'
    )
  }

  const pg = createSupabaseDirectClient()

  // Add creator id to member ids for convenience
  if (!memberIds.includes(creator.id)) memberIds.push(creator.id)

  const existingName = await pg.oneOrNone(
    `select 1 from groups where name = $1`,
    [name]
  )
  if (existingName) {
    throw new APIError(400, `The group ${name} already exists`)
  }

  log('creating group ', {
    creatorId: creator.id,
    name,
    about,
    privacyStatus,
    memberIds,
  })

  // The group and its members in one batch. The member-count trigger counts
  // the members as they're inserted.
  const insertGroup = async (slug: string) => {
    const group: Row<'groups'> = {
      id: crypto.randomUUID(),
      creator_id: creator.id,
      slug,
      name,
      about: about ?? null,
      banner_url: null,
      privacy_status: privacyStatus,
      importance_score: 0,
      total_members: 0,
      created_time: Date.now(),
    }
    await pg.tx(async (tx) => {
      await bulkInsert(tx, 'groups', [group])
      await bulkInsert(
        tx,
        'group_members',
        memberIds.map((memberId) => ({
          group_id: group.id,
          member_id: memberId,
          role:
            memberId === creator.id ? ('admin' as const) : ('member' as const),
        }))
      )
    })
    return group
  }

  const slug = await getSlug(name)
  let group: Row<'groups'>
  try {
    group = await insertGroup(slug)
  } catch (err) {
    // Another Topic took the slug since it was checked.
    if (!(err instanceof Error && 'code' in err && err.code === '23505'))
      throw err
    group = await insertGroup(slugify(name) + '-' + randomString())
  }

  return {
    status: 'success',
    group: convertGroup({ ...group, total_members: memberIds.length }),
  }
}

// we still need to do this because groups with different names may slugify the same
export const getSlug = async (name: string) => {
  const proposedSlug = slugify(name)
  const exists = await groupExists(proposedSlug)

  return exists ? proposedSlug + '-' + randomString() : proposedSlug
}

async function groupExists(slug: string) {
  const pg = createSupabaseDirectClient()
  const group = await pg.oneOrNone(`select 1 from groups where slug = $1`, [
    slug,
  ])

  return !!group
}
