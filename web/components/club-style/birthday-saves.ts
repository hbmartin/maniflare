import { useSyncExternalStore } from 'react'

import type { User } from 'common/user'
import { api } from 'web/lib/api/api'
import { refreshClubBadges } from './club-badges'

type Birthday = Pick<User, 'birthday' | 'birthdayRevision'>

/** A Member's birthday as this page saved it. */
type Save = {
  /** The newest one asked for, while it's on its way. */
  sending?: string
  /** What the server had once this page's last save was written. */
  saved?: Birthday
}
type Queue = { tail: Promise<void>; latest: number; wrote: boolean; save: Save }

/**
 * Saves a Member's birthday ('' clears it). A Member's saves run one at a
 * time, in the order asked for, across Settings pages opened and closed
 * meanwhile, so an older one can't commit after a newer one. A save still
 * waiting its turn is dropped once a newer one is asked for. Only the
 * newest save reports how it went. Once it settles, the badges are read
 * again if any save in the run was written, even if the last one failed.
 */
export function createBirthdaySaves(deps: {
  write: (birthday: string) => Promise<Birthday>
  refresh: () => void
}) {
  const queues = new Map<string, Queue>()
  const listeners = new Set<() => void>()
  let saves = 0
  function saveBirthday(userId: string, birthday: string, done: (ok: boolean) => void) {
    let queue = queues.get(userId)
    if (!queue)
      queues.set(userId, (queue = { tail: Promise.resolve(), latest: 0, wrote: false, save: {} }))
    const q = queue
    const update = (change: Save) => {
      q.save = { ...q.save, ...change }
      for (const l of listeners) l()
    }
    const save = ++saves
    q.latest = save
    update({ sending: birthday })
    q.tail = q.tail.then(async () => {
      if (save !== q.latest) return
      let saved = q.save.saved
      let ok = false
      try {
        saved = await deps.write(birthday)
        ok = q.wrote = true
      } catch {
        // Reported below, if it's still the newest.
      }
      if (save !== q.latest) return update({ saved })
      update({ saved, sending: undefined })
      if (q.wrote) {
        q.wrote = false
        deps.refresh()
      }
      done(ok)
    })
  }
  return {
    saveBirthday,
    /** The same object until it changes, for useSyncExternalStore. */
    save: (userId: string) => queues.get(userId)?.save,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/**
 * The Member's newest birthday this page knows of ('' for none): the one on
 * its way, else the newer, by revision, of the one this page saved and the
 * profile's. The profile can get a save after its response does, or have a
 * later one from another tab already.
 */
export function newestBirthday(profile: Birthday, save: Save | undefined) {
  if (save?.sending !== undefined) return save.sending
  const revision = (b: Birthday | undefined) => b?.birthdayRevision ?? 0
  return (revision(save?.saved) > revision(profile) ? save?.saved : profile)?.birthday ?? ''
}

const saves = createBirthdaySaves({
  write: (birthday) => api('me/update', { birthday }),
  refresh: () => refreshClubBadges(),
})

export const saveBirthday = saves.saveBirthday

const NONE = undefined
/** The Member's newest birthday (newestBirthday), as it's saved and changes. */
export function useNewestBirthday(profile: User) {
  const save = useSyncExternalStore(
    saves.subscribe,
    () => saves.save(profile.id),
    () => NONE
  )
  return newestBirthday(profile, save)
}
