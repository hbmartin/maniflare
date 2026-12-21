import { env, introspectWorkflow } from 'cloudflare:test'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import type { CPMMMultiContract } from 'common/contract'

import { creatorOf, seedMarket } from './fixtures'
import {
  apiCall,
  call,
  captureLogs,
  json,
  member,
  operatorMember,
  signIn,
  type Member,
} from './helpers'

// Realtime updates over /ws: the Worker checks the User, the Realtime
// object holds the socket, and what the API writes reaches the sockets that
// follow it once committed.

type Client = {
  ws: WebSocket
  messages: any[]
  closed?: { code: number; reason: string }
  /** Sends a JSON message and waits for its ack. */
  request(message: Record<string, unknown>): Promise<any>
  /** Waits for a message matching `pred`. */
  next(pred: (message: any) => boolean, timeoutMs?: number): Promise<any>
}

const open: Client[] = []
let txid = 0

async function connect(who: Member | null, headers: Record<string, string> = {}) {
  const response = await call('/ws', {
    cookie: who?.cookie,
    headers: { upgrade: 'websocket', ...headers },
  })
  const ws = response.webSocket
  if (!ws) return { response }
  ws.accept()
  const client: Client = {
    ws,
    messages: [],
    request: async (message) => {
      const id = ++txid
      ws.send(JSON.stringify({ txid: id, ...message }))
      return client.next((m) => m.type === 'ack' && m.txid === id)
    },
    next: async (pred, timeoutMs = 3000) => {
      const deadline = Date.now() + timeoutMs
      for (;;) {
        const found = client.messages.find(pred)
        if (found) return found
        if (Date.now() > deadline) throw new Error('No matching message')
        await new Promise((r) => setTimeout(r, 10))
      }
    },
  }
  ws.addEventListener('message', (event) => {
    const data = event.data as string
    client.messages.push(data.startsWith('{') ? JSON.parse(data) : data)
  })
  ws.addEventListener('close', (event) => {
    client.closed = { code: event.code, reason: event.reason }
  })
  open.push(client)
  return { response, client }
}

const broadcastsOn = (client: Client, topic: string) =>
  client.messages.filter((m) => m.type === 'broadcast' && m.topic === topic)

const quiet = () => new Promise((r) => setTimeout(r, 300))

beforeAll(captureLogs)

afterEach(() => {
  for (const client of open.splice(0)) {
    if (!client.closed) client.ws.close(1000, 'Test over')
  }
})

describe('realtime', () => {
  let operator: Member
  let ann: Member
  let bob: Member

  beforeAll(async () => {
    operator = await operatorMember()
    ann = await member('ann', { startingMana: 1000 })
    bob = await member('bob', { startingMana: 1000 })
    await seedMarket(creatorOf(operator, 'Operator'), 'live', { ante: 1000 })
  })

  it('refuses a socket without a session, and a request that is no upgrade', async () => {
    const { response, client } = await connect(null)
    expect(client).toBeUndefined()
    expect(response.status).toBe(401)
    const plain = await call('/ws', { cookie: ann.cookie })
    expect(plain.status).toBe(426)
  })

  it('refuses a socket opened from another site', async () => {
    const { response, client } = await connect(ann, {
      origin: 'https://elsewhere.test',
    })
    expect(client).toBeUndefined()
    expect(response.status).toBe(403)
  })

  it('sends unlisted orders only to the owner’s order timeline', async () => {
    await seedMarket(creatorOf(operator, 'Operator'), 'unlisted-orders', {
      ante: 1000,
      visibility: 'unlisted',
    })
    const { client: owner } = await connect(bob)
    const { client: other } = await connect(ann)
    const privateTopic = `user-unlisted-orders/${bob.id}`
    const publicTopic = `user/${bob.id}/orders`
    expect(await owner!.request({ type: 'subscribe', topics: [privateTopic] })).toMatchObject({
      success: true,
    })
    expect(await other!.request({ type: 'subscribe', topics: [privateTopic] })).toMatchObject({
      success: false,
    })
    expect(await other!.request({ type: 'subscribe', topics: [publicTopic] })).toMatchObject({
      success: true,
    })

    await json(
      await apiCall(bob, 'bet', {
        contractId: 'unlisted-orders',
        outcome: 'YES',
        amount: 10,
        limitProb: 0.2,
      })
    )
    await owner!.next((m) => m.type === 'broadcast' && m.topic === privateTopic)
    expect(broadcastsOn(other!, publicTopic)).toEqual([])
  })

  it('sends a saved birthday with its revision, once', async () => {
    const { client } = await connect(bob)
    const topic = `user/${bob.id}`
    await client!.request({ type: 'subscribe', topics: [topic] })
    const saved = await json(await apiCall(bob, 'me/update', { birthday: '04-05' }))
    await client!.next((m) => m.type === 'broadcast' && m.topic === topic)
    await quiet()
    expect(broadcastsOn(client!, topic).map((m) => m.data.user)).toEqual([
      { id: bob.id, birthday: '04-05', birthdayRevision: saved.birthdayRevision },
    ])
  })

  it('sends a new bet to the sockets following its Market, once committed', async () => {
    const { client } = await connect(ann)
    expect(
      await client!.request({
        type: 'subscribe',
        topics: ['contract/live/new-bet', `user/${bob.id}`],
      })
    ).toMatchObject({ success: true })

    const placed = await json(
      await apiCall(bob, 'bet', {
        contractId: 'live',
        amount: 50,
        outcome: 'YES',
      })
    )
    const message = await client!.next(
      (m) => m.type === 'broadcast' && m.topic === 'contract/live/new-bet'
    )
    expect(message.data.bets).toEqual([
      expect.objectContaining({ id: placed.betId, userId: bob.id }),
    ])
    // Bob's new balance goes out on his public topic.
    const update = await client!.next(
      (m) =>
        m.type === 'broadcast' && m.topic === `user/${bob.id}` && m.data.user.balance !== undefined
    )
    expect(update.data.user).toMatchObject({ id: bob.id, balance: 950 })
  })

  // A bet on one answer of an independent market reads that answer's row
  // alone: the rest of the market's list is its stored copy, which a resolve
  // or unresolve of an answer doesn't write.
  it("sends what a bet changed of a market's answers on their own topic, not the stored copy", async () => {
    const market = await json(
      await apiCall(ann, 'market', {
        question: 'Which of these will happen?',
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Rain', 'Wind'],
        shouldAnswersSumToOne: false,
        addAnswersMode: 'DISABLED',
        liquidityTier: 100,
      })
    )
    const { results } = await env.DB.prepare(
      `select id from answers where contract_id = ? order by "index"`
    )
      .bind(market.id)
      .all<{ id: string }>()
    const [, wind] = results.map((a) => a.id)
    // A stale copy: Rain resolved YES since reopened, which the job has yet
    // to copy.
    await env.DB.prepare(
      `update contracts set data = json_set(data, '$.answers[0].resolution', 'YES') where id = ?`
    )
      .bind(market.id)
      .run()

    const { client } = await connect(ann)
    const topic = `contract/${market.id}`
    await client!.request({ type: 'subscribe', topics: [topic, `${topic}/updated-answers`] })
    await json(
      await apiCall(bob, 'bet', {
        contractId: market.id,
        answerId: wind,
        outcome: 'YES',
        amount: 50,
      })
    )
    // The resolution's own broadcasts can still be on their way.
    const answers = await client!.next(
      (m) =>
        m.type === 'broadcast' &&
        m.topic === `${topic}/updated-answers` &&
        m.data.answers.some((a: { id: string }) => a.id === wind)
    )
    expect(answers.data.answers).toEqual([expect.objectContaining({ id: wind, volume: 50 })])
    const update = await client!.next(
      (m) => m.type === 'broadcast' && m.topic === topic && m.data.contract.volume === 50
    )
    // Was the stored copy, with Rain still resolved YES.
    expect(update.data.contract).not.toHaveProperty('answers')
  })

  // A page drops what its read of the market already holds: each write in the
  // write coordinator advances the market's revision and sends it, and an
  // edit, outside it, sends none.
  it('sends the market revision each write in the write coordinator wrote, and none with an edit', async () => {
    const market = await json(
      await apiCall(ann, 'market', {
        question: 'Which of these will happen at last?',
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Rain', 'Wind'],
        shouldAnswersSumToOne: false,
        addAnswersMode: 'DISABLED',
        liquidityTier: 100,
      })
    )
    const revision = () =>
      env.DB.prepare(`select revision from contracts where id = ?`)
        .bind(market.id)
        .first<{ revision: number }>()
        .then((row) => row!.revision)
    expect(await revision()).toBe(0)
    const { results } = await env.DB.prepare(
      `select id from answers where contract_id = ? order by "index"`
    )
      .bind(market.id)
      .all<{ id: string }>()
    const [rain, wind] = results.map((a) => a.id)

    const { client } = await connect(ann)
    const topic = `contract/${market.id}`
    await client!.request({ type: 'subscribe', topics: [topic, `${topic}/updated-answers`] })
    // Each frame a write sends on the topics, once it has committed.
    const framesOf = async (
      write: () => Promise<unknown>,
      topics = [topic, `${topic}/updated-answers`]
    ) => {
      await write()
      const written = await revision()
      const frames = await Promise.all(
        topics.map((t) =>
          client!.next(
            (m) => m.type === 'broadcast' && m.topic === t && m.data.revision === written
          )
        )
      )
      return { written, frames }
    }

    const bet = await framesOf(() =>
      apiCall(bob, 'bet', { contractId: market.id, answerId: wind, outcome: 'YES', amount: 50 })
    )
    expect(bet.written).toBe(1)
    expect(bet.frames[0].data.contract).toMatchObject({ volume: 50 })
    expect(bet.frames[0].data.contract).not.toHaveProperty('revision')
    const resolved = await framesOf(() =>
      apiCall(ann, 'market/:contractId/resolve', {
        contractId: market.id,
        answerId: rain,
        outcome: 'YES',
      })
    )
    expect(resolved.written).toBe(2)
    expect(resolved.frames[0].data.contract).not.toHaveProperty('answers')
    expect(resolved.frames[1].data.answers).toEqual([
      expect.objectContaining({ id: rain, resolution: 'YES' }),
    ])
    const reopened = await framesOf(() =>
      apiCall(ann, 'unresolve', { contractId: market.id, answerId: rain })
    )
    expect(reopened.written).toBe(3)

    await json(
      await apiCall(ann, 'edit-answer-cpmm', {
        contractId: market.id,
        answerId: wind,
        text: 'Wind, edited',
      })
    )
    const edit = await client!.next(
      (m) =>
        m.type === 'broadcast' &&
        m.topic === `${topic}/updated-answers` &&
        m.data.answers.some((a: { text?: string }) => a.text === 'Wind, edited')
    )
    expect(edit.data).not.toHaveProperty('revision')
    expect(await revision()).toBe(3)

    // An edit of the market itself, and closing it, run in the write
    // coordinator too: a delayed one is ordered against a page's read.
    const retitled = await framesOf(
      () =>
        apiCall(ann, 'market/:contractId/update', {
          contractId: market.id,
          question: 'Which of these will happen, at last?',
        }),
      [topic]
    )
    expect(retitled.written).toBe(4)
    expect(retitled.frames[0].data.contract).toMatchObject({
      question: 'Which of these will happen, at last?',
    })
    // An empty cover URL changes nothing, in D1 or on a page; null removes
    // the cover from both.
    const cover = () =>
      env.DB.prepare(`select data ->> '$.coverImageUrl' as url from contracts where id = ?`)
        .bind(market.id)
        .first<{ url: string | null }>()
        .then((row) => row?.url)
    const update = (coverImageUrl: string | null) =>
      framesOf(
        () => apiCall(ann, 'market/:contractId/update', { contractId: market.id, coverImageUrl }),
        [topic]
      )
    const covered = await update('/media/cover.jpg')
    expect(covered.frames[0].data.contract).toMatchObject({ coverImageUrl: '/media/cover.jpg' })
    const blank = await update('')
    expect(blank.written).toBe(6)
    expect(blank.frames[0].data.contract).not.toHaveProperty('coverImageUrl')
    expect(await cover()).toBe('/media/cover.jpg')
    const removed = await update(null)
    expect(removed.frames[0].data.contract).toMatchObject({ coverImageUrl: null })
    expect(await cover()).toBeNull()

    const closing = await framesOf(
      () => apiCall(ann, 'market/:contractId/close', { contractId: market.id }),
      [topic]
    )
    expect(closing.written).toBe(8)
    expect(closing.frames[0].data.contract.closeTime).toBeLessThanOrEqual(Date.now())
  })

  // Lists show the copy of a market's answers that denormalize-answers keeps,
  // with the revision it read them at: a page holding it drops the answers'
  // broadcasts up to that revision. A trade between the job's runs writes
  // only the answers' rows, so the copy and its revision still agree.
  it("leaves a list's copy of a market's answers, and its revision, to the job", async () => {
    const market = await json(
      await apiCall(ann, 'market', {
        question: 'Which of these will happen this week?',
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Rain', 'Wind'],
        shouldAnswersSumToOne: false,
        addAnswersMode: 'DISABLED',
        liquidityTier: 100,
      })
    )
    const rain = await env.DB.prepare(
      `select id from answers where contract_id = ? and "index" = 0`
    )
      .bind(market.id)
      .first<{ id: string }>()
      .then((row) => row!.id)
    const runJob = async () => {
      const workflows = await introspectWorkflow(env.JOBS)
      try {
        await json(await apiCall(operator, 'admin-run-job', { name: 'denormalize-answers' }))
        const [instance] = await workflows.get()
        await instance.waitForStatus('complete')
      } finally {
        await workflows.dispose()
      }
    }
    const listed = async () => {
      const found = await json<CPMMMultiContract[]>(
        await apiCall(bob, 'search-markets-full', { sort: 'newest', filter: 'all', limit: 1000 })
      )
      const copy = found.find((m) => m.id === market.id)!
      return {
        revision: copy.revision,
        answersCopyRevision: copy.answersCopyRevision,
        rain: copy.answers.find((a) => a.id === rain)!.prob,
      }
    }
    const tableProb = () =>
      env.DB.prepare(`select prob from answers where id = ?`)
        .bind(rain)
        .first<{ prob: number }>()
        .then((row) => row!.prob)
    const trade = () =>
      apiCall(bob, 'bet', {
        contractId: market.id,
        answerId: rain,
        outcome: 'YES',
        amount: 50,
      }).then((r) => json(r))

    await runJob()
    const opened = await listed()
    expect(opened).toEqual({ revision: 0, answersCopyRevision: 0, rain: await tableProb() })

    await trade()
    await trade()
    expect(await listed()).toEqual({ ...opened, revision: 2 })

    await runJob()
    expect(await listed()).toEqual({ revision: 2, answersCopyRevision: 2, rain: await tableProb() })
    expect((await listed()).rain).toBeGreaterThan(opened.rain)

    // An answer's resolution and an edit, and the job's next run more than a
    // minute later, with the market's update time as it was before them.
    const wind = await env.DB.prepare(
      `select id from answers where contract_id = ? and "index" = 1`
    )
      .bind(market.id)
      .first<{ id: string }>()
      .then((row) => row!.id)
    const updated = () =>
      env.DB.prepare(`select data ->> '$.lastUpdatedTime' as time from contracts where id = ?`)
        .bind(market.id)
        .first<{ time: number }>()
        .then((row) => row!.time)
    const before = await updated()
    await json(
      await apiCall(ann, 'market/:contractId/resolve', {
        contractId: market.id,
        answerId: rain,
        outcome: 'YES',
      })
    )
    await json(
      await apiCall(ann, 'edit-answer-cpmm', {
        contractId: market.id,
        answerId: wind,
        text: 'Gales',
      })
    )
    await env.DB.prepare(
      `update contracts set data = json_set(data, '$.lastUpdatedTime', ?) where id = ?`
    )
      .bind(Math.min(before, Date.now() - 10 * 60_000), market.id)
      .run()
    await runJob()
    const found = await json<CPMMMultiContract[]>(
      await apiCall(bob, 'search-markets-full', { sort: 'newest', filter: 'all', limit: 1000 })
    )
    const copy = found.find((m) => m.id === market.id)!
    expect(copy.answersCopyRevision).toBe(3)
    expect(copy.answers.map((a) => [a.text, a.resolution ?? null])).toEqual([
      ['Rain', 'YES'],
      ['Gales', null],
    ])
  })

  // An edit runs alongside trades and resolutions, so the row it reads back
  // can be older than what a page has heard of them since.
  it('sends what an edit of an answer changed, not the row it read', async () => {
    const market = await json(
      await apiCall(ann, 'market', {
        question: 'Which of these will happen next?',
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Rain', 'Wind'],
        shouldAnswersSumToOne: false,
        addAnswersMode: 'DISABLED',
        liquidityTier: 100,
      })
    )
    const rain = await env.DB.prepare(
      `select id from answers where contract_id = ? and "index" = 0`
    )
      .bind(market.id)
      .first<{ id: string }>()
      .then((a) => a!.id)
    const { client } = await connect(ann)
    const topics = [`contract/${market.id}/updated-answers`, `answer/${rain}/update`]
    await client!.request({ type: 'subscribe', topics })
    await json(
      await apiCall(ann, 'edit-answer-cpmm', {
        contractId: market.id,
        answerId: rain,
        text: 'Rain, edited',
      })
    )

    const edited = { id: rain, text: 'Rain, edited' }
    const [answers, answer] = await Promise.all(
      topics.map((topic) => client!.next((m) => m.type === 'broadcast' && m.topic === topic))
    )
    expect(answers.data.answers).toEqual([edited])
    expect(answer.data.answer).toEqual(edited)
  })

  // A read fills in a cover guessed from the question when the creator
  // hasn't picked one, so a page holds one: an edit that changes it sends
  // the cover the market shows now.
  it('sends the cover an edit leaves a market with, picked or guessed', async () => {
    const market = await json(
      await apiCall(ann, 'market', {
        question: 'Will it snow on Christmas?',
        outcomeType: 'BINARY',
        initialProb: 50,
        liquidityTier: 100,
      })
    )
    // The cover, and whether it's the creator's pick.
    const cover = (contract: { coverEmoji?: string; coverEmojiPicked?: boolean }) => [
      contract.coverEmoji,
      contract.coverEmojiPicked,
    ]
    const read = async () =>
      cover(await json(await apiCall(ann, 'get-contract', { contractId: market.id })))
    expect(await read()).toEqual(['🎄', undefined])

    const { client } = await connect(ann)
    const topic = `contract/${market.id}`
    await client!.request({ type: 'subscribe', topics: [topic] })
    const edit = async (props: Record<string, unknown>) => {
      const before = broadcastsOn(client!, topic).length
      await json(
        await apiCall(ann, 'market/:contractId/update', { contractId: market.id, ...props })
      )
      await client!.next(() => broadcastsOn(client!, topic).length > before)
      return cover(broadcastsOn(client!, topic)[before].data.contract)
    }

    // A pick stays through a new question; the broadcast says it's a pick
    // only when the pick changes.
    expect(await edit({ coverEmoji: '🎂' })).toEqual(['🎂', true])
    expect(await edit({ question: 'Will the Chargers win on Christmas?' })).toEqual([
      '🎂',
      undefined,
    ])
    expect(await read()).toEqual(['🎂', true])
    // Only the picker's choices are covers.
    await json(
      await apiCall(ann, 'market/:contractId/update', { contractId: market.id, coverEmoji: '7' }),
      400
    )
    // A pick that's the question's own emoji is still a pick, and stays.
    expect(await edit({ coverEmoji: '🎄' })).toEqual(['🎄', true])
    expect(await edit({ question: 'Will the Chargers win on Sunday?' })).toEqual(['🎄', undefined])
    expect(await read()).toEqual(['🎄', true])
    // Cleared, the cover is guessed again, and follows the question.
    expect(await edit({ coverEmoji: '' })).toEqual(['🏈', false])
    expect(await edit({ question: 'Will the Lakers win on Sunday?' })).toEqual(['🏀', undefined])
    expect(await read()).toEqual(['🏀', undefined])
    // An edit of neither leaves both out.
    expect(await edit({ closeTime: Date.now() + 86_400_000 })).toEqual([undefined, undefined])
  })

  it('sends nothing for a bet that was refused', async () => {
    const { client } = await connect(ann)
    await client!.request({
      type: 'subscribe',
      topics: ['contract/live/new-bet'],
    })
    const refused = await apiCall(bob, 'bet', {
      contractId: 'live',
      amount: 1e6,
      outcome: 'NO',
    })
    expect(refused.status).toBe(403)
    await quiet()
    expect(broadcastsOn(client!, 'contract/live/new-bet')).toEqual([])
  })

  it('rolls back a failed trading batch without broadcasting', async () => {
    const contractId = 'failed-trading-batch'
    await seedMarket(creatorOf(operator, 'Operator'), contractId, { ante: 1000 })
    const { client } = await connect(ann)
    const betTopic = `contract/${contractId}/new-bet`
    const userTopic = `user/${bob.id}`
    expect(
      await client!.request({ type: 'subscribe', topics: [betTopic, userTopic] })
    ).toMatchObject({ success: true })

    const state = async () => ({
      users: (
        await env.DB.prepare(
          `select id, balance, total_deposits from users where id in (?, ?) order by id`
        )
          .bind(bob.id, operator.id)
          .all()
      ).results,
      contract: await env.DB.prepare('select data from contracts where id = ?')
        .bind(contractId)
        .first(),
      bets: (
        await env.DB.prepare('select bet_id from contract_bets where contract_id = ?')
          .bind(contractId)
          .all()
      ).results,
      txns: (
        await env.DB.prepare(
          `select id from txns where to_id in (?, ?) or from_id in (?, ?) order by id`
        )
          .bind(bob.id, operator.id, bob.id, operator.id)
          .all()
      ).results,
    })
    const before = await state()
    const placeBet = () => apiCall(bob, 'bet', { contractId, amount: 50 })

    // The batch stages the balance update before inserting the bet.
    await env.DB.prepare(
      `create trigger reject_test_bet before insert on contract_bets
       when new.contract_id = 'failed-trading-batch'
       begin select raise(abort, 'test bet write failed'); end`
    ).run()
    try {
      await json(await placeBet(), 500)
      expect(await state()).toEqual(before)
    } finally {
      await env.DB.prepare('drop trigger reject_test_bet').run()
    }

    const placed = await json<{ betId: string }>(await placeBet())
    await client!.next((message) => message.topic === betTopic)
    await client!.next(
      (message) => message.topic === userTopic && message.data.user.balance !== undefined
    )
    expect(
      broadcastsOn(client!, betTopic).flatMap((message) =>
        message.data.bets.map((bet: { id: string }) => bet.id)
      )
    ).toEqual([placed.betId])
    expect(
      broadcastsOn(client!, userTopic).filter((message) => message.data.user.balance !== undefined)
    ).toHaveLength(1)
  })

  it("follows a User's own private topic, and refuses another's", async () => {
    const { client } = await connect(ann)
    expect(
      await client!.request({
        type: 'subscribe',
        topics: [`private-user/${ann.id}`],
      })
    ).toMatchObject({ success: true })
    const refused = await client!.request({
      type: 'subscribe',
      topics: [`private-user/${bob.id}`, 'contract/live/new-bet'],
    })
    expect(refused).toMatchObject({ success: false })
    expect(refused.error).toContain(`private-user/${bob.id}`)

    // Bob's settings change: his topic says so, and Ann hears nothing of it.
    const { client: bobs } = await connect(bob)
    await bobs!.request({
      type: 'subscribe',
      topics: [`private-user/${bob.id}`],
    })
    await json(
      await apiCall(bob, 'update-notif-settings', {
        type: 'all_comments_on_watched_markets',
        medium: 'email',
        enabled: false,
      })
    )
    await bobs!.next((m) => m.type === 'broadcast' && m.topic === `private-user/${bob.id}`)
    expect(broadcastsOn(client!, `private-user/${bob.id}`)).toEqual([])
  })

  it('stops sending a topic once unsubscribed', async () => {
    const { client } = await connect(ann)
    await client!.request({
      type: 'subscribe',
      topics: ['contract/live/new-bet'],
    })
    expect(
      await client!.request({
        type: 'unsubscribe',
        topics: ['contract/live/new-bet'],
      })
    ).toMatchObject({ success: true })
    await json(
      await apiCall(bob, 'bet', {
        contractId: 'live',
        amount: 10,
        outcome: 'NO',
      })
    )
    await quiet()
    expect(broadcastsOn(client!, 'contract/live/new-bet')).toEqual([])
  })

  it('answers the heartbeat', async () => {
    const { client } = await connect(ann)
    client!.ws.send('ping')
    expect(await client!.next((m) => m === 'pong')).toBe('pong')
    expect(await client!.request({ type: 'ping' })).toMatchObject({
      success: true,
    })
  })

  it("closes a User's sockets when they are Deactivated", async () => {
    const cat = await member('cat', { startingMana: 100 })
    const { client } = await connect(cat)
    await client!.request({ type: 'subscribe', topics: ['global'] })
    await json(await apiCall(operator, 'admin-deactivate-user', { userId: cat.id }))
    const deadline = Date.now() + 3000
    while (!client!.closed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10))
    expect(client!.closed?.code).toBe(4001)
    // And they can't open another.
    const { response } = await connect(cat)
    expect(response.status).toBe(401)

    await json(await apiCall(operator, 'admin-reactivate-user', { userId: cat.id }))
    const cookie = await signIn('cat@example.test')
    const { client: session } = await connect({ ...cat, cookie })
    expect(await session!.request({ type: 'ping' })).toMatchObject({
      success: true,
    })

    const { key } = await json<{ key: string }>(
      await call('/api/auth/api-key/create', {
        cookie,
        body: { name: 'Realtime' },
      })
    )
    const { client: keyClient } = await connect(null, {
      authorization: `Key ${key}`,
    })
    expect(await keyClient!.request({ type: 'ping' })).toMatchObject({
      success: true,
    })
  })
})
