import type { DisplayUser } from 'common/api/user-types'
import { removeNullOrUndefinedProps } from 'common/util/object'

// The DisplayUser fields of a users row on D1. SQLite has no boolean type,
// so read the rows through toDisplayUser.

/** For `select ${displayUserColumns('u')} from users u`. */
export const displayUserColumns = (alias?: string) => {
  const p = alias ? `${alias}.` : ''
  return [
    `${p}id`,
    `${p}username`,
    `${p}is_bot as "isBot"`,
    `${p}data ->> '$.avatarUrl' as "avatarUrl"`,
    `${p}data ->> '$.isBannedFromPosting' as "isBannedFromPosting"`,
    `${p}deactivated_time is not null as "isDeactivated"`,
    `${p}role`,
  ].join(', ')
}

export type DisplayUserRow = Omit<DisplayUser, 'name' | 'isBannedFromPosting' | 'isDeactivated'> & {
  isBannedFromPosting?: number | boolean | null
  isDeactivated?: number | null
}

export const toDisplayUser = (row: DisplayUserRow): DisplayUser =>
  removeNullOrUndefinedProps({
    ...row,
    name: row.username,
    isBot: row.isBot == null ? undefined : !!row.isBot,
    isBannedFromPosting: row.isBannedFromPosting == null ? undefined : !!row.isBannedFromPosting,
    isDeactivated: row.isDeactivated ? true : undefined,
  }) as DisplayUser
