import {
  CommentNotificationData,
  Notification,
  notification_source_types,
  NotificationGroup,
  NotificationReason,
} from 'common/notification'
import { User } from 'common/user'
import { Dictionary, first, groupBy, sortBy } from 'lodash'
import { useEffect, useMemo } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { APIParams, APIResponse } from 'common/api/schema'
import { APIError } from 'common/api/utils'

export const NOTIFICATIONS_PER_PAGE = 30

export function useNotifications(
  userId: string,
  api: (
    params: APIParams<'get-notifications'>
  ) => Promise<APIResponse<'get-notifications'>>,
  usePersistentLocalState: <T>(
    initialValue: T,
    key: string
  ) => readonly [T, (newState: T | ((prevState: T) => T)) => void, boolean],
  count = 15 * NOTIFICATIONS_PER_PAGE,
  newOnly?: boolean
) {
  const [notifications, setNotifications] = usePersistentLocalState<
    Notification[] | undefined
  >(undefined, 'notifications-' + userId)
  const [latestCreatedTime, setLatestCreatedTime] = usePersistentLocalState<
    number | undefined
  >(undefined, 'latest-notification-time-' + userId)

  const markAllAsSeen = () => {
    if (!notifications) return

    setNotifications((oldData) => {
      if (!oldData) return oldData
      return oldData.map((n) => ({
        ...n,
        isSeen: true,
      }))
    })
  }

  useEffect(() => {
    if (userId) {
      const params = {
        limit: count,
        after: newOnly ? latestCreatedTime : undefined,
      }
      const request = api(params).then((newData) => {
        setNotifications((oldData) => {
          const byId = new Map<string, Notification>()

          // Seed with server data (source of truth)
          for (const n of newData) byId.set(n.id, n)

          // Merge in local data
          for (const o of oldData ?? []) {
            const existing = byId.get(o.id)
            if (existing) {
              // Notification exists in both: use server's markedAsRead, merge isSeen
              byId.set(o.id, {
                ...existing,
                isSeen: existing.isSeen || o.isSeen,
                // Server is source of truth for markedAsRead (pinned status)
                markedAsRead: existing.markedAsRead,
              })
            } else {
              // Notification only in local cache (not returned by server)
              // Clear markedAsRead: false since server didn't confirm it's pinned
              byId.set(o.id, {
                ...o,
                markedAsRead:
                  o.markedAsRead === false ? undefined : o.markedAsRead,
              })
            }
          }

          return Array.from(byId.values())
        })
        // Not from inside the updater above: updaters must have no effects.
        setLatestCreatedTime((prevTime) =>
          Math.max(prevTime ?? 0, ...newData.map((n) => n.createdTime))
        )
      })
      request.catch((error: unknown) => {
        if (error instanceof APIError && error.code === 401) return
        console.error('Failed to load notifications', error)
      })
    }
  }, [userId, count, newOnly])

  // The User's own topics, which only they may follow.
  useApiSubscription({
    topics: [`user-notifications/${userId}`],
    enabled: !!userId,
    onBroadcast: ({ data }) => {
      console.log('new notification', data)
      const newNotification = data.notification as Notification
      setNotifications((notifs) => [newNotification, ...(notifs ?? [])])
      setLatestCreatedTime((prevTime) =>
        Math.max(prevTime ?? 0, newNotification.createdTime)
      )
    },
  })
  useApiSubscription({
    topics: [`user-notification-status/${userId}`],
    enabled: !!userId,
    onBroadcast: ({ data }) => {
      const payload = data as {
        type: 'marked_as_read' | 'marked_as_seen'
        notificationIds?: string[]
        since?: number
      }
      const { type, notificationIds, since } = payload
      if (type === 'marked_as_read' && notificationIds) {
        // Handle notification read update
        setNotifications((notifs) =>
          notifs?.map((n) =>
            notificationIds.includes(n.id) ? { ...n, markedAsRead: true } : n
          )
        )
      }
      if (type === 'marked_as_seen' && since) {
        setNotifications((notifs) =>
          notifs?.map((n) =>
            n.createdTime < since ? { ...n, isSeen: true } : n
          )
        )
      }
    },
  })
  return { notifications, markAllAsSeen }
}

export function useGroupedUnseenNotifications(
  userId: string,
  api: (
    params: APIParams<'get-notifications'>
  ) => Promise<APIResponse<'get-notifications'>>,
  usePersistentLocalState: <T>(
    initialValue: T,
    key: string
  ) => readonly [T, (newState: T | ((prevState: T) => T)) => void, boolean]
) {
  const { notifications: unseenNotifs } = useNotifications(
    userId,
    api,
    usePersistentLocalState,
    NOTIFICATIONS_PER_PAGE,
    true
  )
  const filteredUnseenNotifs = unseenNotifs?.filter((n) => !n.isSeen)

  // Keyed on the ids, not how many there are: another account, or one
  // notification seen as another arrives, can leave the count the same.
  return useMemo(() => {
    return filteredUnseenNotifs
      ? groupNotificationsForIcon(filteredUnseenNotifs)
      : undefined
  }, [userId, filteredUnseenNotifs?.map((n) => n.id).join(',')])
}

export function useGroupedNotifications(
  user: User,
  api: (
    params: APIParams<'get-notifications'>
  ) => Promise<APIResponse<'get-notifications'>>,
  usePersistentLocalState: <T>(
    initialValue: T,
    key: string
  ) => readonly [T, (newState: T | ((prevState: T) => T)) => void, boolean],
  selectTypes?: notification_source_types[],
  selectReasons?: NotificationReason[]
) {
  const { notifications, markAllAsSeen } = useNotifications(
    user.id,
    api,
    usePersistentLocalState
  )
  const filteredNotifications = notifications?.filter(
    (n) =>
      (selectTypes?.includes(n.sourceType) ||
        selectReasons?.includes(n.reason)) ??
      true
  )
  const sortedNotifications = filteredNotifications
    ? sortBy(filteredNotifications, (n) => -n.createdTime)
    : undefined

  const pinnedNotifications = sortedNotifications?.filter(
    (n) => n.markedAsRead === false
  )
  const regularNotifications = sortedNotifications?.filter(
    (n) => n.markedAsRead !== false
  )

  const [groupedNotifications, mostRecentNotification] =
    groupGeneralNotifications(regularNotifications, [
      'loan_income',
      'contract_from_followed_user',
    ])

  const groupedNewMarketNotifications = groupSpecificNotifications(
    regularNotifications,
    (n) => n.reason === 'contract_from_followed_user',
    (n) => new Date(n.createdTime).toDateString() + n.sourceUserUsername
  )
  const groupedMentionNotifications = groupSpecificNotifications(
    regularNotifications,
    (n) =>
      n.reason === 'tagged_user' ||
      n.reason === 'tagged_all_traders' ||
      (n.sourceType === 'comment' &&
        n.sourceText &&
        n.sourceText.includes('@' + user.username + ' ')) ||
      ((n.reason === 'all_comments_on_my_markets' ||
        n.reason === 'comment_on_your_contract') &&
        !(n.data as CommentNotificationData)?.isReply)
  )

  return useMemo(
    () => ({
      mostRecentNotification,
      pinnedNotifications,
      groupedNotifications,
      groupedNewMarketNotifications,
      groupedMentionNotifications,
      markAllAsSeen,
    }),
    [JSON.stringify(notifications)]
  )
}

const groupNotifications = (
  notifications: Dictionary<Notification[]>
): NotificationGroup[] => {
  return Object.entries(notifications).map(([key, value]) => ({
    notifications: value,
    groupedById: key,
    isSeen: value.every((n) => n.isSeen),
    latestCreatedTime: Math.max(...value.map((n) => n.createdTime)),
  }))
}

function groupNotificationsForIcon(notifications: Notification[]) {
  const sortedNotifications = sortBy(notifications, (n) => -n.createdTime)
  const notificationGroupsByDayOrDayAndContract = groupBy(
    sortedNotifications,
    (notification) =>
      notification.reason === 'contract_from_followed_user' ||
      notification.reason === 'market_movements'
        ? new Date(notification.createdTime).toDateString()
        : new Date(notification.createdTime).toDateString() +
          notification.sourceContractId +
          notification.sourceTitle
  )

  return groupNotifications(notificationGroupsByDayOrDayAndContract)
}

function groupGeneralNotifications(
  sortedNotifications: Notification[] | undefined,
  except: NotificationReason[]
) {
  if (!sortedNotifications) return []

  const groupedNotificationsByDayAndContract = groupBy(
    sortedNotifications.filter((n) => !except.includes(n.reason)),
    (n) =>
      new Date(n.createdTime).toDateString() +
      (n.reason === 'quest_payout'
        ? 'quest_payout'
        : n.reason === 'market_movements'
        ? 'market_movements'
        : `${n.sourceTitle}${n.sourceContractId}`)
  )
  const mostRecentNotification = first(sortedNotifications)
  const groupedNotifications = groupNotifications(
    groupedNotificationsByDayAndContract
  )

  return [groupedNotifications, mostRecentNotification] as const
}

function groupSpecificNotifications(
  sortedNotifications: Notification[] | undefined,
  filter: (n: Notification) => boolean,
  groupByKey?: (n: Notification) => string
) {
  if (!sortedNotifications) return undefined
  const filteredNotifications = sortedNotifications.filter(filter)
  const notificationGroupsByDayAndContract = groupBy(
    filteredNotifications,
    (n) =>
      groupByKey
        ? groupByKey(n)
        : new Date(n.createdTime).toDateString() +
          n.sourceContractId +
          n.sourceTitle
  )

  return groupNotifications(notificationGroupsByDayAndContract)
}
