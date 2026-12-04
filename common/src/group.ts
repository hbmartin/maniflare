import { JSONContent } from '@tiptap/core'
import { z, ZodRawShape } from 'zod'
import { richTextSchema, coerceBoolean } from './api/zod-types'
import { pick } from 'lodash'

// Topics that mark a Market rather than group it: adding one changes the
// Market (unranked, or unsubsidized), and nobody follows them.
export const UNRANKED_GROUP_ID = 'f141b8ca-eac3-4400-962a-72973b3ceb62'
export const UNSUBSIDIZED_GROUP_ID = 'f08f4130-3410-4030-9bf5-f675e5035e9c'
export const PROD_MANIFOLD_LOVE_GROUP_ID =
  '2e9a87df-94e3-458c-bc5f-81e891b13101'

export const TOPIC_IDS_YOU_CANT_FOLLOW = [
  UNRANKED_GROUP_ID,
  UNSUBSIDIZED_GROUP_ID,
  PROD_MANIFOLD_LOVE_GROUP_ID,
]

export type Group = {
  id: string
  slug: string
  name: string
  about?: string | JSONContent
  creatorId: string // User id
  createdTime: number // native col only
  totalMembers: number // native col only
  bannerUrl?: string
  privacyStatus: PrivacyStatusType
  importanceScore: number // native col only
}

// Written out rather than derived from the D1 schema, which imports this
// module's types (deriving would make the types circular).
/** A row of the groups table. */
export type GroupResponse = {
  id: string
  slug: string
  name: string
  about: NonNullable<Group['about']> | null
  banner_url: string | null
  creator_id: string | null
  privacy_status: PrivacyStatusType | null
  importance_score: number | null
  total_members: number | null
  created_time: number
}

export type PrivacyStatusType = 'public' | 'curated'
export const MAX_GROUP_NAME_LENGTH = 75
// export const MAX_ABOUT_LENGTH = 140
export const MAX_ID_LENGTH = 60
export const MAX_GROUPS_PER_MARKET = 5

export const GroupAboutSchema = richTextSchema.or(z.string())

export const GroupNameSchema = z
  .string()
  .trim()
  .min(2)
  .max(MAX_GROUP_NAME_LENGTH)

export type Topic = LiteGroup
export type LiteGroup = Pick<
  Group,
  'id' | 'slug' | 'name' | 'importanceScore' | 'privacyStatus' | 'totalMembers'
>

export function groupPath(groupSlug: string) {
  return `/topic/${groupSlug}`
}

export function toLiteGroup(group: Group): LiteGroup {
  return pick(group, [
    'id',
    'slug',
    'name',
    'importanceScore',
    'privacyStatus',
    'totalMembers',
  ] as const)
}

// note: changing these breaks old urls. if you do, make sure to update omnisearch and opensearch.xml
export const TOPIC_KEY = 'topic'
export const DEFAULT_TOPIC = ''
export type GroupRole = 'admin' | 'moderator' | 'member'

export const SearchGroupParams = (shape: ZodRawShape) =>
  z.object(shape).strict()

export const MySearchGroupShape = {
  term: z.string(),
  offset: z.coerce.number().gte(0).default(0),
  limit: z.coerce.number().int().gt(0).lte(200),
  addingToContract: coerceBoolean.optional(),
  type: z.enum(['full', 'lite']).default('full'),
}
export const SearchGroupShape = {
  ...MySearchGroupShape,
  memberGroupsOnly: coerceBoolean.optional(),
}
