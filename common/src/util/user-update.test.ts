import { describe, expect, it } from 'vitest'

import type { User } from 'common/user'
import { withNewestBirthday, withUserUpdate } from './user-update'

const user = { id: 'u', bio: 'Hi', birthday: '06-10', birthdayRevision: 3 } as User

describe('withUserUpdate', () => {
  it('takes a newer birthday, and one that clears it', () => {
    expect(withUserUpdate(user, { birthday: '06-11', birthdayRevision: 4 })).toMatchObject({
      birthday: '06-11',
      birthdayRevision: 4,
    })
    expect(withUserUpdate(user, { birthday: '', birthdayRevision: 4 }).birthday).toBe('')
  })

  it('leaves out a birthday saved before the one held, and keeps the rest', () => {
    expect(
      withUserUpdate(user, { bio: 'Hello', birthday: '04-05', birthdayRevision: 2 })
    ).toMatchObject({ bio: 'Hello', birthday: '06-10', birthdayRevision: 3 })
  })

  it('takes the first birthday saved over a User without a revision', () => {
    const before = { id: 'u', birthday: '03-05' } as User
    expect(withUserUpdate(before, { birthday: '04-05', birthdayRevision: 1 }).birthday).toBe(
      '04-05'
    )
  })
})

describe('withNewestBirthday', () => {
  it('replaces the rest of the User whole, keeping a newer birthday held', () => {
    const next = { id: 'u', birthday: '04-05', birthdayRevision: 2 } as User
    expect(withNewestBirthday(next, user)).toEqual({
      ...next,
      birthday: '06-10',
      birthdayRevision: 3,
    })
    // Saved before birthdays had revisions.
    expect(withNewestBirthday({ id: 'u', birthday: '04-05' } as User, user).birthday).toBe('06-10')
  })

  it('takes a birthday as new or newer as it is, and another Member’s', () => {
    const newer = { ...user, birthday: '', birthdayRevision: 4 }
    expect(withNewestBirthday(newer, user)).toBe(newer)
    const other = { id: 'v', birthday: '01-01', birthdayRevision: 1 } as User
    expect(withNewestBirthday(other, user)).toBe(other)
  })
})
