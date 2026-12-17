import { MarketPageDetails } from 'common/api/market-page'
import { ContractParams, MaybeAuthedContractParams } from 'common/contract'
import { getSeoDescription } from 'common/contract-seo'
import { getContractParams } from 'common/contract-params'
import type { User } from 'common/user'
import { removeUndefinedProps } from 'common/util/object'
import { ContractPageContent } from 'web/components/contract/contract-page'
import { ContractSEO } from 'web/components/contract/contract-seo'
import { Page } from 'web/components/layout/page'
import { Title } from 'web/components/widgets/title'
import { withServerApi } from 'web/lib/api/server-api'
import Custom404 from '../404'

// The signed-in Member comes with the page, so what depends on them (the
// Manage bar, their position) renders on the server rather than popping in.
// If that read fails, the browser loads them as before.
// The page's details (API bets, and once resolved its results) come with it
// too; if that read fails, the browser reads them.
type MarketPageProps = MaybeAuthedContractParams & { auth?: User; details?: MarketPageDetails }

export const getServerSideProps = withServerApi<MarketPageProps>(async (ctx, api) => {
  const [contract, auth] = await Promise.all([
    api('get-contract', { slug: String(ctx.params?.contractSlug) }),
    api('me', {}).catch(() => undefined),
  ])
  const signedIn = auth ? { auth } : {}

  if (contract.deleted) return { props: { state: 'deleted', ...signedIn } }

  const [params, details] = await Promise.all([
    getContractParams(contract, api),
    api('market/:id/page-details', { id: contract.id }).catch(() => undefined),
  ])
  return {
    props: {
      state: 'authed',
      seoDescription: getSeoDescription(contract),
      params: removeUndefinedProps(params),
      ...(details && { details }),
      ...signedIn,
    },
  }
})

export default function ContractPage(props: MarketPageProps) {
  if (props.state === 'deleted') {
    return (
      <Page trackPageView={false}>
        <div className="flex h-[50vh] flex-col items-center justify-center">
          <Title>Market deleted</Title>
        </div>
      </Page>
    )
  }

  return (
    <NonPrivateContractPage
      contractParams={props.params}
      seoDescription={props.seoDescription}
      details={props.details}
    />
  )
}

function NonPrivateContractPage(props: {
  contractParams: ContractParams
  seoDescription: string
  details: MarketPageDetails | undefined
}) {
  const { contract } = props.contractParams

  if (!contract) {
    return <Custom404 customText="This market couldn’t be loaded. Try again in a moment." />
  }

  // TODO(Stage 4 merge): Part F's <Page width="wide">, the market page's width.
  return (
    <Page trackPageView={false}>
      <ContractSEO contract={contract} description={props.seoDescription} />
      <ContractPageContent key={contract.id} {...props.contractParams} details={props.details} />
    </Page>
  )
}
