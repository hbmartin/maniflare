import {
  createExecutionContext,
  createMessageBatch,
  env,
  getQueueResult,
} from 'cloudflare:test'
import { expect, it } from 'vitest'

import type { Env } from 'shared/runtime/env'
import worker from '../api-only'

type SinkBody =
  | null
  | string
  | {
      items?: string[]
      diagnostic?: string
      run?: string
      detail?: string
      byteLength?: number
      sha256?: number[]
    }

async function readSinkBodies() {
  const response = await env.TEST_EMAIL_DLQ.fetch('http://test-email-dlq/')
  return response.json<SinkBody[]>()
}

it('preserves malformed bodies through the dead-letter queue binding', async () => {
  // Wait for this run's unrelated null before sending its fixtures. Count
  // nulls, since the sink keeps what earlier runs sent.
  const countNulls = async () =>
    (await readSinkBodies()).filter((body) => body === null).length
  const nullsBefore = await countNulls()
  await env.EMAIL_DEAD_LETTERS.send(null, { contentType: 'json' })
  await expect.poll(countNulls).toBeGreaterThan(nullsBefore)

  // The sink keeps what earlier runs sent, so match only this run's bodies.
  const run = crypto.randomUUID()
  const arrayBody = Object.assign(['malformed'], { diagnostic: run })
  const largeBody = { run, detail: '\0'.repeat(32_000) }
  // About 100 KB as V8 but 200 KB as UTF-8, over the 128 KB message limit.
  const textBody = `${run}${'é'.repeat(100_000)}`
  // 127,901 UTF-8 bytes, sent as text since the final character doubles the
  // V8 string. Local queues don't count Cloudflare's ~100 bytes of metadata,
  // so this checks a lossless round trip, not the production size limit.
  // Nor do they send Cloudflare's error codes: an oversized send fails as
  // "Unknown Internal Error (15000)", not 10204. So the retry after a size
  // rejection is tested in send.test.ts.
  const mixedWidthText = run.padEnd(127_899, 'a') + 'Ā'
  // Fits as text (127,999 bytes). V8 framing pushes it over the limit.
  const nearLimitText = run.padEnd(127_997, 'a') + 'é'
  // JSON takes 128,001 bytes, so this goes as V8. It checks that numeric keys
  // survive the round trip; send.test.ts checks which encoding is chosen.
  const numericKeys = {
    ...Object.fromEntries(
      Array.from({ length: 6_200 }, (_, i) => [1_000_000_000 + i, 0])
    ),
    detail: run.padEnd(34_986, 'a') + 'Ā',
  }
  const timestamp = new Date()
  const batch = createMessageBatch<unknown>('maniflare-email', [
    { id: 'array', timestamp, attempts: 1, body: arrayBody },
    { id: 'large', timestamp, attempts: 1, body: largeBody },
    { id: 'text', timestamp, attempts: 1, body: textBody },
    { id: 'mixed-width', timestamp, attempts: 1, body: mixedWidthText },
    { id: 'near-limit-text', timestamp, attempts: 1, body: nearLimitText },
    { id: 'numeric-keys', timestamp, attempts: 1, body: numericKeys },
  ])
  const ctx = createExecutionContext()

  await worker.queue(batch, env as unknown as Env, ctx)

  const result = await getQueueResult(batch, ctx)
  expect(result.explicitAcks.sort()).toEqual([
    'array',
    'large',
    'mixed-width',
    'near-limit-text',
    'numeric-keys',
    'text',
  ])
  expect(result.retryMessages).toEqual([])

  await expect
    .poll(async () => {
      const bodies = await readSinkBodies()
      return {
        array: bodies.find(
          (body) =>
            body !== null && typeof body === 'object' && body.diagnostic === run
        ),
        receivedLargeBody: bodies.some(
          (body) =>
            body !== null &&
            typeof body === 'object' &&
            body.run === run &&
            body.detail === largeBody.detail
        ),
        receivedTextBody: bodies.includes(textBody),
        receivedMixedWidthText: bodies.includes(mixedWidthText),
        receivedNearLimitText: bodies.includes(nearLimitText),
        numericKeys: bodies.find(
          (body) =>
            body !== null &&
            typeof body === 'object' &&
            body.detail === numericKeys.detail
        ),
      }
    })
    .toEqual({
      array: { items: ['malformed'], diagnostic: run },
      receivedLargeBody: true,
      receivedTextBody: true,
      receivedMixedWidthText: true,
      receivedNearLimitText: true,
      numericKeys,
    })
})

it.each(['local queue', 'Workerd Uint8Array'])(
  'republishes a raw byte message at the local queue size limit from %s',
  async (delivery) => {
    // The body fits as bytes. V8 framing would put it over the local limit.
    const byteLength = 128_000
    const body = new Uint8Array(byteLength)
    body.fill(0xff)
    body.set(new TextEncoder().encode(crypto.randomUUID()))
    const digest = await crypto.subtle.digest('SHA-256', body)
    const sha256 = Array.from(new Uint8Array(digest))

    if (delivery === 'local queue') {
      await env.EMAIL_QUEUE.send(body, { contentType: 'bytes' })
    } else {
      // The local broker delivers ArrayBuffer. Supply the Uint8Array shape
      // from Workerd's native bytes decoder and use the real DLQ binding.
      const batch = createMessageBatch<unknown>('maniflare-email', [
        { id: 'bytes', timestamp: new Date(), attempts: 1, body },
      ])
      const ctx = createExecutionContext()
      await worker.queue(batch, env as unknown as Env, ctx)
      expect(await getQueueResult(batch, ctx)).toMatchObject({
        explicitAcks: ['bytes'],
        retryMessages: [],
      })
    }

    await expect
      .poll(
        async () => {
          const bodies = await readSinkBodies()
          return bodies.filter(
            (body) => body !== null && typeof body === 'object' && body.sha256
          )
        },
        { timeout: 10_000 }
      )
      .toContainEqual({ byteLength, sha256 })
  },
  15_000
)
