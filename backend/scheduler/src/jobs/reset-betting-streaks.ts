import { DAY_MS } from 'common/util/time'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { log } from 'shared/utils'
import { createStreakFreezeUsedNotification } from 'shared/create-notification'

export const resetBettingStreaksInternal = async () => {
  const pg = createSupabaseDirectClient()
  log('Resetting streaks')

  const now = Date.now()
  const missedDay = `data ->> 'currentBettingStreak' > 0
    and data ->> 'lastBetTime' < $1`
  // In one batch: the users whose freeze gets used (to notify them), then
  // the update, which uses a freeze where there is one and otherwise resets
  // the streak.
  const [usersWithFreezeUsed] = (await pg.multi(
    `select
      id,
      data ->> 'currentBettingStreak' as streak,
      data ->> 'streakForgiveness' - 1 as freezes_remaining
    from users
    where ${missedDay} and data ->> 'streakForgiveness' > 0;

    update users
    set data = case when coalesce(data ->> 'streakForgiveness', 0) > 0
      then json_set(data,
        '$.streakForgiveness', data ->> 'streakForgiveness' - 1,
        '$.lastStreakFreezeTime', $2)
      else json_set(data, '$.currentBettingStreak', 0)
      end
    where ${missedDay};`,
    [now - DAY_MS, now]
  )) as [{ id: string; streak: number; freezes_remaining: number }[]]

  log('Reset streaks complete')

  // Send notifications to users whose freeze was used
  if (usersWithFreezeUsed && usersWithFreezeUsed.length > 0) {
    log(
      `Sending streak freeze notifications to ${usersWithFreezeUsed.length} users`
    )
    await createStreakFreezeUsedNotification(
      usersWithFreezeUsed.map((u) => ({
        id: u.id,
        streak: u.streak,
        freezesRemaining: u.freezes_remaining,
      })),
      pg
    )
  }
}
