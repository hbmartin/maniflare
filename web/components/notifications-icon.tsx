'use client'
// import { BellIcon } from '@heroicons/react/outline'
import {
  NOTIFICATIONS_PER_PAGE,
  useGroupedUnseenNotifications,
} from 'client-common/hooks/use-notifications'
import { usePathname } from 'next/navigation'
import { createContext, type ReactNode, useContext, useEffect } from 'react'
import {
  IoNotificationsOutline as BellIcon,
  IoNotifications as BellIconSolid,
} from 'react-icons/io5'
import { Row } from 'web/components/layout/row'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { useIsAuthorized, usePrivateUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'

// How many notification groups are new since the User last opened
// Notifications, counted once for the page by UnseenNotificationsProvider.
// Undefined outside one: an icon there counts for itself.
const UnseenCountContext = createContext<number | undefined>(undefined)

export function NotificationsIcon(props: {
  className?: string
  solid?: boolean
}) {
  const privateUser = usePrivateUser()
  const sharedCount = useContext(UnseenCountContext)
  const { className, solid } = props
  const Icon = solid ? BellIconSolid : BellIcon
  return (
    <Row className="relative justify-center">
      {privateUser &&
        (sharedCount === undefined ? (
          <OwnUnseenBubble userId={privateUser.id} />
        ) : (
          <UnseenBubble count={sharedCount} />
        ))}
      <Icon className={className} />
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
function useUnseenCount(userId: string | undefined) {
  const pathname = usePathname()
  const enabled = useIsAuthorized() === true
  const [lastSeenTime, setLastSeenTime] = usePersistentLocalState(
    0,
    userId ? `notifications-seen-time-${userId}` : ''
  )
  const unseenNotificationGroups =
    useGroupedUnseenNotifications(
      userId,
      (params) => api('get-notifications', params),
      usePersistentLocalState,
      enabled
    ) ?? []

  const unseenNotifs = unseenNotificationGroups.filter(
    (ng) => ng.latestCreatedTime > lastSeenTime
  ).length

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
