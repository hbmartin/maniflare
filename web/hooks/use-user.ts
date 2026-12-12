'use client'
import {
  useWebsocketPrivateUser as useWebsocketPrivateUserCommon,
  useWebsocketUser as useWebsocketUserCommon,
} from 'client-common/hooks/use-websocket-user'
import { PrivateUser } from 'common/user'
import { useContext } from 'react'
import { AuthContext } from 'web/components/auth-context'
import { api } from 'web/lib/api/api'
import { getPrivateUserSafe } from 'web/lib/api/users'
import { useIsPageVisible } from './use-page-visible'

export const useUser = () => {
  const authUser = useContext(AuthContext)
  return authUser ? authUser.user : authUser
}

export const usePrivateUser = () => {
  const authUser = useContext(AuthContext)
  return authUser ? authUser.privateUser : authUser
}

export const usePrivateUserLoadFailed = () =>
  useContext(AuthContext)?.profileLoadFailed ?? false

export const useIsAuthorized = () => {
  const authUser = useContext(AuthContext)
  return authUser?.authLoaded || authUser === null ? !!authUser : undefined
}

export const useWebsocketUser = (userId: string | undefined) => {
  const isPageVisible = useIsPageVisible()
  return useWebsocketUserCommon(userId, isPageVisible, (id) =>
    api('user/by-id/:id', { id })
  )
}

export const useWebsocketPrivateUser = (userId: string | undefined) => {
  const isPageVisible = useIsPageVisible()
  return useWebsocketPrivateUserCommon(
    userId,
    isPageVisible,
    getPrivateUserSafe
  )
}

export const isBlocked = (
  privateUser: PrivateUser | null | undefined,
  otherUserId: string
) => {
  return (
    privateUser?.blockedUserIds?.includes(otherUserId) ||
    privateUser?.blockedByUserIds?.includes(otherUserId)
  )
}
