import { toUserAPIResponse, type FullUser } from 'common/api/user-types'
import { convertUser } from 'common/db/convert'
import type { Row } from 'common/db/types'

/** The API shape, with Admin and Mod taken from the role column. */
export const fullUserFromRow = (row: Row<'users'>): FullUser => ({
  ...toUserAPIResponse(convertUser(row)),
  isAdmin: row.role === 'admin',
  isTrustworthy: row.role === 'admin' || row.role === 'mod',
})
