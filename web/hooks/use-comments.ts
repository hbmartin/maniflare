import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { ContractComment } from 'common/comment'
import { groupBy, sortBy, uniqBy } from 'lodash'
import { useEffect, useState } from 'react'
import { api } from 'web/lib/api/api'

export function useNumContractComments(contractId: string) {
  const [numComments, setNumComments] = useState<number>(0)

  useEffect(() => {
    if (contractId) {
      api('comment-count', { contractId }).then(({ count }) =>
        setNumComments(count)
      )
    }
  }, [contractId])

  return numComments
}

export function useCommentsOnContract(contractId: string) {
  const [comments, setComments] = useState<ContractComment[] | undefined>(
    undefined
  )
  useEffect(() => {
    api('comments', { contractId }).then((comments) => {
      setComments(comments)
    })
  }, [contractId])
  return comments
}

/** The comment, null if it can't be loaded, undefined while loading or with no id. */
export function useCommentOnContract(commentId: string | null | undefined) {
  const [comment, setComment] = useState<ContractComment | undefined | null>(
    undefined
  )
  useEffect(() => {
    setComment(undefined)
    if (!commentId) return
    let cancelled = false
    api('get-comment', { commentId })
      .then((loaded) => {
        if (!cancelled) setComment(loaded)
      })
      .catch(() => {
        if (!cancelled) setComment(null)
      })
    return () => {
      cancelled = true
    }
  }, [commentId])
  return commentId ? comment : undefined
}

export const useSubscribeGlobalComments = () => {
  const [newComments, setNewComments] = usePersistentInMemoryState<
    ContractComment[]
  >([], 'global-new-comments')

  useApiSubscription({
    topics: [`global/new-comment`],
    onBroadcast: (msg) => {
      const newComment = msg.data.comment as ContractComment
      setNewComments((currentComments) =>
        sortBy(uniqBy([...currentComments, newComment], 'id'), 'createdTime')
      )
    },
  })

  return newComments
}

export const useGlobalComments = (limit: number) => {
  const [comments, setComments] = usePersistentInMemoryState<
    ContractComment[] | undefined
  >(undefined, `global-comments-${limit}`)

  // The newest public comments.
  useEffect(() => {
    api('get-site-activity', { types: ['comments'], limit }).then(
      ({ comments }) => setComments(comments.filter((c) => !c.deleted))
    )
  }, [limit])

  return comments
}

export const useCommentThreads = (
  contractId: string,
  limit: number,
  disabled: boolean
) => {
  const [threads, setThreads] = useState<
    { parent: ContractComment; replies: ContractComment[] }[]
  >([])
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)

  const loadMore = async () => {
    if (loading) return
    setLoading(true)
    const { parentComments, replyComments } = await api('comment-threads', {
      contractId,
      limit,
      page,
    })
    const repliesByParent = groupBy(replyComments, 'replyToCommentId')
    const newThreads = parentComments.map((p) => ({
      parent: p,
      replies: repliesByParent[p.id] ?? [],
    }))
    setThreads((t) => [...t, ...newThreads])
    setPage((p) => p + 1)
    setLoading(false)
  }

  useEffect(() => {
    if (disabled) return
    loadMore()
  }, [contractId, disabled])

  return { threads, loadMore, loading, page }
}
