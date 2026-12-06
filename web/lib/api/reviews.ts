import { api } from 'web/lib/api/api'

export type { Review } from 'common/review'

// A creator's rating: how many reviews, the shrunk rating and the average.
export async function getUserRating(userId: string) {
  return api('get-user-rating', { userId })
}

export async function getAverageUserRating(userId: string) {
  return (await getUserRating(userId)).averageRating
}

// The reviews of a creator, newest first.
export async function getUserReviews(userId: string) {
  return api('get-user-reviews', { userId })
}
