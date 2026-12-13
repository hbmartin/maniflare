import { api } from 'web/lib/api/api'

// The reviews of a creator, newest first.
export async function getUserReviews(userId: string) {
  return api('get-user-reviews', { userId })
}
