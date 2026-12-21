import { omit } from 'lodash'

import type { User } from 'common/user'

/**
 * The User with an update over them. Two saves' broadcasts can arrive out of
 * order, or after a read that has them both: a birthday saved before the one
 * held (User.birthdayRevision) is left out.
 */
export function withUserUpdate<T extends User>(user: T, update: Partial<User>): T {
  const late =
    update.birthdayRevision !== undefined && update.birthdayRevision < (user.birthdayRevision ?? 0)
  return { ...user, ...(late ? omit(update, ['birthday', 'birthdayRevision']) : update) }
}
