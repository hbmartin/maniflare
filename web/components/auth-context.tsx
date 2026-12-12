'use client'
import {
  createContext,
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import toast from 'react-hot-toast'

import { trackUserChanges } from 'client-common/hooks/use-websocket-user'
import { APIError, isOnboardingError } from 'common/api/utils'
import { isAuthPage } from 'common/auth/auth-pages'
import { safeJsonParse } from 'common/util/json'
import {
  type PrivateUser,
  type User,
  type UserAndPrivateUser,
} from 'common/user'
import { useEffectCheckEquality } from 'web/hooks/use-effect-check-equality'
import { useStateCheckEquality } from 'web/hooks/use-state-check-equality'
import { useWebsocketPrivateUser, useWebsocketUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { useRefreshAllClients } from 'web/hooks/use-refresh-all-clients'
import { goToOnboarding } from 'web/lib/auth/client'
import { CACHED_USER_KEY, setSignedInUserId } from 'web/lib/auth/signed-in-user'
import { safeLocalStorage } from 'web/lib/util/local'
import { Row } from './layout/row'
import { TokenNumber } from './widgets/token-number'

// Either we haven't looked up the logged in user yet (undefined), or we know
// the user is not logged in (null), or we know the user is logged in.
export type AuthUser =
  | undefined
  | null
  | (UserAndPrivateUser & { authLoaded: boolean })

export const AuthContext = createContext<AuthUser>(undefined)

export function AuthProvider(props: {
  children: ReactNode
  serverUser?: AuthUser
}) {
  const { children, serverUser } = props

  const [user, setUser] = useStateCheckEquality<User | undefined | null>(
    serverUser ? serverUser.user : serverUser
  )
  const [privateUser, setPrivateUser] = useStateCheckEquality<
    PrivateUser | undefined
  >(serverUser ? serverUser.privateUser : undefined)
  const [authLoaded, setAuthLoaded] = useState(false)
  const shownUserId = useRef(user?.id)
  shownUserId.current = user?.id

  // The context value. Kept while nothing in it changed, so a re-render here
  // (a websocket message, the tab coming back) doesn't re-render every
  // component that reads it, or re-write the cached User.
  const authUser: AuthUser = useMemo(
    () =>
      !user
        ? user
        : !privateUser
        ? privateUser
        : { user, privateUser, authLoaded },
    [user, privateUser, authLoaded]
  )

  // Shows the User cached from last time while theirs loads.
  useEffect(() => {
    if (serverUser === undefined) {
      const cachedUser = safeLocalStorage?.getItem(CACHED_USER_KEY)
      // A cache that doesn't parse is ignored; the User loads anyway.
      const parsed = cachedUser ? safeJsonParse(cachedUser) : undefined
      if (parsed) {
        setUser(parsed.user)
        setPrivateUser(parsed.privateUser)
      }
    }
  }, [serverUser])

  useEffect(() => {
    // Persist to local storage, to reduce login blink next time.
    // Note: Cap on localStorage size is ~5mb
    if (authUser)
      safeLocalStorage?.setItem(CACHED_USER_KEY, JSON.stringify(authUser))
    else if (authUser === null) safeLocalStorage?.removeItem(CACHED_USER_KEY)
  }, [authUser])

  // The signed-in User, as the session cookie says.
  useEffect(() => {
    let current = true
    // Changes broadcast while it loads are applied on top of what it read.
    const changes =
      serverUser?.user && shownUserId.current
        ? trackUserChanges(shownUserId.current)
        : undefined
    loadSignedInUser()
      .then((loaded) => {
        if (!current || loaded === undefined) return
        if (loaded === null) {
          setUser(null)
          setPrivateUser(undefined)
        } else {
          const since =
            changes && changes.userId === loaded.user.id ? changes.since : {}
          setUser({ ...loaded.user, ...since })
          setPrivateUser(loaded.privateUser)
        }
        setAuthLoaded(true)
      })
      .catch((e) => console.error('Loading the signed-in User failed', e))
      .finally(() => changes?.stop())
    return () => {
      current = false
    }
  }, [])

  const uid = authUser ? authUser.user.id : authUser
  // Set while rendering, not in an effect: children's effects run before this
  // component's, and they read it. Setting the same id again changes nothing.
  setSignedInUserId(uid ?? undefined)

  const realtimeUid = authLoaded ? uid ?? undefined : serverUser?.user.id
  useRefreshAllClients(!!realtimeUid)
  const listenUser = useWebsocketUser(realtimeUid)
  useEffectCheckEquality(() => {
    if (authLoaded && listenUser) {
      if (user) {
        const balanceChange = listenUser.balance - user.balance
        if (balanceChange > 0) showToast(balanceChange)
      }
      setUser(listenUser)
    }
  }, [authLoaded, listenUser])

  const listenPrivateUser = useWebsocketPrivateUser(realtimeUid)
  useEffectCheckEquality(() => {
    if (authLoaded && listenPrivateUser) setPrivateUser(listenPrivateUser)
  }, [authLoaded, listenPrivateUser])

  return (
    <AuthContext.Provider value={authUser}>{children}</AuthContext.Provider>
  )
}

/**
 * The User the session cookie is for: null without a session, and
 * undefined while an invitee who has no username yet is sent to pick one.
 */
async function loadSignedInUser(): Promise<
  UserAndPrivateUser | null | undefined
> {
  try {
    const [user, privateUser] = await Promise.all([
      api('me', {}),
      api('me/private', {}),
    ])
    return { user, privateUser }
  } catch (e) {
    if (!(e instanceof APIError)) throw e
    if (e.code === 401) return null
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
        <TokenNumber
          amount={manaChange}
          className="font-bold"
          coinType="MANA"
        />
      </Row>
    </Row>,
    { duration: 5000, icon: '🎉' }
  )
}
