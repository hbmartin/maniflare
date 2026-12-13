import { env, evictDurableObject } from 'cloudflare:test'
import { beforeAll, expect, it, vi } from 'vitest'

import type { ServerMessage } from 'common/api/websockets'
import { creatorOf, seedMarket } from './fixtures'
import { apiCall, call, captureLogs, json, member, operatorMember } from './helpers'

beforeAll(captureLogs)

it('delivers a committed bet on an existing subscription after hibernation', async () => {
  const operator = await operatorMember()
  const trader = await member('trader', { startingMana: 1000 })
  const contractId = 'hibernating-market'
  await seedMarket(creatorOf(operator, 'Operator'), contractId)
  const topic = `contract/${contractId}/new-bet`
  const response = await call('/ws', {
    cookie: operator.cookie,
    headers: { upgrade: 'websocket' },
  })
  expect(response.status).toBe(101)
  const socket = response.webSocket!
  const messages: ServerMessage[] = []
  socket.addEventListener('message', (event) => {
    messages.push(JSON.parse(event.data as string))
  })
  socket.accept()

  try {
    socket.send(JSON.stringify({ type: 'subscribe', topics: [topic], txid: 1 }))
    await vi.waitFor(() => {
      expect(messages).toContainEqual({ type: 'ack', txid: 1, success: true })
    })

    const realtime = env.REALTIME.get(env.REALTIME.idFromName('global'))
    await evictDurableObject(realtime, { webSockets: 'hibernate' })

    const { betId } = await json<{ betId: string }>(
      await apiCall(trader, 'bet', {
        contractId,
        amount: 10,
        outcome: 'YES',
      })
    )
    // The broadcast waits on a coordinated bet and on re-creating the evicted
    // Realtime object, which can take longer than waitFor's default second.
    await vi.waitFor(() => {
      expect(messages).toContainEqual(
        expect.objectContaining({
          type: 'broadcast',
          topic,
          data: {
            bets: [expect.objectContaining({ id: betId, userId: trader.id })],
          },
        })
      )
    }, 5_000)
    expect(socket.readyState).toBe(WebSocket.OPEN)
  } finally {
    socket.close(1000, 'Test over')
  }
}, 20_000)
