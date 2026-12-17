import assert from 'node:assert/strict'

// Indexes only: the rows they cover read the same before and after, and the
// reads they serve (Admin → Transactions, a market row's latest bettors)
// give the same answers.

const fixtureTxnIds = ['migration-txn-older', 'migration-txn-newer']
const newer = 2_000_000_000_000

export function seed({ sample, query }) {
  const { operator, trader } = sample
  assert.match(operator.id, /^[a-zA-Z0-9_-]+$/)
  assert.match(trader.id, /^[a-zA-Z0-9_-]+$/)
  const rows = fixtureTxnIds.map(
    (id, index) => `('${id}', ${newer - 1 + index}, '${operator.id}', 'USER', '${trader.id}',
      'USER', ${index + 1}, 'MANA_PAYMENT', json_object('description', '${id}'))`
  )
  query(
    `insert into txns (id, created_time, from_id, from_type, to_id, to_type, amount, category, data)
     values ${rows.join(', ')}`
  )
}

export function verify({ sample, query }) {
  // The newest transactions, as Admin → Transactions reads them unfiltered.
  assert.deepEqual(
    query(`select id from txns order by created_time desc, rowid desc limit 2`),
    [...fixtureTxnIds].reverse().map((id) => ({ id }))
  )
  // The market's Members who bet, newest first, as its row names them.
  const bettors = query(`
    select user_id from user_contract_metrics
    where contract_id = '${sample.contractId}' and answer_id is null
    order by data ->> '$.lastBetTime' desc, id desc
  `)
  assert(bettors.some(({ user_id }) => user_id === sample.trader.id))
  const indexes = (table) => query(`pragma index_list('${table}')`).map(({ name }) => name)
  assert(indexes('txns').includes('txns_created_time'))
  assert(indexes('user_contract_metrics').includes('user_contract_metrics_latest_bettors'))
}

export async function smoke({ sample, client }) {
  const { contractId, trader } = sample
  const txns = await client.call(`/api/v0/txns?userId=${trader.id}&limit=2`, trader.cookie)
  assert.deepEqual(
    txns.map(({ id }) => id),
    [...fixtureTxnIds].reverse()
  )
  // The trader bet on the sample market, so its row names them.
  const { details } = await client.call('/api/market-row-snapshots', trader.cookie, {
    ids: [contractId],
  })
  const row = details.find(({ id }) => id === contractId)
  assert(row?.bettors.length, 'The market row lost its latest bettors.')
}
