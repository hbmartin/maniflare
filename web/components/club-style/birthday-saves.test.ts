import { describe, expect, it, vi } from 'vitest'

import { applyLocalUserUpdate, trackUserChanges } from 'client-common/hooks/use-websocket-user'
import { createBirthdaySaves } from './birthday-saves'

vi.mock('web/lib/api/api', () => ({ api: vi.fn() }))
vi.mock('./club-badges', () => ({ refreshClubBadges: vi.fn() }))

const deferred = () => {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('createBirthdaySaves', () => {
  it('sends a newer save, from a Settings page opened again, only after the older one', async () => {
    const writes: { birthday: string; done: ReturnType<typeof deferred> }[] = []
    const committed: string[] = []
    const refresh = vi.fn()
    const { saveBirthday: save } = createBirthdaySaves({
      write: (birthday) => {
        const done = deferred()
        writes.push({ birthday, done })
        return done.promise.then(() => void committed.push(birthday))
      },
      refresh,
    })
    const first = vi.fn()
    const second = vi.fn()
    save('u', '03-05', first)
    await settle()
    // The first page closed; another opens and saves a newer date.
    save('u', '04-05', second)
    await settle()
    expect(writes.map((w) => w.birthday)).toEqual(['03-05'])
    writes[0].done.resolve()
    await settle()
    expect(writes.map((w) => w.birthday)).toEqual(['03-05', '04-05'])
    writes[1].done.resolve()
    await settle()
    expect(committed).toEqual(['03-05', '04-05'])
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith(true)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('drops a save still waiting when a newer one comes', async () => {
    const sent: string[] = []
    const first = deferred()
    const { saveBirthday: save } = createBirthdaySaves({
      write: (birthday) => {
        sent.push(birthday)
        return sent.length === 1 ? first.promise : Promise.resolve()
      },
      refresh: () => {},
    })
    save('u', '01-01', () => {})
    await settle()
    // Sent, so it runs; the next two wait, and only the newer is sent.
    save('u', '02-02', () => {})
    save('u', '03-03', () => {})
    first.resolve()
    await settle()
    expect(sent).toEqual(['01-01', '03-03'])
  })

  it('reads the badges again when a save wrote and the newest one then failed', async () => {
    const first = deferred()
    const refresh = vi.fn()
    let calls = 0
    const { saveBirthday: save } = createBirthdaySaves({
      write: () => (++calls === 1 ? first.promise : Promise.reject(new Error('offline'))),
      refresh,
    })
    const done = vi.fn()
    save('u', '05-06', () => {})
    await settle()
    save('u', '05-07', done)
    first.resolve()
    await settle()
    await settle()
    expect(done).toHaveBeenCalledWith(false)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('gives a saved birthday to the profile when its broadcast didn’t come', async () => {
    const profile = trackUserChanges('u')
    const saves = createBirthdaySaves({ write: () => Promise.resolve(), refresh: () => {} })
    const page = saves.subscribe('u', () => {})
    saves.saveBirthday('u', '04-05', () => {})
    expect(saves.shown('u')).toEqual({ birthday: '04-05', saved: false })
    await settle()
    expect(profile.updates).toEqual([{ id: 'u', birthday: '04-05' }])
    // Shown until the profile has it.
    expect(saves.shown('u')).toEqual({ birthday: '04-05', saved: true })
    saves.settle('u', '03-05')
    expect(saves.shown('u')).toEqual({ birthday: '04-05', saved: true })
    saves.settle('u', '04-05')
    expect(saves.shown('u')).toBeUndefined()
    page()
    profile.stop()
  })

  it('shows the profile once a different birthday arrived while saving', async () => {
    const sent = deferred()
    const saves = createBirthdaySaves({ write: () => sent.promise, refresh: () => {} })
    const page = saves.subscribe('v', () => {})
    saves.saveBirthday('v', '04-05', () => {})
    await settle()
    // Another tab's change, broadcast while this one is sent.
    applyLocalUserUpdate({ id: 'v', birthday: '06-10' })
    const profile = trackUserChanges('v')
    sent.resolve()
    await settle()
    expect(saves.shown('v')).toBeUndefined()
    // It's not put back over the newer one either.
    expect(profile.updates).toEqual([])
    page()
    profile.stop()
  })

  it('lets the profile show once no Settings page is open', async () => {
    const sent = deferred()
    const saves = createBirthdaySaves({ write: () => sent.promise, refresh: () => {} })
    const page = saves.subscribe('w', () => {})
    saves.saveBirthday('w', '04-05', () => {})
    await settle()
    sent.resolve()
    await settle()
    expect(saves.shown('w')).toEqual({ birthday: '04-05', saved: true })
    page()
    await settle()
    expect(saves.shown('w')).toBeUndefined()
  })

  it('keeps each Member’s saves apart', async () => {
    const sent: string[] = []
    const held = deferred()
    const { saveBirthday: save } = createBirthdaySaves({
      write: (birthday) => {
        sent.push(birthday)
        return birthday === 'a' ? held.promise : Promise.resolve()
      },
      refresh: () => {},
    })
    save('one', 'a', () => {})
    save('two', 'b', () => {})
    await settle()
    expect(sent).toEqual(['a', 'b'])
  })
})
