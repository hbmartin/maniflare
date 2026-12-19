import { blockMarket, unblockMarket } from '../block-market'
import { castpollvote } from '../cast-poll-vote'
import { closeMarket } from '../close-market'
import { createchartannotation } from '../create-chart-annotation'
import { deletechartannotation } from '../delete-chart-annotation'
import { deleteMarket } from '../delete-market'
import { editanswercpmm } from '../edit-answer'
import { followContract } from '../follow-contract'
import { getSingleAnswer } from '../get-answer'
import { getBetPointsBetween, getBets } from '../get-bets'
import { getBettorsFromBetIds } from '../get-bettors-from-bet-ids'
import { getContract } from '../get-contract'
import { getContractAnswers } from '../get-contract-answers'
import { getContractOptionVoters, getContractVoters } from '../get-contract-voters'
import { getDailyChangedMetricsAndContracts } from '../get-daily-changed-metrics-and-contracts'
import { getFeed } from '../get-feed'
import { getLiquidityWithdrawalPreview } from '../get-liquidity-withdrawal-preview'
import { getMarket } from '../get-market'
import { getMarketLinksHandler } from '../get-market-links'
import { getMarketPageDetails } from '../get-market-page-details'
import { getMarketProb } from '../get-market-prob'
import { getMarketProbs } from '../get-market-probs'
import { getMarketProbsHistory } from '../get-market-probs-history'
import { getMarketCards } from '../market-cards'
import { getMarketRowSnapshots, getMarketsByIds } from '../get-markets'
import { getPositions } from '../get-positions'
import { getRelatedMarketsByGroup } from '../get-related-markets-by-group'
import { getSeenMarketIds } from '../get-seen-market-ids'
import { getSiteActivity } from '../get-site-activity'
import { getTopMarketsYesterday } from '../get-top-markets-yesterday'
import { getUniqueBetGroupCount } from '../get-unique-bet-groups'
import { getUserContractMetricsWithContracts } from '../get-user-contract-metrics-with-contracts'
import { getUserLimitOrdersWithContracts } from '../get-user-limit-orders-with-contracts'
import { getWatchedMarkets } from '../get-watched-markets'
import { linkMarket, unlinkMarket } from '../link-market'
import { deleteMarketDraft, getMarketDrafts, saveMarketDraft } from '../market-drafts'
import { getMarkets } from '../markets'
import { recordContractInteraction } from '../record-contract-interaction'
import { recordContractView } from '../record-contract-view'
import { updateMarket } from '../update-market'
import {
  getHeldMarketIds,
  getPositionCounts,
  getProfitRank,
  getVersusPositions,
} from '../position-stats'
import {
  getChartAnnotations,
  getIsFollowingMarket,
  getMarketEdits,
  getMarketLiquidity,
  getMarketsInTopics,
  getMyPollVote,
  getPlatformCalibration,
} from '../market-details'
import type { Handlers } from './types'

// Reading Markets, their answers, bets and positions, and the edits that move
// no mana: details, closing, deletion, drafts, links, annotations, follows.
export const marketsHandlers: Handlers = {
  'get-contract': getContract,
  'market/:id': getMarket,
  'market/:id/lite': ({ id }) => getMarket({ id, lite: true }),
  'slug/:slug': getMarket,
  'market/:id/prob': getMarketProb,
  'market-probs': getMarketProbs,
  'market-probs-history': getMarketProbsHistory,
  'answer/:answerId': getSingleAnswer,
  'market/:contractId/answers': getContractAnswers,
  'markets-by-ids': getMarketsByIds,
  'market-cards': getMarketCards,
  'market-row-snapshots': getMarketRowSnapshots,
  markets: getMarkets,
  'market/:id/positions': getPositions,
  bets: getBets,
  'user/:username/bets': (...props) => getBets(...props),
  'bet-points': getBetPointsBetween,
  'get-bettors-from-bet-ids': getBettorsFromBetIds,
  'unique-bet-group-count': getUniqueBetGroupCount,
  'get-user-limit-orders-with-contracts': getUserLimitOrdersWithContracts,
  'get-user-contract-metrics-with-contracts': getUserContractMetricsWithContracts,
  'get-daily-changed-metrics-and-contracts': getDailyChangedMetricsAndContracts,
  'get-related-markets-by-group': getRelatedMarketsByGroup,
  'get-top-markets-yesterday': getTopMarketsYesterday,
  'get-feed': getFeed,
  'get-site-activity': getSiteActivity,
  'get-contract-voters': getContractVoters,
  'get-contract-option-voters': getContractOptionVoters,
  'cast-poll-vote': castpollvote,
  'get-seen-market-ids': getSeenMarketIds,
  'record-contract-interaction': recordContractInteraction,
  'record-contract-view': recordContractView,
  'follow-contract': followContract,
  'get-watched-markets': getWatchedMarkets,
  'get-market-drafts': getMarketDrafts,
  'save-market-draft': saveMarketDraft,
  'delete-market-draft': deleteMarketDraft,
  'market/:contractId/block': blockMarket,
  'market/:contractId/unblock': unblockMarket,
  'market/:contractId/update': updateMarket,
  'market/:contractId/close': closeMarket,
  'market/:contractId/liquidity-withdrawal-preview': getLiquidityWithdrawalPreview,
  'delete-market': deleteMarket,
  'edit-answer-cpmm': editanswercpmm,
  'create-chart-annotation': createchartannotation,
  'delete-chart-annotation': deletechartannotation,
  'link-market': linkMarket,
  'unlink-market': unlinkMarket,
  'get-market-links': getMarketLinksHandler,
  'market/:id/position-counts': getPositionCounts,
  'market/:id/page-details': getMarketPageDetails,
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
}
