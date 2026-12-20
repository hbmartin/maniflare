'use client'
import { useUnseenNotificationCount } from 'client-common/hooks/use-notifications'
import { UNSEEN_NOTIFICATION_BADGE_LIMIT } from 'common/notification'
import { usePathname } from 'next/navigation'
import { createContext, type ReactNode, useContext, useEffect } from 'react'
import { Row } from 'web/components/layout/row'
import { NavIcon } from 'web/components/nav/nav-icons'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { useIsAuthorized, usePrivateUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { useMemberTimezone } from 'web/lib/member-timezone'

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
  const authorized = useIsAuthorized() === true
  const [seenAfter, setSeenAfter, ready] = usePersistentLocalState(
    0,
    userId ? `notifications-seen-time-${userId}` : ''
  )
  const enabled = authorized && ready
  const viewingInbox = pathname === '/inbox'
  // The Member's timezone, as the Inbox groups by: their chosen one, or the
  // browser's, which Automatic re-reads when the page is shown again.
  const timeZone = useMemberTimezone()

  useEffect(() => {
    if (userId && enabled && viewingInbox) setSeenAfter(Date.now())
  }, [userId, enabled, viewingInbox, shownCount, setSeenAfter])

  return useUnseenNotificationCount(
    userId,
    async (scope, signal) => {
      const result = await api('get-unseen-notifications', { mode: 'count', ...scope }, { signal })
      if (Array.isArray(result)) throw new Error('Expected an unseen notification count')
      return result.count
    },
    usePersistentLocalState,
    {
      enabled,
      seenAfter,
      timeZone,
      refreshKey: `${pathname}#${shownCount}`,
      onInboxActivity: viewingInbox ? () => setSeenAfter(Date.now()) : undefined,
    }
  )
}

function UnseenBubble(props: { count: number }) {
  const { count } = props
  if (count === 0) {
    return null
  }

  const label = count === 1 ? '1 new update' : `${count} new updates`
  return (
    <>
      <span
        title={label + ' since you last opened Inbox'}
        aria-hidden
        className="bg-primary-500 ring-canvas-0 absolute -right-1.5 -top-1 min-w-4 rounded-full px-1 text-center text-xs font-medium leading-4 tabular-nums text-white ring-2"
      >
        {count > UNSEEN_NOTIFICATION_BADGE_LIMIT ? `${UNSEEN_NOTIFICATION_BADGE_LIMIT}+` : count}
      </span>
      <span className="sr-only">{label} since you last opened</span>
    </>
  )
}
