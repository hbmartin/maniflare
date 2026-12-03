import { z } from 'zod'

import { APIError } from 'common/api/utils'
import { log } from 'shared/monitoring/log'

export const validate = <T extends z.ZodTypeAny>(schema: T, val: unknown) => {
  const result = schema.safeParse(val)
  if (!result.success) {
    const issues = result.error.issues.map((i) => {
      return {
        field: i.path.join('.') || null,
        error: i.message,
      }
    })
    if (issues.length > 0) {
      log.warn(
        `Validation issues: ${issues
          .map((i) => `${i.field}: ${i.error}`)
          .join(', ')}`
      )
    }
    throw new APIError(400, 'Error validating request.', issues)
  } else {
    return result.data as z.infer<T>
  }
}
