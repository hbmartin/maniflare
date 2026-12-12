import { useEffect, useState } from 'react'
import { canSendMana } from 'common/can-send-mana'
import { User, UserBan } from 'common/user'
import { api } from 'web/lib/api/api'

type BansFor =
  | { userId: string; bans: UserBan[] }
  | { userId: string; failed: true }

const CANNOT_SEND_YET = { canSend: false, message: '' }
const FAILED_OPEN = { canSend: true, message: '' }

export const useCanSendMana = (user: User | null | undefined) => {
  const userId = user?.id
  // Bans are fetched once per User. The User object changes with every
  // balance update, and checking the latest one needs no new fetch.
  const [bansFor, setBansFor] = useState<BansFor>()
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    api('get-user-bans', { userId })
      .then((res) => {
        if (!cancelled) setBansFor({ userId, bans: res.bans as UserBan[] })
      })
      .catch(() => {
        // On error, allow sending (fail open)
        if (!cancelled) setBansFor({ userId, failed: true })
      })
    return () => {
      cancelled = true
    }
  }, [userId])

  if (!user || bansFor?.userId !== user.id) return CANNOT_SEND_YET
  if ('failed' in bansFor) return FAILED_OPEN
  return canSendMana(user, bansFor.bans)
}
