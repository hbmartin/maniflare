import { User } from 'common/user'

import toast from 'react-hot-toast'

import { goToSignIn } from 'web/lib/auth/client'
import { track } from 'web/lib/service/analytics'
import { unfollowTopic } from 'web/lib/api/groups'

import { followTopic } from 'web/lib/api/api'
import { Group } from 'common/group'

// Both resolve true once the change went through. False means it didn't: the
// request failed (they show the error) or the visitor was sent to sign in.
export const internalFollowTopic = async (
  user: User | null | undefined,
  group: Group
): Promise<boolean> => {
  if (!user) {
    await goToSignIn()
    return false
  }
  const followed = await followTopic({ groupId: group.id })
    .then(() => {
      toast(`You'll see markets related to ${group.name} on your home feed!`)
      return true
    })
    .catch((e) => {
      console.error(e)
      toast.error('Failed to follow topic')
      return false
    })
  track('join group', { slug: group.slug })
  return followed
}

export const internalUnfollowTopic = async (
  user: User | null | undefined,
  group: Group
): Promise<boolean> => {
  if (!user) {
    await goToSignIn()
    return false
  }
  const unfollowed = await unfollowTopic(group.id)
    .then(() => {
      toast(`You won't see markets related to ${group.name} on your home feed.`)
      return true
    })
    .catch(() => {
      toast.error('Failed to unfollow topic')
      return false
    })
  track('leave group', { slug: group.slug })
  return unfollowed
}
