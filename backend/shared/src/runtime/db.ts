import { createDb } from 'shared/db/decode'
import { getEnv } from './context'

/** The D1 database for the current request. */
export const getDb = () => createDb(getEnv().DB)
