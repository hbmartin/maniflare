import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import WebSocket from 'ws'

import {
  localConfig,
  migrate,
  query,
  root,
  seedMarket,
  withLocalWorker,
} from './local-worker-probe.mjs'

const connections = 30
const reconnect = 10
const timeout = 10_000

function connect(origin, cookie, topic, id) {
  const url = new URL('/ws', origin)
  url.protocol = 'ws:'
  const socket = new WebSocket(url, {
    headers: { cookie, origin },
    handshakeTimeout: timeout,
  })
  const deliveries = new Map()
  let failure
  socket.on('error', (error) => {
    failure = error
  })
  const ack = new Promise((resolve) => {
    let sent
    socket.once('open', () => {
      sent = performance.now()
      socket.send(JSON.stringify({ type: 'subscribe', topics: [topic], txid: id }))
    })
    socket.on('message', (data) => {
      const received = Date.now()
      try {
        const message = JSON.parse(String(data))
        if (message.type === 'ack' && message.txid === id) {
          assert.equal(message.success, true, 'Subscription refused.')
          resolve(performance.now() - sent)
        } else if (message.type === 'broadcast' && message.topic === topic) {
          for (const bet of message.data.bets) {
            assert(!deliveries.has(bet.id), `Socket ${id} received bet ${bet.id} twice.`)
            deliveries.set(bet.id, received)
          }
        }
      } catch (error) {
        failure = error
      }
    })
  })

  return {
    deliveries,
    ack: async () => {
      const latency = await Promise.race([ack, delay(timeout, null, { ref: false })])
      assert(latency !== null, `Socket ${id} did not acknowledge its subscription.`)
      return latency
    },
    close: async () => {
      if (socket.readyState === WebSocket.CLOSED) return
      const close = new Promise((resolve) => socket.once('close', () => resolve(true)))
      socket.close(1000, 'Probe complete')
      if (!(await Promise.race([close, delay(1000, false, { ref: false })]))) {
        socket.terminate()
        await close
      }
    },
    health: () => {
      if (failure) throw failure
      assert.equal(socket.readyState, WebSocket.OPEN, `Socket ${id} closed during the probe.`)
    },
  }
}

async function waitForDelivery(clients, betId) {
  const deadline = Date.now() + timeout
  for (;;) {
    clients.forEach((client) => client.health())
    const times = clients.map((client) => client.deliveries.get(betId))
    if (times.every((time) => time !== undefined)) return times
    assert(
      Date.now() < deadline,
      `Bet ${betId} reached ${times.filter(Boolean).length} of ${clients.length} sockets.`
    )
    await delay(10)
  }
}

function report(label, samples) {
  const sorted = [...samples].sort((left, right) => left - right)
  const percentile = (fraction) => sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(1)
  console.log(
    `${label} (n=${sorted.length}) p50=${percentile(0.5)} ms p95=${percentile(
      0.95
    )} ms max=${percentile(1)} ms`
  )
}

async function probe(client) {
  const { operator, trader, contractId } = await seedMarket(client)
  const sockets = []
  const start = (size) =>
    Array.from({ length: size }, () => {
      const socket = connect(
        client.origin,
        operator.cookie,
        `contract/${contractId}/new-bet`,
        sockets.length + 1
      )
      sockets.push(socket)
      return socket
    })
  async function broadcast(label, targets) {
    const { betId } = await client.placeBet(trader, contractId)
    assert(betId, 'Bet did not return an id.')
    const responses = await waitForDelivery(targets, betId)
    return { betId, label, responses }
  }
  try {
    const original = start(connections)
    report(
      'Initial subscription acknowledgments',
      await Promise.all(original.map((socket) => socket.ack()))
    )
    const before = await broadcast('Before disconnect', original)
    await Promise.all(original.slice(-reconnect).map((socket) => socket.close()))
    const retained = original.slice(0, -reconnect)
    const during = await broadcast('While reconnect cohort is disconnected', retained)
    const rejoined = start(reconnect)
    report(
      'Reconnect subscription acknowledgments',
      await Promise.all(rejoined.map((socket) => socket.ack()))
    )
    const after = await broadcast('After reconnect', [...retained, ...rejoined])
    rejoined.forEach((socket) =>
      assert(!socket.deliveries.has(during.betId), 'Unexpected replay to a new connection.')
    )
    return [before, during, after]
  } finally {
    await Promise.all(sockets.map((socket) => socket.close()))
  }
}

const directory = mkdtempSync(join(tmpdir(), 'maniflare-realtime-load-'))
try {
  const config = localConfig(root, join(directory, 'config'), { apiOnly: true })
  const state = join(directory, 'state')
  migrate(config, state)
  const waves = await withLocalWorker(config, state, probe)
  for (const { betId, label, responses } of waves) {
    assert.match(betId, /^[a-zA-Z0-9_-]+$/)
    // D1 timestamps the insert in the batch. This estimates delivery latency
    // from the database write without changing the realtime protocol.
    const [bet] = query(
      config,
      state,
      `select updated_time from contract_bets where bet_id = '${betId}'`
    )
    assert(Number.isSafeInteger(bet?.updated_time), `Bet ${betId} was not committed.`)
    report(
      `${label}, D1 write-to-receipt estimate`,
      responses.map((received) => received - bet.updated_time)
    )
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  rmSync(directory, { recursive: true, force: true })
}
