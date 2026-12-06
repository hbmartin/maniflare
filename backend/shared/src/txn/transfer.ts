import { command } from 'shared/coordinator/commands'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { runTxn, TxnData } from './run-txn'

// One transfer of mana, run in the write coordinator, for code outside a
// command: a fee charged after a comment, a payout from a job. A User paying
// is checked to be active.
export const transferCommand = command('transfer', async (data: TxnData) =>
  createSupabaseDirectClient().tx((tx) => runTxn(tx, data))
)

export const transfer = (data: TxnData) =>
  transferCommand(data, {
    uid: data.fromType === 'USER' ? data.fromId : undefined,
  })
