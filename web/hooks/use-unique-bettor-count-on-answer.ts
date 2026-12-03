import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useEffect } from 'react'
import { api } from 'web/lib/api/api'

export const useUniqueBettorCountOnAnswer = (
  contractId: string,
  answerId: string | undefined
) => {
  const [uniqueAnswerBettorCount, setUniqueAnswerBettorCount] =
    usePersistentInMemoryState<number>(
      0,
      'uniqueAnswerBettorCount-' + contractId + '-' + answerId
    )
  useEffect(() => {
    if (answerId)
      api('market/:id/position-counts', { id: contractId }).then((counts) =>
        setUniqueAnswerBettorCount(counts.answers[answerId]?.total ?? 0)
      )
  }, [answerId])
  return uniqueAnswerBettorCount
}
