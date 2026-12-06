import { APIError } from 'common/api/utils'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getContractsDirect } from 'shared/supabase/contracts'
import { APIHandler } from './helpers/endpoint'

export const getContract: APIHandler<'get-contract'> = async (props) => {
  const pg = createSupabaseDirectClient()
  const contractId =
    'contractId' in props
      ? props.contractId
      : (
          await pg.oneOrNone<{ id: string }>(
            `select id from contracts where slug = $1`,
            [props.slug]
          )
        )?.id
  const [contract] = contractId
    ? await getContractsDirect([contractId], pg)
    : []
  if (!contract) throw new APIError(404, 'Market not found')
  return contract
}
