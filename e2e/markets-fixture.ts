import { expect, type APIRequestContext, type Browser } from '@playwright/test'
import { execFileSync } from 'node:child_process'

import { codesSentTo, nextCode } from './codes'

export const target = 'Will we see a heron on our next lake walk?'
const day = 86_400_000

async function post(request: APIRequestContext, path: string, data: object) {
  const response = await request.post(path, { data })
  expect(response.ok(), path + ' returned ' + response.status()).toBe(true)
  return response.json()
}

// Disposable Worker only. Use the same test sign-in and data APIs as the smoke suite.
export async function createClub(browser: Browser, baseURL: string) {
  if (new URL(baseURL).hostname !== 'localhost') throw Error('Expected local test Worker')
  const members = []
  for (const [username, email] of [
    ['Robin', 'operator@e2e.test'],
    ['Maya', 'ui-home@e2e.test'],
    ['Jon', 'ui-browse@e2e.test'],
  ]) {
    const context = await browser.newContext({ baseURL })
    members.push(context)
    const { request } = context
    const seen = codesSentTo(email)
    await post(request, '/api/auth/email-otp/send-verification-otp', { email, type: 'sign-in' })
    await post(request, '/api/auth/sign-in/email-otp', { email, otp: await nextCode(email, seen) })
    await post(request, '/api/createuser', { username })
  }
  const [reader, maya, jon] = members.map((c) => c.request)
  const questions: [APIRequestContext, string, number | string[], number, string][] = [
    [
      jon,
      'Which movie should we watch for film night?',
      ['Spirited Away', 'The Princess Bride', 'Paddington 2', 'Apollo 13'],
      15,
      'The film we start watching together at the next club film night wins.',
    ],
    [
      maya,
      'Will the first snow arrive before the holidays?',
      44,
      10,
      'Yes if snow settles on the town square before the winter break.',
    ],
    [
      jon,
      'Will our book club finish 12 books this year?',
      78,
      14,
      'Yes if we meet to discuss a twelfth book by the end of the year.',
    ],
    [
      jon,
      'How many people will come to game night?',
      ['22 or fewer', '23–26', '27–30', '31 or more'],
      2,
      'We will count everyone who signs in at the door once, including the hosts.',
    ],
    [
      maya,
      target,
      61,
      1,
      'Yes if anyone on our Saturday walk photographs a heron from the lakeside trail. If the walk is canceled, the market will be annulled.',
    ],
  ]
  const ids: string[] = []
  for (const [creator, question, choice, days, rule] of questions) {
    const market = await post(creator, '/api/v0/market', {
      question,
      liquidityTier: 100,
      closeTime: Date.now() + days * day,
      description: rule,
      ...(typeof choice === 'number'
        ? { outcomeType: 'BINARY', initialProb: choice }
        : {
            outcomeType: 'MULTIPLE_CHOICE',
            answers: choice,
            addAnswersMode: 'DISABLED',
            shouldAnswersSumToOne: true,
          }),
    })
    ids.push(market.id)
    const actor = creator === maya ? jon : maya
    const answer =
      typeof choice === 'number'
        ? {}
        : {
            answerId: (await (await creator.get('/api/v0/market/' + market.id)).json()).answers[2]
              .id,
          }
    await post(actor, '/api/v0/bet', {
      contractId: market.id,
      amount: 35,
      outcome: 'YES',
      ...answer,
    })
  }
  await post(reader, '/api/v0/bet', { contractId: ids[2], amount: 10, outcome: 'YES' })
  await post(reader, '/api/v0/follow-contract', { contractId: ids[4], follow: true })
  await post(jon, '/api/v0/comment', {
    contractId: ids[4],
    content: 'I spotted one near the boathouse last weekend.',
  })
  await post(maya, '/api/v0/comment', {
    contractId: ids[2],
    content: 'One chapter left for me. How is everyone else doing?',
  })
  if (process.env.MARKETS_CARD_PILOT === '1') {
    await members[0].addCookies([{ name: 'maniflare-market-cards', value: '1', url: baseURL }])
    const page = await members[0].request.get('/')
    expect(await page.text()).toContain('"cardPilot":')
  }
  const state = await members[0].storageState()
  for (const member of members) await member.close()
  return state
}

// Extra rows are older than the five fully populated markets. The same questions
// remain above the fold while the amount of data behind the list changes.
export function growClub(size: number) {
  if (size === 5) return
  const sql = `WITH RECURSIVE numbers(n) AS (SELECT 6 UNION ALL SELECT n+1 FROM numbers WHERE n < ${size})
    INSERT OR IGNORE INTO contracts (id, data)
    SELECT 'outdoors-' || n, json_set(c.data, '$.id','outdoors-'||n, '$.slug','outdoors-'||n,
      '$.question','Will we hike ' || n || ' miles together this year?',
      '$.createdTime', c.created_time - 60000*n, '$.uniqueBettorCount',0, '$.volume',0)
    FROM numbers CROSS JOIN (SELECT * FROM contracts WHERE outcome_type='BINARY' ORDER BY created_time DESC LIMIT 1) c`
  execFileSync(
    'node_modules/.bin/wrangler',
    ['d1', 'execute', 'DB', '--local', '--persist-to', '.wrangler/e2e', '--command', sql],
    { env: { ...process.env, CI: '1' } }
  )
}
