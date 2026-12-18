import assert from 'node:assert/strict'

// A column with a default: every answer, resolved or open, reads as it did,
// at resolution revision 0.

const fixtureAnswers = [
  { id: 'migration-answer-open', index: 0, resolution: null, time: null },
  { id: 'migration-answer-resolved', index: 1, resolution: 'YES', time: 2_000_000_000_000 },
]

const quoted = (value) => (value == null ? 'null' : `'${value}'`)

export function seed({ sample, query }) {
  assert.match(sample.contractId, /^[a-zA-Z0-9_-]+$/)
  const rows = fixtureAnswers.map(
    ({ id, index, resolution, time }) =>
      `('${id}', '${sample.contractId}', ${index}, '${id}', ${quoted(resolution)}, ${time ?? 'null'})`
  )
  query(
    `insert into answers (id, contract_id, "index", text, resolution, resolution_time)
     values ${rows.join(', ')}`
  )
}

export function verify({ query }) {
  assert.deepEqual(
    query(`
      select id, "index", text, resolution, resolution_time as time, resolution_revision as revision
      from answers where id like 'migration-answer-%' order by "index"
    `),
    fixtureAnswers.map(({ id, index, resolution, time }) => ({
      id,
      index,
      text: id,
      resolution,
      time,
      revision: 0,
    }))
  )
}
