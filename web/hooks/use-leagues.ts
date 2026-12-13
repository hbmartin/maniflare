import { useEffect } from 'react'

import { league_user_info } from 'common/leagues'
import { getLeagueInfo } from 'web/lib/api/leagues'
import { usePersistentLocalState } from './use-persistent-local-state'
import { useAPIGetter } from './use-api-getter'

export const useLeagueInfo = (userId: string | null | undefined) => {
  const [leagueInfo, setLeagueInfo] = usePersistentLocalState<league_user_info | null | undefined>(
    undefined,
    `league-info-${userId}`
  )
  const { data: seasonInfo } = useAPIGetter('get-season-info', {})

  useEffect(() => {
    if (userId && seasonInfo?.season) {
      getLeagueInfo(userId, seasonInfo.season).then(setLeagueInfo)
    }
  }, [userId, seasonInfo?.season])

  return leagueInfo
}
