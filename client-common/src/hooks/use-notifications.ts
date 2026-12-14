import {
  CommentNotificationData,
  Notification,
  notification_source_types,
  NotificationGroup,
  NotificationReason,
} from 'common/notification'
import { User } from 'common/user'
import { Dictionary, first, groupBy, maxBy, sortBy } from 'lodash'
import { useEffect, useMemo } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { useEvent } from 'client-common/hooks/use-event'
import { useRequestGeneration } from 'client-common/hooks/use-request-generation'
import { APIParams, APIResponse } from 'common/api/schema'
import { APIError } from 'common/api/utils'

export const NOTIFICATIONS_PER_PAGE = 30

export function useNotifications(
  userId: string | undefined,
  api: (params: APIParams<'get-notifications'>) => Promise<APIResponse<'get-notifications'>>,
  usePersistentLocalState: <T>(
    initialValue: T,
    key: string
  ) => readonly [T, (newState: T | ((prevState: T) => T)) => void, boolean],
  enabled: boolean,
  options: {
    count?: number
    // Load only notifications newer than the cached ones.
    newOnly?: boolean
    // Load again whenever this changes.
    refreshKey?: string
  } = {}
) {
  const { count = 15 * NOTIFICATIONS_PER_PAGE, newOnly, refreshKey } = options
  // The new-only list keeps its own cache. It stays mounted with the
  // navigation, and writing its shorter list over the Notifications page's
  // would drop that page's older notifications and their seen flags.
  const cacheName = newOnly ? 'unseen-notifications' : 'notifications'
  const [cachedNotifications, setNotifications, ready] = usePersistentLocalState<
    Notification[] | undefined
  >(undefined, userId ? `${cacheName}-${userId}` : '')
  const notifications = useMemo(
    () => (userId ? cachedNotifications?.filter((n) => n.userId === userId) : undefined),
    [cachedNotifications, userId]
  )
  const active = !!userId && enabled && ready
  const requestKey = JSON.stringify([userId, active, count, newOnly, refreshKey])
  const generation = useRequestGeneration(requestKey)

  const markAllAsSeen = () => {
    if (!active) return
    setNotifications((current) => updateNotifications(current, (n) => !n.isSeen, { isSeen: true }))
  }

  useEffect(() => {
    if (!active) return
    const request = generation.current
    // The cursor must describe the same list this mount loaded.
    const after = newOnly ? maxBy(notifications, 'createdTime')?.createdTime : undefined
    api({ limit: count, after })
      .then((newData) => {
        if (request !== generation.current || newData.some((n) => n.userId !== userId)) return
        setNotifications((oldData) => {
          const byId = new Map<string, Notification>()

          // Seed with server data (source of truth)
          for (const n of newData) byId.set(n.id, n)

          // Merge in local data
          for (const o of oldData ?? []) {
            if (o.userId !== userId) continue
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
                markedAsRead: o.markedAsRead === false ? undefined : o.markedAsRead,
              })
            }
          }

          return Array.from(byId.values())
        })
      })
      .catch((error: unknown) => {
        if (request !== generation.current) return
        if (error instanceof APIError && error.code === 401) return
        console.error('Failed to load notifications', error)
      })
  }, [requestKey])

  // The User's own topics, which only they may follow.
  const notificationTopic = `user-notifications/${userId}`
  useApiSubscription({
    topics: [notificationTopic],
    enabled: active,
    onBroadcast: ({ data, topic }) => {
      if (!active || topic !== notificationTopic) return
      const notification = data.notification as Notification
      if (notification.userId !== userId) return
      setNotifications((current) =>
        current?.some((n) => n.id === notification.id)
          ? current
          : [notification, ...(current ?? [])]
      )
    },
  })
  const statusTopic = `user-notification-status/${userId}`
  useApiSubscription({
    topics: [statusTopic],
    enabled: active,
    onBroadcast: ({ data, topic }) => {
      if (!active || topic !== statusTopic) return
      const payload = data as {
        type: 'marked_as_read' | 'marked_as_seen'
        notificationIds?: string[]
        since?: number
      }
      const { type, notificationIds, since } = payload
      if (type === 'marked_as_read' && notificationIds) {
        setNotifications((current) =>
          updateNotifications(
            current,
            (n) => n.markedAsRead !== true && notificationIds.includes(n.id),
            { markedAsRead: true }
          )
        )
      }
      if (type === 'marked_as_seen' && since !== undefined) {
        setNotifications((current) =>
          updateNotifications(current, (n) => !n.isSeen && n.createdTime < since, { isSeen: true })
        )
      }
    },
  })
  return { notifications, markAllAsSeen }
}

function updateNotifications(
  notifications: Notification[] | undefined,
  shouldUpdate: (notification: Notification) => boolean,
  update: Partial<Pick<Notification, 'isSeen' | 'markedAsRead'>>
) {
  if (!notifications?.some(shouldUpdate)) return notifications
  return notifications.map((n) => (shouldUpdate(n) ? { ...n, ...update } : n))
}

export function useGroupedUnseenNotifications(
  userId: string | undefined,
  api: (params: APIParams<'get-notifications'>) => Promise<APIResponse<'get-notifications'>>,
  usePersistentLocalState: <T>(
    initialValue: T,
    key: string
  ) => readonly [T, (newState: T | ((prevState: T) => T)) => void, boolean],
  enabled: boolean,
  // Load again whenever this changes.
  refreshKey?: string
) {
  const { notifications: unseenNotifs } = useNotifications(
    userId,
    api,
    usePersistentLocalState,
    enabled,
    { count: NOTIFICATIONS_PER_PAGE, newOnly: true, refreshKey }
  )
  const filteredUnseenNotifs = unseenNotifs?.filter((n) => !n.isSeen)

  // Keyed on the ids, not how many there are: another account, or one
  // notification seen as another arrives, can leave the count the same.
  return useMemo(() => {
    return filteredUnseenNotifs ? groupNotificationsForIcon(filteredUnseenNotifs) : undefined
  }, [userId, filteredUnseenNotifs?.map((n) => n.id).join(',')])
}

export function useGroupedNotifications(
  user: User,
  api: (params: APIParams<'get-notifications'>) => Promise<APIResponse<'get-notifications'>>,
  usePersistentLocalState: <T>(
    initialValue: T,
    key: string
  ) => readonly [T, (newState: T | ((prevState: T) => T)) => void, boolean],
  enabled: boolean,
  selectTypes?: notification_source_types[],
  selectReasons?: NotificationReason[]
) {
  const { notifications, markAllAsSeen } = useNotifications(
    user.id,
    api,
    usePersistentLocalState,
    enabled
  )
  // Stable, and always the latest: it closes over whether loading is active.
  const markAllAsSeenEvent = useEvent(markAllAsSeen)
  const { username } = user
  // `notifications` keeps its identity until the list changes, so the sort
  // and grouping below run only then (and when the filters change).
  const typesKey = selectTypes?.join(',')
  const reasonsKey = selectReasons?.join(',')

  return useMemo(() => {
    const filteredNotifications = notifications?.filter(
      (n) => (selectTypes?.includes(n.sourceType) || selectReasons?.includes(n.reason)) ?? true
    )
    const sortedNotifications = filteredNotifications
      ? sortBy(filteredNotifications, (n) => -n.createdTime)
      : undefined

    const pinnedNotifications = sortedNotifications?.filter((n) => n.markedAsRead === false)
    const regularNotifications = sortedNotifications?.filter((n) => n.markedAsRead !== false)

    const [groupedNotifications, mostRecentNotification] = groupGeneralNotifications(
      regularNotifications,
      ['loan_income', 'contract_from_followed_user']
    )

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
          n.sourceText.includes('@' + username + ' ')) ||
        ((n.reason === 'all_comments_on_my_markets' || n.reason === 'comment_on_your_contract') &&
          !(n.data as CommentNotificationData)?.isReply)
    )

    return {
      mostRecentNotification,
      pinnedNotifications,
      groupedNotifications,
      groupedNewMarketNotifications,
      groupedMentionNotifications,
      markAllAsSeen: markAllAsSeenEvent,
    }
  }, [notifications, typesKey, reasonsKey, username, markAllAsSeenEvent])
}

const groupNotifications = (notifications: Dictionary<Notification[]>): NotificationGroup[] => {
  return Object.entries(notifications).map(([key, value]) => ({
    notifications: value,
    groupedById: key,
    isSeen: value.every((n) => n.isSeen),
    latestCreatedTime: Math.max(...value.map((n) => n.createdTime)),
  }))
}

function groupNotificationsForIcon(notifications: Notification[]) {
  const sortedNotifications = sortBy(notifications, (n) => -n.createdTime)
  const notificationGroupsByDayOrDayAndContract = groupBy(sortedNotifications, (notification) =>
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
  const groupedNotifications = groupNotifications(groupedNotificationsByDayAndContract)

  return [groupedNotifications, mostRecentNotification] as const
}

function groupSpecificNotifications(
  sortedNotifications: Notification[] | undefined,
  filter: (n: Notification) => boolean,
  groupByKey?: (n: Notification) => string
) {
  if (!sortedNotifications) return undefined
  const filteredNotifications = sortedNotifications.filter(filter)
  const notificationGroupsByDayAndContract = groupBy(filteredNotifications, (n) =>
    groupByKey
      ? groupByKey(n)
      : new Date(n.createdTime).toDateString() + n.sourceContractId + n.sourceTitle
  )

  return groupNotifications(notificationGroupsByDayAndContract)
}
