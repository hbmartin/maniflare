import type { JSONContent } from '@tiptap/core'

// A User's review of a market's creator, after the market resolves.
export type Review = {
  reviewer_id: string
  market_id: string
  vendor_id: string
  rating: number
  content: JSONContent | null
  created_time: number
}

export type UserRating = {
  /** How many reviews the User has received. */
  count: number
  /** Out of 5, shrunk toward the middle for Users with few reviews. */
  rating: number
  /** The plain average of every review, or null without any. */
  averageRating: number | null
}

/**
 * A creator's rating from the average rating each reviewer gave them: the
 * lower bound of the 95% Wilson interval of reviewers who average 4 stars or
 * more, counting 5 such reviewers up front, squashed onto 0 to 5 by a
 * sigmoid. https://www.evanmiller.org/how-not-to-sort-by-average-rating.html
 */
export function ratingFromReviewerAverages(averages: number[]) {
  const positive = 5 + averages.filter((a) => a >= 4).length
  const negative = averages.filter((a) => a < 4).length
  const n = positive + negative
  const lowerBound =
    (positive + 1.9208) / n -
    (1.96 * Math.sqrt((positive * negative) / n + 0.9604)) / n
  const score = lowerBound / (1 + 3.8416 / n)
  return 5 / (1 + Math.pow(2.71828, -10 * (score - 0.5)))
}
