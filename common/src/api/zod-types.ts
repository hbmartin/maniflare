import { z } from 'zod'

/**
 * Text a Member wrote, kept as typed (ADR 0008). A JSON document, as the
 * rich-text editor sent, isn't a string: the request gets a 400.
 */
export const plainTextSchema = (max: number) => z.string().trim().max(max)

// Zod doesn't handle z.coerce.boolean() properly for GET requests
export const coerceBoolean = z
  .union([z.boolean(), z.literal('true'), z.literal('false')])
  .transform((value) => value === true || value === 'true') as z.ZodType<boolean>
