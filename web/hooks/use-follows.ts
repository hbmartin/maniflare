import { useEffect, useState, useCallback } from 'react'
import { api, followUser, unfollowUser } from 'web/lib/api/api'
import toast from 'react-hot-toast'

export const useFollows = (userId: string | null | undefined) => {
  const [follows, setFollows] = useState<string[] | undefined>(undefined)

  useEffect(() => {
    if (userId) {
      api('get-user-follows', { userId }).then(({ following }) =>
        setFollows(following)
      )
    } else {
      setFollows(undefined)
    }
  }, [userId])

  return follows
}

export const useFollowers = (userId: string | undefined) => {
  const [followers, setFollowers] = useState<string[] | undefined>(undefined)

  useEffect(() => {
    if (userId) {
      api('get-user-follows', { userId }).then(({ followers }) =>
        setFollowers(followers)
      )
    } else {
      setFollowers(undefined)
    }
  }, [userId])

  return followers
}

export const useIsFollowing = (
  userId: string | undefined,
  followId: string
) => {
  const [isFollowing, setIsFollowing] = useState<boolean>(false)

  useEffect(() => {
    if (userId) {
      api('get-is-following', { userId, followId }).then(({ following }) =>
        setIsFollowing(following)
      )
    }
  }, [userId, followId])

  const toggleFollow = useCallback(async () => {
    if (!userId) return

    try {
      if (isFollowing) {
        setIsFollowing(false)
        await unfollowUser(followId)
      } else {
        setIsFollowing(true)
        await followUser(followId)
      }
    } catch (error) {
      setIsFollowing(!isFollowing) // undo the optimistic update
      toast.error('Failed to follow user. Please try again.')
      console.error(error)
    }
  }, [userId, followId, isFollowing])

  return { isFollowing, toggleFollow }
}
