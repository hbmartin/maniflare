import type { Contract } from 'common/contract'
import { format } from 'shared/db/format'
import type { SupabaseTransaction } from 'shared/supabase/init'

// A market's revision (Contract.revision) orders what a page reads of the
// market and what it hears. Each command in the write coordinator that a page
// hears of reads the market, writes the next revision with its other writes,
// in the same batch, and broadcasts with it. The coordinator runs one command
// at a time and nothing else writes the revision, so the read's revision plus
// one is exact. Writes outside the coordinator leave it alone and broadcast
// without one: see dev-docs/adr/0009-market-revision.md.

/** The revision a command writes on the market it read. */
export const nextMarketRevision = (market: Pick<Contract, 'revision'>) => (market.revision ?? 0) + 1

/** The statement that writes it, for a command's batch. */
export const marketRevisionQuery = (marketId: string, revision: number) =>
  format(`update contracts set revision = $2 where id = $1`, [marketId, revision])

/** Stages the next revision of the market a transaction read, and returns it. */
export const advanceMarketRevision = async (
  tx: SupabaseTransaction,
  market: Pick<Contract, 'id' | 'revision'>
) => {
  const revision = nextMarketRevision(market)
  await tx.none(marketRevisionQuery(market.id, revision))
  return revision
}
