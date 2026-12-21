import type { User } from 'common/user'

// Broadcasts and reads of a User can arrive out of order, so a birthday saved
// before the one held (User.birthdayRevision) never replaces it. Every page
// loads these, so they do without lodash's omit (2 KiB).

/** `next`, a read of the User to replace `held`, with the newer of their birthdays. */
export function withNewestBirthday<T extends User>(next: T, held: User): T {
  const { id, birthday, birthdayRevision = 0 } = held
  if (next.id !== id || birthdayRevision <= (next.birthdayRevision ?? 0)) return next
  return { ...next, birthday, birthdayRevision }
}

/** The User with an update over them, less a birthday older than theirs. */
export function withUserUpdate<T extends User>(user: T, update: Partial<User>): T {
  return withNewestBirthday({ ...user, ...update }, user)
}
