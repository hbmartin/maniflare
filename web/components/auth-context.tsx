'use client'
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { isEqual } from 'lodash'
import toast from 'react-hot-toast'

import { trackUserChanges } from 'client-common/hooks/use-websocket-user'
import { APIError, isEndedSessionError, isOnboardingError } from 'common/api/utils'
import { isAuthPage } from 'common/auth/auth-pages'
import { safeJsonParse } from 'common/util/json'
import { withNewestBirthday } from 'common/util/user-update'
import { type PrivateUser, type User, type UserAndPrivateUser } from 'common/user'
import { useEffectCheckEquality } from 'web/hooks/use-effect-check-equality'
import { useStateCheckEquality } from 'web/hooks/use-state-check-equality'
import { usePrivateUserWebsocket, useUserWebsocket } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { useRefreshAllClients } from 'web/hooks/use-refresh-all-clients'
import { goToOnboarding, leaveDeadSession } from 'web/lib/auth/client'
import { CACHED_USER_KEY, setSignedInUserId } from 'web/lib/auth/signed-in-user'
import { safeLocalStorage } from 'web/lib/util/local'
import { Row } from './layout/row'
import { TokenNumber } from './widgets/token-number'
import { AuthUser, AuthContext } from 'web/lib/auth/auth-context'

export function AuthProvider(props: { children: ReactNode; serverUser?: User | null }) {
  const { children, serverUser } = props

  const [loadedUser, setLoadedUser] = useState(serverUser)
  // Takes a whole read of the User: the first load's or the realtime hook's.
  // They run side by side, so the one that lands last may have read first.
  const setUser = (next: User | null) =>
    setLoadedUser((held) => {
      const newest = next && held ? withNewestBirthday(next, held) : next
      return isEqual(held, newest) ? held : newest
    })
  const [privateUser, setPrivateUser] = useStateCheckEquality<PrivateUser | undefined>(undefined)
  const [authLoaded, setAuthLoaded] = useState(!!serverUser)
  const [profileLoadFailed, setProfileLoadFailed] = useState(false)
  const leavingRejectedSession = useRef(false)
  const user = serverUser === null || (serverUser && !authLoaded) ? serverUser : loadedUser
  const matchingPrivateUser = privateUser?.id === user?.id ? privateUser : undefined
  const verified = authLoaded || !!serverUser
  // The realtime hooks load the private User too: once one has arrived for
  // the verified User, the failed first load no longer matters.
  const loadFailed = profileLoadFailed && !(verified && matchingPrivateUser)

  // The context value. Kept while nothing in it changed, so a re-render here
  // (a websocket message, the tab coming back) doesn't re-render every
  // component that reads it, or re-write the cached User.
  const authUser = useMemo<AuthUser>(() => {
    if (user === null || (!user && !loadFailed)) return user
    return {
      user,
      privateUser: matchingPrivateUser,
      authLoaded: verified,
      profileLoadFailed: loadFailed,
    }
  }, [user, matchingPrivateUser, verified, loadFailed])

  useEffect(() => {
    if (user !== null || isAuthPage(window.location.pathname) || leavingRejectedSession.current)
      return
    leavingRejectedSession.current = true
    void leaveDeadSession()
  }, [user])

  // Only a document that starts without a server profile reads the cache.
  useEffect(() => {
    if (serverUser !== undefined) return
    const cachedUser = safeLocalStorage?.getItem(CACHED_USER_KEY)
    // A cache that doesn't parse is ignored; the User loads anyway.
    const parsed = cachedUser ? safeJsonParse(cachedUser) : undefined
    if (parsed) {
      setUser(parsed.user)
      setPrivateUser(parsed.privateUser)
    }
  }, [])

  useEffect(() => {
    // Persist to local storage, to reduce login blink next time.
    // Note: Cap on localStorage size is ~5mb
    if (authUser?.authLoaded && authUser.user && authUser.privateUser) {
      const { user, privateUser } = authUser
      safeLocalStorage?.setItem(CACHED_USER_KEY, JSON.stringify({ user, privateUser }))
    } else if (authUser === null) safeLocalStorage?.removeItem(CACHED_USER_KEY)
  }, [authUser])

  // The signed-in User, as the session cookie says.
  useEffect(() => {
    if (serverUser === null) return
    let current = true
    // Changes broadcast while it loads are applied on top of what it read.
    const changes = serverUser ? trackUserChanges(serverUser.id) : undefined
    loadSignedInUser()
      .then((loaded) => {
        if (!current || loaded === undefined) return
        if (loaded === null) {
          setUser(null)
          setPrivateUser(undefined)
        } else {
          setUser(changes?.userId === loaded.user.id ? changes.applyTo(loaded.user) : loaded.user)
          setPrivateUser(loaded.privateUser)
        }
        setAuthLoaded(true)
      })
      .catch((e) => {
        if (!current) return
        setProfileLoadFailed(true)
        console.error('Loading the signed-in User failed', e)
      })
      .finally(() => changes?.stop())
    return () => {
      current = false
    }
  }, [])

  const uid = authUser ? authUser.user?.id : authUser
  // Set while rendering, not in an effect: children's effects run before this
  // component's, and they read it. Setting the same id again changes nothing.
  if (typeof window !== 'undefined') setSignedInUserId(uid ?? undefined)

  const realtimeUid = verified ? (uid ?? undefined) : undefined
  useRefreshAllClients(!!realtimeUid)
  const listenUser = useUserWebsocket(realtimeUid)
  useEffectCheckEquality(() => {
    if (user && listenUser && listenUser.id === realtimeUid) {
      const balanceChange = listenUser.balance - user.balance
      if (balanceChange > 0) showToast(balanceChange)
      setUser(listenUser)
    }
  }, [realtimeUid, listenUser])

  const listenPrivateUser = usePrivateUserWebsocket(realtimeUid)
  useEffectCheckEquality(() => {
    if (listenPrivateUser && listenPrivateUser.id === realtimeUid) setPrivateUser(listenPrivateUser)
  }, [realtimeUid, listenPrivateUser])

  return <AuthContext.Provider value={authUser}>{children}</AuthContext.Provider>
}

/**
 * The User the session cookie is for: null without a session (or with one
 * whose User is deactivated), and undefined while an invitee who has no
 * username yet is sent to pick one.
 */
async function loadSignedInUser(): Promise<UserAndPrivateUser | null | undefined> {
  try {
    const [user, privateUser] = await Promise.all([api('me', {}), api('me/private', {})])
    if (user.id !== privateUser.id) throw new Error('The session changed while loading the profile')
    return { user, privateUser }
  } catch (e) {
    if (!(e instanceof APIError)) throw e
    if (isEndedSessionError(e)) return null
    if (isOnboardingError(e)) {
      if (!isAuthPage(window.location.pathname)) goToOnboarding()
      return undefined
    }
    throw e
  }
}

const showToast = (manaChange: number) => {
  toast.success(
    <Row className="gap-1">
      <span>Cha-ching! Received</span>
      <Row className="items-center justify-center">
        +
        <TokenNumber amount={manaChange} className="font-bold" />
      </Row>
    </Row>,
    { duration: 5000 }
  )
}
