import { expectTypeOf, it } from 'vitest'

import type { ChartAnnotation } from 'common/chart-annotation'
import type { Row } from 'common/db/types'
import type { GroupResponse } from 'common/group'
import type { GroupMember } from 'common/group-member'
import type { league_row } from 'common/leagues'
import type { Reaction } from 'common/reaction'
import type { UserBan } from 'common/user'

// The row types written out by hand in domain modules (to keep the schema's
// own imports acyclic) must stay in step with the schema. The checks are types:
// `pnpm build:common` compiles this file and fails if one drifts.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

it('keeps the hand-written row types in step with the schema', () => {
  expectTypeOf<Same<GroupResponse, Row<'groups'>>>().toEqualTypeOf<true>()
  expectTypeOf<Same<GroupMember, Row<'group_members'>>>().toEqualTypeOf<true>()
  expectTypeOf<Same<Reaction, Row<'user_reactions'>>>().toEqualTypeOf<true>()
  expectTypeOf<Same<league_row, Row<'leagues'>>>().toEqualTypeOf<true>()
  expectTypeOf<Same<UserBan, Row<'user_bans'>>>().toEqualTypeOf<true>()
  expectTypeOf<Same<ChartAnnotation, Row<'chart_annotations'>>>().toEqualTypeOf<true>()
})
