import {
  CommentNotificationData,
  Notification,
  notification_source_types,
  NotificationGroup,
  NotificationReason,
  UnseenNotification,
} from 'common/notification'
import { User } from 'common/user'
import { Dictionary, first, groupBy, sortBy } from 'lodash'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { useEvent } from 'client-common/hooks/use-event'
import { useRequestGeneration } from 'client-common/hooks/use-request-generation'
import { APIParams, APIResponse } from 'common/api/schema'
import { APIError } from 'common/api/utils'

export const NOTIFICATIONS_PER_PAGE = 30

type UsePersistentLocalState = <T>(
  initialValue: T,
  key: string
) => readonly [T, (newState: T | ((prevState: T) => T)) => void, boolean]

export function useNotifications(
  userId: string | undefined,
  api: (params: APIParams<'get-notifications'>) => Promise<APIResponse<'get-notifications'>>,
  usePersistentLocalState: UsePersistentLocalState,
  enabled: boolean
) {
  const [cachedNotifications, setNotifications, ready] = usePersistentLocalState<
    Notification[] | undefined
  >(undefined, userId ? `notifications-${userId}` : '')
  const notifications = useMemo(
    () => (userId ? cachedNotifications?.filter((n) => n.userId === userId) : undefined),
    [cachedNotifications, userId]
  )
  const active = !!userId && enabled && ready
  const [attempt, setAttempt] = useState(0)
  const [failedRequest, setFailedRequest] = useState<string>()
  const retry = useEvent(() => setAttempt((n) => n + 1))
  const requestKey = JSON.stringify([userId, active, attempt])
  const generation = useRequestGeneration(requestKey)

  const markAllAsSeen = (since: number) => {
    if (!active) return
    setNotifications((current) =>
      updateNotifications(current, (n) => !n.isSeen && n.createdTime <= since, { isSeen: true })
    )
  }

  useEffect(() => {
    if (!active) return
    const request = generation.current
    api({ limit: 15 * NOTIFICATIONS_PER_PAGE })
      .then((newData) => {
        if (request !== generation.current || newData.some((n) => n.userId !== userId)) return
        setFailedRequest(undefined)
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
        setFailedRequest(requestKey)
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
  return { notifications, markAllAsSeen, loadFailed: failedRequest === requestKey, retry }
}

function updateNotifications(
  notifications: Notification[] | undefined,
  shouldUpdate: (notification: Notification) => boolean,
  update: Partial<Pick<Notification, 'isSeen' | 'markedAsRead'>>
) {
  if (!notifications?.some(shouldUpdate)) return notifications
  return notifications.map((n) => (shouldUpdate(n) ? { ...n, ...update } : n))
}

export function useUnseenNotifications(
  userId: string | undefined,
  fetchSnapshot: () => Promise<UnseenNotification[]>,
  usePersistentLocalState: UsePersistentLocalState,
  enabled: boolean,
  refreshKey: string
) {
  const [snapshot, setSnapshot, ready] = usePersistentLocalState<UnseenNotification[] | undefined>(
    undefined,
    userId ? `unseen-notifications-v2-${userId}` : ''
  )
  const [legacyBadge, , badgeReady] = usePersistentLocalState<Notification[] | undefined>(
    undefined,
    userId ? `unseen-notifications-${userId}` : ''
  )
  const [legacyInbox, , inboxReady] = usePersistentLocalState<Notification[] | undefined>(
    undefined,
    userId ? `notifications-${userId}` : ''
  )
  const notifications = useMemo(() => {
    if (!userId) return undefined
    if (snapshot) return snapshot.filter((n) => n.userId === userId)
    if (!badgeReady || !inboxReady) return undefined

    const byId = new Map<string, UnseenNotification>()
    const seen = new Set<string>()
    for (const notification of [...(legacyBadge ?? []), ...(legacyInbox ?? [])]) {
      if (notification.userId !== userId) continue
      if (notification.isSeen) {
        seen.add(notification.id)
        byId.delete(notification.id)
      } else if (!seen.has(notification.id)) {
        byId.set(notification.id, toUnseenNotification(notification))
      }
    }
    return [...byId.values()]
  }, [userId, snapshot, badgeReady, inboxReady, legacyBadge, legacyInbox])

  const active = !!userId && enabled && ready && badgeReady && inboxReady
  const requestKey = JSON.stringify([userId, active])
  const generation = useRequestGeneration(requestKey)
  const load = useEvent(fetchSnapshot)
  const refresh = useRef<() => void>(undefined)
  useEffect(() => {
    if (!active) return
    const request = generation.current
    let loading = false
    let queued = false
    const run = () => {
      if (request !== generation.current) return
      if (loading) {
        queued = true
        return
      }
      loading = true
      load()
        .then((rows) => {
          if (request !== generation.current || queued || rows.some((n) => n.userId !== userId))
            return
          setSnapshot(rows)
        })
        .catch((error: unknown) => {
          if (request !== generation.current) return
          if (error instanceof APIError && error.code === 401) return
          console.error('Failed to load unseen notifications', error)
        })
        .finally(() => {
          loading = false
          if (queued) {
            queued = false
            run()
          }
        })
    }
    refresh.current = run
    return () => {
      refresh.current = undefined
    }
  }, [active, generation, load, setSnapshot, userId])

  useEffect(() => {
    refresh.current?.()
  }, [requestKey, refreshKey])

  const notificationTopic = `user-notifications/${userId}`
  const statusTopic = `user-notification-status/${userId}`
  useApiSubscription({
    topics: [notificationTopic, statusTopic],
    enabled: active,
    onBroadcast: ({ topic, data }) => {
      if (!active) return
      if (topic === notificationTopic) {
        const notification = data.notification as Notification
        if (notification.userId !== userId || notification.isSeen) return
        setSnapshot((current) => {
          const rows = current ?? notifications ?? []
          return rows.some((n) => n.id === notification.id)
            ? current
            : [toUnseenNotification(notification), ...rows]
        })
      } else if (
        topic === statusTopic &&
        data.type === 'marked_as_seen' &&
        typeof data.since === 'number'
      ) {
        const since = data.since
        setSnapshot((current) =>
          (current ?? notifications ?? []).filter((n) => n.createdTime >= since)
        )
      } else return
      refresh.current?.()
    },
  })
  return notifications
}

function toUnseenNotification(notification: Notification): UnseenNotification {
  const { id, userId, createdTime, reason, sourceContractId, sourceTitle } = notification
  return { id, userId, createdTime, reason, sourceContractId, sourceTitle }
}

export function countUnseenNotificationGroups(
  notifications: UnseenNotification[] | undefined,
  lastSeenTime: number
) {
  const groups = new Set<string>()
  for (const notification of notifications ?? []) {
    if (notification.createdTime <= lastSeenTime) continue
    const day = new Date(notification.createdTime).toDateString()
    groups.add(
      notification.reason === 'contract_from_followed_user' ||
        notification.reason === 'market_movements'
        ? day
        : day + notification.sourceContractId + notification.sourceTitle
    )
  }
  return groups.size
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
  const { notifications, markAllAsSeen, loadFailed, retry } = useNotifications(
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

    const [groupedNotifications, mostRecentNotification] =
      groupGeneralNotifications(regularNotifications)

    const groupedNewMarketNotifications = groupSpecificNotifications(
      regularNotifications,
      (n) => n.reason === 'contract_from_followed_user',
      (n) => new Date(n.createdTime).toDateString() + n.sourceUserUsername
    )
    const groupedMentionNotifications = groupSpecificNotifications(
      sortedNotifications,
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
      loadFailed,
      retry,
    }
  }, [notifications, typesKey, reasonsKey, username, markAllAsSeenEvent, loadFailed, retry])
}

const groupNotifications = (notifications: Dictionary<Notification[]>): NotificationGroup[] => {
  return Object.entries(notifications).map(([key, value]) => ({
    notifications: value,
    groupedById: key,
    isSeen: value.every((n) => n.isSeen),
    latestCreatedTime: Math.max(...value.map((n) => n.createdTime)),
  }))
}

function groupGeneralNotifications(sortedNotifications: Notification[] | undefined) {
  if (!sortedNotifications) return []

  const groupedNotificationsByDayAndContract = groupBy(
    sortedNotifications,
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
