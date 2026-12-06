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

export type ReactionContentTypes = 'contract' | 'comment'
export type ReactionType = 'like' | 'dislike'

// export type ReactionTypes = 'like'
