import { useSyncExternalStore } from 'react'

import { api } from 'web/lib/api/api'
import { refreshClubBadges } from './club-badges'

type Queue = { tail: Promise<void>; latest: number; saved: boolean; pending?: string }

/**
 * Saves a Member's birthday ('' clears it). A Member's saves run one at a
 * time, in the order asked for, across Settings pages opened and closed
 * meanwhile, so an older one can't commit after a newer one. A save still
 * waiting its turn is dropped once a newer one is asked for. Only the
 * newest save reports how it went. Once it settles, the badges are read
 * again if any save in the run was written, even if the last one failed.
 * Until then, `pending` gives the birthday on its way, for a Settings page
 * opened meanwhile to show.
 */
export function createBirthdaySaves(deps: {
  write: (birthday: string) => Promise<unknown>
  refresh: () => void
}) {
  const queues = new Map<string, Queue>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const l of listeners) l()
  }
  let saves = 0
  function saveBirthday(userId: string, birthday: string, done: (ok: boolean) => void) {
    let queue = queues.get(userId)
    if (!queue) queues.set(userId, (queue = { tail: Promise.resolve(), latest: 0, saved: false }))
    const q = queue
    const save = ++saves
    q.latest = save
    q.pending = birthday
    notify()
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
      q.pending = undefined
      notify()
      if (q.saved) {
        q.saved = false
        deps.refresh()
      }
      done(ok)
    })
  }
  return {
    saveBirthday,
    /** The birthday on its way for the Member, until the newest save settles. */
    pending: (userId: string) => queues.get(userId)?.pending,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const saves = createBirthdaySaves({
  write: (birthday) => api('me/update', { birthday }),
  refresh: () => refreshClubBadges(),
})

export const saveBirthday = saves.saveBirthday

const NONE = undefined
/** The birthday being saved for the Member, if one is on its way. */
export const usePendingBirthday = (userId: string) =>
  useSyncExternalStore(
    saves.subscribe,
    () => saves.pending(userId),
    () => NONE
  )
