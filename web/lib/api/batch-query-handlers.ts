import {
  BatchQueryParams,
  QueryHandlers,
} from 'client-common/hooks/use-batched-getter'
import { api } from 'web/lib/api/api'
import { getDisplayUsers } from 'web/lib/api/users'

export const queryHandlers: QueryHandlers = {
  markets: async ({ ids }: BatchQueryParams) => {
    return await api('markets-by-ids', { ids: Array.from(ids) })
  },
  'comment-reactions': async ({ ids }: BatchQueryParams) =>
    await api('comment-reactions', {
      contentIds: Array.from(ids),
      contentType: 'comment',
    }),
  'contract-reactions': async ({ ids }: BatchQueryParams) =>
    await api('comment-reactions', {
      contentIds: Array.from(ids),
      contentType: 'contract',
    }),

  // The markets among ids the User holds shares in.
  'contract-metrics': async ({ ids, userId }: BatchQueryParams) => {
    if (!userId) return []
    return await api('get-held-market-ids', {
      userId,
      contractIds: Array.from(ids),
    })
  },
  user: async ({ ids }: BatchQueryParams) => {
    return await getDisplayUsers(Array.from(ids))
  },
  users: async ({ ids }: BatchQueryParams) => {
    const userIds = Array.from(ids).flatMap((id) => id.split(','))
    return await getDisplayUsers(userIds)
  },
}
