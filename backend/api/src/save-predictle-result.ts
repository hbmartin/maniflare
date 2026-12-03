import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIHandler } from 'api/helpers/endpoint'

export const savePredicleResult: APIHandler<'save-predictle-result'> = async (
  props,
  auth
) => {
  const { puzzleNumber, won, gameState } = props
  const userId = auth.uid
  const attempts = gameState.attempts[0]?.feedback.length || 0

  const pg = createSupabaseDirectClient()

  await pg.none(
    `INSERT INTO predictle_results (user_id, puzzle_number, attempts, won, game_state)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, puzzle_number) DO UPDATE SET
       attempts = excluded.attempts,
       won = excluded.won,
       game_state = excluded.game_state`,
    [userId, puzzleNumber, attempts, won, gameState]
  )

  return { success: true }
}
