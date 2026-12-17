import { getBalanceChanges } from '../get-balance-changes'
import { blockUser, unblockUser } from '../block-user'
import { deleteMe } from '../delete-me'
import { followUser } from '../follow-user'
import { getClubLeaderboard } from '../get-club-leaderboard'
import { getCurrentPrivateUser } from '../get-current-private-user'
import { getLeaderboard } from '../get-leaderboard'
import { getManagrams } from '../get-managrams'
import { getTxns } from '../get-txns'
import { getLiteUser, getUserById, getUserByUsername } from '../get-user'
import { getUserCalibration } from '../get-user-calibration'
import { getUserLastActiveTime } from '../get-user-last-active-time'
import { getUserPortfolio } from '../get-user-portfolio'
import { getUserPortfolioHistory } from '../get-user-portfolio-history'
import { getUserPrivateData } from '../get-user-private-data'
import { getUsers } from '../get-users'
import { getUserBalancesByIds, getUsersByIds } from '../get-users-by-ids'
import { setbotstatus } from '../set-bot-status'
import { updateMe } from '../update-me'
import { updatePrivateUserEndpoint } from '../update-private-user'
import {
  getIsFollowing,
  getLikedMarkets,
  getProfileStats,
  getUnresolvedMarketsCount,
  getUserCount,
  getUserFollows,
  getUserRanks,
} from '../user-details'
import type { Handlers } from './types'

// Users and their profiles, settings, follows, blocks, portfolios and txns.
export const usersHandlers: Handlers = {
  'me/update': updateMe,
  'me/delete': deleteMe,
  'me/private': getCurrentPrivateUser,
  'me/private/update': updatePrivateUserEndpoint,
  'get-user-private-data': getUserPrivateData,
  'user/by-id/:id': getUserById,
  'user/by-id/:id/lite': getLiteUser,
  'user/:username': getUserByUsername,
  'user/:username/lite': getLiteUser,
  'user/by-id/:id/block': blockUser,
  'user/by-id/:id/unblock': unblockUser,
  users: getUsers,
  'users/by-id': getUsersByIds,
  'users/by-id/balance': getUserBalancesByIds,
  'set-bot-status': setbotstatus,
  'get-user-portfolio': getUserPortfolio,
  'get-user-portfolio-history': getUserPortfolioHistory,
  'get-balance-changes': getBalanceChanges,
  txns: getTxns,
  managrams: getManagrams,
  leaderboard: getLeaderboard,
  'club-leaderboard': getClubLeaderboard,
  'get-user-last-active-time': getUserLastActiveTime,
  'get-user-calibration': getUserCalibration,
  'follow-user': followUser,
  'get-user-count': getUserCount,
  'get-user-ranks': getUserRanks,
  'get-profile-stats': getProfileStats,
  'get-unresolved-markets-count': getUnresolvedMarketsCount,
  'get-liked-markets': getLikedMarkets,
  'get-user-follows': getUserFollows,
  'get-is-following': getIsFollowing,
}
