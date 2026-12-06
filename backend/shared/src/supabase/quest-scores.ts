import type { SupabaseDirectClient } from './init'

/** Sets a User's progress on a quest score, as shown in the quests modal. */
export async function setQuestScoreValue(
  pg: SupabaseDirectClient,
  userId: string,
  scoreId: string,
  scoreValue: number,
  idempotencyKey?: string
) {
  await pg.none(
    `insert into user_quest_metrics (user_id, score_id, score_value, idempotency_key)
     values ($1, $2, $3, $4)
     on conflict (user_id, score_id) do update set
       score_value = excluded.score_value,
       idempotency_key = excluded.idempotency_key`,
    [userId, scoreId, scoreValue, idempotencyKey ?? null]
  )
}
