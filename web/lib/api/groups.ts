import { APIError, api } from 'web/lib/api/api'
import type { GroupRole } from 'common/group'

// The signed-in User's role in a Topic: 'member' unless they hold another.
export async function getMemberRole(groupId: string) {
  const [membership] = await api('get-my-group-roles', { groupId })
  return (membership?.role ?? 'member') as GroupRole
}

// The Topics where the signed-in User is an admin or moderator.
export async function getGroupsWhereUserHasRole() {
  const memberships = await api('get-my-group-roles', {})
  return memberships
    .filter((m) => m.role === 'admin' || m.role === 'moderator')
    .map((m) => m.groupId)
}

// Falls back past a 12-character collision suffix on the server.
export async function getGroupFromSlug(groupSlug: string) {
  return orNullIfMissing(api('group/:slug', { slug: groupSlug }))
}

export async function listGroupsBySlug(groupSlugs: string[]) {
  if (groupSlugs.length === 0) return []
  return api('groups-by-slugs', { slugs: groupSlugs })
}

export async function getGroupContractIds(groupId: string) {
  const markets = await api('group/by-id/:id/markets', {
    id: groupId,
    limit: 1000,
  })
  return markets.map((m) => m.id)
}

export async function unfollowTopic(groupId: string) {
  await api('follow-topic', { groupId, follow: false })
}

async function orNullIfMissing<T>(request: Promise<T>) {
  try {
    return await request
  } catch (e) {
    if (e instanceof APIError && e.code === 404) return null
    throw e
  }
}
