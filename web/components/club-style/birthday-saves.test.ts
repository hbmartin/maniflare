import { describe, expect, it, vi } from 'vitest'

import { createBirthdaySaves, newestBirthday } from './birthday-saves'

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
        return done.promise.then(() => {
          committed.push(birthday)
          return { birthday }
        })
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
        return (sent.length === 1 ? first.promise : Promise.resolve()).then(() => ({ birthday }))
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
      write: (birthday) =>
        ++calls === 1
          ? first.promise.then(() => ({ birthday }))
          : Promise.reject(new Error('offline')),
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

  it('keeps an earlier save’s birthday when the newest one fails', async () => {
    const first = deferred()
    const { saveBirthday, save } = createBirthdaySaves({
      write: (birthday) =>
        birthday === '04-05'
          ? first.promise.then(() => ({ birthday, birthdayRevision: 2 }))
          : Promise.reject(new Error('offline')),
      refresh: () => {},
    })
    const profile = { birthday: '03-05', birthdayRevision: 1 }
    saveBirthday('u', '04-05', () => {})
    await settle()
    saveBirthday('u', '04-07', () => {})
    expect(newestBirthday(profile, save('u'))).toBe('04-07')
    first.resolve()
    await settle()
    await settle()
    // The profile hasn't heard of the first save yet.
    expect(newestBirthday(profile, save('u'))).toBe('04-05')
  })

  it('keeps each Member’s saves apart', async () => {
    const sent: string[] = []
    const held = deferred()
    const { saveBirthday: save } = createBirthdaySaves({
      write: (birthday) => {
        sent.push(birthday)
        return (birthday === 'a' ? held.promise : Promise.resolve()).then(() => ({ birthday }))
      },
      refresh: () => {},
    })
    save('one', 'a', () => {})
    save('two', 'b', () => {})
    await settle()
    expect(sent).toEqual(['a', 'b'])
  })
})

describe('newestBirthday', () => {
  const profile = { birthday: '06-10', birthdayRevision: 3 }
  const saved = (birthday: string, birthdayRevision: number) => ({
    saved: { birthday, birthdayRevision },
  })

  it('is the one on its way, even to clear it', () => {
    expect(newestBirthday(profile, { ...saved('04-05', 9), sending: '05-05' })).toBe('05-05')
    expect(newestBirthday(profile, { sending: '' })).toBe('')
  })

  it('is the newer of the one saved here and the profile’s', () => {
    expect(newestBirthday(profile, saved('04-05', 4))).toBe('04-05')
    expect(newestBirthday(profile, saved('', 4))).toBe('')
    expect(newestBirthday(profile, saved('04-05', 2))).toBe('06-10')
    expect(newestBirthday(profile, saved('06-10', 3))).toBe('06-10')
  })

  it('is the profile’s, or none, with nothing saved here', () => {
    expect(newestBirthday(profile, undefined)).toBe('06-10')
    expect(newestBirthday({}, {})).toBe('')
    expect(newestBirthday({ birthday: '03-05' }, saved('04-05', 1))).toBe('04-05')
  })
})
