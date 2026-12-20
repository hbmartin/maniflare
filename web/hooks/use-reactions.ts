import { Reaction, ReactionContentTypes } from 'common/reaction'

import { useBatchedGetter } from 'client-common/hooks/use-batched-getter'
import { queryHandlers } from 'web/lib/api/batch-query-handlers'

// Bets' reactions are read by BetReactions, with whose they are.
export const useReactionsOnContent = (
  contentType: Exclude<ReactionContentTypes, 'bet'>,
  contentId: string
) => {
  // ian: Batching avoids running ~40 queries on the market page with lots of comments
  const [reactions] = useBatchedGetter<Reaction[] | undefined>(
    queryHandlers,
    `${contentType}-reactions`,
    contentId,
    undefined
  )

  return reactions
}
