import type { GroupRole } from './group'

// Written out rather than derived from the D1 schema, which imports this
// module's types (deriving would make the types circular).
/** A row of the group_members table. */
export type GroupMember = {
  group_id: string
  member_id: string
  role: GroupRole
  created_time: number | null
}
