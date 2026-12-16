import { ContractParams, MaybeAuthedContractParams } from 'common/contract'
import { getSeoDescription } from 'common/contract-seo'
import { getContractParams } from 'common/contract-params'
import { removeUndefinedProps } from 'common/util/object'
import { ContractPageContent } from 'web/components/contract/contract-page'
import { ContractSEO } from 'web/components/contract/contract-seo'
import { Page } from 'web/components/layout/page'
import { Title } from 'web/components/widgets/title'
import { withServerApi } from 'web/lib/api/server-api'
import Custom404 from '../404'

export const getServerSideProps = withServerApi<MaybeAuthedContractParams>(async (ctx, api) => {
  const contract = await api('get-contract', {
    slug: String(ctx.params?.contractSlug),
  })

  if (contract.deleted) return { props: { state: 'deleted' } }

  return {
    props: {
      state: 'authed',
      seoDescription: getSeoDescription(contract),
      params: removeUndefinedProps(await getContractParams(contract, api)),
    },
  }
})

export default function ContractPage(props: MaybeAuthedContractParams) {
  if (props.state === 'deleted') {
    return (
      <Page trackPageView={false}>
        <div className="flex h-[50vh] flex-col items-center justify-center">
          <Title>Question deleted</Title>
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
    <Page trackPageView={false}>
      <ContractSEO contract={contract} description={props.seoDescription} />
      <ContractPageContent key={contract.id} {...props.contractParams} />
    </Page>
  )
}
