import {
  createExecutionContext,
  createMessageBatch,
  env,
  getQueueResult,
} from 'cloudflare:test'
import { expect, it } from 'vitest'

import type { Env } from 'shared/runtime/env'
import worker from '../api-only'

it('preserves malformed bodies through the dead-letter queue binding', async () => {
  const arrayBody = Object.assign(['malformed'], { diagnostic: 'keep me' })
  const largeBody = { detail: '\0'.repeat(32_000) }
  const timestamp = new Date()
  const batch = createMessageBatch<unknown>('maniflare-email', [
    { id: 'array', timestamp, attempts: 1, body: arrayBody },
    { id: 'large', timestamp, attempts: 1, body: largeBody },
  ])
  const ctx = createExecutionContext()

  await worker.queue(batch, env as unknown as Env, ctx)

  const result = await getQueueResult(batch, ctx)
  expect(result.explicitAcks).toHaveLength(2)
  expect(result.explicitAcks).toEqual(
    expect.arrayContaining(['array', 'large'])
  )
  expect(result.retryMessages).toEqual([])

  await expect
    .poll(async () => {
      const response = await env.TEST_EMAIL_DLQ.fetch('http://test-email-dlq/')
      const bodies = await response.json<
        { items?: string[]; diagnostic?: string; detail?: string }[]
      >()
      return {
        array: bodies.find((body) => body.items),
        receivedLargeBody: bodies.some(
          (body) => body.detail === largeBody.detail
        ),
      }
    })
    .toEqual({
      array: { items: ['malformed'], diagnostic: 'keep me' },
      receivedLargeBody: true,
    })
})
