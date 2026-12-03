import { format } from 'node:util'
import { isError } from 'lodash'
import { getMonitoringContext } from './context'

// One JSON object per line, which Workers Logs indexes field by field. The
// level picks the console method, so the log viewer shows it too.

const JS_LEVELS = ['debug', 'info', 'warn', 'error'] as const
const DEFAULT_LEVEL = 'info'

export type LogLevel = (typeof JS_LEVELS)[number]
export type LogDetails = Record<string, unknown>
export type TextLogger = (msg: unknown, ...args: unknown[]) => void
export type StructuredLogger = (msg: unknown, props?: LogDetails) => void
export type Logger = TextLogger & {
  [Property in LogLevel]: StructuredLogger
}

function toString(obj: unknown) {
  if (isError(obj)) {
    return obj.stack ?? obj.message // stack is formatted like "Error: message\n[stack]"
  } else {
    return String(obj)
  }
}

function replacer(_key: string, value: unknown) {
  if (typeof value === 'bigint') {
    return value.toString()
  } else if (isError(value)) {
    return {
      // custom enumerable properties on error, like e.g. status code on APIErrors
      ...value,
      // these properties aren't enumerable so we need to include them explicitly
      // see https://stackoverflow.com/questions/18391212/
      name: value.name,
      message: value.message,
      stack: value.stack,
    }
  } else {
    return value
  }
}

// handles both the cases where someone wants to write unstructured
// stream-of-consciousness console logging like log('count:', 1, 'user': u)
// and also structured key/value logging with severity
function writeLog(
  level: LogLevel,
  msg: unknown,
  opts?: { props?: LogDetails; rest?: unknown[] }
) {
  try {
    const { props, rest } = opts ?? {}
    const contextData = getMonitoringContext()
    const message = format(toString(msg), ...(rest ?? []))
    const data = { ...(contextData ?? {}), ...(props ?? {}) }
    const output: LogDetails = { level, message, ...data }
    if (msg instanceof Error) output['error'] = msg
    console[level](JSON.stringify(output, replacer))
  } catch (e) {
    console.error('Could not write log output.', e)
  }
}

export function getLogger(): Logger {
  const logger = ((msg: unknown, ...rest: unknown[]) =>
    writeLog(DEFAULT_LEVEL, msg, { rest })) as Logger
  for (const level of JS_LEVELS) {
    logger[level] = (msg: unknown, props?: LogDetails) =>
      writeLog(level, msg, { props })
  }
  return logger
}

export const log = getLogger()
