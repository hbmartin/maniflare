import assert from 'node:assert/strict'

// A table kept by triggers on answers, seeded with every market that has
// answers: the job rebuilds each copy once, then those written to since.

const market = 'migration-copy-queue-market'
const answer = 'migration-copy-queue-answer'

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
     values ('${answer}', '${market}', 0, 'A', 0.5)`
  )
}

export function verify({ query }) {
  const queued = () =>
    query(`select contract_id, writes from answers_copy_queue where contract_id = '${market}'`)
  assert.deepEqual(queued(), [{ contract_id: market, writes: 1 }])
  assert.deepEqual(
    query(
      `select name from sqlite_master
       where type = 'trigger' and tbl_name = 'answers' and name like 'answers_copy_queue_%'
       order by name`
    ),
    [
      { name: 'answers_copy_queue_delete' },
      { name: 'answers_copy_queue_insert' },
      { name: 'answers_copy_queue_update' },
    ]
  )
  // A write to the answer counts.
  query(`update answers set prob = 0.6 where id = '${answer}'`)
  assert.deepEqual(queued(), [{ contract_id: market, writes: 2 }])
}
