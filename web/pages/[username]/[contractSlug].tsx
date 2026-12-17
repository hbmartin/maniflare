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
type MarketPageProps = MaybeAuthedContractParams & { auth?: User }

export const getServerSideProps = withServerApi<MarketPageProps>(async (ctx, api) => {
  const [contract, auth] = await Promise.all([
    api('get-contract', { slug: String(ctx.params?.contractSlug) }),
    api('me', {}).catch(() => undefined),
  ])
  const signedIn = auth ? { auth } : {}

  if (contract.deleted) return { props: { state: 'deleted', ...signedIn } }

  return {
    props: {
      state: 'authed',
      seoDescription: getSeoDescription(contract),
      params: removeUndefinedProps(await getContractParams(contract, api)),
      ...signedIn,
    },
  }
})

export default function ContractPage(props: MaybeAuthedContractParams) {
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
    <NonPrivateContractPage contractParams={props.params} seoDescription={props.seoDescription} />
  )
}

function NonPrivateContractPage(props: { contractParams: ContractParams; seoDescription: string }) {
  const { contract } = props.contractParams

  if (!contract) {
    return <Custom404 customText="This market couldn’t be loaded. Try again in a moment." />
  }

  return (
    <Page trackPageView={false} width="wide">
      <ContractSEO contract={contract} description={props.seoDescription} />
      <ContractPageContent key={contract.id} {...props.contractParams} />
    </Page>
  )
}
