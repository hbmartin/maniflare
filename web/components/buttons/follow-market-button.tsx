import { BookmarkIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'
import { User } from 'common/user'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { Button } from 'web/components/buttons/button'
import { FollowMarketModal } from 'web/components/contract/follow-market-modal'
import { Contract } from 'common/contract'
import { track } from 'web/lib/service/analytics'
import { api } from 'web/lib/api/api'
import { BookmarkIcon as FilledBookmarkIcon } from '@heroicons/react/20/solid'
import { useRequestGeneration } from 'client-common/hooks/use-request-generation'
import { useApiSubscription } from 'client-common/hooks/use-api-subscription'

export const FollowMarketButton = (props: {
  contract: Contract
  user: User | undefined | null
  /** Just the bookmark, for the pinned toolbar; it keeps its name. */
  iconOnly?: boolean
}) => {
  const { contract, user, iconOnly } = props
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [following, setFollowing] = useState<boolean>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const userId = user?.id
  const version = useRequestGeneration(JSON.stringify([contract.id, userId]))

  useEffect(() => {
    if (!userId) return
    const current = ++version.current
    api('get-is-following-market', { contractId: contract.id })
      .then((result) => {
        if (current === version.current) setFollowing(result.following)
      })
      .catch(() => {
        if (current === version.current) setFailed(true)
      })
  }, [userId, contract.id, retry, user?.lastBetTime])

  useApiSubscription({
    topics: [`contract-follow/${contract.id}`],
    onBroadcast: (msg) => {
      if (msg.data.followerId === userId) {
        setFollowing(msg.data.follow as boolean)
        setFailed(false)
        version.current++
      }
    },
    enabled: !!user,
  })

  async function toggle() {
    if (!user || pending) return
    if (failed) {
      setFailed(false)
      setRetry((current) => current + 1)
      return
    }
    if (following == null) return
    setPending(true)
    try {
      await (following ? unfollowMarket : followMarket)(contract.id, contract.slug)
      setFollowing(!following)
      if (!following && !user.hasSeenContractFollowModal) {
        setOpen(true)
        await api('me/update', { hasSeenContractFollowModal: true })
      }
    } catch {
      // The follow helpers show the error. Keep the previous selection.
    } finally {
      setPending(false)
    }
  }

  if (!user) return null
  return (
    <>
      <Button
        size="xs"
        color={following ? 'gray-white' : 'gray-outline'}
        className={clsx(
          'min-h-11 gap-1 motion-safe:transition-transform motion-safe:enabled:hover:-translate-y-0.5 motion-safe:enabled:active:scale-[.98]',
          iconOnly ? 'min-w-11' : 'min-w-11 min-[360px]:min-w-24 sm:min-w-28'
        )}
        aria-label={
          failed ? 'Retry follow status' : following ? 'Unfollow market' : 'Follow market'
        }
        aria-pressed={following}
        disabled={pending || (following == null && !failed)}
        onClick={toggle}
      >
        {following ? (
          <FilledBookmarkIcon className="h-4 w-4" aria-hidden />
        ) : (
          <BookmarkIcon className="h-4 w-4" aria-hidden />
        )}
        {!iconOnly && (
          <span className="hidden min-[360px]:inline">
            {failed ? 'Retry' : following ? 'Following' : 'Follow'}
          </span>
        )}
      </Button>
      {open && <FollowMarketModal open setOpen={setOpen} title="Following this market" />}
    </>
  )
}

export async function unfollowMarket(contractId: string, contractSlug: string) {
  await toast.promise(api('follow-contract', { contractId, follow: false }), {
    loading: 'Unfollowing...',
    success: 'Unfollowed market',
    error: 'Failed to unfollow',
  })
  track('Unwatch Market', {
    slug: contractSlug,
  })
}

export async function followMarket(contractId: string, contractslug: string) {
  await toast.promise(api('follow-contract', { contractId, follow: true }), {
    loading: 'Following...',
    success: 'Followed market',
    error: 'Failed to follow',
  })
  track('Watch Market', {
    slug: contractslug,
  })
}
