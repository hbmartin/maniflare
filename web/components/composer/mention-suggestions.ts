import { sortBy, take, uniq, uniqBy } from 'lodash'

import type { DisplayUser } from 'common/api/user-types'
import { TRADERS_MENTION, USERNAME_IN_TEXT } from 'common/util/mentions'
import { getDisplayUsers, searchUsers } from 'web/lib/api/users'

export const MAX_SUGGESTIONS = 6
// Their ids go in a URL, so a long discussion's first commenters are enough.
const MAX_PRIORITY_MEMBERS = 50

export type MentionSuggestion = {
  /** What follows the "@": a username, or "traders". */
  id: string
  /** The Member it mentions; none for "@traders". */
  member?: DisplayUser
}

export type MentionOptions = {
  /** Suggested first, in this order: the market's creator, then who commented. */
  priorityUserIds?: string[]
  /** The Member writing, who isn't suggested. */
  selfId?: string
  /** Suggests "@traders", everyone who bet or voted. */
  offerTraders?: boolean
}

const PART_OF_USERNAME = new RegExp(`^(?:${USERNAME_IN_TEXT.source})?$`)

/** Finds who to suggest for the letters typed after "@". */
export function createMentionSuggestions(options: MentionOptions) {
  const { selfId, offerTraders } = options
  const priorityUserIds = take(uniq(options.priorityUserIds), MAX_PRIORITY_MEMBERS)

  // Loaded once, when first needed. A failure leaves the search on its own,
  // and the next letter tries again.
  let priorityMembers: Promise<DisplayUser[]> | undefined
  const loadPriorityMembers = () =>
    (priorityMembers ??= getDisplayUsers(priorityUserIds).catch(() => {
      priorityMembers = undefined
      return []
    }))

  return async (query: string): Promise<MentionSuggestion[]> => {
    // "@alice," is past the name: the list closes.
    if (!PART_OF_USERNAME.test(query)) return []
    const letters = query.toLowerCase()
    const [found, priority] = await Promise.all([
      // One more than fit, since it may find the Member writing.
      searchUsers(query, MAX_SUGGESTIONS + 1, true),
      loadPriorityMembers(),
    ])
    const members = uniqBy(
      [
        ...sortBy(priority, (member) => priorityUserIds.indexOf(member.id)).filter(
          (member) => !member.isDeactivated && member.username.toLowerCase().includes(letters)
        ),
        ...sortBy(found, (member) => !member.username.toLowerCase().startsWith(letters)),
      ],
      'id'
    ).filter((member) => member.id !== selfId)

    // Last, so that Enter doesn't pick it for someone whose name starts the same.
    const traders = offerTraders && TRADERS_MENTION.startsWith(letters)
    return [
      ...members
        .slice(0, traders ? MAX_SUGGESTIONS - 1 : MAX_SUGGESTIONS)
        .map((member) => ({ id: member.username, member })),
      ...(traders ? [{ id: TRADERS_MENTION }] : []),
    ]
  }
}
