import { z } from 'zod'
import { type JSONContent } from '@tiptap/core'

import { sanitizeRichText } from 'common/util/rich-text-sanitize'

const contentSchema: z.ZodType<JSONContent> = z.lazy(() =>
  z.intersection(
    z.record(z.any()),
    z.object({
      type: z.string().optional(),
      attrs: z.record(z.any()).optional(),
      content: z.array(contentSchema).optional(),
      marks: z
        .array(
          z.intersection(
            z.record(z.any()),
            z.object({
              type: z.string(),
              attrs: z.record(z.any()).optional(),
            })
          )
        )
        .optional(),
      text: z.string().optional(),
    })
  )
)

/**
 * Rich text from a User, as stored: cut down to the editor's nodes, marks and
 * attributes (common/util/rich-text-sanitize.ts).
 */
export const richTextSchema = contentSchema.transform((doc, ctx) => {
  const clean = sanitizeRichText(doc)
  if (!clean) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid rich text' })
    return z.NEVER
  }
  return clean
})

// Zod doesn't handle z.coerce.boolean() properly for GET requests
export const coerceBoolean = z
  .union([z.boolean(), z.literal('true'), z.literal('false')])
  .transform((value) => value === true || value === 'true') as z.ZodType<boolean>
