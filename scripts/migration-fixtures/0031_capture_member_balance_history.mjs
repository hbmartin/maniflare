import assert from 'node:assert/strict'

export function seed() {
  // Capture starts after the migration, once the candidate Worker is serving.
}

export function verify({ sample, query }) {
  const { id } = sample.trader
  assert.match(id, /^[a-zA-Z0-9_-]+$/)
  assert.deepEqual(query('select cutover_at, framed from balance_history_state'), [
    { cutover_at: null, framed: 0 },
  ])

  const time = Date.now()
  query(`update balance_history_state set cutover_at = ${time}, last_time = ${time} where id = 1`)
  const [original] = query(`select balance from users where id = '${id}'`)
  assert.deepEqual(
    query(`select balance, effective_time from member_balance_history where user_id = '${id}'`),
    [{ balance: original.balance, effective_time: time }]
  )

  // An older Worker may still write after the migration or a rollback.
  query(`update users set balance = balance + 1 where id = '${id}'`)
  assert.equal(
    query(
      `select balance from member_balance_history where user_id = '${id}' order by id desc limit 1`
    )[0].balance,
    null
  )
}
