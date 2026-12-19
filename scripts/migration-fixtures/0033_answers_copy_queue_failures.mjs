import assert from 'node:assert/strict'

// A column with a default: a Market queued before the upgrade has failed
// no copy.

const market = 'migration-copy-queue-from'

export function seed({ query }) {
  query(
    `insert into contracts (id, data) values ('${market}', json('${JSON.stringify({
      id: market,
      slug: market,
      creatorId: 'migration-creator',
      visibility: 'public',
      mechanism: 'cpmm-multi-1',
      outcomeType: 'MULTIPLE_CHOICE',
      answers: [],
    })}'))`
  )
  query(
    `insert into answers (id, contract_id, "index", text, prob)
     values ('migration-copy-queue-moved', '${market}', 0, 'A', 0.5)`
  )
}

export function verify({ query }) {
  assert.deepEqual(
    query(`select contract_id, failures from answers_copy_queue where contract_id = '${market}'`),
    [{ contract_id: market, failures: 0 }]
  )
}
