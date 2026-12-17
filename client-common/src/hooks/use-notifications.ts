import {
  CommentNotificationData,
  isManaBonus,
  Notification,
  notification_source_types,
  NotificationGroup,
  NotificationReason,
  UnseenNotification,
  UNSEEN_NOTIFICATION_BADGE_LIMIT,
  unseenNotificationGroupKey,
} from 'common/notification'
import { calendarDay } from 'common/util/dates'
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

  const markIdsAsSeen = useEvent((ids: string[]) => {
    if (!active) return
    const seen = new Set(ids)
    setNotifications((current) =>
      updateNotifications(current, (n) => !n.isSeen && seen.has(n.id), { isSeen: true })
    )
  })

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
      // Notifications opened one at a time (mark-notifications-seen).
      if (type === 'marked_as_seen' && notificationIds) {
        markIdsAsSeen(notificationIds)
      }
    },
  })
  return {
    notifications,
    markAllAsSeen,
    markIdsAsSeen,
    loadFailed: failedRequest === requestKey,
    retry,
  }
}

function updateNotifications(
  notifications: Notification[] | undefined,
  shouldUpdate: (notification: Notification) => boolean,
  update: Partial<Pick<Notification, 'isSeen' | 'markedAsRead'>>
) {
  if (!notifications?.some(shouldUpdate)) return notifications
  return notifications.map((n) => (shouldUpdate(n) ? { ...n, ...update } : n))
}

type BadgeScope = { seenAfter: number; timeZone: string }
type CachedBadgeCount = BadgeScope & { userId: string; count: number }

const badgeRefreshIntervalMs = 500
const badgeDeadlineMs = 10_000

export function useUnseenNotificationCount(
  userId: string | undefined,
  fetchCount: (scope: BadgeScope, signal: AbortSignal) => Promise<number>,
  usePersistentLocalState: UsePersistentLocalState,
  options: BadgeScope & {
    enabled: boolean
    refreshKey: string
    onInboxActivity?: () => void
  }
) {
  const { seenAfter, timeZone, enabled, refreshKey, onInboxActivity } = options
  const [cached, setCached, ready] = usePersistentLocalState<CachedBadgeCount | undefined>(
    undefined,
    userId ? `unseen-notification-count-${userId}` : ''
  )
  const [previousBadge] = usePersistentLocalState<UnseenNotification[] | undefined>(
    undefined,
    userId ? `unseen-notifications-v2-${userId}` : ''
  )
  const [legacyBadge] = usePersistentLocalState<Notification[] | undefined>(
    undefined,
    userId ? `unseen-notifications-${userId}` : ''
  )
  const [legacyInbox] = usePersistentLocalState<Notification[] | undefined>(
    undefined,
    userId ? `notifications-${userId}` : ''
  )
  const viewingInbox = onInboxActivity !== undefined
  const count = useMemo(() => {
    if (!userId || !enabled || viewingInbox) return 0
    if (cached) {
      return cached.userId === userId &&
        cached.seenAfter === seenAfter &&
        cached.timeZone === timeZone
        ? cached.count
        : 0
    }
    return countLegacyUnseenGroups(
      userId,
      seenAfter,
      timeZone,
      previousBadge,
      legacyBadge,
      legacyInbox
    )
  }, [
    cached,
    enabled,
    legacyBadge,
    legacyInbox,
    previousBadge,
    seenAfter,
    timeZone,
    userId,
    viewingInbox,
  ])

  const follow = !!userId && enabled && ready
  const active = follow && !viewingInbox
  const requestKey = JSON.stringify([userId, active, seenAfter, timeZone])
  const generation = useRequestGeneration(requestKey)
  const load = useEvent(fetchCount)
  const refresh = useRef<() => void>(undefined)
  useEffect(() => {
    if (!active || !userId) return
    const request = generation.current
    let inFlight: AbortController | undefined
    let delayed: ReturnType<typeof setTimeout> | undefined
    let nextStart = 0
    let queued = false

    const run = () => {
      if (request !== generation.current) return
      queued = true
      if (inFlight || delayed !== undefined) return
      const wait = nextStart - performance.now()
      if (wait > 0) {
        delayed = setTimeout(() => {
          delayed = undefined
          run()
        }, wait)
        return
      }

      queued = false
      nextStart = performance.now() + badgeRefreshIntervalMs
      const controller = new AbortController()
      const { signal } = controller
      inFlight = controller
      const deadline = setTimeout(() => controller.abort(), badgeDeadlineMs)
      // Sign-out can intentionally leave the API promise pending. The
      // cancellation also releases this queue independently of the transport.
      const cancelled = new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
      Promise.race([load({ seenAfter, timeZone }, signal), cancelled])
        .then((latest) => {
          if (request === generation.current && !signal.aborted)
            setCached((previous) =>
              previous?.userId === userId &&
              previous.seenAfter === seenAfter &&
              previous.timeZone === timeZone &&
              previous.count === latest
                ? previous
                : { userId, seenAfter, timeZone, count: latest }
            )
        })
        .catch((error: unknown) => {
          if (request !== generation.current || signal.aborted) return
          if (error instanceof APIError && error.code === 401) return
          console.error('Failed to load unseen notifications', error)
        })
        .finally(() => {
          clearTimeout(deadline)
          inFlight = undefined
          if (queued) run()
        })
    }

    refresh.current = run
    return () => {
      refresh.current = undefined
      clearTimeout(delayed)
      inFlight?.abort()
    }
  }, [active, generation, load, seenAfter, setCached, timeZone, userId])

  useEffect(() => {
    refresh.current?.()
  }, [requestKey, refreshKey])

  const notificationTopic = `user-notifications/${userId}`
  const statusTopic = `user-notification-status/${userId}`
  useApiSubscription({
    topics: [notificationTopic, statusTopic],
    enabled: follow,
    onBroadcast: ({ topic, data }) => {
      if (!follow) return
      if (topic === notificationTopic) {
        const notification = data.notification as Notification
        if (notification.userId !== userId || notification.isSeen) return
        onInboxActivity?.()
      } else if (topic !== statusTopic || data.type !== 'marked_as_seen') return
      refresh.current?.()
    },
  })
  return count
}

function countLegacyUnseenGroups(
  userId: string,
  seenAfter: number,
  timeZone: string,
  previousBadge: UnseenNotification[] | undefined,
  badge: Notification[] | undefined,
  inbox: Notification[] | undefined
) {
  let rows = previousBadge
  if (!rows) {
    const byId = new Map<string, Notification>()
    const seen = new Set<string>()
    for (const notification of [...(badge ?? []), ...(inbox ?? [])]) {
      if (notification.userId !== userId) continue
      if (notification.isSeen) {
        seen.add(notification.id)
        byId.delete(notification.id)
      } else if (!seen.has(notification.id)) {
        byId.set(notification.id, notification)
      }
    }
    rows = [...byId.values()]
  }

  const groups = new Set<string>()
  for (const row of rows) {
    if (row.userId !== userId || row.createdTime <= seenAfter) continue
    groups.add(unseenNotificationGroupKey(row, calendarDay(row.createdTime, timeZone)))
    if (groups.size > UNSEEN_NOTIFICATION_BADGE_LIMIT) break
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
  /** The Member's timezone: notices group by their calendar day there. */
  timeZone: string,
  selectTypes?: notification_source_types[],
  selectReasons?: NotificationReason[]
) {
  const { notifications, markAllAsSeen, markIdsAsSeen, loadFailed, retry } = useNotifications(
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
      timeZone
    )

    const groupedNewMarketNotifications = groupSpecificNotifications(
      regularNotifications,
      timeZone,
      (n) => n.reason === 'contract_from_followed_user',
      (n, day) => day + n.sourceUserUsername
    )
    const groupedMentionNotifications = groupSpecificNotifications(
      sortedNotifications,
      timeZone,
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
      markIdsAsSeen,
      loadFailed,
      retry,
    }
  }, [
    notifications,
    timeZone,
    typesKey,
    reasonsKey,
    username,
    markAllAsSeenEvent,
    markIdsAsSeen,
    loadFailed,
    retry,
  ])
}

const groupNotifications = (notifications: Dictionary<Notification[]>): NotificationGroup[] => {
  return Object.entries(notifications).map(([key, value]) => ({
    notifications: value,
    groupedById: key,
    isSeen: value.every((n) => n.isSeen),
    latestCreatedTime: Math.max(...value.map((n) => n.createdTime)),
  }))
}

function groupGeneralNotifications(
  sortedNotifications: Notification[] | undefined,
  timeZone: string
) {
  if (!sortedNotifications) return []

  const groupedNotificationsByDayAndContract = groupBy(
    sortedNotifications,
    (n) =>
      calendarDay(n.createdTime, timeZone) +
      // A day's mana bonuses, whatever they were for, are one line.
      (isManaBonus(n)
        ? 'mana-bonuses'
        : n.reason === 'market_movements'
          ? 'market_movements'
          : // A day's Transfers are one line, whatever title they were stored with.
            n.reason === 'mana_payment_received'
            ? 'transfers'
            : // New markets group by their creator, as on the Following tab, never
              // with other notices about the same market.
              n.reason === 'contract_from_followed_user'
              ? `new-markets${n.sourceUserUsername}`
              : `${n.sourceTitle}${n.sourceContractId}`)
  )
  const mostRecentNotification = first(sortedNotifications)
  const groupedNotifications = groupNotifications(groupedNotificationsByDayAndContract)

  return [groupedNotifications, mostRecentNotification] as const
}

function groupSpecificNotifications(
  sortedNotifications: Notification[] | undefined,
  timeZone: string,
  filter: (n: Notification) => boolean,
  groupByKey?: (n: Notification, day: string) => string
) {
  if (!sortedNotifications) return undefined
  const filteredNotifications = sortedNotifications.filter(filter)
  const notificationGroupsByDayAndContract = groupBy(filteredNotifications, (n) => {
    const day = calendarDay(n.createdTime, timeZone)
    return groupByKey ? groupByKey(n, day) : day + n.sourceContractId + n.sourceTitle
  })

  return groupNotifications(notificationGroupsByDayAndContract)
}
