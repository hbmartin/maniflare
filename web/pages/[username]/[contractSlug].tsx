import Link from 'next/link'

import { MarketPageDetails } from 'common/api/market-page'
import { ContractParams, MaybeAuthedContractParams } from 'common/contract'
import { getSeoDescription } from 'common/contract-seo'
import { getContractParams } from 'common/contract-params'
import type { User } from 'common/user'
import { removeUndefinedProps } from 'common/util/object'
import { ContractPageContent } from 'web/components/contract/contract-page'
import { ContractSEO } from 'web/components/contract/contract-seo'
import { Page } from 'web/components/layout/page'
import { SEO } from 'web/components/SEO'
import { withServerApi } from 'web/lib/api/server-api'
import type { SeededContractMetrics } from 'web/hooks/use-saved-contract-metrics'
import Custom404 from '../404'

// The signed-in Member comes with the page, so what depends on them (the
// Manage menu, their position, their result) renders on the server rather
// than popping in. If a read fails, the browser loads it as before.
// The page's details (API bets, and once resolved its results) come with it
// too; if that read fails, the browser reads them.
type MarketPageProps = MaybeAuthedContractParams & {
  auth?: User
  details?: MarketPageDetails
  myMetrics?: SeededContractMetrics
}

// Old profile pages that now live elsewhere. They redirect from this route, so
// a more specific one (/topic/calibration, /club/calibration) still wins.
// Market slugs can't take these names (PROFILE_PAGE_SLUGS in create-market).
const MOVED_PROFILE_PAGES: Record<
  string,
  { to: (username: string) => string; permanent: boolean }
> = {
  calibration: { to: (username) => `/${username}/performance`, permanent: true },
  portfolio: { to: (username) => `/${username}`, permanent: false },
}

export const getServerSideProps = withServerApi<MarketPageProps>(async (ctx, api) => {
  const slug = String(ctx.params?.contractSlug)
  const moved = Object.hasOwn(MOVED_PROFILE_PAGES, slug) ? MOVED_PROFILE_PAGES[slug] : undefined
  if (moved) {
    const username = encodeURIComponent(String(ctx.params?.username))
    const query = ctx.resolvedUrl.includes('?')
      ? ctx.resolvedUrl.slice(ctx.resolvedUrl.indexOf('?'))
      : ''
    return { redirect: { destination: moved.to(username) + query, permanent: moved.permanent } }
  }
  const [contract, auth] = await Promise.all([
    api('get-contract', { slug }),
    api('me', {}).catch(() => undefined),
  ])
  const signedIn = auth ? { auth } : {}

  if (contract.deleted) return { props: { state: 'deleted', ...signedIn } }

  const [params, details, metrics] = await Promise.all([
    getContractParams(contract, api),
    api('market/:id/page-details', { id: contract.id }).catch(() => undefined),
    auth
      ? api('market/:id/positions', { id: contract.id, userId: auth.id }).catch(() => undefined)
      : undefined,
  ])
  const myMetrics: SeededContractMetrics | undefined =
    auth && metrics
      ? {
          userId: auth.id,
          resolution: contract.resolution ?? null,
          resolutionTime: contract.resolutionTime ?? null,
          metrics,
        }
      : undefined
  return {
    props: {
      state: 'authed',
      seoDescription: getSeoDescription(contract),
      params: removeUndefinedProps(params),
      ...(details && { details }),
      ...(myMetrics && { myMetrics }),
      ...signedIn,
    },
  }
})

export default function ContractPage(props: MarketPageProps) {
  if (props.state === 'deleted') {
    return (
      <Page trackPageView={false}>
        <SEO title="Market deleted" description="This market was deleted." />
        <div className="flex h-[50vh] flex-col items-center justify-center gap-3 text-center">
          <h1 className="text-ink-1000 text-2xl font-bold">Market deleted</h1>
          <Link href="/" className="text-primary-700 font-semibold hover:underline">
            Back to markets
          </Link>
        </div>
      </Page>
    )
  }

  return (
    <NonPrivateContractPage
      contractParams={props.params}
      seoDescription={props.seoDescription}
      details={props.details}
      myMetrics={props.myMetrics}
    />
  )
}

function NonPrivateContractPage(props: {
  contractParams: ContractParams
  seoDescription: string
  details: MarketPageDetails | undefined
  myMetrics: SeededContractMetrics | undefined
}) {
  const { contract } = props.contractParams

  if (!contract) {
    return <Custom404 customText="This market couldn’t be loaded. Try again in a moment." />
  }

  return (
    <Page trackPageView={false} width="wide">
      <ContractSEO contract={contract} description={props.seoDescription} />
      <ContractPageContent
        key={contract.id}
        {...props.contractParams}
        details={props.details}
        myMetrics={props.myMetrics}
      />
    </Page>
  )
}
