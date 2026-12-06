import { useEffect } from 'react'
import { orderBy } from 'lodash'

import { Group } from 'common/group'
import { User } from 'common/user'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { api } from 'web/lib/api/api'

export function useTrendingTopics(limit: number, persistKey?: string) {
  const [results, setResults] = usePersistentLocalState<Group[] | undefined>(
    undefined,
    persistKey ?? 'trending-topics'
  )

  useEffect(() => {
    api('trending-topics', { limit }).then(setResults)
  }, [])

  return results
}

// The trending Topics the User follows.
export function useUserTrendingTopics(
  user: User | undefined | null,
  limit: number
) {
  const [results, setResults] = usePersistentLocalState<Group[] | undefined>(
    undefined,
    'trending-topics-' + (user?.id ?? '')
  )

  useEffect(() => {
    if (!user) return
    api('get-followed-groups', { userId: user.id }).then(({ groups }) => {
      if (!groups.length) return
      setResults(
        orderBy(
          groups.filter((g) => g.importanceScore > 0.3),
          (g) => g.importanceScore,
          'desc'
        ).slice(0, limit)
      )
    })
  }, [user?.id])

  return results
}
