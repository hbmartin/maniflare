import type { User } from 'common/user'

/**
 * The User with an update over them. Two saves' broadcasts can arrive out of
 * order, or after a read that has them both: a birthday saved before the one
 * held (User.birthdayRevision) is left out.
 *
 * Every page loads this, so it does without lodash's omit (2 KiB).
 */
export function withUserUpdate<T extends User>(user: T, update: Partial<User>): T {
  const { birthday, birthdayRevision } = user
  const late =
    update.birthdayRevision !== undefined && update.birthdayRevision < (birthdayRevision ?? 0)
  return { ...user, ...update, ...(late && { birthday, birthdayRevision }) }
}
