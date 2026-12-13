import assert from 'node:assert/strict'

export function seed({ sample, query }) {
  assert.match(sample.trader.id, /^[a-zA-Z0-9_-]+$/)
  query(`
    update users
    set name = 'Former Display Name',
        data = json_set(data, '$.name', 'Former Display Name')
    where id = '${sample.trader.id}'
  `)
}

export function verify({ sample, query }) {
  const [user] = query(`select data from users where id = '${sample.trader.id}'`)
  assert(!Object.hasOwn(JSON.parse(user.data), 'name'))
  const found = query("select user_id from users_fts where users_fts match 'trader'")
  assert(found.some((entry) => entry.user_id === sample.trader.id))
  assert.deepEqual(query("select user_id from users_fts where users_fts match 'Former'"), [])
}
