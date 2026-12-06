import { completequest } from '../complete-quest'
import { getLeagueStandings, getLeagues } from '../get-leagues'
import { getPredictle } from '../get-predictle-markets'
import { getPredictlePercentile } from '../get-predictle-percentile'
import { getPredictleResult } from '../get-predictle-result'
import { getSeasonInfo } from '../get-season-info'
import { getUserAchievements } from '../get-user-achievements'
import { leagueActivity } from '../league-activity'
import { savePredicleResult } from '../save-predictle-result'
import { getQuestScores } from '../quest-scores'
import type { Handlers } from './types'

// Leagues and their seasons, quests, achievements, and the daily Predictle.
export const gamificationHandlers: Handlers = {
  leagues: getLeagues,
  'league-standings': getLeagueStandings,
  'get-season-info': getSeasonInfo,
  'league-activity': leagueActivity,
  completequest,
  'get-user-achievements': getUserAchievements,
  'get-predictle-markets': getPredictle,
  'save-predictle-result': savePredicleResult,
  'get-predictle-result': getPredictleResult,
  'get-predictle-percentile': getPredictlePercentile,
  'get-quest-scores': getQuestScores,
}
