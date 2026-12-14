import { chunk } from 'lodash'
import { createContext, useRef } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import type { Notification } from 'common/notification'
import { api } from 'web/lib/api/api'

export const MarkNotificationSeenContext = createContext<
  ((notification: Notification) => void) | null
>(null)

export function unseenNotificationIds(notification: Notification) {
  const related = (notification.data as { relatedNotifications?: Notification[] } | undefined)
    ?.relatedNotifications
  return (related ?? [notification]).filter((item) => !item.isSeen).map((item) => item.id)
}

export function useMarkNotificationSeen(
  enabled: boolean,
  applySeen: (ids: string[]) => void,
  onFailure: () => void
) {
  const inFlight = useRef(new Set<string>())
  return useEvent((notification: Notification) => {
    if (!enabled) return
    const pending = inFlight.current
    const ids = [...new Set(unseenNotificationIds(notification))].filter((id) => !pending.has(id))
    if (!ids.length) return
    for (const id of ids) pending.add(id)
    void Promise.allSettled(
      chunk(ids, 100).map(async (notificationIds) => {
        try {
          await api('mark-notifications-seen', { notificationIds })
          applySeen(notificationIds)
        } finally {
          for (const id of notificationIds) pending.delete(id)
        }
      })
    ).then((results) => {
      if (results.some((batch) => batch.status === 'rejected')) onFailure()
    })
  })
}
