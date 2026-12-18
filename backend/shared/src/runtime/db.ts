import { createDb } from 'shared/db/decode'
import { log } from 'shared/monitoring/log'

import { getContext } from './context'

/**
 * The D1 database for the current request. Inside a write-coordinator
 * command, transactions are strict: reads first, then every write committed
 * in one atomic batch. Elsewhere they default to flushOnResult, logging each
 * flush, for code not yet restructured that way.
 */
export const getDb = () => {
  const { env, command } = getContext()
  return createDb(env.DB, {
    txMode: command ? 'strict' : 'flushOnResult',
    captureBalances: !!command,
    onFlush: (statement) =>
      log.warn('transaction flushed before commit', {
        statement: statement.slice(0, 200),
      }),
  })
}
