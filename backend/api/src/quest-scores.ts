import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// A User's progress on quests: each score, 0 until they start it.
export const getQuestScores: APIHandler<'get-quest-scores'> = async ({
  userId,
  scoreIds,
}) => {
  const rows = await createSupabaseDirectClient().manyOrNone<{
    score_id: string
    score_value: number
    idempotency_key: string | null
  }>(
    `select score_id, score_value, idempotency_key from user_quest_metrics
     where user_id = $1 and score_id in ($2:list)`,
    [userId, scoreIds]
  )
  return Object.fromEntries(
    scoreIds.map((id) => {
      const row = rows.find((r) => r.score_id === id)
      return [
        id,
        {
          score: row?.score_value ?? 0,
          idempotencyKey: row?.idempotency_key ?? null,
        },
      ]
    })
  )
}
