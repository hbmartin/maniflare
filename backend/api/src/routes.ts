import { createuser } from 'api/create-user'
import {
  createInvitationHandler,
  getInvitations,
  revokeInvitationHandler,
  sendInvitationHandler,
} from 'api/admin-invitations'
import { getBalanceChanges } from 'api/get-balance-changes'
import { getFeed } from 'api/get-feed'
import { getNotifications } from 'api/get-notifications'
import { getSeenMarketIds } from 'api/get-seen-market-ids'
import { getTopMarketsYesterday } from 'api/get-top-markets-yesterday'
import { getGroupsWithTopContracts } from 'api/get-topics-with-markets'
import { getTotalLoanAmount } from 'api/get-total-loan-amount'
import { getUnifiedFeed } from 'api/get-unified-feed'
import { getUniqueBetGroupCount } from 'api/get-unique-bet-groups'
import { getUserLimitOrdersWithContracts } from 'api/get-user-limit-orders-with-contracts'
import { getMarkets } from 'api/markets'
import { multiSell } from 'api/multi-sell'
import { placeMultiBet } from 'api/place-multi-bet'
import { recordCommentView } from 'api/record-comment-view'
import { recordContractInteraction } from 'api/record-contract-interaction'
import { recordContractView } from 'api/record-contract-view'
import { repayLoan } from 'api/repay-loan'
import { searchContractPositions } from 'api/search-contract-positions'
import { updateMarket } from 'api/update-market'
import { type APIPath } from 'common/api/schema'
import { addBounty } from './add-bounty'
import { addLiquidity } from './add-liquidity'
import { addOrRemoveTopicFromContract } from './add-topic-to-market'
import { addOrRemoveTopicFromTopic } from './add-topic-to-topic'
import { awardBounty } from './award-bounty'
import { banuser } from './ban-user'
import { setbotstatus } from './set-bot-status'
import { blockGroup, unblockGroup } from './block-group'
import { blockMarket, unblockMarket } from './block-market'
import { blockUser, unblockUser } from './block-user'
import { cancelBet } from './cancel-bet'
import { castpollvote } from './cast-poll-vote'
import { claimFreeLoan } from './claim-free-loan'
import { closeMarket } from './close-market'
import { createAnswerCPMM } from './create-answer-cpmm'
import { createComment } from './create-comment'
import { createManalink } from './create-manalink'
import { createMarket } from './create-market'
import { deleteGroup } from './delete-group'
import { deleteMe } from './delete-me'
import { dismissmodalert } from './dismiss-mod-alert'
import { editComment } from './edit-comment'
import { fetchLinkPreview } from './fetch-link-preview'
import { followContract } from './follow-contract'
import { getSingleAnswer } from './get-answer'
import { getBetPointsBetween, getBets } from './get-bets'
import { getBettorsFromBetIds } from './get-bettors-from-bet-ids'
import {
  getCommentThread,
  getContractCommentThreads,
} from './get-comment-threads'
import { getComments, getUserComments } from './get-comments'
import { getContract } from './get-contract'
import { getContractAnswers } from './get-contract-answers'
import { getContractTopics } from './get-contract-topics'
import { getCurrentPrivateUser } from './get-current-private-user'
import { getDailyChangedMetricsAndContracts } from './get-daily-changed-metrics-and-contracts'
import { getFollowedGroups } from './get-followed-groups'
import { getFreeLoanAvailable } from './get-free-loan-available'
import { getGroup } from './get-group'
import { getGroups } from './get-groups'
import { getLeaderboard } from './get-leaderboard'
import { getLeagueStandings, getLeagues } from './get-leagues'
import { getManagrams } from './get-managrams'
import { getMarket } from './get-market'
import { getMarketLoanMax } from './get-market-loan-max'
import { getMarketProb } from './get-market-prob'
import { getMarketProbs } from './get-market-probs'
import { getMarketProbsHistory } from './get-market-probs-history'
import { getMarketsByIds } from './get-markets'
import { getMe } from './get-me'
import { getNextLoanAmount } from './get-next-loan-amount'
import { getPositions } from './get-positions'
import { getPredictle } from './get-predictle-markets'
import { getPredictlePercentile } from './get-predictle-percentile'
import { getPredictleResult } from './get-predictle-result'
import { getRelatedMarketsByGroup } from './get-related-markets-by-group'
import { getTopicTopics } from './get-topic-topics'
import { getTxns } from './get-txns'
import { getLiteUser, getUserById, getUserByUsername } from './get-user'
import { getUserBans } from './get-user-bans'
import { getUserPortfolio } from './get-user-portfolio'
import { getUserPortfolioHistory } from './get-user-portfolio-history'
import { getUserPrivateData } from './get-user-private-data'
import { getUsers } from './get-users'
import { getUserBalancesByIds, getUsersByIds } from './get-users-by-ids'
import { getWatchedMarkets } from './get-watched-markets'
import { type APIHandler } from './helpers/endpoint'
import { hideComment } from './hide-comment'
import { leaveReview } from './leave-review'
import { managram } from './managram'
import { pinComment } from './pin-comment'
import { placeBet } from './place-bet'
import { addOrRemoveReaction } from './reaction'
import { refreshAllClients } from './refresh-all-clients'
import { removeLiquidity } from './remove-liquidity'
import { getLiquidityWithdrawalPreview } from './get-liquidity-withdrawal-preview'
import { resolveMarket } from './resolve-market'
import { savePredicleResult } from './save-predictle-result'
import {
  getRecentMarkets,
  searchMarketsFull,
  searchMarketsLite,
} from './search-contracts'
import { searchGroups, searchMyGroups } from './search-groups'
import { searchUsers } from './search-users'
import { rebalancePosition } from './rebalance-position'
import { sellShares } from './sell-shares'
import { superBanUser } from './super-ban-user'
import {
  getSystemTradingStatus,
  toggleSystemTradingStatus,
} from './toggle-system-status'
import {
  deactivateUserByAdmin,
  grantMana,
  reactivateUserByAdmin,
  setUserRole,
} from './admin-users'
import { unresolve } from './unresolve'
import { updateMe } from './update-me'
import { updateNotifSettings } from './update-notif-settings'
import { updatePrivateUser } from './update-private-user'

import { adminGetUserInfo } from './admin-get-user-info'
import { adminSearchUsersByEmail } from './admin-search-users-by-email'
import { linkMarket, unlinkMarket } from './link-market'
import { getMarketLinksHandler } from './get-market-links'
import {
  getContractOptionVoters,
  getContractVoters,
} from './get-contract-voters'
import { getReactions } from './get-reactions'
import { getSeasonInfo } from './get-season-info'
import { getSiteActivity } from './get-site-activity'
import { getUserAchievements } from './get-user-achievements'
import { getUserCalibration } from './get-user-calibration'
import { getUserContractMetricsWithContracts } from './get-user-contract-metrics-with-contracts'
import { getUserLastActiveTime } from './get-user-last-active-time'
import {
  markNotificationRead,
  markNotificationsRead,
} from './mark-all-notifications'
import { markallnotificationsnew } from './mark-all-notifications-new'
import {
  deleteMarketDraft,
  getMarketDrafts,
  saveMarketDraft,
} from './market-drafts'

import { completequest } from './complete-quest'
import { createchartannotation } from './create-chart-annotation'
import { creategroup } from './create-group'
import { deletechartannotation } from './delete-chart-annotation'
import { deleteMarket } from './delete-market'
import { editanswercpmm } from './edit-answer'
import { followtopic } from './follow-topic'
import { getuserisgroupmember } from './get-user-is-group-member'
import { leagueActivity } from './league-activity'
import { updategroup } from './update-group'
import { updategroupprivacy } from './update-group-privacy'
import { updatememberrole } from './update-group-member-role'
import { cancelbounty } from './cancel-bounty'
import { claimmanalink } from './claim-manalink'
import { searchgiphy } from './search-giphy'
import { followUser } from './follow-user'
import { markallnotifications } from './mark-all-notifications'
import {
  getHeldMarketIds,
  getPositionCounts,
  getProfitRank,
  getVersusPositions,
} from './position-stats'
import {
  getChartAnnotations,
  getIsFollowingMarket,
  getMarketEdits,
  getMarketLiquidity,
  getMarketsInTopics,
  getMyPollVote,
  getPlatformCalibration,
} from './market-details'
import {
  getCommentById,
  getCommentCount,
  getCommentEdits,
  getPinnedComments,
} from './comment-details'
import { getMyReview, getUserRating, getUserReviews } from './reviews'
import {
  getGroupsBySlugs,
  getMyGroupRoles,
  getTrendingTopics,
} from './topic-details'
import {
  getIsFollowing,
  getLikedMarkets,
  getUnresolvedMarketsCount,
  getUserCount,
  getUserFollows,
  getUserRanks,
} from './user-details'
import { getQuestScores } from './quest-scores'
import { getManalink, getMyManalinks } from './manalink-details'
import { adminJobs, adminRunJob, adminStats } from './admin-jobs'
import { trackEvents } from './track-events'

export const handlers: { [k in APIPath]: APIHandler<k> } = {
  'refresh-all-clients': refreshAllClients,
  'get-user-info': adminGetUserInfo,
  'admin-search-users-by-email': adminSearchUsersByEmail,
  bet: placeBet,
  'multi-bet': placeMultiBet,
  'follow-contract': followContract,
  'bet/cancel/:betId': cancelBet,
  'market/:contractId/sell': sellShares,
  'market/:contractId/rebalance': rebalancePosition,
  bets: getBets,
  'bet-points': getBetPointsBetween,
  'get-bettors-from-bet-ids': getBettorsFromBetIds,
  'get-notifications': getNotifications,
  'get-contract': getContract,
  comment: createComment,
  'comment-threads': getContractCommentThreads,
  'comment-thread': getCommentThread,
  'hide-comment': hideComment,
  'edit-comment': editComment,
  'leave-review': leaveReview,
  'pin-comment': pinComment,
  comments: getComments,
  market: createMarket,
  'market/:contractId/group': addOrRemoveTopicFromContract,
  'market/:contractId/groups': getContractTopics,
  'group/:slug': getGroup,
  'group/by-id/:id': getGroup,
  'group/by-id/:id/markets': ({ id, limit }, ...rest) =>
    getMarkets({ groupId: id, limit }, ...rest),
  'group/:slug/delete': deleteGroup,
  'group/by-id/:id/delete': deleteGroup,
  'group/:slug/block': blockGroup,
  'group/:slug/unblock': unblockGroup,
  'group/by-id/:topId/group/:bottomId': addOrRemoveTopicFromTopic,
  'group/:slug/groups': getTopicTopics,
  'group/by-id/:id/groups': getTopicTopics,
  groups: getGroups,
  'market/:id': getMarket,
  'market/:id/lite': ({ id }) => getMarket({ id, lite: true }),
  'market/:id/prob': getMarketProb,
  'market-probs': getMarketProbs,
  'market-probs-history': getMarketProbsHistory,
  'answer/:answerId': getSingleAnswer,
  'market/:contractId/answers': getContractAnswers,
  'markets-by-ids': getMarketsByIds,
  'slug/:slug': getMarket,
  'market/:contractId/update': updateMarket,
  'market/:contractId/close': closeMarket,
  'market/:contractId/resolve': resolveMarket,
  'market/:contractId/add-liquidity': addLiquidity,
  'market/:contractId/remove-liquidity': removeLiquidity,
  'market/:contractId/liquidity-withdrawal-preview':
    getLiquidityWithdrawalPreview,
  'market/:contractId/add-bounty': addBounty,
  'market/:contractId/award-bounty': awardBounty,
  'market/:contractId/answer': createAnswerCPMM,
  'market/:contractId/block': blockMarket,
  'market/:contractId/unblock': unblockMarket,
  'get-user-limit-orders-with-contracts': getUserLimitOrdersWithContracts,
  leagues: getLeagues,
  'league-standings': getLeagueStandings,
  markets: getMarkets,
  'search-markets': searchMarketsLite,
  'search-markets-full': searchMarketsFull,
  'recent-markets': getRecentMarkets,
  managram: managram,
  managrams: getManagrams,
  manalink: createManalink,
  'market/:id/positions': getPositions,
  me: getMe,
  'me/update': updateMe,
  'me/delete': deleteMe,
  'me/private': getCurrentPrivateUser,
  'me/private/update': updatePrivateUser,
  'get-user-private-data': getUserPrivateData,
  'user/by-id/:id': getUserById,
  'user/by-id/:id/lite': getLiteUser,
  'user/:username': getUserByUsername,
  'user/:username/lite': getLiteUser,
  'user/:username/bets': (...props) => getBets(...props),
  'user/by-id/:id/block': blockUser,
  'user/by-id/:id/unblock': unblockUser,
  users: getUsers,
  'users/by-id': getUsersByIds,
  'users/by-id/balance': getUserBalancesByIds,
  'search-users': searchUsers,
  react: addOrRemoveReaction,
  'update-notif-settings': updateNotifSettings,
  'fetch-link-preview': fetchLinkPreview,
  'track-events': trackEvents,
  'repay-loan': repayLoan,
  'get-total-loan-amount': getTotalLoanAmount,
  'get-related-markets-by-group': getRelatedMarketsByGroup,
  'set-bot-status': setbotstatus,
  'ban-user': banuser,
  'dismiss-mod-alert': dismissmodalert,
  'super-ban-user': superBanUser,
  'get-user-bans': getUserBans,
  'search-groups': searchGroups,
  'search-my-groups': searchMyGroups,
  'get-groups-with-top-contracts': getGroupsWithTopContracts,
  'get-balance-changes': getBalanceChanges,
  'get-seen-market-ids': getSeenMarketIds,
  'record-contract-interaction': recordContractInteraction,
  'record-contract-view': recordContractView,
  unresolve: unresolve,
  'get-followed-groups': getFollowedGroups,
  'get-watched-markets': getWatchedMarkets,
  'unique-bet-group-count': getUniqueBetGroupCount,
  'get-user-portfolio': getUserPortfolio,
  'get-user-portfolio-history': getUserPortfolioHistory,
  createuser: createuser,
  'admin-invitations': getInvitations,
  'admin-create-invitation': createInvitationHandler,
  'admin-revoke-invitation': revokeInvitationHandler,
  'admin-send-invitation': sendInvitationHandler,
  'multi-sell': multiSell,
  'get-feed': getFeed,
  'get-unified-feed': getUnifiedFeed,
  'search-contract-positions': searchContractPositions,
  'get-top-markets-yesterday': getTopMarketsYesterday,
  'record-comment-view': recordCommentView,
  txns: getTxns,
  'toggle-system-trading-status': toggleSystemTradingStatus,
  'get-system-trading-status': getSystemTradingStatus,
  'admin-set-user-role': setUserRole,
  'admin-deactivate-user': deactivateUserByAdmin,
  'admin-reactivate-user': reactivateUserByAdmin,
  'admin-grant-mana': grantMana,
  'admin-jobs': adminJobs,
  'admin-run-job': adminRunJob,
  'admin-stats': adminStats,
  leaderboard: getLeaderboard,
  'get-daily-changed-metrics-and-contracts': getDailyChangedMetricsAndContracts,
  'cast-poll-vote': castpollvote,
  'get-next-loan-amount': getNextLoanAmount,
  'get-free-loan-available': getFreeLoanAvailable,
  'claim-free-loan': claimFreeLoan,
  'get-market-loan-max': getMarketLoanMax,
  'get-site-activity': getSiteActivity,
  'get-user-contract-metrics-with-contracts':
    getUserContractMetricsWithContracts,
  'comment-reactions': getReactions,
  'mark-all-notifications-new': markallnotificationsnew,
  'get-contract-voters': getContractVoters,
  'get-contract-option-voters': getContractOptionVoters,
  'save-market-draft': saveMarketDraft,
  'get-market-drafts': getMarketDrafts,
  'delete-market-draft': deleteMarketDraft,
  'get-season-info': getSeasonInfo,
  'mark-notification-read': markNotificationRead,
  'mark-notifications-read': markNotificationsRead,
  'user-comments': getUserComments,
  'get-user-last-active-time': getUserLastActiveTime,
  'get-user-achievements': getUserAchievements,
  'get-user-calibration': getUserCalibration,
  'get-predictle-markets': getPredictle,
  'save-predictle-result': savePredicleResult,
  'get-predictle-result': getPredictleResult,
  'link-market': linkMarket,
  'unlink-market': unlinkMarket,
  'get-market-links': getMarketLinksHandler,
  'get-predictle-percentile': getPredictlePercentile,
  // Formerly Express routes
  completequest: completequest,
  'create-chart-annotation': createchartannotation,
  creategroup: creategroup,
  'delete-chart-annotation': deletechartannotation,
  'delete-market': deleteMarket,
  'edit-answer-cpmm': editanswercpmm,
  'follow-topic': followtopic,
  getuserisgroupmember: getuserisgroupmember,
  'league-activity': leagueActivity,
  updategroup: updategroup,
  updategroupprivacy: updategroupprivacy,
  updatememberrole: updatememberrole,
  'cancel-bounty': cancelbounty,
  claimmanalink: claimmanalink,
  searchgiphy: searchgiphy,
  'follow-user': followUser,
  markallnotifications: markallnotifications,
  'market/:id/position-counts': getPositionCounts,
  'market/:id/profit-rank': getProfitRank,
  'market/:id/versus-positions': getVersusPositions,
  'get-held-market-ids': getHeldMarketIds,
  'market/:id/liquidity': getMarketLiquidity,
  'market/:id/chart-annotations': getChartAnnotations,
  'market/:id/edits': getMarketEdits,
  'get-my-poll-vote': getMyPollVote,
  'get-is-following-market': getIsFollowingMarket,
  'get-platform-calibration': getPlatformCalibration,
  'markets-in-topics': getMarketsInTopics,
  'get-comment': getCommentById,
  'pinned-comments': getPinnedComments,
  'comment-count': getCommentCount,
  'comment-edits': getCommentEdits,
  'get-user-rating': getUserRating,
  'get-user-reviews': getUserReviews,
  'get-my-review': getMyReview,
  'get-my-group-roles': getMyGroupRoles,
  'groups-by-slugs': getGroupsBySlugs,
  'trending-topics': getTrendingTopics,
  'get-user-count': getUserCount,
  'get-user-ranks': getUserRanks,
  'get-unresolved-markets-count': getUnresolvedMarketsCount,
  'get-liked-markets': getLikedMarkets,
  'get-user-follows': getUserFollows,
  'get-is-following': getIsFollowing,
  'get-quest-scores': getQuestScores,
  'get-manalink': getManalink,
  'get-my-manalinks': getMyManalinks,
} as const
