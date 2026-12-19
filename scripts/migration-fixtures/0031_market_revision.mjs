import assert from 'node:assert/strict'

// A column with a default: every market, the one bet on before the upgrade
// included, starts at revision 0, and the candidate's next bet advances it.

export function seed({ query }) {
  assert.ok(query('select count(*) as count from contracts')[0].count > 0)
}

export function verify({ sample, query }) {
  assert.deepEqual(query('select count(*) as count from contracts where revision != 0'), [
    { count: 0 },
  ])
  assert.deepEqual(query(`select revision from contracts where id = '${sample.contractId}'`), [
    { revision: 0 },
  ])
}

export async function smoke({ sample, phase, client }) {
  // The previous Worker neither reads nor writes the column.
  if (phase !== 'candidate') return
  // The read a market page makes, which carries the revision.
  const read = async () => {
    const [market] = await client.call(
      `/api/markets-by-ids?ids[]=${sample.contractId}`,
      sample.trader.cookie
    )
    return market
  }
  const before = await read()
  assert.equal(typeof before.revision, 'number')
  await client.placeBet(sample.trader, sample.contractId)
  const after = await read()
  assert.equal(after.revision, before.revision + 1)
}
