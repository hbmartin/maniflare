import { Contract, contractPath } from 'common/contract'

import { SEO } from 'web/components/SEO'

export function ContractSEO(props: { contract: Contract; description: string }) {
  const { contract } = props
  return (
    <SEO
      title={contract.question}
      description={props.description}
      url={contractPath(contract)}
      shouldIgnore={contract.visibility !== 'public'}
    />
  )
}
