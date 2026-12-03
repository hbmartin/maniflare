import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIHandler } from 'api/helpers/endpoint'

export const getPredictleResult: APIHandler<'get-predictle-result'> = async (
  props,
  auth
) => {
  const { puzzleNumber } = props
  const userId = auth.uid

  const pg = createSupabaseDirectClient()

  const row = await pg.oneOrNone<{
    won: boolean
    game_state: { orderedMarketIds: string[]; attempts: any[] } | null
  }>(
    `SELECT won, game_state FROM predictle_results
     WHERE user_id = $1 AND puzzle_number = $2`,
    [userId, puzzleNumber]
  )

  if (!row || !row.game_state) {
    return { hasResult: false }
  }

  return {
    hasResult: true,
    result: {
      won: row.won,
      gameState: row.game_state,
    },
  }
}
