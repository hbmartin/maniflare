import { adminAnalytics } from '../admin-analytics'
import { adminGetUserInfo } from '../admin-get-user-info'
import { adminJobs, adminRunJob, adminStats } from '../admin-jobs'
import { adminSearchUsersByEmail } from '../admin-search-users-by-email'
import {
  deactivateUserByAdmin,
  grantMana,
  reactivateUserByAdmin,
  setUserRole,
} from '../admin-users'
import { banuser } from '../ban-user'
import { getUserBans } from '../get-user-bans'
import { refreshAllClients } from '../refresh-all-clients'
import { superBanUser } from '../super-ban-user'
import { getSystemTradingStatus, toggleSystemTradingStatus } from '../toggle-system-status'
import type { Handlers } from './types'

// What Admins and Mods do to other Users: roles, Deactivation, mana grants,
// bans and Mod alerts, the instance-wide trading switches, and the
// scheduled jobs, activity stats and analytics.
export const adminHandlers: Handlers = {
  'get-user-info': adminGetUserInfo,
  'admin-search-users-by-email': adminSearchUsersByEmail,
  'admin-set-user-role': setUserRole,
  'admin-deactivate-user': deactivateUserByAdmin,
  'admin-reactivate-user': reactivateUserByAdmin,
  'admin-grant-mana': grantMana,
  'ban-user': banuser,
  'super-ban-user': superBanUser,
  'get-user-bans': getUserBans,
  'toggle-system-trading-status': toggleSystemTradingStatus,
  'get-system-trading-status': getSystemTradingStatus,
  'refresh-all-clients': refreshAllClients,
  'admin-jobs': adminJobs,
  'admin-run-job': adminRunJob,
  'admin-stats': adminStats,
  'admin-analytics': adminAnalytics,
}
