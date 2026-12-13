import { Answer } from 'common/answer'

import { DisplayUser } from 'web/lib/api/users'

import { useBatchedGetter } from 'client-common/hooks/use-batched-getter'
import { queryHandlers } from 'web/lib/api/batch-query-handlers'

export function useDisplayUserById(userId: string | undefined) {
  const [user] = useBatchedGetter<DisplayUser | undefined>(
    queryHandlers,
    'user',
    userId ?? '_',
    undefined,
    !!userId
  )
  return user
}

export function useUsers(userIds: string[]) {
  const [users] = useBatchedGetter<(DisplayUser | null)[] | undefined>(
    queryHandlers,
    'users',
    userIds.join(','),
    undefined,
    userIds.length > 0
  )
  return users
}

export function useDisplayUserByIdOrAnswer(answer: Answer) {
  const userId = answer.userId
  return useDisplayUserById(userId)
}
