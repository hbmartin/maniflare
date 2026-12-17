import { Contract, contractPath } from 'common/contract'
import { instanceOrigin } from 'common/instance-origin'
import { getMarketBanner } from 'common/market-banner'

import { SEO } from 'web/components/SEO'

export function ContractSEO(props: { contract: Contract; description: string }) {
  const { contract } = props
  const image =
    contract.visibility === 'public'
      ? getMarketBanner(contract.id, contract.coverImageUrl, instanceOrigin())?.url
      : undefined
  return (
    <SEO
      title={contract.question}
      description={props.description}
      url={contractPath(contract)}
      image={image}
      shouldIgnore={contract.visibility !== 'public'}
    />
  )
}
