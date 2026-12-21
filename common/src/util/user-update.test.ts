import { describe, expect, it } from 'vitest'

import type { User } from 'common/user'
import { withUserUpdate } from './user-update'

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
