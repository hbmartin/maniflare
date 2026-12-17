import fc from 'fast-check'
import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { serialize } from 'node:v8'

import { propertyParameters } from 'common/test/property-testing'
import { DAY_MS, MINUTE_MS } from 'common/util/time'
import { QUEUE_CONSUMER_WALL_TIME_MS } from 'shared/jobs/budget'
import { runWithContext } from 'shared/runtime/context'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'
import { htmlToText } from './html'
import type { Env } from 'shared/runtime/env'
import {
  handleEmailBatch,
  MAX_ORDINARY_EMAIL_ATTEMPTS,
  QUEUED_EMAIL_CLAIM_LEASE_MS,
  QUEUED_EMAIL_RESERVE_MS,
} from './consumer'
import { QUEUED_EMAIL_TIMEOUT_MS, QUEUE_PUBLISH_TIMEOUT_MS } from './movement-digests'
import {
  deliverEmail,
  EmailConfigurationError,
  EmailSendTimeoutError,
  queueEmails,
  renderEmail,
  unsubscribeHeaders,
  type EmailJob,
  type EmailSource,
  type QueuedEmail,
  type QueuedEmailJob,
} from './send'

// Rendering, sending through the Email Service binding (a fake here), the
// log mode, the queue, and the queue consumer's retries.

const UNSUBSCRIBE = 'https://markets.example.com/api/unsubscribe?id=u1&type=x&sig=v1.abc'

const job = (overrides: Partial<EmailJob> = {}): EmailJob => ({
  to: 'ann@example.test',
  subject: 'Resolved YES',
  template: 'market-resolved-bulk',
  data: {
    name: 'Ann',
    creatorName: 'Bo <b>',
    question: 'Will <script>alert(1)</script> run?',
    outcome: 'YES',
    investment: 'M10',
    payout: 'M20',
    url: 'https://markets.example.com/bo/q?a=1&b=2',
    unsubscribeUrl: UNSUBSCRIBE,
  },
  unsubscribeUrl: UNSUBSCRIBE,
  settingsUrl: 'https://markets.example.com/notifications?tab=settings',
  origin: 'https://markets.example.com',
  ...overrides,
})

const fakeEnv = (overrides: Partial<Env> = {}) => {
  const sent: any[] = []
  const env = {
    INSTANCE_NAME: 'Test Markets',
    EMAIL_FROM: 'no-reply@markets.example.com',
    EMAIL: { send: async (message: unknown) => void sent.push(message) },
    ...overrides,
  } as unknown as Env
  return { env, sent }
}

function linkStyles(html: string) {
  return Object.fromEntries(
    Array.from(
      html.matchAll(/<a\s+[^>]*style="([^"]+)"[^>]*>([\s\S]*?)<\/a\s*>/g),
      ([, styles, label]) => [
        label.trim(),
        Object.fromEntries(styles.split(';').map((style) => style.split(':'))),
      ]
    )
  )
}

function relativeLuminance(hex: string) {
  const [red, green, blue] = [1, 3, 5].map((offset) => {
    const srgb = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

describe('renderEmail', () => {
  it('escapes what users wrote and keeps the links', () => {
    const { html, text } = renderEmail(job(), 'Test Markets')
    expect(html).not.toContain('<script>')
    expect(html).toContain('Will &lt;script&gt;alert(1)&lt;/script&gt; run?')
    expect(html).toContain('Bo &lt;b&gt;')
    expect(html).toContain('href="https://markets.example.com/bo/q?a=1&amp;b=2"')
    expect(html).toContain('TEST MARKETS')
    expect(text).toContain('Will <script>alert(1)</script> run?')
    expect(text).toContain('View market: https://markets.example.com/bo/q?a=1&b=2')
    expect(text).toContain(`Unsubscribe from these emails: ${UNSUBSCRIBE}`)
    expect(text).not.toMatch(/<\/?(p|div|a|table)\b/)
  })

  it.each(['market-resolved-bulk', 'market-resolved-no-bets-bulk'] as const)(
    '%s names the cancelled answer and shows a signed settlement',
    (template) => {
      const input = job()
      const { text } = renderEmail(
        {
          ...input,
          template,
          data: {
            ...input.data,
            cancellation: 'answer',
            answerText: 'Rise',
            cancellationSettlement: 'M7 was taken back.',
          },
        },
        'Test Markets'
      )
      expect(text).toMatch(/cancelled Rise on/)
      expect(text).toContain('M7 was taken back.')
    }
  )

  it.each([undefined, '  ', 'teal'])('uses default indigo for %j', (color) => {
    const { html } = renderEmail(job(), 'Test Markets', color)
    const styles = linkStyles(html)
    expect(styles['TEST MARKETS'].color).toBe('#4338ca')
    expect(styles['View market']['background-color']).toBe('#4338ca')
    expect(styles['Notification settings'].color).toBe('#4338ca')
  })

  it('keeps brand text and button labels readable with a light accent', () => {
    const { html } = renderEmail(job(), 'Test Markets', '#ffeb3b')
    const styles = linkStyles(html)
    const header = styles['TEST MARKETS'].color
    const bodyLink = styles['Will &lt;script&gt;alert(1)&lt;/script&gt; run?'].color
    const button = styles['View market']
    expect(header).toBe('#595214')
    expect(bodyLink).toBe(header)
    expect(button.color).toBe('#ffffff')
    expect(button['background-color']).toBe('#81771d')
    const contrast = (light: string, dark: string) =>
      (relativeLuminance(light) + 0.05) / (relativeLuminance(dark) + 0.05)
    expect(contrast('#f3f4f6', header)).toBeGreaterThanOrEqual(4.5)
    expect(contrast('#ffffff', bodyLink)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(button.color, button['background-color'])).toBeGreaterThanOrEqual(4.5)
  })

  it('lists only the questions given', () => {
    const { text } = renderEmail(
      job({
        template: 'market-movement-bulk',
        data: {
          name: 'Ann',
          question1Title: 'First?',
          question1Url: 'https://markets.example.com/a/first',
          question1InitialProb: '40%',
          question1Prob: '60%',
          question1Up: '1',
          question2Title: '',
        },
      }),
      'Test Markets'
    )
    expect(text).toContain('First?: https://markets.example.com/a/first')
    expect(text).toContain('40% → 60%')
    expect(text.match(/→/g)).toHaveLength(1)
  })
})

describe('renderEmail comments', () => {
  it("keeps a comment's line breaks", () => {
    const { html, text } = renderEmail(
      job({
        template: 'market-comment-bulk',
        data: {
          commentorName: 'Bo',
          comment: 'First line\nSecond <line>',
          marketUrl: 'https://markets.example.com/bo/q#c1',
        },
      }),
      'Test Markets'
    )
    expect(html).toContain('First line<br />Second &lt;line&gt;')
    expect(text).toContain('First line\nSecond <line>')
  })
})

describe('htmlToText', () => {
  it('reads tags with whitespace before their >', () => {
    expect(
      htmlToText(
        '<div><a href="https://a.test"\n  >A</a\n></div><p>Then <a href="https://b.test">B</a\n>.</p\n>'
      )
    ).toBe('A: https://a.test\n\nThen B: https://b.test.')
  })
})

describe('unsubscribeHeaders', () => {
  it('offers one-click unsubscribe for signed https links only', () => {
    expect(unsubscribeHeaders(UNSUBSCRIBE)).toEqual({
      'List-Unsubscribe': `<${UNSUBSCRIBE}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    })
    expect(unsubscribeHeaders(UNSUBSCRIBE.replace('https:', 'http:'))).toBeUndefined()
    expect(unsubscribeHeaders('https://markets.example.com/notifications')).toBeUndefined()
    expect(unsubscribeHeaders(undefined)).toBeUndefined()
  })
})

const withCode = (code: string) => Object.assign(new Error(code), { code })

describe('deliverEmail', () => {
  it('sends from EMAIL_FROM, in the sender’s name, with both parts', async () => {
    const { env, sent } = fakeEnv()
    await deliverEmail(env, job({ fromName: 'Bo' }), { source: 'direct' })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      from: {
        email: 'no-reply@markets.example.com',
        name: 'Bo on Test Markets',
      },
      to: 'ann@example.test',
      subject: 'Resolved YES',
      headers: { 'List-Unsubscribe': `<${UNSUBSCRIBE}>` },
    })
    expect(sent[0].html).toContain('<html>')
    expect(sent[0].text).toContain('View market')
  })

  it('writes the email to the log when local log mode is selected', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { env, sent } = fakeEnv({
        EMAIL_DELIVERY: 'log',
        EMAIL_FROM: undefined,
        EMAIL: undefined,
      })
      await deliverEmail(env, job(), { source: 'direct' })
      expect(sent).toHaveLength(0)
      expect(log).toHaveBeenCalledTimes(1)
      const line = JSON.parse(log.mock.calls[0][0])
      expect(line).toMatchObject({
        message: 'email',
        to: 'ann@example.test',
        subject: 'Resolved YES',
      })
      expect(line).not.toHaveProperty('warning')
    } finally {
      log.mockRestore()
    }
  })

  // An instance deployed before EMAIL_FROM was required keeps an empty one.
  it.each([{ EMAIL_FROM: undefined }, { EMAIL_FROM: '  ' }])(
    'writes the email to the log, with a warning, given %j',
    async (overrides) => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      try {
        const { env, sent } = fakeEnv(overrides)
        await deliverEmail(env, job(), { source: 'direct' })
        expect(sent).toHaveLength(0)
        expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
          message: 'email',
          to: 'ann@example.test',
          warning: 'EMAIL_FROM is not set',
        })
      } finally {
        log.mockRestore()
      }
    }
  )

  it('fails without the EMAIL binding and keeps the message out of logs', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { env, sent } = fakeEnv({
        EMAIL: undefined,
        EMAIL_DELIVERY: 'email',
      })
      const delivery = deliverEmail(env, job(), { source: 'direct' })
      await expect(delivery).rejects.toBeInstanceOf(EmailConfigurationError)
      await expect(delivery).rejects.toMatchObject({ missingBinding: 'EMAIL' })
      expect(sent).toHaveLength(0)
      expect(log).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })

  /** The email metrics `run` records, as their name, outcome, source and attempt. */
  const emailMetrics = async (env: Env, run: (env: Env) => Promise<unknown>) => {
    const writeDataPoint = vi.fn()
    await run({ ...env, METRICS: { writeDataPoint } } as unknown as Env).catch(() => {})
    return writeDataPoint.mock.calls.map(([point]) => [
      ...point.blobs.slice(1, 3),
      point.blobs[4],
      point.doubles[1],
    ])
  }

  it('measures each attempt once, by how it went and how it was sent', async () => {
    const failing = (error: unknown) =>
      fakeEnv({ EMAIL: { send: vi.fn().mockRejectedValue(error) } as never }).env
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const deliver = (env: Env, source: EmailSource, attempt?: number) =>
        emailMetrics(env, (env) => deliverEmail(env, job(), { source, attempt }))
      expect(await deliver(fakeEnv().env, 'queue', 2)).toEqual([
        ['market-resolved-bulk', 'sent', 'queue', 2],
      ])
      expect(await deliver(fakeEnv({ EMAIL_FROM: undefined }).env, 'inline')).toEqual([
        ['market-resolved-bulk', 'logged', 'inline', 0],
      ])
      expect(await deliver(failing(withCode('E_RECIPIENT_NOT_ALLOWED')), 'direct')).toEqual([
        ['market-resolved-bulk', 'refused', 'direct', 0],
      ])
      expect(await deliver(failing(withCode('E_DAILY_LIMIT_EXCEEDED')), 'digest')).toEqual([
        ['market-resolved-bulk', 'rate-limited', 'digest', 0],
      ])
      expect(await deliver(failing(withCode('E_EMAIL_SENDING_NOT_READY')), 'direct')).toEqual([
        ['market-resolved-bulk', 'unconfigured', 'direct', 0],
      ])
      expect(await deliver(failing(new Error('connection reset')), 'queue')).toEqual([
        ['market-resolved-bulk', 'unknown', 'queue', 0],
      ])
      expect(
        await deliver(fakeEnv({ EMAIL: undefined, EMAIL_DELIVERY: 'email' }).env, 'direct')
      ).toEqual([['market-resolved-bulk', 'unconfigured', 'direct', 0]])
    } finally {
      log.mockRestore()
    }
  })

  it('measures a send that timed out as unknown, and not again when it ends', async () => {
    let finish = () => {}
    const send = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const { env } = fakeEnv({ EMAIL: { send } as never })
    vi.useFakeTimers()
    try {
      const metrics = emailMetrics(env, async (env) => {
        const delivery = deliverEmail(env, job(), { source: 'queue', timeoutMs: 1000 })
        const timedOut = expect(delivery).rejects.toBeInstanceOf(EmailSendTimeoutError)
        await vi.advanceTimersByTimeAsync(1000)
        await timedOut
        finish()
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(await metrics).toEqual([['market-resolved-bulk', 'unknown', 'queue', 0]])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('queueEmails', () => {
  const queued = async (jobs: EmailJob[]) => {
    const batches: { body: EmailJob }[][] = []
    const env = {
      EMAIL_QUEUE: {
        sendBatch: async (b: { body: EmailJob }[]) => void batches.push(b),
      },
    } as unknown as Env
    await runWithContext({ env, waitUntil: () => {} }, () => queueEmails(jobs))
    return batches
  }
  const bytes = (batch: { body: EmailJob }[]) =>
    new TextEncoder().encode(JSON.stringify(batch.map((m) => m.body))).length

  it('sends batches of at most 100 to the email queue', async () => {
    const batches = await queued(Array.from({ length: 220 }, () => job()))
    expect(batches.map((b) => b.length)).toEqual([100, 100, 20])
    expect(batches[0][0]).toEqual({ body: job() })
  })

  it('keeps a batch under the queue’s 256 KB', async () => {
    // Comment emails quoting long comments: 15 KB each.
    const long = (i: number) =>
      job({ to: `u${i}@example.test`, data: { comment: 'x'.repeat(15_000) } })
    const batches = await queued(Array.from({ length: 40 }, (_, i) => long(i)))
    expect(batches.length).toBeGreaterThan(1)
    for (const batch of batches) expect(bytes(batch)).toBeLessThan(256 * 1024)
    expect(batches.flat().map((m) => m.body.to)).toEqual(
      Array.from({ length: 40 }, (_, i) => `u${i}@example.test`)
    )
  })

  it('leaves out a job too big for one message', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const huge = job({
        to: 'huge@example.test',
        data: { comment: 'x'.repeat(200_000) },
      })
      const batches = await queued([job(), huge, job()])
      expect(batches.flat().map((m) => m.body.to)).toEqual(['ann@example.test', 'ann@example.test'])
    } finally {
      error.mockRestore()
    }
  })
})

const describeSqlite = sqliteAvailable ? describe : describe.skip
describeSqlite('handleEmailBatch', () => {
  let db: ReturnType<typeof testDatabase>
  beforeEach(() => {
    db = testDatabase()
  })
  const handle = (...args: Parameters<typeof handleEmailBatch>) =>
    db.run(() => handleEmailBatch(...args))

  const message = <T>(body: T, attempts = 1) => {
    const m = {
      body,
      id: crypto.randomUUID(),
      timestamp: new Date(Date.now()),
      attempts,
      acked: false,
      retried: undefined as undefined | { delaySeconds?: number },
      ack: () => {
        m.acked = true
      },
      retry: (opts?: { delaySeconds?: number }) => {
        m.retried = opts ?? {}
      },
    }
    return m
  }
  const redeliver = <M extends { retried?: unknown; attempts: number }>(m: M) => {
    m.retried = undefined
    m.attempts++
    return m
  }
  const deliverOne = (queued: { body: QueuedEmail }, env: Env) =>
    handle({ messages: [queued] } as never, env, Date.now() + QUEUE_CONSUMER_WALL_TIME_MS)

  const withQueue = (send: Mock, publish: Mock) =>
    fakeEnv({
      EMAIL: { send },
      EMAIL_QUEUE: { send: publish, sendBatch: vi.fn(), metrics: vi.fn() },
    })
  const copyOf = (original: ReturnType<typeof message<EmailJob>>) => ({
    ...original.body,
    deliveryId: original.id,
    firstQueuedAt: original.timestamp.getTime(),
    previousAttempts: original.attempts,
    claimToken: expect.any(String),
  })

  it('delivers each logical email once through generated retries and copies', async () => {
    const delivery = fc.record({
      logicalIndex: fc.nat(2),
      nativeRetry: fc.boolean(),
    })
    await fc.assert(
      fc.asyncProperty(
        fc.array(delivery, { minLength: 3, maxLength: 12 }),
        async (redeliveries) => {
          const { env, sent } = fakeEnv()
          const originals = [0, 1, 2].map((index) =>
            message(job({ to: `retry-property-${index}@example.test` }))
          )
          for (const original of originals) await deliverOne(original, env)
          for (const { logicalIndex, nativeRetry } of redeliveries) {
            const original = originals[logicalIndex]
            const copy = message(
              {
                ...original.body,
                deliveryId: original.id,
                firstQueuedAt: original.timestamp.getTime(),
              },
              nativeRetry ? 2 : 1
            )
            await deliverOne(nativeRetry ? { ...copy, id: original.id } : copy, env)
          }
          expect(sent.map(({ to }) => to).sort()).toEqual(
            originals.map(({ body }) => body.to).sort()
          )
          for (const original of originals) {
            const row = db.sqlite
              .prepare('select retry_at from queued_email_deliveries where id = ?')
              .get(original.id)
            expect(row).toEqual({ retry_at: null })
          }
        }
      ),
      propertyParameters(35)
    )
  })

  // A committed write goes through before its reply is lost.
  const loseD1Reply = (pattern: RegExp, committed: boolean, times = 1) => {
    const { d1 } = db
    const prepare = d1.prepare.bind(d1)
    const batch = d1.batch.bind(d1)
    const intercept = async <R>(sqls: string[], run: () => Promise<R>) => {
      if (times === 0 || !sqls.some((sql) => pattern.test(sql))) return run()
      times--
      if (committed) await run()
      throw new Error('D1_ERROR: Network connection lost')
    }
    const prepared = vi.spyOn(d1, 'prepare').mockImplementation((sql) => {
      const statement = prepare(sql)
      return { ...statement, all: () => intercept([sql], statement.all) }
    })
    const batched = vi.spyOn(d1, 'batch').mockImplementation((statements) =>
      intercept(
        statements.map((s) => (s as unknown as { sql: string }).sql),
        () => batch(statements)
      )
    )
    return () => {
      prepared.mockRestore()
      batched.mockRestore()
    }
  }

  it('uses the configured accent when it sends a queued notification', async () => {
    const queued = message(job())
    const { env, sent } = fakeEnv({ INSTANCE_ACCENT_COLOR: ' #B00a20 ' })
    await deliverOne(queued, env)

    expect(queued.acked).toBe(true)
    expect(sent).toHaveLength(1)
    const accentText = { color: '#a4091d' }
    expect(linkStyles(sent[0].html)).toMatchObject({
      'TEST MARKETS': accentText,
      'View market': { 'background-color': '#c54c5c', color: '#ffffff' },
      'Will &lt;script&gt;alert(1)&lt;/script&gt; run?': accentText,
      'Unsubscribe from these emails': accentText,
      'Notification settings': accentText,
    })
  })

  it('retries a queued email when the binding is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { env } = fakeEnv({ EMAIL: undefined })
      const queued = message(job(), 2)
      await handle({ messages: [queued] } as never, env, Date.now() + QUEUE_CONSUMER_WALL_TIME_MS)
      expect(queued.acked).toBe(false)
      expect(queued.retried).toEqual({ delaySeconds: 60 })
      expect(JSON.parse(warn.mock.calls[0][0])).toMatchObject({
        missingBinding: 'EMAIL',
      })
    } finally {
      warn.mockRestore()
    }
  })

  it('acks what was sent, retries what may yet go, and drops the rest', async () => {
    const errors: Record<string, unknown> = {
      'rate@example.test': withCode('E_RATE_LIMIT_EXCEEDED'),
      'daily@example.test': withCode('E_DAILY_LIMIT_EXCEEDED'),
      'refused@example.test': withCode('E_RECIPIENT_NOT_ALLOWED'),
      'network@example.test': new Error('connection reset'),
      'internal@example.test': withCode('E_INTERNAL_SERVER_ERROR'),
      'malformed@example.test': new TypeError('to is required'),
    }
    const { env } = fakeEnv({
      EMAIL: {
        send: async (m: { to: string }) => {
          if (errors[m.to]) throw errors[m.to]
          return { messageId: 'x' }
        },
      } as unknown as Env['EMAIL'],
    })
    const to = ['ok@example.test', ...Object.keys(errors)]
    const messages = to.map((address) =>
      message(job({ to: address }), address === 'network@example.test' ? 2 : 1)
    )
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let dropped: unknown[] = []
    try {
      await handle({ messages } as never, env, Date.now() + QUEUE_CONSUMER_WALL_TIME_MS)
      dropped = error.mock.calls.map(([line]) => JSON.parse(line))
    } finally {
      error.mockRestore()
      warn.mockRestore()
    }
    // What went wrong, but never the error's message.
    expect(dropped).toEqual([
      expect.objectContaining({
        message: 'email not sent',
        error: 'Error',
        code: 'E_RECIPIENT_NOT_ALLOWED',
      }),
      expect.objectContaining({
        message: 'email send outcome unknown',
        error: 'Error',
      }),
      expect.objectContaining({
        message: 'email send outcome unknown',
        code: 'E_INTERNAL_SERVER_ERROR',
      }),
      expect.objectContaining({
        message: 'email not sent',
        error: 'TypeError',
      }),
    ])
    expect(JSON.stringify(dropped)).not.toContain('to is required')
    const outcome = Object.fromEntries(
      messages.map((m) => [m.body.to, m.acked ? 'ack' : m.retried])
    )
    expect(outcome).toEqual({
      'ok@example.test': 'ack',
      'rate@example.test': { delaySeconds: 60 },
      'daily@example.test': { delaySeconds: 3600 },
      'refused@example.test': 'ack',
      'network@example.test': 'ack',
      'internal@example.test': 'ack',
      'malformed@example.test': 'ack',
    })
  })

  it('records a metric for how each delivery went', async () => {
    const writeDataPoint = vi.fn()
    Object.assign(db.env, { METRICS: { writeDataPoint } })
    const errors: Record<string, unknown> = {
      'rate@example.test': withCode('E_RATE_LIMIT_EXCEEDED'),
      'refused@example.test': withCode('E_RECIPIENT_NOT_ALLOWED'),
      'network@example.test': new Error('connection reset'),
    }
    const { env } = fakeEnv({
      EMAIL: {
        send: async (m: { to: string }) => {
          if (errors[m.to]) throw errors[m.to]
          return { messageId: 'x' }
        },
      } as unknown as Env['EMAIL'],
      METRICS: { writeDataPoint } as never,
    })
    const messages = ['ok@example.test', ...Object.keys(errors)].map((to) => message(job({ to })))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await handle({ messages } as never, env, Date.now() + QUEUE_CONSUMER_WALL_TIME_MS)
      await deliverOne(message(job({ to: 'log@example.test' })), {
        ...env,
        EMAIL_DELIVERY: 'log',
      })
    } finally {
      error.mockRestore()
      warn.mockRestore()
    }
    // The send's outcome comes from deliverEmail; a retry is the queue's own.
    expect(
      writeDataPoint.mock.calls.map(([point]) => [...point.blobs.slice(0, 3), point.blobs[4]])
    ).toEqual(
      ['sent', 'rate-limited', 'retried', 'refused', 'unknown', 'logged'].map((outcome) => [
        'email',
        'market-resolved-bulk',
        outcome,
        'queue',
      ])
    )
    expect(writeDataPoint.mock.calls[0][0].doubles[1]).toBe(1)
  })

  it('drops a hung ordinary email rather than risk sending it twice, and goes on', async () => {
    let sending = () => {}
    const started = new Promise<void>((resolve) => (sending = resolve))
    const send = vi
      .fn()
      .mockImplementationOnce(() => {
        sending()
        return new Promise<never>(() => {})
      })
      .mockResolvedValueOnce({ messageId: 'sent' })
    const { env } = fakeEnv({ EMAIL: { send } })
    const first = message(job(), 3)
    const second = message(job({ to: 'bo@example.test' }))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers()
    try {
      const run = handle(
        { messages: [first, second] } as never,
        env,
        Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
      )
      await started
      vi.advanceTimersByTime(QUEUED_EMAIL_TIMEOUT_MS)
      await run
      expect(first.acked).toBe(true)
      expect(first.retried).toBeUndefined()
      expect(JSON.parse(error.mock.calls[0][0])).toMatchObject({
        message: 'email send outcome unknown',
        template: 'market-resolved-bulk',
        error: 'EmailSendTimeoutError',
      })
      expect(second.acked).toBe(true)
    } finally {
      vi.useRealTimers()
      error.mockRestore()
    }
  })

  it('claims only one copy when an ordinary cutoff publish settles late', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const original = message(job())
      let finishPublish = () => {}
      const publish = vi.fn(
        () =>
          new Promise<Awaited<ReturnType<NonNullable<Env['EMAIL_QUEUE']>['send']>>>((resolve) => {
            finishPublish = () =>
              resolve({
                metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } },
              })
          })
      )
      const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
      const { env } = fakeEnv({
        EMAIL: { send },
        EMAIL_QUEUE: {
          send: publish,
          sendBatch: vi.fn(),
          metrics: vi.fn(),
        },
      })
      const cutoff = handle(
        { messages: [original] } as never,
        env,
        Date.now() + QUEUED_EMAIL_RESERVE_MS
      )
      vi.advanceTimersByTime(30_000)
      await cutoff
      expect(original.retried).toEqual({ delaySeconds: 30 })
      finishPublish()

      const copy = message({
        ...original.body,
        deliveryId: original.id,
        firstQueuedAt: original.timestamp.getTime(),
        previousAttempts: 0,
      })
      expect(publish).toHaveBeenCalledWith(copy.body, { delaySeconds: 30 })
      const deliver = (queued: typeof original) =>
        handle({ messages: [queued] } as never, env, Date.now() + QUEUE_CONSUMER_WALL_TIME_MS)
      await Promise.all([deliver(original), deliver(copy)])
      expect(original.acked).toBe(true)
      // The copy found the original's claim before its send started.
      expect(copy.retried).toEqual({
        delaySeconds: QUEUED_EMAIL_CLAIM_LEASE_MS / 1000,
      })
      vi.setSystemTime(Date.now() + QUEUED_EMAIL_CLAIM_LEASE_MS)
      await deliver(redeliver(copy))
      expect(copy.acked).toBe(true)
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
      vi.useRealTimers()
    }
  })

  it('keeps a confirmed refusal in cooldown across copies and expires old copies', async () => {
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const original = message(job())
      const copiedBody = {
        ...original.body,
        deliveryId: original.id,
        firstQueuedAt: original.timestamp.getTime(),
      }
      const send = vi
        .fn()
        .mockRejectedValueOnce(withCode('E_RATE_LIMIT_EXCEEDED'))
        .mockResolvedValue({ messageId: 'sent' })
      const { env } = fakeEnv({ EMAIL: { send } })
      const deliver = (queued: typeof original) =>
        handle({ messages: [queued] } as never, env, Date.now() + QUEUE_CONSUMER_WALL_TIME_MS)
      await deliver(original)
      expect(original.retried).toEqual({ delaySeconds: 60 })
      clock.mockReturnValue(now + 30_000)
      const earlyCopy = message(copiedBody)
      await deliver(earlyCopy)
      expect(earlyCopy.retried).toEqual({ delaySeconds: 30 })
      expect(send).toHaveBeenCalledTimes(1)
      clock.mockReturnValue(now + 60_000)
      await Promise.all([deliver(original), deliver(message(copiedBody))])
      expect(send).toHaveBeenCalledTimes(2)
      clock.mockReturnValue(now + 15 * DAY_MS)
      db.sqlite.exec('delete from queued_email_deliveries')
      const expired = message(copiedBody)
      await deliver(expired)
      expect(expired.acked).toBe(true)
      expect(send).toHaveBeenCalledTimes(2)
    } finally {
      clock.mockRestore()
      warn.mockRestore()
    }
  })

  it.each([true, false])(
    'takes back a claim whose reply was lost once its lease runs out (write committed: %s)',
    async (committed) => {
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
        const { env } = fakeEnv({ EMAIL: { send } })
        loseD1Reply(/insert into queued_email_deliveries/, committed)
        const queued = message(job())
        await deliverOne(queued, env)
        expect(queued.retried).toEqual({ delaySeconds: 60 })

        clock.mockReturnValue(now + 60_000)
        await deliverOne(redeliver(queued), env)
        if (committed) {
          // The lost claim holds the email only until its lease runs out.
          expect(queued.retried).toEqual({
            delaySeconds: (QUEUED_EMAIL_CLAIM_LEASE_MS - 60_000) / 1000,
          })
          expect(send).not.toHaveBeenCalled()
          clock.mockReturnValue(now + QUEUED_EMAIL_CLAIM_LEASE_MS)
          await deliverOne(redeliver(queued), env)
        }
        expect(queued.acked).toBe(true)
        expect(send).toHaveBeenCalledTimes(1)
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it.each([true, false])(
    'hands an email whose send could not start to a copy that reopens its claim (write committed: %s)',
    async (committed) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
        const publish = vi.fn().mockResolvedValue(undefined)
        const { env } = withQueue(send, publish)
        loseD1Reply(/set retry_at = null/, committed)
        const original = message(job())
        await deliverOne(original, env)
        expect(original.acked).toBe(true)
        expect(send).not.toHaveBeenCalled()
        expect(publish.mock.calls).toEqual([[copyOf(original), { delaySeconds: 60 }]])

        const [[copied]] = publish.mock.calls
        const copy = message(copied)
        await deliverOne(copy, env)
        expect(copy.acked).toBe(true)
        expect(send).toHaveBeenCalledTimes(1)
        // The token reopens only the claim it was handed with.
        const duplicate = message(copied)
        await deliverOne(duplicate, env)
        expect(duplicate.acked).toBe(true)
        expect(send).toHaveBeenCalledTimes(1)
      } finally {
        warn.mockRestore()
      }
    }
  )

  it.each([true, false])(
    'repairs a start write without a recovery queue (write committed: %s)',
    async (committed) => {
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
        const { env } = fakeEnv({ EMAIL: { send } })
        loseD1Reply(/set retry_at = null/, committed)
        const queued = message(job())
        await deliverOne(queued, env)
        expect(queued.retried).toEqual({ delaySeconds: 60 })
        expect(send).not.toHaveBeenCalled()

        // The native retry can take over even before the original lease ends.
        clock.mockReturnValue(now + 60_000)
        await deliverOne(redeliver(queued), env)
        expect(queued.acked).toBe(true)
        expect(send).toHaveBeenCalledTimes(1)
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it.each([
    { published: true, committed: false },
    { published: false, committed: false },
    { published: false, committed: true },
  ])(
    'recovers a lost cooldown (copy published: $published, write committed: $committed)',
    async ({ published, committed }) => {
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi
          .fn()
          .mockRejectedValueOnce(withCode('E_RATE_LIMIT_EXCEEDED'))
          .mockResolvedValue({ messageId: 'sent' })
        const publish = published
          ? vi.fn().mockResolvedValue(undefined)
          : vi.fn().mockRejectedValue(new Error('queue unavailable'))
        const { env } = withQueue(send, publish)
        loseD1Reply(/set retry_at = \d+ where id/, committed)
        const original = message(job())
        await deliverOne(original, env)
        expect(publish.mock.calls).toEqual([[copyOf(original), { delaySeconds: 60 }]])

        clock.mockReturnValue(now + 60_000)
        if (published) {
          expect(original.acked).toBe(true)
          const copy = message(publish.mock.calls[0][0])
          await deliverOne(copy, env)
          expect(copy.acked).toBe(true)
        } else {
          expect(original.retried).toEqual({ delaySeconds: 60 })
          const [[copy]] = publish.mock.calls
          // Simulate the original cooldown write landing after the repair.
          await db.db.none(
            'update queued_email_deliveries set retry_at = $3 where id = $1 and claim_token = $2',
            [original.id, copy.claimToken, now + 3600_000]
          )
          await deliverOne(redeliver(original), env)
          expect(original.acked).toBe(true)
        }
        expect(send).toHaveBeenCalledTimes(2)
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it.each(['start', 'cooldown'])(
    'carries the budget through repeated %s failures to a replayable dead letter',
    async (failure) => {
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const startFailed = failure === 'start'
        const send = vi.fn().mockRejectedValue(withCode('E_RATE_LIMIT_EXCEEDED'))
        const publish = vi.fn()
        const deadLetter = vi.fn()
        const { env } = withQueue(send, publish)
        env.EMAIL_DEAD_LETTERS = {
          send: deadLetter,
          sendBatch: vi.fn(),
          metrics: vi.fn(),
        }
        const restoreD1 = loseD1Reply(
          startFailed ? /set retry_at = null/ : /set retry_at = \d+ where id/,
          startFailed,
          11
        )
        const original = message<QueuedEmailJob>(job())
        let current = original
        const delays = [60, 120, 240, 480, 960, 1920, 3600, 3600, 3600, 3600]
        for (const [index, delaySeconds] of delays.entries()) {
          await deliverOne(current, env)
          expect(current.acked).toBe(true)
          expect(current.retried).toBeUndefined()
          const [copy, delay] = publish.mock.calls[index]
          expect(copy).toEqual({
            ...copyOf(original),
            previousAttempts: index + 1,
          })
          expect(delay).toEqual({ delaySeconds })
          clock.mockReturnValue(Date.now() + delaySeconds * 1000)
          current = message(copy)
        }
        await deliverOne(current, env)
        expect(current.acked).toBe(true)
        expect(publish).toHaveBeenCalledTimes(10)
        const cooldown = startFailed ? 0 : 60
        expect(deadLetter.mock.calls).toEqual([
          [{ ...copyOf(original), previousAttempts: 11 }, { delaySeconds: cooldown }],
        ])
        expect(send).toHaveBeenCalledTimes(startFailed ? 0 : 11)

        const [[deadLetterBody]] = deadLetter.mock.calls
        restoreD1()
        send.mockReset().mockResolvedValue({ messageId: 'sent' })
        clock.mockReturnValue(Date.now() + cooldown * 1000)
        const replay = message({
          ...deadLetterBody,
          previousAttempts: undefined,
        })
        await deliverOne(replay, env)
        expect(replay.acked).toBe(true)
        expect(send).toHaveBeenCalledTimes(1)
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it.each([false, true])(
    'retains the dead-letter record after a failed publish (claim repair also fails: %s)',
    async (repairFails) => {
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const send = vi.fn().mockRejectedValue(withCode('E_RATE_LIMIT_EXCEEDED'))
        const publish = vi.fn()
        const publishError = new Error('Queue disabled (10252)')
        const deadLetter = vi.fn().mockRejectedValueOnce(publishError)
        const { env } = withQueue(send, publish)
        env.EMAIL_DEAD_LETTERS = {
          send: deadLetter,
          sendBatch: vi.fn(),
          metrics: vi.fn(),
        }
        if (repairFails) {
          loseD1Reply(
            /^update queued_email_deliveries set (retry_at = \d+|claim_token = .*retry_at)/,
            false,
            2
          )
        } else {
          loseD1Reply(/set retry_at = null/, true)
        }
        const current = message({ ...job(), previousAttempts: 8 }, 3)
        await deliverOne(current, env)
        expect(current.acked).toBe(false)
        expect(current.retried).toEqual({ delaySeconds: 3600 })
        expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toContainEqual(
          expect.objectContaining({
            message: 'Could not publish queued email retry',
            deliveryId: current.id,
            exhausted: true,
            queueError: 10252,
          })
        )
        expect(warn.mock.calls.flat().join('')).not.toContain(publishError.message)
        expect(deadLetter.mock.calls[0][0]).toMatchObject({
          previousAttempts: 11,
          claimToken: expect.any(String),
        })
        if (repairFails) {
          // The row stays sealed under this token: an operator can reopen it.
          expect(JSON.parse(error.mock.calls[0][0])).toMatchObject({
            message: 'Could not repair queued email claim; it may not be sent',
            claimToken: deadLetter.mock.calls[0][0].claimToken,
          })
        }
        const d1Calls = db.calls.length

        // The retry reads its claim. A row sealed by this message's own
        // delivery, or one the repair reopened, goes to the dead-letter queue.
        clock.mockReturnValue(now + 3600_000)
        await deliverOne(redeliver(current), env)
        expect(current.acked).toBe(true)
        expect(deadLetter).toHaveBeenCalledTimes(2)
        expect(db.calls).toHaveLength(d1Calls + 1)
        expect(publish).not.toHaveBeenCalled()
        expect(send).toHaveBeenCalledTimes(repairFails ? 1 : 0)
        if (repairFails) {
          expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toContainEqual(
            expect.objectContaining({
              message: 'Queued email outcome unknown to its own retry',
              deliveryId: current.id,
            })
          )
          const [settled] = deadLetter.mock.calls[1]
          expect(settled.claimToken).toBeUndefined()
          const repairLog = JSON.parse(error.mock.calls[0][0])
          expect(repairLog.deliveryId).toBe(settled.deliveryId)
          send.mockReset().mockResolvedValue({ messageId: 'sent' })
          const replay = message({
            ...settled,
            previousAttempts: undefined,
            claimToken: repairLog.claimToken,
          })
          await deliverOne(replay, env)
          expect(replay.acked).toBe(true)
          expect(send).toHaveBeenCalledTimes(1)
        }
      } finally {
        clock.mockRestore()
        warn.mockRestore()
        error.mockRestore()
      }
    }
  )

  const withDeadLetters = (send: Mock, publish: Mock) => {
    const { env } = withQueue(send, publish)
    const deadLetter = vi.fn()
    env.EMAIL_DEAD_LETTERS = {
      send: deadLetter,
      sendBatch: vi.fn(),
      metrics: vi.fn(),
    }
    return { env, deadLetter }
  }

  it.each([
    { previousAttempts: 10, settleOnly: undefined, deadLetters: 1 },
    { previousAttempts: 11, settleOnly: undefined, deadLetters: 0 },
    { previousAttempts: 11, settleOnly: true as const, deadLetters: 0 },
  ])(
    'settles a bare UUID claim with $previousAttempts previous attempts and settleOnly=$settleOnly',
    async ({ previousAttempts, settleOnly, deadLetters }) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const { env, deadLetter } = withDeadLetters(send, vi.fn())
        const retry = message({ ...job(), previousAttempts, settleOnly }, 2)
        await db.db.none(
          `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
           values ($1, $2, null, $3)`,
          [retry.id, crypto.randomUUID(), Date.now() + DAY_MS]
        )
        await deliverOne(retry, env)
        expect(retry.acked).toBe(true)
        expect(deadLetter).toHaveBeenCalledTimes(deadLetters)
        if (deadLetters) {
          expect(deadLetter.mock.calls[0][0]).toMatchObject({
            deliveryId: retry.id,
            previousAttempts: previousAttempts + retry.attempts,
          })
          expect(deadLetter.mock.calls[0][0].claimToken).toBeUndefined()
        }
        expect(send).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    }
  )

  it.each([
    {
      claim: 'own',
      deadLetters: 1,
      logged: 'Queued email outcome unknown to its own retry',
    },
    {
      claim: 'legacy',
      deadLetters: 1,
      logged: 'Queued email outcome unknown for a legacy claim',
    },
    {
      claim: 'another',
      deadLetters: 0,
      logged: 'Queued email already claimed; dropping this copy',
    },
  ])(
    'dead-letters a retry that finds a sealed claim it may have started (claim: $claim)',
    async ({ claim, deadLetters, logged }) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const { env, deadLetter } = withDeadLetters(send, vi.fn())
        const retry = message(job(), 2)
        const token =
          claim === 'legacy'
            ? crypto.randomUUID()
            : `${claim === 'own' ? retry.id : crypto.randomUUID()}:${crypto.randomUUID()}`
        await db.db.none(
          `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
           values ($1, $2, null, $3)`,
          [retry.id, token, Date.now() + DAY_MS]
        )
        await deliverOne(retry, env)
        expect(retry.acked).toBe(true)
        expect(retry.retried).toBeUndefined()
        expect(deadLetter.mock.calls).toEqual(
          deadLetters
            ? [
                [
                  {
                    ...job(),
                    deliveryId: retry.id,
                    firstQueuedAt: retry.timestamp.getTime(),
                    previousAttempts: 2,
                  },
                  { delaySeconds: 0 },
                ],
              ]
            : []
        )
        expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toContainEqual(
          expect.objectContaining({ message: logged, deliveryId: retry.id })
        )
        expect(send).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    }
  )

  it.each(['legacy', 'modern'])(
    'drops a first tokenless replay of a sealed %s claim even with leftover source IDs',
    async (style) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const { env, deadLetter } = withDeadLetters(send, vi.fn())
        const original = message(job())
        const claim = crypto.randomUUID()
        await db.db.none(
          'insert into queued_email_deliveries (id, claim_token, retry_at, expires_at) values ($1, $2, null, $3)',
          [original.id, style === 'legacy' ? claim : original.id + ':' + claim, Date.now() + DAY_MS]
        )
        const replay = message({
          ...original.body,
          deliveryId: original.id,
          claimSourceMessageIds: [original.id],
        })
        await deliverOne(replay, env)
        expect(replay.acked).toBe(true)
        expect(deadLetter).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    }
  )

  it.each([
    { previousAttempts: 3, claim: 'legacy', handedBack: false, deadLetters: 1 },
    {
      previousAttempts: 10,
      claim: 'legacy',
      handedBack: false,
      deadLetters: 1,
    },
    { previousAttempts: 3, claim: 'legacy', handedBack: true, deadLetters: 1 },
    {
      previousAttempts: 3,
      claim: 'another',
      handedBack: false,
      deadLetters: 0,
    },
  ] as const)(
    'handles a sealed $claim claim found by a copy from before claim sources, with $previousAttempts previous attempts (handed back again: $handedBack)',
    async ({ previousAttempts, claim, handedBack, deadLetters }) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const publish = vi.fn().mockResolvedValue(undefined)
        const { env, deadLetter } = withDeadLetters(send, publish)
        const original = message(job())
        const uuid = crypto.randomUUID()
        await db.db.none(
          'insert into queued_email_deliveries (id, claim_token, retry_at, expires_at) values ($1, $2, null, $3)',
          [original.id, claim === 'legacy' ? uuid : `another-message:${uuid}`, Date.now() + DAY_MS]
        )
        // Earlier releases handed back a copy without naming its sources.
        let copy = message<QueuedEmailJob>({
          ...original.body,
          deliveryId: original.id,
          firstQueuedAt: original.timestamp.getTime(),
          previousAttempts,
        })
        if (handedBack) {
          await handle({ messages: [copy] } as never, env, Date.now() + 10_000)
          expect(copy.acked).toBe(true)
          expect(publish.mock.calls).toEqual([[copy.body, { delaySeconds: 30 }]])
          copy = message<QueuedEmailJob>(publish.mock.calls[0][0])
        }

        await deliverOne(copy, env)
        expect(copy.acked).toBe(true)
        expect(copy.retried).toBeUndefined()
        expect(deadLetter.mock.calls).toEqual(
          deadLetters
            ? [
                [
                  {
                    ...copy.body,
                    previousAttempts: previousAttempts + 1,
                  },
                  { delaySeconds: 0 },
                ],
              ]
            : []
        )
        expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toContainEqual(
          expect.objectContaining({
            message: deadLetters
              ? 'Queued email outcome unknown for a legacy claim'
              : 'Queued email already claimed; dropping this copy',
            deliveryId: original.id,
          })
        )
        expect(send).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    }
  )

  it.each([
    { owner: 'original', deadLetters: 1 },
    { owner: 'replacement', deadLetters: 1 },
    { owner: 'current', deadLetters: 1 },
    { owner: 'legacy', deadLetters: 1 },
    { owner: 'other', deadLetters: 0 },
  ] as const)(
    'handles a sealed claim from $owner after two ordinary cutoff handbacks',
    async ({ owner, deadLetters }) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const publish = vi.fn().mockResolvedValue(undefined)
        const { env, deadLetter } = withDeadLetters(send, publish)
        const original = message(job(), 2)
        const handBack = (queued: typeof original) =>
          handle({ messages: [queued] } as never, env, Date.now() + 10_000)
        await handBack(original)
        expect(original.acked).toBe(true)
        expect(publish.mock.calls[0][0]).toMatchObject({
          deliveryId: original.id,
          previousAttempts: 1,
          claimSourceMessageIds: [original.id],
        })

        const replacement = message<QueuedEmailJob>(publish.mock.calls[0][0], 2)
        await handBack(replacement)
        expect(replacement.acked).toBe(true)
        expect(publish.mock.calls[1][0]).toMatchObject({
          deliveryId: original.id,
          previousAttempts: 2,
          claimSourceMessageIds: [original.id, replacement.id],
        })

        const current = message<QueuedEmailJob>(
          publish.mock.calls[1][0],
          owner === 'current' ? 2 : 1
        )
        const ownerIds = {
          original: original.id,
          replacement: replacement.id,
          current: current.id,
          legacy: '',
          other: 'another-message',
        }
        const claim = crypto.randomUUID()
        const token = owner === 'legacy' ? claim : ownerIds[owner] + ':' + claim
        await db.db.none(
          'insert into queued_email_deliveries (id, claim_token, retry_at, expires_at) values ($1, $2, null, $3)',
          [original.id, token, Date.now() + DAY_MS]
        )

        await deliverOne(current, env)
        expect(current.acked).toBe(true)
        expect(current.retried).toBeUndefined()
        expect(send).not.toHaveBeenCalled()
        expect(deadLetter).toHaveBeenCalledTimes(deadLetters)
        if (deadLetters) {
          expect(deadLetter.mock.calls[0][0]).not.toHaveProperty('claimSourceMessageIds')
        }
      } finally {
        warn.mockRestore()
      }
    }
  )

  it('keeps earlier claim sources when a final attempt waits for a live claim', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn()
      const publish = vi.fn().mockResolvedValue(undefined)
      const { env, deadLetter } = withDeadLetters(send, publish)
      const original = message(job())
      const last = message<QueuedEmailJob>(
        {
          ...original.body,
          deliveryId: original.id,
          previousAttempts: MAX_ORDINARY_EMAIL_ATTEMPTS - 2,
          claimSourceMessageIds: [original.id],
        },
        2
      )
      await db.db.none(
        'insert into queued_email_deliveries (id, claim_token, retry_at, expires_at) values ($1, $2, $3, $4)',
        [
          original.id,
          original.id + ':' + crypto.randomUUID(),
          Date.now() + MINUTE_MS,
          Date.now() + DAY_MS,
        ]
      )

      await deliverOne(last, env)
      expect(last.acked).toBe(true)
      expect(publish).toHaveBeenCalledTimes(1)
      const [copy] = publish.mock.calls[0]
      expect(copy).toMatchObject({
        deliveryId: original.id,
        settleOnly: true,
        claimSourceMessageIds: [original.id, last.id],
      })

      await db.db.none('update queued_email_deliveries set retry_at = null where id = $1', [
        original.id,
      ])
      const settlement = message<QueuedEmailJob>(copy)
      await deliverOne(settlement, env)
      expect(settlement.acked).toBe(true)
      expect(deadLetter).toHaveBeenCalledTimes(1)
      expect(deadLetter.mock.calls[0][0]).not.toHaveProperty('claimSourceMessageIds')
      expect(send).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('drops a stray settlement source when a final attempt waits for another delivery', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn()
      const publish = vi.fn().mockResolvedValue(undefined)
      const { env } = withQueue(send, publish)
      const last = message<QueuedEmailJob>({
        ...job(),
        previousAttempts: MAX_ORDINARY_EMAIL_ATTEMPTS - 1,
        settlementSource: { messageId: 'stale', mayOwnLegacyClaim: true },
      })
      await db.db.none(
        `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
         values ($1, $2, $3, $4)`,
        [
          last.id,
          `${crypto.randomUUID()}:${crypto.randomUUID()}`,
          Date.now() + MINUTE_MS,
          Date.now() + DAY_MS,
        ]
      )
      await deliverOne(last, env)
      expect(last.acked).toBe(true)
      expect(publish).toHaveBeenCalledTimes(1)
      const [copy] = publish.mock.calls[0]
      expect(copy).toMatchObject({
        deliveryId: last.id,
        previousAttempts: MAX_ORDINARY_EMAIL_ATTEMPTS,
        settleOnly: true,
      })
      expect(copy).not.toHaveProperty('settlementSource')
      expect(send).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('replays a native dead letter with the delivery id and claim token from the repair log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const send = vi
        .fn()
        .mockRejectedValueOnce(withCode('E_RATE_LIMIT_EXCEEDED'))
        .mockResolvedValue({ messageId: 'sent' })
      const { env, deadLetter } = withDeadLetters(send, vi.fn())
      deadLetter.mockRejectedValueOnce(new Error('Queue down'))
      const restoreD1 = loseD1Reply(
        /^update queued_email_deliveries set (retry_at = \d+|claim_token = .*retry_at)/,
        false,
        2
      )
      const exhausted = message(job(), MAX_ORDINARY_EMAIL_ATTEMPTS)
      await deliverOne(exhausted, env)
      expect(exhausted.acked).toBe(false)
      expect(exhausted.retried).toBeDefined()
      // Cloudflare forwards the original body when the native budget runs out.
      const nativeBody = exhausted.body
      expect(nativeBody).not.toHaveProperty('deliveryId')
      expect(nativeBody).not.toHaveProperty('claimToken')
      const { deliveryId, claimToken } = JSON.parse(error.mock.calls[0][0])
      expect(deliveryId).toBe(exhausted.id)
      expect(claimToken).toEqual(expect.any(String))

      restoreD1()
      const replayBody = { ...nativeBody, deliveryId, claimToken }
      const replay = message(replayBody)
      await deliverOne(replay, env)
      expect(replay.acked).toBe(true)
      expect(send).toHaveBeenCalledTimes(2)
      const duplicate = message(replayBody)
      await deliverOne(duplicate, env)
      expect(duplicate.acked).toBe(true)
      expect(send).toHaveBeenCalledTimes(2)
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it('acknowledges a settlement check when another delivery started the send', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
      const publish = vi.fn()
      const { env, deadLetter } = withDeadLetters(send, publish)
      const original = message(job())
      await deliverOne(original, env)
      expect(original.acked).toBe(true)

      const late = message<QueuedEmailJob>({
        ...original.body,
        deliveryId: original.id,
        firstQueuedAt: original.timestamp.getTime(),
        previousAttempts: 11,
        settleOnly: true,
      })
      await deliverOne(late, env)
      expect(late.acked).toBe(true)
      expect(deadLetter).not.toHaveBeenCalled()
      expect(publish).not.toHaveBeenCalled()
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('waits out a D1 outage before dead-lettering a settlement check', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn()
      const { env, deadLetter } = withDeadLetters(send, vi.fn())
      loseD1Reply(/^select retry_at, claim_token from/, false, 2)
      const late = message<QueuedEmailJob>({
        ...job(),
        previousAttempts: 11,
        settleOnly: true,
      })
      // Another delivery may still be sending it: retry while retries last.
      await deliverOne(late, env)
      expect(late.acked).toBe(false)
      expect(late.retried).toEqual({ delaySeconds: 60 })
      expect(deadLetter).not.toHaveBeenCalled()

      late.attempts = MAX_ORDINARY_EMAIL_ATTEMPTS - 1
      await deliverOne(redeliver(late), env)
      expect(late.acked).toBe(true)
      expect(deadLetter.mock.calls).toEqual([
        [
          {
            ...job(),
            deliveryId: late.id,
            firstQueuedAt: late.timestamp.getTime(),
            previousAttempts: 11 + MAX_ORDINARY_EMAIL_ATTEMPTS,
          },
          { delaySeconds: 0 },
        ],
      ])
      expect(send).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('drops an over-budget copy from before settleOnly once another delivery started it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
      const publish = vi.fn()
      const { env, deadLetter } = withDeadLetters(send, publish)
      const original = message(job())
      await deliverOne(original, env)
      expect(original.acked).toBe(true)

      // Earlier releases queued a held final attempt without settleOnly.
      const legacy = message<QueuedEmailJob>({
        ...original.body,
        deliveryId: original.id,
        firstQueuedAt: original.timestamp.getTime(),
        previousAttempts: 11,
      })
      await deliverOne(legacy, env)
      expect(legacy.acked).toBe(true)
      expect(deadLetter).not.toHaveBeenCalled()
      expect(publish).not.toHaveBeenCalled()
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
    }
  })

  it.each([true, false])(
    'settles a held final attempt whose settlement copy could not be published (holder starts: %s)',
    async (holderStarts) => {
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const publish = vi.fn().mockRejectedValue(new Error('Queue down'))
        const { env, deadLetter } = withDeadLetters(send, publish)
        const last = message<QueuedEmailJob>(
          { ...job(), deliveryId: 'held', previousAttempts: 5 },
          6
        )
        const leaseEnds = now + QUEUED_EMAIL_CLAIM_LEASE_MS
        await db.db.none(
          `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
           values ('held', $1, $2, $3)`,
          [`holder:${crypto.randomUUID()}`, leaseEnds, now + DAY_MS]
        )
        await deliverOne(last, env)
        expect(last.acked).toBe(false)
        expect(last.retried).toEqual({
          delaySeconds: QUEUED_EMAIL_CLAIM_LEASE_MS / 1000,
        })

        // The native retry carries the original body, without settleOnly.
        await db.db.none(`update queued_email_deliveries set retry_at = $1 where id = 'held'`, [
          holderStarts ? null : leaseEnds,
        ])
        clock.mockReturnValue(leaseEnds)
        await deliverOne(redeliver(last), env)
        expect(last.acked).toBe(true)
        expect(deadLetter).toHaveBeenCalledTimes(holderStarts ? 0 : 1)
        expect(publish).toHaveBeenCalledTimes(1)
        expect(send).not.toHaveBeenCalled()
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it.each([
    { holderStarts: true, ageMs: 0 },
    { holderStarts: false, ageMs: 0 },
    { holderStarts: false, ageMs: 14 * DAY_MS - 1000 },
  ])(
    'settles the final attempt after a hold (holder starts: $holderStarts, age: $ageMs ms)',
    async ({ holderStarts, ageMs }) => {
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const publish = vi.fn()
        const { env, deadLetter } = withDeadLetters(send, publish)
        const last = message({
          ...job(),
          firstQueuedAt: now - ageMs,
          previousAttempts: 10,
        })
        const leaseEnds = now + QUEUED_EMAIL_CLAIM_LEASE_MS
        await db.db.none(
          `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
           values ($1, 'holder', $2, $3)`,
          [last.id, leaseEnds, now + DAY_MS]
        )
        await deliverOne(last, env)
        expect(last.acked).toBe(true)
        expect(deadLetter).not.toHaveBeenCalled()
        expect(publish.mock.calls).toEqual([
          [
            {
              ...last.body,
              deliveryId: last.id,
              previousAttempts: 11,
              settleOnly: true,
            },
            { delaySeconds: QUEUED_EMAIL_CLAIM_LEASE_MS / 1000 },
          ],
        ])

        if (holderStarts) {
          await db.db.none('update queued_email_deliveries set retry_at = null where id = $1', [
            last.id,
          ])
        }
        clock.mockReturnValue(leaseEnds)
        const copy = message(publish.mock.calls[0][0])
        await deliverOne(copy, env)
        expect(copy.acked).toBe(true)
        expect(deadLetter).toHaveBeenCalledTimes(holderStarts ? 0 : 1)
        if (!holderStarts) {
          expect(deadLetter.mock.calls[0][0]).not.toHaveProperty('settleOnly')
        }
        expect(publish).toHaveBeenCalledTimes(1)
        expect(send).not.toHaveBeenCalled()
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it.each([false, true])(
    'rechecks a successor claim before settling (hold persists through the retry limit: %s)',
    async (staysHeld) => {
      const now = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const publish = vi.fn()
        const { env, deadLetter } = withDeadLetters(send, publish)
        const settlement = message<QueuedEmailJob>({
          ...job(),
          deliveryId: 'successor-claim',
          firstQueuedAt: now - MINUTE_MS,
          previousAttempts: 11,
          settleOnly: true,
        })
        const leaseEnds = now + QUEUED_EMAIL_CLAIM_LEASE_MS
        await db.db.none(
          `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
           values ($1, 'successor', $2, $3)`,
          [settlement.body.deliveryId, leaseEnds, now + DAY_MS]
        )
        await deliverOne(settlement, env)
        expect(settlement.acked).toBe(false)
        expect(settlement.retried).toEqual({
          delaySeconds: QUEUED_EMAIL_CLAIM_LEASE_MS / 1000,
        })
        expect(deadLetter).not.toHaveBeenCalled()

        if (staysHeld) {
          settlement.attempts = MAX_ORDINARY_EMAIL_ATTEMPTS - 1
        } else {
          await db.db.none('update queued_email_deliveries set retry_at = null where id = $1', [
            settlement.body.deliveryId,
          ])
          clock.mockReturnValue(leaseEnds)
        }
        await deliverOne(redeliver(settlement), env)
        expect(settlement.acked).toBe(true)
        expect(deadLetter).toHaveBeenCalledTimes(staysHeld ? 1 : 0)
        expect(publish).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it('keeps a replayed claim past the original cleanup deadline', async () => {
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi
        .fn()
        .mockRejectedValueOnce(withCode('E_RATE_LIMIT_EXCEEDED'))
        .mockResolvedValue({ messageId: 'sent' })
      const { env, deadLetter } = withDeadLetters(send, vi.fn())
      const original = message({ ...job(), firstQueuedAt: now }, 11)
      await deliverOne(original, env)
      expect(deadLetter).toHaveBeenCalledTimes(1)

      const replayedAt = now + 14.5 * DAY_MS
      clock.mockReturnValue(replayedAt)
      const replay = message<QueuedEmailJob>({
        ...deadLetter.mock.calls[0][0],
        firstQueuedAt: replayedAt,
        previousAttempts: undefined,
      })
      await deliverOne(replay, env)
      expect(replay.acked).toBe(true)
      expect(send).toHaveBeenCalledTimes(2)

      clock.mockReturnValue(now + 15 * DAY_MS)
      await db.db.none('delete from queued_email_deliveries where expires_at <= $1', [Date.now()])
      await deliverOne(redeliver(replay), env)
      expect(send).toHaveBeenCalledTimes(2)
    } finally {
      clock.mockRestore()
      warn.mockRestore()
    }
  })

  it('logs an exhausted email when no dead-letter queue is bound', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { env } = withQueue(vi.fn(), vi.fn())
      const late = message({ ...job(), previousAttempts: 11 })
      await deliverOne(late, env)
      expect(late.acked).toBe(false)
      expect(late.retried).toEqual({ delaySeconds: 3600 })
      expect(JSON.parse(error.mock.calls[0][0])).toMatchObject({
        message: 'Queued email retries exhausted, but EMAIL_DEAD_LETTERS is not bound',
        deliveryId: late.id,
        attempt: 12,
      })
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it('keeps a native retry when publication and claim repair both fail', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const send = vi.fn()
      const publish = vi.fn().mockRejectedValue(new Error('Queue down'))
      const { env } = withQueue(send, publish)
      loseD1Reply(
        /^update queued_email_deliveries set (retry_at = null|claim_token = .*retry_at)/,
        false,
        2
      )
      const current = message(job())
      await deliverOne(current, env)
      expect(current.acked).toBe(false)
      expect(current.retried).toEqual({ delaySeconds: 60 })
      expect(send).not.toHaveBeenCalled()
      expect(JSON.parse(error.mock.calls[0][0])).toMatchObject({
        message: 'Could not repair queued email claim; it may not be sent',
        deliveryId: current.id,
      })
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it.each([
    [1, 60],
    [4, 480],
    [10, 3600],
  ])(
    'backs off attempt %i to claim an email from D1 by %i seconds',
    async (attempts, delaySeconds) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const { env } = fakeEnv({ EMAIL: { send } })
        loseD1Reply(/insert into queued_email_deliveries/, false)
        const queued = message(job(), attempts)
        await deliverOne(queued, env)
        expect(queued.retried).toEqual({ delaySeconds })
        expect(send).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    }
  )

  it.each([true, false])(
    'hands back unstarted final attempts as fresh messages (queue publish succeeds: %s)',
    async (publishSucceeds) => {
      const start = Date.now()
      const deadlineAt = start + QUEUE_CONSUMER_WALL_TIME_MS
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
      const send = vi.fn(async () => {
        clock.mockReturnValue(deadlineAt - 60_000)
        return { messageId: 'x' }
      })
      const rejectedPublishes = [
        { error: new Error('Message size out of bounds (10204)'), code: 10204 },
        { error: new Error('Queue disabled (10252)'), code: 10252 },
      ]
      const publish = publishSucceeds
        ? vi.fn().mockResolvedValue(undefined)
        : vi
            .fn()
            .mockRejectedValueOnce(rejectedPublishes[0].error)
            .mockRejectedValueOnce(rejectedPublishes[1].error)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { env } = fakeEnv({
          EMAIL: { send },
          EMAIL_QUEUE: {
            send: publish,
            sendBatch: vi.fn(),
            metrics: vi.fn(),
          },
        })
        const ordinary = message(job())
        const digest = message({ digestId: 'final' }, 11)
        const tail = message(job({ to: 'bo@example.test' }), 11)
        const expiredSettlement = message<QueuedEmailJob>({
          ...job(),
          firstQueuedAt: start - 14 * DAY_MS,
          previousAttempts: 11,
          settleOnly: true,
        })
        const exhausted = message({ ...job(), previousAttempts: 11 })
        await handle(
          {
            messages: [ordinary, digest, tail, expiredSettlement, exhausted],
          } as never,
          env,
          deadlineAt
        )
        expect(send).toHaveBeenCalledTimes(1)
        expect(ordinary.acked).toBe(true)
        expect(publish.mock.calls).toEqual([
          [{ digestId: 'final' }, { delaySeconds: 30 }],
          [
            {
              ...tail.body,
              deliveryId: tail.id,
              firstQueuedAt: tail.timestamp.getTime(),
              previousAttempts: 10,
              claimSourceMessageIds: [tail.id],
            },
            { delaySeconds: 30 },
          ],
        ])
        for (const deferred of [digest, tail]) {
          expect(deferred.acked).toBe(publishSucceeds)
          expect(deferred.retried).toEqual(publishSucceeds ? undefined : { delaySeconds: 30 })
        }
        const warnings = warn.mock.calls
          .map(([line]) => JSON.parse(line))
          .filter(({ message }) => message === 'Could not republish unstarted emails')
        expect(warnings).toEqual(
          publishSucceeds
            ? []
            : [digest, tail].map(({ id }, index) =>
                expect.objectContaining({
                  messageId: id,
                  queueError: rejectedPublishes[index].code,
                })
              )
        )
        for (const { error } of rejectedPublishes)
          expect(warn.mock.calls.flat().join('')).not.toContain(error.message)
        for (const deferred of [expiredSettlement, exhausted]) {
          expect(deferred.acked).toBe(false)
          expect(deferred.retried).toEqual({ delaySeconds: 30 })
        }
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it.each([true, false])(
    'settles on the last native delivery with 70 seconds left (settlement comes first: %s)',
    async (settlementFirst) => {
      const start = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const publish = vi.fn().mockResolvedValue(undefined)
        const { env, deadLetter } = withDeadLetters(send, publish)
        await db.db.none(
          `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
           values ('started', $1, null, $2)`,
          [`holder:${crypto.randomUUID()}`, start + DAY_MS]
        )
        const settles = message(
          { ...job(), deliveryId: 'started', previousAttempts: 5 },
          MAX_ORDINARY_EMAIL_ATTEMPTS
        )
        const ordinary = message(job())
        const messages = settlementFirst ? [settles, ordinary] : [ordinary, settles]
        await handle({ messages } as never, env, start + 70_000)
        expect(settles.acked).toBe(true)
        expect(settles.retried).toBeUndefined()
        expect(ordinary.acked).toBe(true)
        expect(publish.mock.calls).toEqual([
          [
            {
              ...ordinary.body,
              deliveryId: ordinary.id,
              firstQueuedAt: start,
              previousAttempts: 0,
            },
            { delaySeconds: 30 },
          ],
        ])
        expect(deadLetter).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it('hands back settlements only when their last native delivery cannot fit', async () => {
    const start = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn()
      const publish = vi.fn().mockResolvedValue(undefined)
      const { env, deadLetter } = withDeadLetters(send, publish)
      const settlement = (deliveryId: string, attempts: number) =>
        message<QueuedEmailJob>(
          {
            ...job(),
            deliveryId,
            firstQueuedAt: start,
            previousAttempts: 11,
            settleOnly: true,
          },
          attempts
        )
      // Past the cutoff, a settlement check on its last delivery continues as
      // a fresh settleOnly copy rather than being dead-lettered unsettled.
      // One with native retries left keeps its own message.
      const lastDelivery = settlement('waiting', MAX_ORDINARY_EMAIL_ATTEMPTS)
      const earlier = settlement('waiting', MAX_ORDINARY_EMAIL_ATTEMPTS - 1)
      await handle({ messages: [lastDelivery, earlier] } as never, env, start + 10_000)
      expect(publish.mock.calls).toEqual([
        [{ ...lastDelivery.body, previousAttempts: 21 }, { delaySeconds: 30 }],
      ])
      expect(lastDelivery.acked).toBe(true)
      expect(lastDelivery.retried).toBeUndefined()
      expect(earlier.acked).toBe(false)
      expect(earlier.retried).toEqual({ delaySeconds: 30 })
      expect(deadLetter).not.toHaveBeenCalled()
      // A settlement published before owner tracking cannot own a legacy claim.
      await db.db.none(
        `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
         values ($1, $2, null, $3)`,
        [lastDelivery.body.deliveryId, crypto.randomUUID(), start + DAY_MS]
      )
      const copy = message<QueuedEmailJob>(publish.mock.calls[0][0])
      await deliverOne(copy, env)
      expect(copy.acked).toBe(true)
      expect(deadLetter).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
      warn.mockRestore()
    }
  })

  it.each([
    { owner: 'original', priorAttempts: 5, handoffs: 1, deadLetters: 1 },
    { owner: 'original', priorAttempts: 5, handoffs: 2, deadLetters: 1 },
    { owner: 'legacy', priorAttempts: 5, handoffs: 1, deadLetters: 1 },
    { owner: 'legacy', priorAttempts: 11, handoffs: 1, deadLetters: 0 },
    { owner: 'another', priorAttempts: 5, handoffs: 1, deadLetters: 0 },
  ])(
    'settles a $owner claim after $handoffs last-delivery handoff(s), with $priorAttempts prior attempts',
    async ({ owner, priorAttempts, handoffs, deadLetters }) => {
      const start = Date.now()
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const publish = vi.fn().mockResolvedValue(undefined)
        const { env, deadLetter } = withDeadLetters(send, publish)
        const original = message<QueuedEmailJob>(
          { ...job(), firstQueuedAt: start, previousAttempts: priorAttempts },
          MAX_ORDINARY_EMAIL_ATTEMPTS
        )
        const uuid = crypto.randomUUID()
        const token =
          owner === 'legacy' ? uuid : `${owner === 'original' ? original.id : 'another'}:${uuid}`
        await db.db.none(
          `insert into queued_email_deliveries (id, claim_token, retry_at, expires_at)
           values ($1, $2, null, $3)`,
          [original.id, token, start + DAY_MS]
        )
        let last = original
        let replacement: QueuedEmailJob = original.body
        for (let index = 0; index < handoffs; index++) {
          await handle({ messages: [last] } as never, env, Date.now() + 10_000)
          expect(last.acked).toBe(true)
          expect(last.retried).toBeUndefined()
          const [body, delay] = publish.mock.calls[index]
          expect(delay).toEqual({ delaySeconds: 30 })
          expect(body).toEqual({
            ...original.body,
            deliveryId: original.id,
            previousAttempts: priorAttempts + (index + 1) * (MAX_ORDINARY_EMAIL_ATTEMPTS - 1),
            settleOnly: true,
            ...(priorAttempts < MAX_ORDINARY_EMAIL_ATTEMPTS
              ? { claimSourceMessageIds: [original.id] }
              : {}),
          })
          replacement = body
          last = message(replacement, MAX_ORDINARY_EMAIL_ATTEMPTS)
        }

        const copy = message(replacement)
        await deliverOne(copy, env)
        expect(copy.acked).toBe(true)
        expect(copy.retried).toBeUndefined()
        expect(deadLetter).toHaveBeenCalledTimes(deadLetters)
        if (deadLetters) {
          const [settled] = deadLetter.mock.calls[0]
          expect(settled).toMatchObject({
            deliveryId: original.id,
            previousAttempts: priorAttempts + handoffs * (MAX_ORDINARY_EMAIL_ATTEMPTS - 1) + 1,
          })
          expect(settled.claimToken).toBeUndefined()
          expect(settled).not.toHaveProperty('settleOnly')
          expect(settled).not.toHaveProperty('settlementSource')
        }
        expect(send).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    }
  )

  it.each([
    { modern: true, mayOwnLegacyClaim: false, deadLetters: 1 },
    { modern: false, mayOwnLegacyClaim: true, deadLetters: 1 },
    { modern: false, mayOwnLegacyClaim: false, deadLetters: 0 },
  ])(
    'keeps preexisting settlement ownership through cutoff ($modern, $mayOwnLegacyClaim)',
    async ({ modern, mayOwnLegacyClaim, deadLetters }) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const publish = vi.fn().mockResolvedValue(undefined)
        const { env, deadLetter } = withDeadLetters(send, publish)
        const original = message(job())
        const legacySettlement = message<QueuedEmailJob>(
          {
            ...original.body,
            deliveryId: original.id,
            previousAttempts: MAX_ORDINARY_EMAIL_ATTEMPTS,
            settleOnly: true,
            settlementSource: { messageId: original.id, mayOwnLegacyClaim },
          },
          MAX_ORDINARY_EMAIL_ATTEMPTS
        )
        const claim = crypto.randomUUID()
        await db.db.none(
          'insert into queued_email_deliveries (id, claim_token, retry_at, expires_at) values ($1, $2, null, $3)',
          [original.id, modern ? original.id + ':' + claim : claim, Date.now() + DAY_MS]
        )
        await handle({ messages: [legacySettlement] } as never, env, Date.now() + 10_000)
        expect(legacySettlement.acked).toBe(true)
        const copy = message<QueuedEmailJob>(publish.mock.calls[0][0])
        expect(copy.body.settlementSource).toEqual(legacySettlement.body.settlementSource)
        await deliverOne(copy, env)
        expect(copy.acked).toBe(true)
        expect(deadLetter).toHaveBeenCalledTimes(deadLetters)
        expect(send).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    }
  )

  it('falls back to native retry when the final settlement handoff fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const send = vi.fn()
      const publish = vi.fn().mockRejectedValue(new Error('Queue down'))
      const { env, deadLetter } = withDeadLetters(send, publish)
      const original = message({ ...job(), previousAttempts: 5 }, MAX_ORDINARY_EMAIL_ATTEMPTS)
      await handle({ messages: [original] } as never, env, Date.now() + 10_000)
      expect(publish).toHaveBeenCalledTimes(1)
      expect(original.acked).toBe(false)
      expect(original.retried).toEqual({ delaySeconds: 30 })
      expect(deadLetter).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it.each([true, false])(
    'hands back sends before a slow settlement (settlement comes first: %s)',
    async (settlementFirst) => {
      const start = Date.now()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const send = vi.fn()
        const publish = vi.fn().mockResolvedValue(undefined)
        const { env, deadLetter } = withDeadLetters(send, publish)
        // A slow dead-letter publish takes most of what's left.
        deadLetter.mockImplementation(async () => {
          clock.mockReturnValue(start + 66_000)
        })
        const ordinary = message(job(), MAX_ORDINARY_EMAIL_ATTEMPTS)
        const settles = message<QueuedEmailJob>({
          ...job(),
          deliveryId: 'unclaimed',
          firstQueuedAt: start,
          previousAttempts: MAX_ORDINARY_EMAIL_ATTEMPTS,
        })
        const messages = settlementFirst ? [settles, ordinary] : [ordinary, settles]
        await handle({ messages } as never, env, start + 70_000)
        expect(publish.mock.calls).toEqual([
          [
            {
              ...ordinary.body,
              deliveryId: ordinary.id,
              firstQueuedAt: start,
              previousAttempts: MAX_ORDINARY_EMAIL_ATTEMPTS - 1,
              claimSourceMessageIds: [ordinary.id],
            },
            { delaySeconds: 30 },
          ],
        ])
        expect(ordinary.acked).toBe(true)
        expect(settles.acked).toBe(true)
        expect(deadLetter).toHaveBeenCalledTimes(1)
        expect(publish.mock.invocationCallOrder[0]).toBeLessThan(
          deadLetter.mock.invocationCallOrder[0]
        )
        expect(send).not.toHaveBeenCalled()
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )

  it('starts settlement while a handback is in flight and waits for its result', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let finishHandoff = () => {}
    const handoff = new Promise<void>((resolve) => {
      finishHandoff = resolve
    })
    const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
    const publish = vi.fn().mockReturnValue(handoff)
    const { env, deadLetter } = withDeadLetters(send, publish)
    const digest = message({ digestId: 'deferred-digest' })
    const ordinary = message(job())
    const settles = message({
      ...job(),
      previousAttempts: MAX_ORDINARY_EMAIL_ATTEMPTS,
    })
    let finished = false
    const handling = handle(
      { messages: [digest, ordinary, settles] } as never,
      env,
      Date.now() + 285_000
    ).then(() => {
      finished = true
    })
    try {
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(publish).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledTimes(1)
      expect(deadLetter).toHaveBeenCalledTimes(1)
      expect(send.mock.invocationCallOrder[0]).toBeLessThan(deadLetter.mock.invocationCallOrder[0])
      expect(ordinary.acked).toBe(true)
      expect(settles.acked).toBe(true)
      expect(digest.acked).toBe(false)
      expect(finished).toBe(false)
    } finally {
      finishHandoff()
      await handling
      warn.mockRestore()
    }
    expect(digest.acked).toBe(true)
  })

  // Runs `before` as each requeued-digest timestamp write reaches D1.
  const onDigestStamp = (before: () => void | Promise<void>) => {
    const prepare = db.d1.prepare.bind(db.d1)
    return vi.spyOn(db.d1, 'prepare').mockImplementation((sql) => {
      const statement = prepare(sql)
      if (!sql.includes('set queue_published_at = max')) return statement
      return {
        ...statement,
        all: async () => {
          await before()
          return statement.all()
        },
      }
    })
  }
  // D1 runs in memory here, so one turn lets every pending write finish.
  const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve))

  it('records a handed-back digest without holding up settlement', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const send = vi.fn()
    const publish = vi.fn().mockResolvedValue(undefined)
    const { env, deadLetter } = withDeadLetters(send, publish)
    const digest = message({ digestId: 'deferred-digest' })
    const settles = message({
      ...job(),
      previousAttempts: MAX_ORDINARY_EMAIL_ATTEMPTS,
    })
    let finishStamp = () => {}
    const stampHeld = new Promise<void>((resolve) => {
      finishStamp = resolve
    })
    const stamp = vi.fn(() => stampHeld)
    const slowDb = onDigestStamp(stamp)
    let finished = false
    const handling = handle(
      { messages: [digest, settles] } as never,
      env,
      Date.now() + 90_000
    ).then(() => {
      finished = true
    })
    try {
      await nextTurn()
      // The digest is recorded as soon as it's handed back, and settlement
      // goes on while that write is slow.
      expect(digest.acked).toBe(true)
      expect(stamp).toHaveBeenCalledTimes(1)
      expect(settles.acked).toBe(true)
      expect(settles.retried).toBeUndefined()
      expect(deadLetter).toHaveBeenCalledTimes(1)
      expect(finished).toBe(false)
    } finally {
      finishStamp()
      await handling
      slowDb.mockRestore()
      warn.mockRestore()
    }
    expect(publish).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
  })

  it('records a handed-back digest even when a later send runs to the deadline', async () => {
    const start = Date.now()
    const deadlineAt = start + 285_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
    const stampedAt: number[] = []
    const stamps = onDigestStamp(() => void stampedAt.push(Date.now()))
    const send = vi.fn(async () => {
      // Let the handback land, then take up the rest of the invocation.
      await nextTurn()
      clock.mockReturnValue(deadlineAt - 4_000)
      return { messageId: 'sent' }
    })
    const publish = vi.fn().mockResolvedValue(undefined)
    const { env } = withQueue(send, publish)
    const digest = message({ digestId: 'deferred-digest' })
    const ordinary = message(job())
    try {
      await handle({ messages: [digest, ordinary] } as never, env, deadlineAt)
      expect(digest.acked).toBe(true)
      expect(ordinary.acked).toBe(true)
      expect(send).toHaveBeenCalledTimes(1)
      expect(stampedAt).toEqual([start])
    } finally {
      stamps.mockRestore()
      clock.mockRestore()
    }
  })

  it('waits for every handback before failing the batch', async () => {
    const start = Date.now()
    const deadlineAt = start + 285_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    let finishPublish = () => {}
    const publish = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finishPublish = resolve
        })
      )
    const send = vi.fn(async () => {
      // Leave too little time for the next email, so it's handed back too.
      clock.mockReturnValue(deadlineAt - 100_000)
      return { messageId: 'sent' }
    })
    const { env } = withQueue(send, publish)
    const ackFailed = new Error('ack failed')
    const digest = message({ digestId: 'deferred-digest' })
    digest.ack = () => {
      throw ackFailed
    }
    const first = message(job())
    const second = message(job({ to: 'bo@example.test' }))
    let outcome: unknown = 'pending'
    const handling = handle({ messages: [digest, first, second] } as never, env, deadlineAt)
      .then(
        () => 'resolved',
        (err: unknown) => err
      )
      .then((result) => {
        outcome = result
      })
    try {
      await nextTurn()
      expect(publish).toHaveBeenCalledTimes(2)
      expect(first.acked).toBe(true)
      // The first handback failed, but the second is still publishing.
      expect(outcome).toBe('pending')
      finishPublish()
      await handling
      expect(outcome).toBe(ackFailed)
      expect(second.acked).toBe(true)
      expect(error.mock.calls.map(([line]) => JSON.parse(line))).toContainEqual(
        expect.objectContaining({
          message: 'Could not hand back unstarted emails',
        })
      )
    } finally {
      finishPublish()
      await handling
      clock.mockRestore()
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it('preserves malformed bodies for inspection while valid jobs continue', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
      const { env, deadLetter } = withDeadLetters(send, vi.fn())
      const text = 'to: ann@example.test'
      const bytes = Uint8Array.of(0, 255)
      const shared = { diagnostic: 'shared' }
      const cycle: { self?: unknown } = {}
      cycle.self = cycle
      // The detail key and JSON punctuation add 13 bytes.
      const detailAtLimit = `${'é'.repeat(63_943)}a`
      // As UTF-8, exactly the dead-letter budget.
      const textAtLimit = 'é'.repeat(63_950)
      // 127,950 bytes as JSON. V8 stores the array-index keys as numbers.
      const numericKeys = {
        ...Object.fromEntries(Array.from({ length: 6_200 }, (_, i) => [1_000_000_000 + i, 0])),
        detail: 'a'.repeat(34_935) + 'Ā',
      }
      const fixtures: [unknown, string][] = [
        [text, 'text'],
        [textAtLimit, 'text'],
        // Over the budget, estimate which encoding to try first.
        [textAtLimit + 'a', 'v8'],
        ['é'.repeat(64_000), 'v8'],
        ['a'.repeat(127_899) + 'Ā', 'text'],
        ['a'.repeat(127_899) + 'é', 'text'],
        [numericKeys, 'v8'],
        [bytes.buffer, 'bytes'],
        [bytes, 'bytes'],
        [bytes.subarray(1), 'v8'],
        [bytes.subarray(0, 1), 'v8'],
        [Uint8ClampedArray.of(0, 255), 'v8'],
        ['\uD800', 'v8'],
        [NaN, 'v8'],
        [Infinity, 'v8'],
        [BigInt(1), 'v8'],
        [null, 'json'],
        [{}, 'json'],
        [[], 'json'],
        [Object.assign(['malformed'], { diagnostic: 'keep me' }), 'v8'],
        [Object.assign(Array(1), { diagnostic: 'fills no index' }), 'v8'],
        [{ detail: -0 }, 'v8'],
        [{ first: shared, second: shared }, 'v8'],
        [cycle, 'v8'],
        [{ detail: detailAtLimit }, 'json'],
        [{ detail: detailAtLimit + 'a' }, 'v8'],
        [{ detail: 'a'.repeat(127_886) + 'Ā' }, 'json'],
        [{ ...job(), template: 'constructor' }, 'json'],
        [{ ...job(), template: 'market-closee' }, 'json'],
        [{ ...job(), data: { name: 42 } }, 'json'],
        [{ ...job(), firstQueuedAt: 'yesterday' }, 'json'],
        [{ ...job(), previousAttempts: -1 }, 'json'],
        [{ ...job(), claimSourceMessageIds: ['valid', 42] }, 'json'],
        [{ ...job(), claimSourceMessageIds: Array(1), previousAttempts: 1 }, 'v8'],
        [{ ...job(), to: undefined }, 'v8'],
        [{ ...job(), firstQueuedAt: new Date() }, 'v8'],
        [{ ...job(), template: 'a\uD800' }, 'v8'],
        [{ '\uDC00': 'key' }, 'v8'],
        [{ digestId: '' }, 'json'],
        [{ digestId: 'broken', repair: { sendingAt: Date.now() } }, 'json'],
      ]
      const malformed = fixtures.map(([body]) => message(body))
      const ordinary = message(job())
      const digest = message({ digestId: 'already-processed' })
      await handle(
        { messages: [...malformed, ordinary, digest] } as never,
        env,
        Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
      )

      expect(ordinary.acked).toBe(true)
      expect(digest.acked).toBe(true)
      expect(send).toHaveBeenCalledTimes(1)
      expect(db.calls).toHaveLength(3) // Ordinary claim and start, then digest lookup.
      expect(deadLetter.mock.calls).toEqual(
        fixtures.map(([body, contentType]) => [
          body instanceof ArrayBuffer ? new Uint8Array(body) : body,
          { delaySeconds: 0, contentType },
        ])
      )
      expect(malformed.every((m) => m.acked && m.retried === undefined)).toBe(true)
      const logged: string[] = error.mock.calls.map(([line]) => line)
      expect(logged.map((line) => JSON.parse(line))).toContainEqual(
        expect.objectContaining({
          message: 'Unreadable queued email; sending it to the dead-letter queue',
          messageId: malformed[0].id,
          bodyType: 'string',
        })
      )
      expect(logged.join('\n')).not.toContain(text)
    } finally {
      error.mockRestore()
    }
  })

  const sizeRejection = new Error('Message size out of bounds (10204)')

  it.each([
    // Within the budget as text or JSON, but about half that size as V8.
    { body: 'é'.repeat(63_950), first: 'text', alternate: 'v8' },
    {
      body: { detail: 'é'.repeat(63_943) + 'a' },
      first: 'json',
      alternate: 'v8',
    },
  ])(
    'tries $alternate after a mocked $first size rejection',
    async ({ body, first, alternate }) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { env, deadLetter } = withDeadLetters(vi.fn(), vi.fn())
        const malformed = message(body)
        deadLetter.mockRejectedValueOnce(sizeRejection).mockImplementationOnce(async () => {
          expect(malformed.acked).toBe(false)
          expect(malformed.retried).toBeUndefined()
        })

        await handle(
          { messages: [malformed] } as never,
          env,
          Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
        )

        expect(deadLetter.mock.calls).toEqual([
          [body, { delaySeconds: 0, contentType: first }],
          [body, { delaySeconds: 0, contentType: alternate }],
        ])
        expect(malformed.acked).toBe(true)
        expect(malformed.retried).toBeUndefined()
        expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
          expect.objectContaining({
            message:
              'The dead-letter queue rejected the body as too large; trying another encoding',
            messageId: malformed.id,
            contentType: first,
            alternate,
            error: 'Error',
          }),
        ])
      } finally {
        warn.mockRestore()
        error.mockRestore()
      }
    }
  )

  // A queue that measures V8 with Node's serializer and counts metadata
  // toward the 128,000-byte limit.
  async function sendWithMetadata(
    payload: unknown,
    { contentType }: { contentType: 'text' | 'json' | 'v8' },
    metadataBytes: number
  ) {
    const bytes =
      contentType === 'v8'
        ? serialize(payload).byteLength
        : Buffer.byteLength(contentType === 'json' ? JSON.stringify(payload) : String(payload))
    if (bytes + metadataBytes > 128_000) throw sizeRejection
  }

  // The V8 lower bound is 127,900 bytes, but serialization takes 127,907.
  // The JSON body is 127,901 bytes and fits when less metadata is counted.
  const jsonAlternate = { detail: 'a'.repeat(127_878), i: 1e21 }
  it.each([
    // V8's framing makes it 4 bytes larger than JSON, and neither fits.
    {
      body: { detail: 'a'.repeat(127_986) },
      sent: ['json'],
      metadataBytes: 100,
      fits: false,
    },
    // Over the budget as text, but about half that size as V8.
    {
      body: 'é'.repeat(63_950) + 'a',
      sent: ['v8'],
      metadataBytes: 100,
      fits: true,
    },
    // Exactly the budget as JSON.
    {
      body: { detail: 'é'.repeat(63_943) + 'a' },
      sent: ['json'],
      metadataBytes: 100,
      fits: true,
    },
    {
      body: jsonAlternate,
      sent: ['v8', 'json'],
      metadataBytes: 95,
      fits: true,
    },
    {
      body: jsonAlternate,
      sent: ['v8', 'json'],
      metadataBytes: 100,
      fits: false,
    },
  ])(
    'tries $sent near the limit with $metadataBytes metadata bytes',
    async ({ body, sent, metadataBytes, fits }) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { env, deadLetter } = withDeadLetters(vi.fn(), vi.fn())
        const malformed = message(body)
        deadLetter.mockImplementation((payload, options) =>
          sendWithMetadata(payload, options, metadataBytes)
        )

        await handle(
          { messages: [malformed] } as never,
          env,
          Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
        )

        expect(deadLetter.mock.calls).toEqual(
          sent.map((contentType) => [body, { delaySeconds: 0, contentType }])
        )
        expect(malformed.acked).toBe(fits)
        expect(malformed.retried).toEqual(fits ? undefined : { delaySeconds: 30 })
      } finally {
        warn.mockRestore()
        error.mockRestore()
      }
    }
  )

  it.each([
    // Near the limit, V8 is no smaller, so it can't fit either.
    { body: 'a'.repeat(127_899) + 'é', first: 'text' },
    { body: { detail: 'a'.repeat(127_886) + 'Ā' }, first: 'json' },
    // Over the absolute limit as text or JSON, so only V8 can fit.
    { body: 'é'.repeat(64_000) + 'a', first: 'v8' },
    { body: { detail: 'é'.repeat(64_000) }, first: 'v8' },
  ])(
    'uses a native retry when a $first size rejection leaves no encoding that could fit',
    async ({ body, first }) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { env, deadLetter } = withDeadLetters(vi.fn(), vi.fn())
        const malformed = message(body)
        deadLetter.mockRejectedValue(sizeRejection)

        await handle(
          { messages: [malformed] } as never,
          env,
          Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
        )

        expect(deadLetter.mock.calls).toEqual([[body, { delaySeconds: 0, contentType: first }]])
        expect(malformed.acked).toBe(false)
        expect(malformed.retried).toEqual({ delaySeconds: 30 })
      } finally {
        warn.mockRestore()
        error.mockRestore()
      }
    }
  )

  it.each([
    ['Message size out of bounds (10204)', true, 10204],
    ['Message size out of bounds (10204) ', true, 10204],
    // What local queues report for any failure, oversized bodies included.
    ['Unknown Internal Error (15000)', false, 15000],
    ['Timed out publishing to the email queue', false, undefined],
    ['Batch size out of bounds (10205)', false, 10205],
    ['Internal error (102040)', false, 102040],
  ])('treats %j as a size rejection: %s', async (errorMessage, isSizeRejection, queueError) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { env, deadLetter } = withDeadLetters(vi.fn(), vi.fn())
      const malformed = message('é'.repeat(64_000))
      deadLetter.mockRejectedValueOnce(new Error(errorMessage)).mockResolvedValueOnce(undefined)

      await handle(
        { messages: [malformed] } as never,
        env,
        Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
      )

      expect(deadLetter).toHaveBeenCalledTimes(isSizeRejection ? 2 : 1)
      expect(malformed.acked).toBe(isSizeRejection)
      expect(malformed.retried).toEqual(isSizeRejection ? undefined : { delaySeconds: 30 })
      // The code Cloudflare sent, never the error's message.
      const [line] = warn.mock.calls.map(([line]) => JSON.parse(line))
      expect(line.queueError).toBe(queueError)
      expect(JSON.stringify(line)).not.toContain(errorMessage.trim())
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it('uses a native retry when both encodings are rejected', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { env, deadLetter } = withDeadLetters(vi.fn(), vi.fn())
      const malformed = message('é'.repeat(63_950))
      deadLetter.mockRejectedValue(sizeRejection)

      await handle(
        { messages: [malformed] } as never,
        env,
        Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
      )

      expect(deadLetter).toHaveBeenCalledTimes(2)
      expect(malformed.acked).toBe(false)
      expect(malformed.retried).toEqual({ delaySeconds: 30 })
      expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
        expect.objectContaining({ contentType: 'text', queueError: 10204 }),
        expect.objectContaining({
          message: 'Could not dead-letter an unreadable queued email',
          messageId: malformed.id,
          queueError: 10204,
        }),
      ])
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it.each([9_999, 10_000])(
    'enforces the alternate send budget with %i ms remaining',
    async (remainingMs) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
      })
      try {
        const { env, deadLetter } = withDeadLetters(vi.fn(), vi.fn())
        const malformed = message('é'.repeat(63_950))
        const timeToRejection = QUEUE_PUBLISH_TIMEOUT_MS - remainingMs
        deadLetter
          .mockImplementationOnce(
            () =>
              new Promise<never>((_, reject) => {
                setTimeout(() => reject(sizeRejection), timeToRejection)
              })
          )
          .mockReturnValueOnce(new Promise<never>(() => {}))

        const running = handle(
          { messages: [malformed] } as never,
          env,
          Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
        )
        vi.advanceTimersByTime(timeToRejection)
        await nextTurn()
        expect(deadLetter).toHaveBeenCalledTimes(remainingMs < 10_000 ? 1 : 2)
        if (remainingMs === 10_000) {
          vi.advanceTimersByTime(remainingMs - 1)
          await nextTurn()
          expect(malformed.retried).toBeUndefined()
          vi.advanceTimersByTime(1)
        }
        await running
        expect(malformed.acked).toBe(false)
        expect(malformed.retried).toEqual({ delaySeconds: 30 })
      } finally {
        vi.useRealTimers()
        warn.mockRestore()
        error.mockRestore()
      }
    }
  )

  it.each(
    ['missing', 'rejects', 'times out'].flatMap((mode) => [
      { mode, kind: 'JSON', body: [] },
      // V8 sends first. A timeout must leave the readable alternate unused.
      { mode, kind: 'V8-first text', body: 'é'.repeat(63_950) + 'a' },
    ])
  )(
    'uses a native retry for an unreadable $kind body when the dead-letter binding $mode',
    async ({ mode, body }) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      if (mode === 'times out')
        vi.useFakeTimers({
          toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
        })
      try {
        const send = vi.fn().mockResolvedValue({ messageId: 'sent' })
        const { env, deadLetter } = withDeadLetters(send, vi.fn())
        if (mode === 'missing') env.EMAIL_DEAD_LETTERS = undefined
        if (mode === 'rejects') deadLetter.mockRejectedValue(new Error('Unavailable'))
        if (mode === 'times out') deadLetter.mockReturnValue(new Promise<never>(() => {}))
        const malformed = message(body)
        const ordinary = message(job())
        const running = handle(
          { messages: [malformed, ordinary] } as never,
          env,
          Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
        )
        if (mode === 'times out') {
          await nextTurn()
          expect(ordinary.acked).toBe(true)
          expect(malformed.retried).toBeUndefined()
          vi.advanceTimersByTime(QUEUE_PUBLISH_TIMEOUT_MS)
        }
        await running
        expect(ordinary.acked).toBe(true)
        expect(deadLetter).toHaveBeenCalledTimes(mode === 'missing' ? 0 : 1)
        expect(malformed.acked).toBe(false)
        expect(malformed.retried).toEqual({ delaySeconds: 30 })
        expect(db.calls).toHaveLength(2)
        if (mode !== 'missing') {
          // A timed-out send may still have published.
          expect(warn.mock.calls.map(([line]) => JSON.parse(line))).toContainEqual(
            expect.objectContaining({
              message: 'Could not dead-letter an unreadable queued email',
              error: mode === 'times out' ? 'QueuePublishTimeoutError' : 'Error',
            })
          )
        }
      } finally {
        if (mode === 'times out') vi.useRealTimers()
        warn.mockRestore()
        error.mockRestore()
      }
    }
  )
})

describe('the email queue', () => {
  it('gives the consumer one attempt for each delivery the queue makes', () => {
    const config = readFileSync(join(__dirname, '../../../../wrangler.jsonc'), 'utf8')
    const maxRetries = /"max_retries":\s*(\d+)/.exec(config)?.[1]
    expect(Number(maxRetries) + 1).toBe(MAX_ORDINARY_EMAIL_ATTEMPTS)
  })
})
