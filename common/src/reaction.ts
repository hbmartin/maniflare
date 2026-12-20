// Written out rather than derived from the D1 schema, which imports this
// module's types (deriving would make the types circular).
/** A row of the user_reactions table. */
export type Reaction = {
  user_id: string
  reaction_id: string
  content_id: string
  content_type: string
  content_owner_id: string
  reaction_type: string
  created_time: number
}

export type ReactionContentTypes = 'contract' | 'comment' | 'bet'
export type ReactionType = 'like' | 'dislike' | BetReactionType

/** The reactions a Member can leave on someone's bet: one each, at most. */
export const BET_REACTIONS = {
  fire: '🔥',
  clown: '🤡',
  brain: '🧠',
  salute: '🫡',
} as const
export type BetReactionType = keyof typeof BET_REACTIONS
export const BET_REACTION_TYPES = Object.keys(BET_REACTIONS) as BetReactionType[]
