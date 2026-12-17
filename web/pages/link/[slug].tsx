import Link from 'next/link'
import { useMemo, useState } from 'react'

import type { APIResponse } from 'common/api/schema'
import { formatMoney } from 'common/util/format'
import { Button } from 'web/components/buttons/button'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { ManalinkCard } from 'web/components/manalink-card'
import { SEO } from 'web/components/SEO'
import { useNowAtDeadlines } from 'web/hooks/use-now-at-deadlines'
import { useUser } from 'web/hooks/use-user'
import { claimManalink } from 'web/lib/api/api'
import { withServerApi } from 'web/lib/api/server-api'

type ManaLink = APIResponse<'get-manalink'>

export const getServerSideProps = withServerApi(async (ctx, api) => {
  const link = await api('get-manalink', { slug: String(ctx.params?.slug) })
  return { props: { link } }
})

export default function ClaimPage({ link }: { link: ManaLink }) {
  return <Claim key={link.slug} link={link} />
}

function Claim({ link }: { link: ManaLink }) {
  const user = useUser()
  const [claiming, setClaiming] = useState(false)
  const [claimed, setClaimed] = useState(false)
  const [error, setError] = useState<string>()
  const { expiresTime, maxUses, numClaims, amount } = link
  const deadlines = useMemo(() => (expiresTime === null ? [] : [expiresTime]), [expiresTime])
  const now = useNowAtDeadlines(deadlines)

  function unavailable(time: number) {
    if (claimed) return `You received ${formatMoney(amount)}.`
    if (link.claimedByMe) return 'You already claimed this link.'
    if (link.creatorId === user?.id)
      return 'You can share this link, but you can’t claim it yourself.'
    if (expiresTime !== null && expiresTime <= time) return 'This link has expired.'
    if (maxUses !== null && maxUses <= numClaims)
      return 'All the mana on this link has been claimed.'
  }

  const claim = async () => {
    if (!user || claiming || unavailable(Date.now())) return
    setClaiming(true)
    setError(undefined)
    try {
      await claimManalink({ slug: link.slug })
      setClaimed(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t claim this link. Please try again.')
    } finally {
      setClaiming(false)
    }
  }
  const status = unavailable(now)
  const title = status ? 'Mana link' : 'Claim ' + formatMoney(amount)
  return (
    <Page trackPageView="manalink slug page">
      <SEO title={title} description="Check and claim a mana link." url={'/link/' + link.slug} />
      <div className="w-full max-w-md px-4 lg:px-8">
        <PageHeader title={title} />
        <ManalinkCard info={link} numClaims={numClaims + Number(claimed)} />
        <p role="status" className="mb-3">
          {status ?? 'Select Claim to add this mana to your balance.'}
        </p>
        {error && (
          <p role="alert" className="text-error mb-3">
            {error}
          </p>
        )}
        {status ? (
          <Link
            href="/me/bets"
            className="text-primary-700 inline-flex min-h-11 items-center font-semibold underline"
          >
            View balance
          </Link>
        ) : (
          <Button onClick={claim} disabled={claiming || !user} loading={claiming} size="lg">
            Claim {formatMoney(amount)}
          </Button>
        )}
      </div>
    </Page>
  )
}
