import { useCallback, useSyncExternalStore } from 'react'

import { applyLocalUserUpdate, trackUserChanges } from 'client-common/hooks/use-websocket-user'
import { api } from 'web/lib/api/api'
import { refreshClubBadges } from './club-badges'

/**
 * The birthday a Settings page shows over the profile's: one on its way,
 * or one saved that the profile doesn't have yet.
 */
type ShownBirthday = { birthday: string; saved: boolean }

type Queue = { tail: Promise<void>; latest: number; wrote: boolean; shown?: ShownBirthday }

/**
 * Saves a Member's birthday ('' clears it). A Member's saves run one at a
 * time, in the order asked for, across Settings pages opened and closed
 * meanwhile, so an older one can't commit after a newer one. A save still
 * waiting its turn is dropped once a newer one is asked for. Only the
 * newest save reports how it went. Once it settles, the badges are read
 * again if any save in the run was written, even if the last one failed.
 *
 * `shown` gives the newest birthday asked for, for a Settings page opened
 * meanwhile to show: while it's on its way, and once saved, until the
 * profile has it (a page's `settle`). A saved one gives way sooner if a
 * change from another tab arrived while it was sent, or once no Settings
 * page is open, so it can't hide a change made later elsewhere. A save
 * whose broadcast didn't arrive while it was sent is applied to the
 * profile here, so the profile catches up even if it's missed.
 */
export function createBirthdaySaves(deps: {
  write: (birthday: string) => Promise<unknown>
  refresh: () => void
}) {
  const queues = new Map<string, Queue>()
  const listeners = new Map<string, Set<() => void>>()
  const notify = (userId: string) => {
    for (const l of listeners.get(userId) ?? []) l()
  }
  let saves = 0
  function saveBirthday(userId: string, birthday: string, done: (ok: boolean) => void) {
    let queue = queues.get(userId)
    if (!queue) queues.set(userId, (queue = { tail: Promise.resolve(), latest: 0, wrote: false }))
    const q = queue
    const save = ++saves
    q.latest = save
    q.shown = { birthday, saved: false }
    notify(userId)
    q.tail = q.tail.then(async () => {
      if (save !== q.latest) return
      // What reaches the profile while it's sent: its own broadcast, and
      // changes from other tabs.
      const changes = trackUserChanges(userId)
      let ok = false
      try {
        await deps.write(birthday)
        ok = q.wrote = true
      } catch {
        // Reported below, if it's still the newest.
      }
      const arrived = changes.updates
        .filter((update) => 'birthday' in update)
        .map((update) => update.birthday ?? '')
      changes.stop()
      if (ok && !arrived.length) applyLocalUserUpdate({ id: userId, birthday })
      if (save !== q.latest) return
      // A different birthday that arrived may be newer, from another tab.
      // Without a server version there's no telling, so it shows.
      const superseded = !!arrived.length && arrived[arrived.length - 1] !== birthday
      const open = !!listeners.get(userId)?.size
      q.shown = ok && open && !superseded ? { birthday, saved: true } : undefined
      notify(userId)
      if (q.wrote) {
        q.wrote = false
        deps.refresh()
      }
      done(ok)
    })
  }
  return {
    saveBirthday,
    /** The birthday a Settings page shows over the profile's, if any. */
    shown: (userId: string) => queues.get(userId)?.shown,
    /** The profile shows `birthday`: a saved one shown over it gives way. */
    settle(userId: string, birthday: string) {
      const q = queues.get(userId)
      if (!q?.shown?.saved || q.shown.birthday !== birthday) return
      q.shown = undefined
      notify(userId)
    },
    subscribe(userId: string, listener: () => void) {
      let open = listeners.get(userId)
      if (!open) listeners.set(userId, (open = new Set()))
      const pages = open
      pages.add(listener)
      return () => {
        pages.delete(listener)
        // Checked once the commit is done, so a page replacing this one in
        // the same render still counts.
        queueMicrotask(() => {
          const q = queues.get(userId)
          if (!pages.size && q?.shown?.saved) q.shown = undefined
        })
      }
    },
  }
}

const saves = createBirthdaySaves({
  write: (birthday) => api('me/update', { birthday }),
  refresh: () => refreshClubBadges(),
})

export const saveBirthday = saves.saveBirthday
export const settleBirthday = saves.settle

const NONE = undefined
/** The birthday to show over the Member's profile, if one is being saved. */
export function useShownBirthday(userId: string) {
  const subscribe = useCallback(
    (listener: () => void) => saves.subscribe(userId, listener),
    [userId]
  )
  return useSyncExternalStore(
    subscribe,
    () => saves.shown(userId),
    () => NONE
  )
}
