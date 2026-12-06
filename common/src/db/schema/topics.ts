import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

import type { Group, GroupRole, PrivacyStatusType } from 'common/group'
import { nowMs, randomUuid } from './helpers'

// Topics (called groups in the code and schema).
export const groups = sqliteTable(
  'groups',
  {
    id: text('id').primaryKey().default(randomUuid()),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    about: text('about', { mode: 'json' }).$type<NonNullable<Group['about']>>(),
    bannerUrl: text('banner_url'),
    creatorId: text('creator_id'),
    privacyStatus: text('privacy_status').$type<PrivacyStatusType>(),
    importanceScore: real('importance_score').default(0),
    // Kept in step with group_members by triggers in a custom migration.
    totalMembers: integer('total_members').default(0),
    createdTime: integer('created_time').notNull().default(nowMs()),
  },
  (t) => [
    // A Topic's address: two created at once with the same name can't
    // share one.
    uniqueIndex('group_slug').on(t.slug),
    index('privacy_status_idx').on(t.privacyStatus),
    index('total_members').on(t.totalMembers),
  ]
)

export const groupMembers = sqliteTable(
  'group_members',
  {
    groupId: text('group_id').notNull(),
    memberId: text('member_id').notNull(),
    role: text('role').$type<GroupRole>().notNull().default('member'),
    createdTime: integer('created_time').default(nowMs()),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.memberId] }),
    index('group_members_member_id_idx').on(t.memberId),
  ]
)

export const groupContracts = sqliteTable(
  'group_contracts',
  {
    groupId: text('group_id').notNull(),
    contractId: text('contract_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.contractId] }),
    index('group_contracts_contract_id').on(t.contractId),
  ]
)

// Topic hierarchy: top_id contains bottom_id.
export const groupGroups = sqliteTable(
  'group_groups',
  {
    topId: text('top_id').notNull(),
    bottomId: text('bottom_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.topId, t.bottomId] })]
)
