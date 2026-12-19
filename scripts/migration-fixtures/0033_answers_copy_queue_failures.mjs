import assert from 'node:assert/strict'

// A column with a default, and the queue's triggers again: an answer without
// a market can be written, and one moved queues both markets.

const from = 'migration-copy-queue-from'
const to = 'migration-copy-queue-to'
const answer = 'migration-copy-queue-moved'
const orphan = 'migration-copy-queue-orphan'

const market = (id) =>
  JSON.stringify({
    id,
    slug: id,
    creatorId: 'migration-creator',
    visibility: 'public',
    mechanism: 'cpmm-multi-1',
    outcomeType: 'MULTIPLE_CHOICE',
    answers: [],
  })

export function seed({ query }) {
  query(`insert into contracts (id, data) values ('${from}', json('${market(from)}'))`)
  query(`insert into contracts (id, data) values ('${to}', json('${market(to)}'))`)
  query(
    `insert into answers (id, contract_id, "index", text, prob)
     values ('${answer}', '${from}', 0, 'A', 0.5)`
  )
}

export function verify({ query }) {
  const queued = () =>
    query(
      `select contract_id, failures from answers_copy_queue
       where contract_id in ('${from}', '${to}') order by contract_id`
    )
  assert.deepEqual(queued(), [{ contract_id: from, failures: 0 }])
  assert.deepEqual(
    query(
      `select name from sqlite_master
       where type = 'trigger' and tbl_name = 'answers' and name like 'answers_copy_queue_%'
       order by name`
    ),
    [
      { name: 'answers_copy_queue_delete' },
      { name: 'answers_copy_queue_insert' },
      { name: 'answers_copy_queue_move' },
      { name: 'answers_copy_queue_update' },
    ]
  )

  query(`delete from answers_copy_queue where contract_id in ('${from}', '${to}')`)
  query(`update answers set contract_id = '${to}' where id = '${answer}'`)
  assert.deepEqual(queued(), [
    { contract_id: from, failures: 0 },
    { contract_id: to, failures: 0 },
  ])

  // An answer without a market: written, edited and deleted.
  const before = query(`select count(*) as count from answers_copy_queue`)
  query(`insert into answers (id, contract_id, "index", text) values ('${orphan}', null, 0, 'O')`)
  query(`update answers set text = 'P' where id = '${orphan}'`)
  query(`delete from answers where id = '${orphan}'`)
  assert.deepEqual(query(`select count(*) as count from answers_copy_queue`), before)
}
