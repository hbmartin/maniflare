import assert from 'node:assert/strict'

const cutoff = 2_000_000_000_000
const fixtureIds = ['migration-badge-old', 'migration-badge-seen', 'migration-badge-unseen']

export function seed({ sample, query }) {
  const userId = sample.trader.id
  assert.match(userId, /^[a-zA-Z0-9_-]+$/)
  const rows = fixtureIds.map((id, index) => {
    const time = cutoff + index
    const seen = index === 1 ? 'true' : 'false'
    return `('${userId}', '${id}', json_object(
      'id', '${id}', 'userId', '${userId}', 'createdTime', ${time},
      'isSeen', json('${seen}'), 'reason', 'comment_on_your_contract', 'sourceContractId', '${id}'
    ))`
  })
  query('insert into user_notifications (user_id, notification_id, data) values ' + rows.join(', '))
}

export function verify({ sample, query }) {
  const rows = query(`
    select notification_id as id, data ->> 'isSeen' as seen
    from user_notifications
    where user_id = '${sample.trader.id}' and notification_id like 'migration-badge-%'
    order by notification_id
  `)
  assert.deepEqual(
    rows,
    fixtureIds.map((id, index) => ({ id, seen: Number(index === 1) }))
  )
  assert(
    query("pragma index_list('user_notifications')").some(
      ({ name }) => name === 'user_notifications_unseen_created'
    )
  )
}

export async function smoke({ sample, phase, client }) {
  const url = '/api/get-unseen-notifications'
  const rows = await client.call(url, sample.trader.cookie)
  assert.deepEqual(
    rows
      .map(({ id }) => id)
      .filter((id) => fixtureIds.includes(id))
      .sort(),
    [fixtureIds[0], fixtureIds[2]]
  )
  if (phase === 'candidate') {
    assert.deepEqual(
      await client.call(`${url}?mode=count&seenAfter=${cutoff}&timeZone=UTC`, sample.trader.cookie),
      { count: 1 }
    )
  }
}
