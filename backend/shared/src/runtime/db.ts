import { createDb } from 'shared/db/decode'
import { log } from 'shared/monitoring/log'

import { getEnv } from './context'

/**
 * The D1 database for the current request. Transactions default to
 * flushOnResult, logging each flush, until the code is restructured to read
 * first and write last; new code asks for `{ mode: 'strict' }`.
 */
export const getDb = () =>
  createDb(getEnv().DB, {
    txMode: 'flushOnResult',
    onFlush: (statement) =>
      log.warn('transaction flushed before commit', {
        statement: statement.slice(0, 200),
      }),
  })
