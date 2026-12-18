import type { JobName } from 'shared/jobs/catalog'
import { runBalanceHistoryBackfill } from 'shared/balance-history'
import type { JobFn } from 'shared/jobs/run-job'
import { downsamplePortfolioHistory } from 'shared/downsample-portfolio-history'
import { recoverPendingMovementDigests } from 'shared/email/movement-digests'
import { expireLimitOrders } from 'shared/expire-limit-orders'
import { calculateGroupImportanceScore } from 'shared/group-importance-score'
import { sendMarketMovementNotifications } from 'shared/send-market-movement-notifications'
import { sendUnseenMarketMovementNotifications } from 'shared/send-unseen-notifications'
import { updateContractMetricsCore } from 'shared/update-contract-metrics-core'
import { updateCreatorMetricsCore } from 'shared/update-creator-metrics-core'
import { updateUserMetricPeriods } from 'shared/update-user-metric-periods'
import { updateUserPortfolioHistoriesCore } from 'shared/update-user-portfolio-histories-core'
import { autoAwardBounty } from './jobs/auto-award-bounty'
import { autoLeaguesCycle } from './jobs/auto-leagues-cycle'
import { cleanOldNotifications } from './jobs/clean-old-notifications'
import { denormalizeAnswers } from './jobs/denormalize-answers'
import { drizzleLiquidity } from './jobs/drizzle-liquidity'
import { finishDeactivations } from './jobs/finish-deactivations'
import { pollPollResolutions } from './jobs/poll-poll-resolutions'
import { refreshAchievements } from './jobs/refresh-achievement-mvs'
import { resetBettingStreaksInternal } from './jobs/reset-betting-streaks'
import {
  resetDailyQuestStatsInternal,
  resetWeeklyQuestStatsInternal,
} from './jobs/reset-quests-stats'
import { scoreContracts } from './jobs/score-contracts'
import { sendMarketCloseEmails } from './jobs/send-market-close-emails'
import { unbanUsers } from './jobs/unban-users'
import { updateLeague } from './jobs/update-league'

// What each job in shared/jobs/catalog.ts runs. The catalog says when.
export const JOB_FUNCTIONS: Record<JobName, JobFn> = {
  'expire-limit-orders': expireLimitOrders,
  'poll-poll-resolutions': pollPollResolutions,
  'denormalize-answers': denormalizeAnswers,
  'finish-deactivations': finishDeactivations,
  'backfill-balance-history': runBalanceHistoryBackfill,
  'update-user-portfolio-histories': () => updateUserPortfolioHistoriesCore(),
  'score-contracts': scoreContracts,
  'drizzle-liquidity': drizzleLiquidity,
  'auto-leagues-cycle': autoLeaguesCycle,
  'update-league': () => updateLeague(),
  'update-contract-metrics': () => updateContractMetricsCore(false),
  'group-importance-score': () => calculateGroupImportanceScore(),
  'send-contract-movement-notifications': () => sendMarketMovementNotifications(false),
  'auto-award-bounty': autoAwardBounty,
  'update-creator-metrics': updateCreatorMetricsCore,
  'send-market-close-emails': sendMarketCloseEmails,
  'unban-users': unbanUsers,
  'reset-betting-streaks': resetBettingStreaksInternal,
  'reset-quests-stats': resetDailyQuestStatsInternal,
  'reset-weekly-quests-stats': resetWeeklyQuestStatsInternal,
  'clean-old-notifications': cleanOldNotifications,
  'update-user-metric-periods': () => updateUserMetricPeriods(),
  'refresh-achievements': refreshAchievements,
  'downsample-portfolio-history': downsamplePortfolioHistory,
  'update-contract-metrics-full': () => updateContractMetricsCore(true),
  'send-unseen-notifications': sendUnseenMarketMovementNotifications,
  'recover-movement-digests': recoverPendingMovementDigests,
}
