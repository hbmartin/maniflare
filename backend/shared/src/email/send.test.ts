import { QUEUE_CONSUMER_WALL_TIME_MS } from 'shared/jobs/budget'
import { runWithContext } from 'shared/runtime/context'
import { htmlToText } from './html'
import type { Env } from 'shared/runtime/env'
import { handleEmailBatch } from './consumer'
import {
  QUEUED_DIGEST_RESERVE_MS,
  QUEUED_EMAIL_TIMEOUT_MS,
} from './movement-digests'
import {
  deliverEmail,
  EmailConfigurationError,
  queueEmails,
  renderEmail,
  unsubscribeHeaders,
  type EmailJob,
  type QueuedEmail,
} from './send'

// Rendering, sending through the Email Service binding (a fake here), the
// log mode, the queue, and the queue consumer's retries.

const UNSUBSCRIBE =
  'https://markets.example.com/api/unsubscribe?id=u1&type=x&sig=v1.abc'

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

describe('renderEmail', () => {
  it('escapes what users wrote and keeps the links', () => {
    const { html, text } = renderEmail(job(), 'Test Markets')
    expect(html).not.toContain('<script>')
    expect(html).toContain('Will &lt;script&gt;alert(1)&lt;/script&gt; run?')
    expect(html).toContain('Bo &lt;b&gt;')
    expect(html).toContain(
      'href="https://markets.example.com/bo/q?a=1&amp;b=2"'
    )
    expect(html).toContain('TEST MARKETS')
    expect(text).toContain('Will <script>alert(1)</script> run?')
    expect(text).toContain(
      'View market: https://markets.example.com/bo/q?a=1&b=2'
    )
    expect(text).toContain(`Unsubscribe from these emails: ${UNSUBSCRIBE}`)
    expect(text).not.toMatch(/<\/?(p|div|a|table)\b/)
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
    expect(
      unsubscribeHeaders(UNSUBSCRIBE.replace('https:', 'http:'))
    ).toBeUndefined()
    expect(
      unsubscribeHeaders('https://markets.example.com/notifications')
    ).toBeUndefined()
    expect(unsubscribeHeaders(undefined)).toBeUndefined()
  })
})

describe('deliverEmail', () => {
  it('sends from EMAIL_FROM, in the sender’s name, with both parts', async () => {
    const { env, sent } = fakeEnv()
    await deliverEmail(env, job({ fromName: 'Bo' }))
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
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { env, sent } = fakeEnv({
        EMAIL_DELIVERY: 'log',
        EMAIL_FROM: undefined,
        EMAIL: undefined,
      })
      await deliverEmail(env, job())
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
      const log = jest.spyOn(console, 'log').mockImplementation(() => {})
      try {
        const { env, sent } = fakeEnv(overrides)
        await deliverEmail(env, job())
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
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { env, sent } = fakeEnv({
        EMAIL: undefined,
        EMAIL_DELIVERY: 'email',
      })
      const delivery = deliverEmail(env, job())
      await expect(delivery).rejects.toBeInstanceOf(EmailConfigurationError)
      await expect(delivery).rejects.toMatchObject({ missingBinding: 'EMAIL' })
      expect(sent).toHaveLength(0)
      expect(log).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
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
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const huge = job({
        to: 'huge@example.test',
        data: { comment: 'x'.repeat(200_000) },
      })
      const batches = await queued([job(), huge, job()])
      expect(batches.flat().map((m) => m.body.to)).toEqual([
        'ann@example.test',
        'ann@example.test',
      ])
    } finally {
      error.mockRestore()
    }
  })
})

describe('handleEmailBatch', () => {
  const message = <T extends QueuedEmail>(body: T, attempts = 1) => {
    const m = {
      body,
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
  const withCode = (code: string) => Object.assign(new Error(code), { code })

  it('retries a queued email when the binding is missing', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { env } = fakeEnv({ EMAIL: undefined })
      const queued = message(job(), 2)
      await handleEmailBatch(
        { messages: [queued] } as never,
        env,
        Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
      )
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
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    let dropped: unknown[] = []
    try {
      await handleEmailBatch(
        { messages } as never,
        env,
        Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
      )
      dropped = error.mock.calls.map(([line]) => JSON.parse(line))
    } finally {
      error.mockRestore()
      warn.mockRestore()
    }
    // What went wrong, but never the error's message.
    expect(dropped).toEqual([
      expect.objectContaining({
        to: 'refused@example.test',
        error: 'Error',
        code: 'E_RECIPIENT_NOT_ALLOWED',
      }),
      expect.objectContaining({
        to: 'malformed@example.test',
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
      'network@example.test': { delaySeconds: 60 },
      'malformed@example.test': 'ack',
    })
  })

  it('drops a hung ordinary email rather than risk sending it twice, and goes on', async () => {
    const send = jest
      .fn()
      .mockImplementationOnce(() => new Promise<never>(() => {}))
      .mockResolvedValueOnce({ messageId: 'sent' })
    const { env } = fakeEnv({ EMAIL: { send } })
    const first = message(job(), 3)
    const second = message(job({ to: 'bo@example.test' }))
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.useFakeTimers()
    try {
      const run = handleEmailBatch(
        { messages: [first, second] } as never,
        env,
        Date.now() + QUEUE_CONSUMER_WALL_TIME_MS
      )
      jest.advanceTimersByTime(QUEUED_EMAIL_TIMEOUT_MS)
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
      jest.useRealTimers()
      error.mockRestore()
    }
  })

  it.each([true, false])(
    'hands back unstarted final attempts as fresh messages (queue publish succeeds: %s)',
    async (publishSucceeds) => {
      const start = Date.now()
      const deadlineAt = start + QUEUE_CONSUMER_WALL_TIME_MS
      const clock = jest.spyOn(Date, 'now').mockReturnValue(start)
      const send = jest.fn(async () => {
        clock.mockReturnValue(deadlineAt - QUEUED_DIGEST_RESERVE_MS)
        return { messageId: 'x' }
      })
      const publish = publishSucceeds
        ? jest.fn().mockResolvedValue(undefined)
        : jest.fn().mockRejectedValue(new Error('queue unavailable'))
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { env } = fakeEnv({
          EMAIL: { send },
          EMAIL_QUEUE: {
            send: publish,
            sendBatch: jest.fn(),
            metrics: jest.fn(),
          },
        })
        const ordinary = message(job())
        const digest = message({ digestId: 'final' }, 11)
        const tail = message(job({ to: 'bo@example.test' }), 11)
        await handleEmailBatch(
          { messages: [ordinary, digest, tail] } as never,
          env,
          deadlineAt
        )
        expect(send).toHaveBeenCalledTimes(1)
        expect(ordinary.acked).toBe(true)
        expect(publish.mock.calls).toEqual([
          [{ digestId: 'final' }, { delaySeconds: 30 }],
          [tail.body, { delaySeconds: 30 }],
        ])
        for (const deferred of [digest, tail]) {
          expect(deferred.acked).toBe(publishSucceeds)
          expect(deferred.retried).toEqual(
            publishSucceeds ? undefined : { delaySeconds: 30 }
          )
        }
      } finally {
        clock.mockRestore()
        warn.mockRestore()
      }
    }
  )
})
