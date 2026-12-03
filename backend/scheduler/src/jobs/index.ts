import { downsamplePortfolioHistory } from 'shared/downsample-portfolio-history'
import { expireLimitOrders } from 'shared/expire-limit-orders'
import { calculateGroupImportanceScore } from 'shared/group-importance-score'
import { IMPORTANCE_MINUTE_INTERVAL } from 'shared/importance-score'
import { sendMarketMovementNotifications } from 'shared/send-market-movement-notifications'
import { sendUnseenMarketMovementNotifications } from 'shared/send-unseen-notifications'
import { updateContractMetricsCore } from 'shared/update-contract-metrics-core'
import {
  CREATOR_UPDATE_FREQUENCY,
  updateCreatorMetricsCore,
} from 'shared/update-creator-metrics-core'
import { updateUserMetricPeriods } from 'shared/update-user-metric-periods'
import { updateUserPortfolioHistoriesCore } from 'shared/update-user-portfolio-histories-core'
import { isProd } from 'shared/utils'
import { autoAwardBounty } from './auto-award-bounty'
import { autoLeaguesCycle } from './auto-leagues-cycle'
import { cleanOldNotifications } from './clean-old-notifications'
import { denormalizeAnswers } from './denormalize-answers'
import { drizzleLiquidity } from './drizzle-liquidity'
import { createJob } from './helpers'
import { pollPollResolutions } from './poll-poll-resolutions'
import {
  refreshAchAccountAge,
  refreshAchComments,
  refreshAchCreatorContracts,
  refreshAchCreatorTraders,
  refreshAchLeagues,
  refreshAchPnl,
  refreshAchTxns,
  refreshAchVolume,
} from './refresh-achievement-mvs'
import { resetBettingStreaksInternal } from './reset-betting-streaks'
import {
  resetDailyQuestStatsInternal,
  resetWeeklyQuestStatsInternal,
} from './reset-quests-stats'
import { scoreContracts } from './score-contracts'
import { sendMarketCloseEmails } from './send-market-close-emails'
import { unbanUsers } from './unban-users'
import { updateLeague } from './update-league'
import { updateLeagueRanks } from './update-league-ranks'

// Schedules are 6-field croner expressions (seconds first) evaluated in
// America/Los_Angeles (DEFAULT_OPTS in ./helpers.ts) — NOT UTC. A run that is
// still going when its next firing comes due is skipped ("protect").
// Phase 6 of the Cloudflare port moves these onto Cron Triggers, Workflows and
// Queues, evaluated in the configurable instance timezone.
export function createJobs() {
  return [
    createJob('auto-leagues-cycle', '0 */10 * * * *', autoLeaguesCycle),
    createJob('send-market-close-emails', '0 0 * * * *', sendMarketCloseEmails),
    createJob(
      'update-contract-metrics',
      '0 */21 * * * *', // at :00, :21, and :42 of every hour
      () => updateContractMetricsCore(false)
    ),
    createJob(
      'update-contract-metrics-full',
      '0 30 5 * * *', // daily at 5:30 AM
      () => updateContractMetricsCore(true)
    ),
    createJob(
      'update-creator-metrics',
      `0 ${CREATOR_UPDATE_FREQUENCY} * * * *`,
      updateCreatorMetricsCore
    ),
    createJob('group-importance-score', '0 6 * * * *', () =>
      calculateGroupImportanceScore()
    ),
    createJob('update-league', '0 */15 * * * *', () => updateLeague()),
    createJob('send-contract-movement-notifications', '0 12 * * * *', () =>
      sendMarketMovementNotifications(false)
    ),
    createJob('auto-award-bounty', '0 55 * * * *', autoAwardBounty),
    createJob('update-user-portfolio-histories', '30 * * * * *', () =>
      updateUserPortfolioHistoriesCore()
    ),
    createJob('drizzle-liquidity', '0 */7 * * * *', drizzleLiquidity),
    createJob('expire-limit-orders', '0 */1 * * * *', expireLimitOrders),
    createJob('unban-users', '0 0 * * * *', unbanUsers),
    createJob(
      'score-contracts',
      `0 */${isProd() ? IMPORTANCE_MINUTE_INTERVAL : 60} * * * *`,
      scoreContracts
    ),
    createJob('denormalize-answers', '0 * * * * *', denormalizeAnswers),
    createJob('poll-poll-resolutions', '0 */1 * * * *', pollPollResolutions),
    createJob(
      'send-unseen-notifications',
      '0 0 13 * * *',
      sendUnseenMarketMovementNotifications
    ),
    createJob('clean-old-notifications', '0 30 1 * * *', cleanOldNotifications),
    // Achievement refreshes (nightly, staggered ~10 mins apart)
    createJob('refresh-ach-volume', '0 30 2 * * *', refreshAchVolume),
    createJob('refresh-ach-comments', '0 40 2 * * *', refreshAchComments),
    createJob(
      'refresh-ach-creator-contracts',
      '0 50 2 * * *',
      refreshAchCreatorContracts
    ),
    createJob(
      'refresh-ach-creator-traders',
      '0 10 3 * * *',
      refreshAchCreatorTraders
    ),
    createJob('refresh-ach-leagues', '0 20 3 * * *', refreshAchLeagues),
    createJob('refresh-ach-pnl', '0 30 3 * * *', refreshAchPnl),
    createJob('refresh-ach-txns', '0 40 3 * * *', refreshAchTxns),
    createJob('refresh-ach-account-age', '0 50 3 * * *', refreshAchAccountAge),
    createJob('update-user-metric-periods', '0 0 2 * * *', async () => {
      await updateUserMetricPeriods()
    }),
    createJob('update-league-ranks', '0 0 0 * * *', () => updateLeagueRanks()),
    createJob(
      'reset-betting-streaks',
      '0 0 0 * * *',
      resetBettingStreaksInternal
    ),
    createJob(
      'reset-quests-stats',
      '0 0 0 * * *',
      resetDailyQuestStatsInternal
    ),
    createJob(
      'reset-weekly-quests-stats',
      '0 0 0 * * 1',
      resetWeeklyQuestStatsInternal
    ),
    createJob(
      'downsample-portfolio-history',
      '0 50 4 * * *',
      downsamplePortfolioHistory
    ),
  ]
}
