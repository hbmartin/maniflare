import { ratingFromReviewerAverages } from 'common/review'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// Reviews of a creator's markets, and the rating they add up to.

export const getUserRating: APIHandler<'get-user-rating'> = async ({
  userId,
}) => {
  const [byReviewer, [{ count, average }]] =
    await createSupabaseDirectClient().multi(
      `select avg(rating) as average from reviews
       where vendor_id = $1 group by reviewer_id;
       select count(*) as count, avg(rating) as average from reviews
       where vendor_id = $1;`,
      [userId]
    )
  return {
    count,
    rating: ratingFromReviewerAverages(byReviewer.map((r) => r.average)),
    averageRating: average,
  }
}

export const getUserReviews: APIHandler<'get-user-reviews'> = async ({
  userId,
}) =>
  createSupabaseDirectClient().manyOrNone(
    `select * from reviews where vendor_id = $1 order by created_time desc`,
    [userId]
  )

export const getMyReview: APIHandler<'get-my-review'> = async (
  { contractId },
  auth
) => ({
  review: await createSupabaseDirectClient().oneOrNone(
    `select * from reviews where market_id = $1 and reviewer_id = $2`,
    [contractId, auth.uid]
  ),
})
