import { useEffect, useState } from 'react'

import { Review } from 'common/review'
import { api } from 'web/lib/api/api'

// The signed-in User's review of a market; userId is theirs, once signed in.
export function useReview(contractId: string, userId?: string) {
  const [review, setReview] = useState<Review | undefined | null>()
  useEffect(() => {
    if (!userId) return
    api('get-my-review', { contractId }).then(({ review }) => setReview(review))
  }, [userId, contractId])

  return review
}
