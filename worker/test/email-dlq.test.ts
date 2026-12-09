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
  | string
  | { items?: string[]; diagnostic?: string; run?: string; detail?: string }

it('preserves malformed bodies through the dead-letter queue binding', async () => {
  // The sink keeps what earlier runs sent, so match only this run's bodies.
  const run = crypto.randomUUID()
  const arrayBody = Object.assign(['malformed'], { diagnostic: run })
  const largeBody = { run, detail: '\0'.repeat(32_000) }
  // About 100 KB as V8 but 200 KB as UTF-8, over the 128 KB message limit.
  const textBody = `${run}${'é'.repeat(100_000)}`
  const timestamp = new Date()
  const batch = createMessageBatch<unknown>('maniflare-email', [
    { id: 'array', timestamp, attempts: 1, body: arrayBody },
    { id: 'large', timestamp, attempts: 1, body: largeBody },
    { id: 'text', timestamp, attempts: 1, body: textBody },
  ])
  const ctx = createExecutionContext()

  await worker.queue(batch, env as unknown as Env, ctx)

  const result = await getQueueResult(batch, ctx)
  expect(result.explicitAcks).toHaveLength(3)
  expect(result.explicitAcks).toEqual(
    expect.arrayContaining(['array', 'large', 'text'])
  )
  expect(result.retryMessages).toEqual([])

  await expect
    .poll(async () => {
      const response = await env.TEST_EMAIL_DLQ.fetch('http://test-email-dlq/')
      const bodies = await response.json<SinkBody[]>()
      return {
        array: bodies.find(
          (body) => typeof body === 'object' && body.diagnostic === run
        ),
        receivedLargeBody: bodies.some(
          (body) =>
            typeof body === 'object' &&
            body.run === run &&
            body.detail === largeBody.detail
        ),
        receivedTextBody: bodies.includes(textBody),
      }
    })
    .toEqual({
      array: { items: ['malformed'], diagnostic: run },
      receivedLargeBody: true,
      receivedTextBody: true,
    })
})
