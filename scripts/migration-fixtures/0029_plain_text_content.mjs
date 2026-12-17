import assert from 'node:assert/strict'

// The sample Market's rules, and a comment on it, as the rich-text editor
// stored them. The migration rewrites both as plain text (ADR 0008).
const paragraph = (...content) => ({ type: 'paragraph', content })
const text = (value, marks) => ({ type: 'text', text: value, ...(marks && { marks }) })
const rules = {
  type: 'doc',
  content: [
    paragraph(
      text('Resolves YES if it rains at '),
      text('the airport', [{ type: 'link', attrs: { href: 'https://wx.example/airport' } }]),
      text('.')
    ),
    {
      type: 'bulletList',
      content: [{ type: 'listItem', content: [paragraph(text('Drizzle counts'))] }],
    },
    { type: 'image', attrs: { src: '/media/migration-chart' } },
  ],
}
const RULES = [
  'Resolves YES if it rains at the airport (https://wx.example/airport).',
  '- Drizzle counts',
  '/media/migration-chart',
].join('\n')
const COMMENT_ID = 'migration-plain-text'

const sqlText = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'`

export function seed({ sample, query }) {
  const { contractId, trader } = sample
  assert.match(contractId, /^[a-zA-Z0-9_-]+$/)
  assert.match(trader.id, /^[a-zA-Z0-9_-]+$/)
  query(`
    update contracts set data = json_set(data, '$.description', json(${sqlText(rules)}))
    where id = '${contractId}'
  `)
  const comment = {
    id: COMMENT_ID,
    contractId,
    userId: trader.id,
    userName: 'trader',
    userUsername: 'trader',
    createdTime: 2_000_000_000_000,
    commentType: 'contract',
    visibility: 'public',
    content: { type: 'doc', content: [paragraph(text('It will pour'))] },
  }
  query(`
    insert into contract_comments (contract_id, comment_id, data)
    values ('${contractId}', '${COMMENT_ID}', ${sqlText(comment)})
  `)
}

export function verify({ sample, query }) {
  const [market] = query(
    `select data ->> '$.description' as rules from contracts where id = '${sample.contractId}'`
  )
  assert.equal(market.rules, RULES)
  const [comment] = query(
    `select data ->> '$.content' as content from contract_comments where comment_id = '${COMMENT_ID}'`
  )
  assert.equal(comment.content, 'It will pour')
  assert.deepEqual(query(`select name from sqlite_master where name = '_plain_text_docs'`), [])
}

// Both Workers read the converted text: the previous one took a string too.
export async function smoke({ sample, client }) {
  const market = await client.call(`/api/v0/market/${sample.contractId}`, sample.trader.cookie)
  assert.equal(market.description, RULES)
  assert.equal(market.textDescription, RULES)
}
