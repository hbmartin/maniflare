import { api } from 'web/lib/api/api'
import { refreshClubBadges } from './club-badges'

type Queue = { tail: Promise<void>; latest: number; saved: boolean }

/**
 * Saves a Member's birthday ('' clears it). A Member's saves run one at a
 * time, in the order asked for, across Settings pages opened and closed
 * meanwhile, so an older one can't commit after a newer one. A save still
 * waiting its turn is dropped once a newer one is asked for. Only the
 * newest save reports how it went. Once it settles, the badges are read
 * again if any save in the run was written, even if the last one failed.
 */
export function createBirthdaySaves(deps: {
  write: (birthday: string) => Promise<unknown>
  refresh: () => void
}) {
  const queues = new Map<string, Queue>()
  let saves = 0
  return function saveBirthday(userId: string, birthday: string, done: (ok: boolean) => void) {
    let queue = queues.get(userId)
    if (!queue) queues.set(userId, (queue = { tail: Promise.resolve(), latest: 0, saved: false }))
    const q = queue
    const save = ++saves
    q.latest = save
    q.tail = q.tail.then(async () => {
      if (save !== q.latest) return
      let ok = false
      try {
        await deps.write(birthday)
        ok = q.saved = true
      } catch {
        // Reported below, if it's still the newest.
      }
      if (save !== q.latest) return
      if (q.saved) {
        q.saved = false
        deps.refresh()
      }
      done(ok)
    })
  }
}

export const saveBirthday = createBirthdaySaves({
  write: (birthday) => api('me/update', { birthday }),
  refresh: () => refreshClubBadges(),
})
