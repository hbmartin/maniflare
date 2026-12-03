import { Contract, contractPath } from 'common/contract'
import { getSeoDescription } from 'common/contract-seo'

import { SEO } from 'web/components/SEO'

export function ContractSEO(props: { contract: Contract }) {
  const { contract } = props
  return (
    <SEO
      title={contract.question}
      description={getSeoDescription(contract)}
      url={contractPath(contract)}
      shouldIgnore={contract.visibility !== 'public'}
    />
  )
}
