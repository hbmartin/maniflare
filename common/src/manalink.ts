// A link that pays its claimant mana from its creator.
export type ManalinkInfo = {
  slug: string
  creatorId: string
  expiresTime: number | null
  maxUses: number | null
  amount: number
  message: string
}

export type ManalinkClaim = {
  manalinkId: string
  /** Who claimed it. */
  userId: string
  ts: number
}
