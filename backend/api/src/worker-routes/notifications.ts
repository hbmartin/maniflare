import { dismissmodalert } from '../dismiss-mod-alert'
import { getNotifications, getUnseenNotifications } from '../get-notifications'
import {
  markallnotifications,
  markNotificationRead,
  markNotificationsRead,
  markNotificationsSeen,
} from '../mark-all-notifications'
import { markallnotificationsnew } from '../mark-all-notifications-new'
import { updateNotifSettings } from '../update-notif-settings'
import type { Handlers } from './types'

// A User's notifications, marking them seen or read, their notification
// settings, and dismissing a Mod's alert.
export const notificationsHandlers: Handlers = {
  'get-notifications': getNotifications,
  'get-unseen-notifications': getUnseenNotifications,
  markallnotifications,
  'mark-all-notifications-new': markallnotificationsnew,
  'mark-notification-read': markNotificationRead,
  'mark-notifications-read': markNotificationsRead,
  'mark-notifications-seen': markNotificationsSeen,
  'update-notif-settings': updateNotifSettings,
  'dismiss-mod-alert': dismissmodalert,
}
