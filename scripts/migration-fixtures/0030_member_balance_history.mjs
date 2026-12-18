import assert from 'node:assert/strict'

export function seed() {
  // The rehearsal's existing Member and Bet are the inputs to the new schema.
}

export function verify({ sample, query }) {
  assert.match(sample.trader.id, /^[a-zA-Z0-9_-]+$/)
  assert.equal(query(`select count(*) as n from users where id = '${sample.trader.id}'`)[0].n, 1)
  assert.equal(query('select count(*) as n from member_balance_history')[0].n, 0)
}
