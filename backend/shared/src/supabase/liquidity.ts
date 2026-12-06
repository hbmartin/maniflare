import { LiquidityProvision } from 'common/liquidity-provision'
import { removeUndefinedProps } from 'common/util/object'
import { randomString } from 'common/util/random'
import { insertSql } from 'shared/db/write'
import { SupabaseDirectClient } from './init'

/**
 * Records a liquidity provision and returns it. Staged in a transaction, so
 * it needs nothing read back.
 */
export const insertLiquidity = async (
  pg: SupabaseDirectClient,
  liquidity: Omit<LiquidityProvision, 'id'>
): Promise<LiquidityProvision> => {
  const doc = removeUndefinedProps({ id: randomString(), ...liquidity })
  await pg.runStatements(
    insertSql('contract_liquidity', [
      { liquidity_id: doc.id, contract_id: doc.contractId, data: doc },
    ])
  )
  return doc as LiquidityProvision
}
