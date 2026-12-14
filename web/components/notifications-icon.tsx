'use client'
import {
  NOTIFICATIONS_PER_PAGE,
  countUnseenNotificationGroups,
  useUnseenNotifications,
} from 'client-common/hooks/use-notifications'
import { usePathname } from 'next/navigation'
import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react'
import { Row } from 'web/components/layout/row'
import { NavIcon } from 'web/components/nav/nav-icons'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { useIsAuthorized, usePrivateUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'

// How many notification groups are new since the User last opened
// Notifications, counted once for the page by UnseenNotificationsProvider.
// Undefined outside one: an icon there counts for itself.
const UnseenCountContext = createContext<number | undefined>(undefined)

export function NotificationsIcon(props: { className?: string }) {
  const privateUser = usePrivateUser()
  const sharedCount = useContext(UnseenCountContext)
  const { className } = props
  return (
    <Row className="relative justify-center">
      {privateUser &&
        (sharedCount === undefined ? (
          <OwnUnseenBubble userId={privateUser.id} />
        ) : (
          <UnseenBubble count={sharedCount} />
        ))}
      <NavIcon name="bell" className={className} />
    </Row>
  )
}

/**
 * Counts unseen notifications once for the icons under it. The sidebar and
 * the bottom bar are both mounted (CSS shows one), and each icon counting
 * for itself fetched, subscribed and stored the notifications twice.
 *
 * The count is worked out while rendering, not passed up from an effect, so
 * the first commit already shows the cached count, and a change of account
 * never shows the last account's.
 */
export function UnseenNotificationsProvider(props: { children: ReactNode }) {
  const privateUser = usePrivateUser()
  const count = useUnseenCount(privateUser?.id)
  return (
    <UnseenCountContext.Provider value={privateUser ? count : 0}>
      {props.children}
    </UnseenCountContext.Provider>
  )
}

function OwnUnseenBubble(props: { userId: string }) {
  return <UnseenBubble count={useUnseenCount(props.userId)} />
}

// With no User, nothing is fetched or followed, and the count is 0.
// The count stays mounted with the navigation, so it loads what's new on each
// page and each time the page comes back into view: the socket may have
// dropped notifications while a phone slept.
function useUnseenCount(userId: string | undefined) {
  const pathname = usePathname()
  const shownCount = usePageShownCount()
  const enabled = useIsAuthorized() === true
  const [lastSeenTime, setLastSeenTime] = usePersistentLocalState(
    0,
    userId ? `notifications-seen-time-${userId}` : ''
  )
  const notifications = useUnseenNotifications(
    userId,
    () => api('get-unseen-notifications'),
    usePersistentLocalState,
    enabled,
    `${pathname}#${shownCount}`
  )

  const unseenNotifs = useMemo(
    () => countUnseenNotificationGroups(notifications, lastSeenTime),
    [notifications, lastSeenTime]
  )

  useEffect(() => {
    if (userId && enabled && pathname === '/notifications') {
      setLastSeenTime(Date.now())
    }
  }, [userId, enabled, pathname, unseenNotifs])

  return unseenNotifs
}

function UnseenBubble(props: { count: number }) {
  const { count } = props
  if (count === 0) {
    return null
  }

  return (
    <div className="-mt-0.75 text-ink-0 bg-primary-500 absolute ml-3.5 min-w-[15px] rounded-full p-[2px] text-center text-[10px] leading-3 lg:left-0 lg:-mt-1 lg:ml-2">
      {count > NOTIFICATIONS_PER_PAGE ? `${NOTIFICATIONS_PER_PAGE}+` : count}
    </div>
  )
}
