import { Contract } from 'common/contract'
import { GroupRole, Topic } from 'common/group'
import { User } from 'common/user'
import { useEffect, useState } from 'react'
import { api, getUserIsFollowingTopic } from 'web/lib/api/api'
import {
  getGroupFromSlug,
  getGroupsWhereUserHasRole,
  getMemberRole,
  listGroupsBySlug,
} from 'web/lib/api/groups'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useIsAuthorized } from './use-user'
import { useAsyncData } from 'web/hooks/use-async-data'
import { isAdminOrMod } from 'common/user'

// Whether the signed-in user follows a topic. The read is retried a few
// times; if it still fails, `loadFailed` says so (isFollowing stays
// undefined: unknown, not false) and `reload` asks once more.
export function useIsFollowingTopic(groupSlug?: string) {
  const [isFollowing, setIsFollowing] = usePersistentInMemoryState<
    boolean | undefined
  >(undefined, 'is-member-' + groupSlug)
  const [loadFailed, setLoadFailed] = useState(false)
  const isAuthorized = useIsAuthorized()
  useEffect(() => {
    setLoadFailed(false)
    if (isAuthorized === false || !groupSlug) {
      setIsFollowing(false)
      return
    }
    // The endpoint needs the user's token: wait until sign-in has settled
    // (asking while it loads got signed-out visitors a 401).
    if (!isAuthorized) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const attempt = (n: number) => {
      getUserIsFollowingTopic({ groupSlug })
        .then((result) => {
          if (!cancelled) setIsFollowing(result.isGroupMember)
        })
        .catch((e) => {
          if (cancelled) return
          if (n < FOLLOW_STATE_RETRIES.length) {
            timer = setTimeout(() => attempt(n + 1), FOLLOW_STATE_RETRIES[n])
            return
          }
          console.error('Could not load topic follow state', e)
          setLoadFailed(true)
        })
    }
    attempt(0)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [groupSlug, isAuthorized])
  // Asks again (after a failed load): the membership, or undefined if the
  // read still fails.
  const reload = async () => {
    if (!groupSlug) return undefined
    try {
      const { isGroupMember } = await getUserIsFollowingTopic({ groupSlug })
      setIsFollowing(isGroupMember)
      setLoadFailed(false)
      return isGroupMember
    } catch (e) {
      console.error('Could not load topic follow state', e)
      return undefined
    }
  }
  return { isFollowing, setIsFollowing, loadFailed, reload }
}

// Waits before each retry of the follow-state read, in ms.
const FOLLOW_STATE_RETRIES = [1500, 5000]

export const useTopicsWithContract = (
  contractId: string,
  initial?: Topic[]
) => {
  const [topics, setTopics] = useState<Topic[]>(initial ?? [])

  const addTopic = async (topic: Topic) => {
    await api('market/:contractId/group', { contractId, groupId: topic.id })
    setTopics((prev) => [...(prev ?? []), topic])
  }

  const removeTopic = async (topic: Topic) => {
    await api('market/:contractId/group', {
      contractId,
      groupId: topic.id,
      remove: true,
    })
    setTopics((prev) => prev?.filter((g) => g.id !== topic.id))
  }

  return { topics, addTopic, removeTopic }
}

export function useNewUserMemberTopicsAndContracts(
  user: User | null | undefined,
  enabled: boolean
) {
  type TopicWithContracts = {
    topic: Topic
    contracts: Contract[]
  }
  const [groups, setGroups] = usePersistentInMemoryState<
    TopicWithContracts[] | undefined
  >(undefined, `member-topics-and-contracts-${user?.id ?? ''}`)

  useEffect(() => {
    if (!groups?.length) setGroups(undefined) // Show loading indicator right after selecting topics
    if (enabled)
      api('get-groups-with-top-contracts', {}).then((result) => {
        setGroups(result)
      })
    else setGroups([])
  }, [enabled, user?.shouldShowWelcome])

  return groups
}

export function useGroupRole(
  groupId: string | undefined,
  user: User | null | undefined
) {
  return useGroupRoleInfo(groupId, user).role
}

// Also returns the user's own role in the topic, so callers can tell when the
// user only has admin rights because they're a site mod/admin
export function useGroupRoleInfo(
  groupId: string | undefined,
  user: User | null | undefined
) {
  const [userRole, setUserRole] = useState<GroupRole | null | undefined>(
    undefined
  )
  const isMod = isAdminOrMod(user)
  useEffect(() => {
    getTranslatedMemberRole(groupId, user).then((role) => setUserRole(role))
  }, [user, groupId])

  const role: GroupRole | null | undefined = isMod ? 'admin' : userRole
  return { role, topicRole: userRole, isSiteMod: isMod }
}

export async function getTranslatedMemberRole(
  groupId: string | undefined,
  user: User | null | undefined
) {
  if (user && groupId) {
    try {
      return await getMemberRole(groupId)
    } catch (e) {
      console.error(e)
    }
  }
  return null
}

export function useGroupFromSlug(groupSlug: string) {
  return useAsyncData(groupSlug, (slug) => getGroupFromSlug(slug))
}
// Null while loading, and for no slugs.
export function useListGroupsBySlug(groupSlugs: string[] | undefined) {
  return useAsyncData(
    groupSlugs?.length ? groupSlugs : undefined,
    listGroupsBySlug
  )
}

// The Topics the signed-in User administers or moderates.
export function useGroupsWhereUserHasRole(userId: string | undefined) {
  return useAsyncData(userId, () => getGroupsWhereUserHasRole())
}
