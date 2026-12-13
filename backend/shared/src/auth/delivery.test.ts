import { DAY_MS, MINUTE_MS } from 'common/util/time'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'
import { deliverSignInCode } from './delivery'
import {
  createInvitation,
  resendOwnInvitation,
  revokeInvitation,
  sendInvitation,
  sendNewInvitation,
} from './invitations'
import { approveNomination, createNomination } from './nominations'

// Delivery only needs the expiry setting from Better Auth's ESM setup.
jest.mock('./options', () => ({ OTP_TTL_SECONDS: 10 * 60 }))

const recipient = 'member@example.test'
const sender = 'no-reply@example.test'
const code = '123456'
const signInUrl = 'https://example.test/sign-in'

// A code requested from https://example.test, on its way to `next`.
const sendCode = (env: Partial<Env>, next?: unknown, requestId?: string) =>
  runWithContext(
    { env: env as Env, waitUntil: () => {}, origin: 'https://example.test' },
    () => deliverSignInCode(env as Env, recipient, code, { next, requestId })
  )
const codeLink = `${signInUrl}#email=member%40example.test&code=${code}`

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe('sign-in code delivery', () => {
  it('keeps codes out of logs when delivery is unavailable or fails', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {})
    const send = jest.fn().mockRejectedValue(
      Object.assign(new Error('Rejected code ' + code), {
        code: 'E_SENDER_DOMAIN_NOT_AVAILABLE',
      })
    )

    const bindings: Partial<Env>[] = [
      { EMAIL_FROM: sender },
      { EMAIL_FROM: sender, EMAIL: { send } },
    ]
    for (const env of bindings) {
      await expect(
        deliverSignInCode(env as Env, recipient, code)
      ).rejects.toMatchObject({ code: 503 })
    }

    expect(send).toHaveBeenCalledTimes(1)
    expect(log).not.toHaveBeenCalled()
    expect(errors.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
      expect.objectContaining({
        to: recipient,
        error: 'EmailConfigurationError',
        missingBinding: 'EMAIL',
      }),
      expect.objectContaining({
        to: recipient,
        error: 'Error',
        code: 'E_SENDER_DOMAIN_NOT_AVAILABLE',
      }),
    ])
    expect(JSON.stringify(errors.mock.calls)).not.toContain(code)
  })

  // An instance deployed before EMAIL_FROM was required keeps an empty one,
  // and its Operator signs in with the code from the logs.
  it('writes the code and its link, with a warning, while EMAIL_FROM is not set', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    await sendCode({ EMAIL_FROM: '' })
    expect(JSON.parse(log.mock.calls[0][0])).toEqual({
      message: 'sign-in code',
      email: recipient,
      code,
      url: codeLink,
      warning: 'EMAIL_FROM is not set',
    })
  })

  it('writes the code and its link when local log delivery is explicitly selected', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    await sendCode({ EMAIL_DELIVERY: 'log' }, '/ann/rain')
    expect(JSON.parse(log.mock.calls[0][0])).toEqual({
      message: 'sign-in code',
      email: recipient,
      code,
      url: `${codeLink}&next=%2Fann%2Frain`,
    })
  })

  it('emails a link that signs in with the code, as well as the code', async () => {
    const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
    const requestId = '0123456789abcdef0123456789abcdef'
    await sendCode(
      {
        EMAIL_FROM: sender,
        EMAIL: { send },
        INSTANCE_ACCENT_COLOR: ' #006c67 ',
      },
      '/ann/rain?x=1',
      requestId
    )
    const link = `${codeLink}&next=%2Fann%2Frain%3Fx%3D1&requestId=${requestId}`
    const [{ subject, html, text }] = send.mock.calls[0]
    expect(subject).toBe('Your sign-in code: 123456')
    expect(html).toContain(`href="${link.replace(/&/g, '&amp;')}"`)
    // Two groups with nothing between them: the code stays one word.
    expect(html).toMatch(/<span>123<\/span\s*><span style="[^"]*">456</)
    expect(html).not.toContain('123-456')
    expect(html).toContain('style="color:#005b57;text-decoration:none"')
    expect(html).toContain('style="background-color:#26827e;color:#ffffff;')
    expect(text).toContain(`Sign in: ${link}`)
    expect(text).toMatch(/\b123456\b/)
    expect(text).toContain('in the next 10 minutes')
  })

  it('leaves a next off this site out of the link', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    for (const next of ['https://evil.test/', '//evil.test', '/sign-in', 7])
      await sendCode({ EMAIL_DELIVERY: 'log' }, next)
    expect(
      log.mock.calls.map(([line]) => JSON.parse(line as string).url)
    ).toEqual([codeLink, codeLink, codeLink, codeLink])
  })
})

const describeSqlite = sqliteAvailable ? describe : describe.skip
describeSqlite('invitation delivery', () => {
  it('records the sent time only after email delivery succeeds', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    const { calls, db, insert, query } = testDatabase()
    insert('invitations', {
      id: 'invitation',
      email: recipient,
      starting_mana: 100,
    })
    const sendInvite = (env: Partial<Env>) =>
      sendInvitation(
        db,
        env as Env,
        'invitation',
        'https://example.test/sign-in'
      )

    await expect(sendInvite({ EMAIL_FROM: sender })).rejects.toMatchObject({
      code: 503,
    })
    expect(query('select last_sent_time from invitations')).toEqual([
      { last_sent_time: null },
    ])

    const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
    const blankSender = { EMAIL_FROM: '', EMAIL: { send } }
    await expect(sendInvite(blankSender)).resolves.toMatchObject({
      deliveryStatus: 'logged',
      lastSentTime: null,
    })
    expect(send).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledTimes(1)
    expect(query('select last_sent_time from invitations')).toEqual([
      { last_sent_time: null },
    ])

    const beforeSend = calls.length
    const sent = await sendInvite({ EMAIL_FROM: sender, EMAIL: { send } })
    expect(sent).toMatchObject({
      deliveryStatus: 'sent',
      lastSentTime: expect.any(Number),
    })
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: recipient,
        html: expect.stringMatching(
          /href="https:\/\/example\.test\/sign-in#email=member%40example\.test&amp;invitationToken=[a-f0-9]{64}"/
        ),
        text: expect.stringContaining('once within 24 hours'),
      })
    )
    expect(calls.slice(beforeSend)).toEqual([
      [
        expect.stringContaining('select id from invitations'),
        expect.stringContaining('set last_delivery_attempt_time'),
      ],
      [expect.stringContaining('from invitations where id =')],
      [expect.stringContaining('insert into auth_verification')],
      [expect.stringContaining('returning')],
    ])

    await expect(sendInvite(blankSender)).resolves.toMatchObject({
      deliveryStatus: 'logged',
      lastSentTime: sent.lastSentTime,
    })
    expect(query('select last_sent_time from invitations')).toEqual([
      { last_sent_time: sent.lastSentTime },
    ])
    expect(send).toHaveBeenCalledTimes(1)
  })

  // Ann is a User who invited someone; the policy decides if she may re-send.
  const resendSetup = (policy?: 'users' | 'admins') => {
    const database = testDatabase()
    const { insert, sqlite } = database
    if (policy)
      sqlite.exec(
        `insert into instance_settings (id, invitation_policy, starting_mana)
         values (1, '${policy}', 100)`
      )
    insert('users', { id: 'ann', username: 'ann', data: {} })
    insert('invitations', {
      id: 'invitation',
      email: recipient,
      starting_mana: 100,
      invited_by_id: 'ann',
    })
    const send = jest.fn()
    const env = { EMAIL_FROM: sender, EMAIL: { send } } as unknown as Env
    const resend = () =>
      resendOwnInvitation(database.db, env, 'invitation', 'ann', signInUrl)
    const adminSend = () =>
      sendInvitation(database.db, env, 'invitation', signInUrl)
    return { ...database, env, send, resend, adminSend }
  }

  const providerRefusal = () =>
    Object.assign(new Error('Provider rate limit'), {
      code: 'E_RATE_LIMIT_EXCEEDED',
    })

  function pauseProvider(send: jest.Mock) {
    let accept: (result: { messageId: string }) => void
    let refuse: (error: Error) => void
    const response = new Promise<{ messageId: string }>((resolve, reject) => {
      accept = resolve
      refuse = reject
    })
    const started = new Promise<void>((resolve) => {
      send.mockImplementationOnce(() => {
        resolve()
        return response
      })
    })
    return {
      started,
      accept: () => accept({ messageId: 'sent' }),
      refuse: (error: Error) => refuse(error),
    }
  }

  it('starts a one-minute cooldown after a confirmed refusal', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const { query, sqlite, send, resend } = resendSetup('users')
    const provider = pauseProvider(send)
    const refused = expect(resend()).rejects.toMatchObject({ code: 503 })
    await provider.started
    sqlite.exec('update invitations set last_delivery_attempt_time = 1')
    provider.refuse(providerRefusal())
    await refused
    send.mockResolvedValueOnce({ messageId: 'sent' })
    const [attempt] = query<{ lastAttempt: number }>(
      'select last_delivery_attempt_time as lastAttempt from invitations'
    )
    await expect(resend()).rejects.toMatchObject({
      code: 429,
      details: { retryAt: attempt.lastAttempt + MINUTE_MS },
    })
    expect(
      query('select last_sent_time, delivery_attempt_token from invitations')
    ).toEqual([{ last_sent_time: null, delivery_attempt_token: null }])

    sqlite.exec('update invitations set last_delivery_attempt_time = 1')
    await expect(resend()).resolves.toMatchObject({
      deliveryStatus: 'sent',
      lastSentTime: expect.any(Number),
    })
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('waits a day after an email the provider accepted', async () => {
    const { sqlite, send, resend } = resendSetup('users')
    send.mockResolvedValue({ messageId: 'sent' })
    const { lastSentTime } = await resend()

    // A minute has passed, but not a day.
    sqlite.exec('update invitations set last_delivery_attempt_time = 1')
    sqlite.exec(
      `update invitations set last_sent_time = ${lastSentTime! - 60_001}`
    )
    await expect(resend()).rejects.toMatchObject({
      code: 429,
      details: { retryAt: lastSentTime! - 60_001 + DAY_MS },
    })

    sqlite.exec(
      `update invitations set last_sent_time = ${Date.now() - DAY_MS - 1}`
    )
    await expect(resend()).resolves.toMatchObject({ deliveryStatus: 'sent' })
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('refuses a re-send once only Admins may invite', async () => {
    for (const policy of ['admins', undefined] as const) {
      const { send, resend } = resendSetup(policy)
      await expect(resend()).rejects.toMatchObject({
        code: 403,
        message: 'Only Admins can invite people here',
      })
      expect(send).not.toHaveBeenCalled()
    }
  })

  it('classifies a refusal using the policy seen by the claim', async () => {
    const { db, send, sqlite, resend } = resendSetup('admins')
    const multi = db.multi.bind(db)
    jest.spyOn(db, 'multi').mockImplementationOnce(async (sql, args) => {
      const result = await multi(sql, args)
      sqlite.exec("update instance_settings set invitation_policy = 'users'")
      return result
    })
    await expect(resend()).rejects.toMatchObject({
      code: 403,
      message: 'Only Admins can invite people here',
    })
    expect(send).not.toHaveBeenCalled()
    send.mockResolvedValue({ messageId: 'sent' })
    await expect(resend()).resolves.toMatchObject({ deliveryStatus: 'sent' })
  })

  it('holds a pending send after the one-minute cooldown would have elapsed', async () => {
    const { sqlite, send, resend } = resendSetup('users')
    const provider = pauseProvider(send)
    const sending = resend()
    await provider.started
    sqlite.exec('update invitations set last_delivery_attempt_time = 1')
    try {
      await expect(resend()).rejects.toMatchObject({ code: 409 })
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      provider.accept()
      await sending
    }
    await expect(resend()).rejects.toMatchObject({ code: 429 })
  })

  // A User's send times out, so its outcome is unknown and it holds re-sends.
  async function timedOutResend(setup: ReturnType<typeof resendSetup>) {
    jest.useFakeTimers()
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const { sqlite, send, resend } = setup
    const provider = pauseProvider(send)
    const failed = expect(resend()).rejects.toMatchObject({ code: 503 })
    await provider.started
    jest.advanceTimersByTime(2 * MINUTE_MS)
    await failed
    sqlite.exec('update invitations set last_delivery_attempt_time = 1')
    await expect(resend()).rejects.toMatchObject({ code: 409 })
    expect(send).toHaveBeenCalledTimes(1)
    return provider
  }

  it("clears a timed-out send's hold once an Admin's email is accepted", async () => {
    const setup = resendSetup('users')
    const { query, send, resend, adminSend } = setup
    const provider = await timedOutResend(setup)

    const { sqlite } = setup
    const adminProvider = pauseProvider(send)
    const recovering = adminSend()
    await adminProvider.started
    // Separate the recovery deadline from the confirmed send's deadline.
    sqlite.exec(`
      update invitations
      set delivery_retry_not_before_at = delivery_retry_not_before_at - ${MINUTE_MS}
    `)
    adminProvider.accept()
    const recovered = await recovering
    expect(recovered.deliveryStatus).toEqual('sent')
    expect(query('select delivery_attempt_token from invitations')).toEqual([
      { delivery_attempt_token: null },
    ])
    await expect(resend()).rejects.toMatchObject({
      code: 429,
      details: { retryAt: recovered.lastSentTime! + DAY_MS },
    })
    expect(send).toHaveBeenCalledTimes(2)
    provider.accept()
  })

  it("releases a timed-out send's hold when the Admin's email is refused", async () => {
    const setup = resendSetup('users')
    const { query, send, resend, adminSend } = setup
    const provider = await timedOutResend(setup)

    send.mockRejectedValueOnce(providerRefusal())
    await expect(adminSend()).rejects.toMatchObject({
      code: 503,
      needsAdmin: false,
    })
    const [settled] = query<{
      token: string | null
      lastAttempt: number
      retryAt: number
    }>(
      `select delivery_attempt_token as token, last_delivery_attempt_time as lastAttempt,
         delivery_retry_not_before_at as retryAt from invitations`
    )
    expect(settled.token).toBeNull()
    expect(settled.retryAt).toBeGreaterThan(
      settled.lastAttempt + DAY_MS - MINUTE_MS
    )
    expect(settled.retryAt).toBeLessThanOrEqual(settled.lastAttempt + DAY_MS)
    await expect(resend()).rejects.toMatchObject({
      code: 429,
      details: { retryAt: settled.retryAt },
    })
    expect(send).toHaveBeenCalledTimes(2)
    provider.accept()
  })

  it("releases a timed-out send's hold when the Admin's email is only logged", async () => {
    const setup = resendSetup('users')
    const { db, query, sqlite, send, resend } = setup
    const provider = await timedOutResend(setup)

    jest.spyOn(console, 'log').mockImplementation(() => {})
    const adminLog = () =>
      sendInvitation(
        db,
        { EMAIL_DELIVERY: 'log' } as Env,
        'invitation',
        signInUrl
      )
    await expect(adminLog()).resolves.toMatchObject({
      deliveryStatus: 'logged',
    })
    const [settled] = query<{
      token: string | null
      lastAttempt: number
      retryAt: number
    }>(
      `select delivery_attempt_token as token, last_delivery_attempt_time as lastAttempt,
         delivery_retry_not_before_at as retryAt from invitations`
    )
    expect(settled.token).toBeNull()
    expect(settled.retryAt).toBe(settled.lastAttempt + DAY_MS)

    // A later Admin send on a cleared hold should preserve the original deadline.
    const retryAt = settled.retryAt - MINUTE_MS
    sqlite.exec(
      `update invitations set delivery_retry_not_before_at = ${retryAt}`
    )
    await expect(adminLog()).resolves.toMatchObject({
      deliveryStatus: 'logged',
    })
    await expect(resend()).rejects.toMatchObject({
      code: 429,
      details: { retryAt },
    })
    expect(send).toHaveBeenCalledTimes(1)
    provider.accept()
  })

  it('records an older accepted send without clearing a newer delivery hold', async () => {
    const { query, send, resend, adminSend } = resendSetup('users')
    const first = pauseProvider(send)
    const second = pauseProvider(send)
    const sending = resend()
    await first.started
    const recovering = adminSend()
    await second.started
    try {
      const hold = query('select delivery_attempt_token from invitations')
      first.accept()
      await expect(sending).resolves.toMatchObject({ deliveryStatus: 'sent' })
      expect(query('select delivery_attempt_token from invitations')).toEqual(
        hold
      )
      await expect(resend()).rejects.toMatchObject({ code: 409 })
    } finally {
      first.accept()
      second.accept()
      await Promise.all([sending, recovering])
    }
    expect(query('select delivery_attempt_token from invitations')).toEqual([
      { delivery_attempt_token: null },
    ])
  })

  it('reports when the initial send needs Admin help and keeps the invitation', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const { db, env, send } = resendSetup('users')
    const token = crypto.randomUUID()
    const invitation = await createInvitation(
      db,
      'ann',
      { email: 'new@example.test' },
      { deliveryAttemptToken: token }
    )
    send.mockRejectedValueOnce(new Error('Connection closed'))
    await expect(
      sendNewInvitation(db, env, invitation, signInUrl, token)
    ).resolves.toMatchObject({
      id: invitation.id,
      deliveryStatus: 'needs-admin',
    })
    await expect(
      resendOwnInvitation(db, env, invitation.id, 'ann', signInUrl)
    ).rejects.toMatchObject({ code: 409 })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('uses the current inviter username in both bodies on first send and resend', async () => {
    const { db, insert } = testDatabase()
    insert('users', {
      id: 'ann',
      username: 'ann',
      data: {},
    })
    const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
    const env = { EMAIL_FROM: sender, EMAIL: { send } } as unknown as Env
    const token = crypto.randomUUID()
    const first = await createInvitation(
      db,
      'ann',
      { email: 'new@example.test' },
      { deliveryAttemptToken: token }
    )
    const sent = await sendNewInvitation(db, env, first, signInUrl, token)
    expect(sent).not.toHaveProperty('inviterUsername')

    await db.none("update users set username = 'ann_new' where id = 'ann'")
    await sendInvitation(db, env, first.id, signInUrl)
    for (const [index, username] of ['ann', 'ann_new'].entries()) {
      const [message] = send.mock.calls[index]
      expect(message.subject).toBe("You're invited to Maniflare")
      expect(message.html).toContain(`@${username} invited you`)
      expect(message.text).toContain(`@${username} invited you`)
      expect(message.html).not.toContain('Smith')
      expect(message.text).not.toContain('Smith')
      expect(message.html).toContain(signInUrl + '#')
    }
    insert('invitations', {
      id: 'bootstrap',
      email: 'bootstrap@example.test',
      starting_mana: 100,
    })
    await sendInvitation(db, env, 'bootstrap', signInUrl)
    const [bootstrap] = send.mock.calls[2]
    expect(bootstrap.html).toContain('invited to join Maniflare')
    expect(bootstrap.text).toContain("You're invited to join Maniflare")
  })

  it('keeps the delivery hold when recording an accepted send fails', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {})
    const { db, query, resend, send, sqlite } = resendSetup('users')
    send.mockResolvedValue({ messageId: 'sent' })
    jest.spyOn(db, 'one').mockRejectedValueOnce(new Error('D1 is unavailable'))

    await expect(resend()).resolves.toMatchObject({
      id: 'invitation',
      deliveryStatus: 'sent',
      lastSentTime: null,
    })
    sqlite.exec('update invitations set last_delivery_attempt_time = 1')
    await expect(resend()).rejects.toMatchObject({ code: 409 })
    expect(send).toHaveBeenCalledTimes(1)
    expect(query('select last_sent_time from invitations')).toEqual([
      { last_sent_time: null },
    ])
    expect(errors.mock.calls.join('\n')).toContain(
      'Invitation sent; could not confirm its send time was recorded'
    )
  })

  // D1 fails after the hold is reserved but before the provider is called.
  const failReadOnce = (db: ReturnType<typeof testDatabase>['db'], n = 1) => {
    const oneOrNone = db.oneOrNone.bind(db)
    const spy = jest.spyOn(db, 'oneOrNone')
    for (let i = 1; i < n; i++)
      spy.mockImplementationOnce((sql, args) => oneOrNone(sql, args))
    spy.mockRejectedValueOnce(new Error('D1 is unavailable'))
  }

  it.each(['refused', 'logged', 'read failure'] as const)(
    'holds self-serve for a day after an unrecorded acceptance and Admin %s',
    async (outcome) => {
      jest.spyOn(console, 'error').mockImplementation(() => {})
      jest.spyOn(console, 'log').mockImplementation(() => {})
      const { db, query, resend, adminSend, send, sqlite } =
        resendSetup('users')
      send.mockResolvedValue({ messageId: 'sent' })
      jest.spyOn(db, 'one').mockRejectedValueOnce(new Error('D1 write failed'))
      await expect(resend()).resolves.toMatchObject({
        deliveryStatus: 'sent',
        lastSentTime: null,
      })
      await expect(resend()).rejects.toMatchObject({ code: 409 })

      if (outcome === 'logged') {
        await expect(
          sendInvitation(
            db,
            { EMAIL_DELIVERY: 'log' } as Env,
            'invitation',
            signInUrl
          )
        ).resolves.toMatchObject({ deliveryStatus: 'logged' })
      } else {
        if (outcome === 'refused') send.mockRejectedValueOnce(providerRefusal())
        else failReadOnce(db)
        await expect(adminSend()).rejects.toMatchObject({
          code: 503,
          needsAdmin: false,
        })
      }

      const [settled] = query<{
        token: string | null
        retryAt: number
        lastSent: number | null
      }>(
        `select delivery_attempt_token as token, delivery_retry_not_before_at as retryAt,
           last_sent_time as lastSent from invitations`
      )
      expect(settled).toMatchObject({ token: null, lastSent: null })
      expect(settled.retryAt).toBeGreaterThan(Date.now() + DAY_MS - MINUTE_MS)

      const providerCalls = outcome === 'refused' ? 2 : 1
      sqlite.exec('update invitations set last_delivery_attempt_time = 1')
      await expect(resend()).rejects.toMatchObject({
        code: 429,
        details: { retryAt: settled.retryAt },
      })
      expect(send).toHaveBeenCalledTimes(providerCalls)

      sqlite.exec('update invitations set delivery_retry_not_before_at = 1')
      await expect(resend()).resolves.toMatchObject({ deliveryStatus: 'sent' })
      expect(send).toHaveBeenCalledTimes(providerCalls + 1)
    }
  )

  function pauseNextInvitationRead(db: ReturnType<typeof testDatabase>['db']) {
    const read = db.oneOrNone.bind(db)
    let resume: (error?: Error) => void
    const pending = new Promise<Error | undefined>((resolve) => {
      resume = resolve
    })
    const started = new Promise<void>((resolve) => {
      jest.spyOn(db, 'oneOrNone').mockImplementationOnce(async (sql, args) => {
        resolve()
        const error = await pending
        if (error) throw error
        return read(sql, args)
      })
    })
    return { started, resume: (error?: Error) => resume(error) }
  }

  it.each(['create', 'approve'] as const)(
    'reports a superseded %s send as failed after an Admin clears the hold',
    async (action) => {
      jest.spyOn(console, 'error').mockImplementation(() => {})
      const { db, env, insert, send } = resendSetup('users')
      const token = crypto.randomUUID()
      const email = 'new@example.test'
      let invitation
      if (action === 'approve') {
        insert('users', {
          id: 'admin',
          username: 'admin',
          role: 'admin',
          data: {},
        })
        const nomination = await createNomination(db, 'ann', email)
        invitation = await approveNomination(db, nomination.id, 'admin', token)
      } else {
        invitation = await createInvitation(
          db,
          'ann',
          { email },
          { deliveryAttemptToken: token }
        )
      }
      const read = pauseNextInvitationRead(db)
      const initial = sendNewInvitation(db, env, invitation, signInUrl, token)
      await read.started
      send.mockRejectedValueOnce(providerRefusal())
      try {
        await expect(
          sendInvitation(db, env, invitation.id, signInUrl)
        ).rejects.toMatchObject({ code: 503, needsAdmin: false })
      } finally {
        read.resume()
      }
      await expect(initial).resolves.toMatchObject({
        id: invitation.id,
        deliveryStatus: 'failed',
      })
      expect(send).toHaveBeenCalledTimes(1)
    }
  )

  it.each(['active', 'cleared'] as const)(
    'checks the %s newer hold when a superseded read fails',
    async (hold) => {
      jest.spyOn(console, 'error').mockImplementation(() => {})
      const { db, query, send, adminSend, resend } = resendSetup('users')
      const currentHold = () =>
        query('select delivery_attempt_token from invitations')
      const read = pauseNextInvitationRead(db)
      const failure = expect(resend()).rejects.toMatchObject(
        hold === 'active'
          ? { code: 503, needsAdmin: true }
          : {
              code: 409,
              needsAdmin: false,
              message:
                'Invitation delivery changed. Refresh before trying again.',
            }
      )
      await read.started
      const provider = pauseProvider(send)
      const takeover = adminSend()
      await provider.started
      try {
        if (hold === 'cleared') {
          provider.accept()
          await takeover
        }
        const token = currentHold()
        read.resume(new Error('D1 read failed'))
        await failure
        expect(currentHold()).toEqual(token)
        expect(send).toHaveBeenCalledTimes(1)
      } finally {
        read.resume()
        provider.accept()
        await takeover
      }
    }
  )

  it('releases the hold when a re-send fails before contacting the provider', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const { db, query, sqlite, send, resend } = resendSetup('users')
    failReadOnce(db)
    await expect(resend()).rejects.toMatchObject({
      code: 503,
      needsAdmin: false,
    })
    expect(send).not.toHaveBeenCalled()
    expect(query('select delivery_attempt_token from invitations')).toEqual([
      { delivery_attempt_token: null },
    ])

    sqlite.exec('update invitations set last_delivery_attempt_time = 1')
    send.mockResolvedValueOnce({ messageId: 'sent' })
    await expect(resend()).resolves.toMatchObject({ deliveryStatus: 'sent' })
  })

  it('reports a failed initial send, not one needing an Admin, when nothing reached the provider', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const { db, env, query, send } = resendSetup('users')
    const token = crypto.randomUUID()
    const invitation = await createInvitation(
      db,
      'ann',
      { email: 'new@example.test' },
      { deliveryAttemptToken: token }
    )
    failReadOnce(db)
    await expect(
      sendNewInvitation(db, env, invitation, signInUrl, token)
    ).resolves.toMatchObject({ id: invitation.id, deliveryStatus: 'failed' })
    expect(send).not.toHaveBeenCalled()
    expect(
      query(
        `select delivery_attempt_token from invitations
         where id = '${invitation.id}'`
      )
    ).toEqual([{ delivery_attempt_token: null }])
  })

  it('releases the hold of a new invitation that could not be read back', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const { db, query } = resendSetup('users')
    // The first read checks the email; the second reads the new Invitation.
    failReadOnce(db, 2)
    await expect(
      createInvitation(
        db,
        'ann',
        { email: 'new@example.test' },
        { deliveryAttemptToken: crypto.randomUUID() }
      )
    ).rejects.toThrow('D1 is unavailable')
    expect(
      query(
        `select delivery_attempt_token from invitations
         where email = 'new@example.test'`
      )
    ).toEqual([{ delivery_attempt_token: null }])
  })

  describe('inviting a revoked email again', () => {
    // A User's own invite, as create-invitation makes it.
    const reinvite = (
      db: ReturnType<typeof testDatabase>['db'],
      inviter = 'ann'
    ) =>
      createInvitation(
        db,
        inviter,
        { email: recipient },
        { expectedMode: 'direct', checkPostingBan: true, selfServe: true }
      )
    const revoke = (db: ReturnType<typeof testDatabase>['db']) =>
      revokeInvitation(db, 'invitation', { invitedById: 'ann' })
    const lastAttempt = (query: ReturnType<typeof testDatabase>['query']) =>
      query<{ lastAttempt: number }>(
        `select last_delivery_attempt_time as lastAttempt from invitations
         where id = 'invitation'`
      )[0].lastAttempt

    it('waits a day after an accepted send', async () => {
      const { db, query, sqlite, send, resend } = resendSetup('users')
      send.mockResolvedValue({ messageId: 'sent' })
      const { lastSentTime } = await resend()
      await revoke(db)

      await expect(reinvite(db)).rejects.toMatchObject({
        code: 429,
        details: { retryAt: lastSentTime! + DAY_MS },
      })
      expect(query('select count(*) as n from invitations')).toEqual([{ n: 1 }])

      sqlite.exec(
        `update invitations set last_delivery_attempt_time = 1,
           last_sent_time = ${Date.now() - DAY_MS - 1}`
      )
      await expect(reinvite(db)).resolves.toMatchObject({
        email: recipient,
        invitedById: 'ann',
        revokedTime: null,
      })
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('waits a minute after a confirmed refusal', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {})
      const { db, query, send, resend } = resendSetup('users')
      send.mockRejectedValueOnce(providerRefusal())
      await expect(resend()).rejects.toMatchObject({ code: 503 })
      await revoke(db)
      await expect(reinvite(db)).rejects.toMatchObject({
        code: 429,
        details: { retryAt: lastAttempt(query) + MINUTE_MS },
      })
    })

    it('counts a send unresolved at revocation as delivered', async () => {
      const { db, sqlite } = resendSetup('users')
      // Long enough ago that the one-minute cooldown alone has passed.
      const attemptedAt = Date.now() - 2 * MINUTE_MS
      sqlite.exec(
        `update invitations set delivery_attempt_token = 'unresolved',
           last_delivery_attempt_time = ${attemptedAt}`
      )
      await revoke(db)
      await expect(reinvite(db)).rejects.toMatchObject({
        code: 429,
        details: { retryAt: attemptedAt + DAY_MS },
      })
    })

    it.each([
      { deadline: 'the original attempt', takeoverDelay: 0 },
      { deadline: 'a later Admin takeover', takeoverDelay: MINUTE_MS },
    ])(
      'keeps the 24-hour floor from $deadline after a late refusal',
      async ({ takeoverDelay }) => {
        jest.spyOn(console, 'error').mockImplementation(() => {})
        const { db, query, sqlite, send, resend } = resendSetup('users')
        const provider = pauseProvider(send)
        const refused = expect(resend()).rejects.toMatchObject({ code: 503 })
        await provider.started

        const attemptedAt = Date.now() - 2 * MINUTE_MS
        const retryAt = attemptedAt + DAY_MS + takeoverDelay
        sqlite.exec(`
        update invitations set last_delivery_attempt_time = ${attemptedAt},
          delivery_retry_not_before_at = ${takeoverDelay ? retryAt : 'null'}
        where id = 'invitation'
      `)
        await revoke(db)
        provider.refuse(providerRefusal())
        await refused

        expect(
          query(`select delivery_attempt_token, delivery_retry_not_before_at
          from invitations where id = 'invitation'`)
        ).toEqual([
          {
            delivery_attempt_token: null,
            delivery_retry_not_before_at: retryAt,
          },
        ])
        await expect(reinvite(db)).rejects.toMatchObject({
          code: 429,
          details: { retryAt },
        })
        jest.spyOn(Date, 'now').mockReturnValue(retryAt)
        await expect(reinvite(db)).resolves.toMatchObject({ revokedTime: null })
      }
    )

    it('applies a late acceptance using the recorded send time', async () => {
      const { db, query, send, resend } = resendSetup('users')
      const provider = pauseProvider(send)
      const delivered = resend()
      await provider.started
      const attemptedAt = lastAttempt(query)

      await revoke(db)
      provider.accept()
      const { lastSentTime } = await delivered
      expect(
        query(`select delivery_attempt_token, delivery_retry_not_before_at
          from invitations where id = 'invitation'`)
      ).toEqual([
        {
          delivery_attempt_token: null,
          delivery_retry_not_before_at: attemptedAt + DAY_MS,
        },
      ])
      await expect(reinvite(db)).rejects.toMatchObject({
        code: 429,
        details: { retryAt: lastSentTime! + DAY_MS },
      })
    })

    it('holds back only the inviter, and only a self-serve invite', async () => {
      const { db, insert, send, resend } = resendSetup('users')
      insert('users', { id: 'bo', username: 'bo', data: {} })
      send.mockResolvedValue({ messageId: 'sent' })
      await resend()
      await revoke(db)

      const other = await reinvite(db, 'bo')
      expect(other).toMatchObject({ invitedById: 'bo' })
      await revokeInvitation(db, other.id)
      // As an Admin's invite: no cooldown.
      await expect(
        createInvitation(db, 'ann', { email: recipient })
      ).resolves.toMatchObject({ invitedById: 'ann', revokedTime: null })
    })

    it('keeps the batch cooldown decision when the deadline passes before the response', async () => {
      const { db, query, sqlite } = resendSetup('users')
      await revoke(db)
      const now = Date.now()
      const retryAt = now + 1
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
      const multi = db.multi.bind(db)
      jest.spyOn(db, 'multi').mockImplementationOnce(async (...args) => {
        sqlite.exec(
          `update invitations set last_sent_time = ${retryAt - DAY_MS}`
        )
        const result = await multi(...args)
        clock.mockReturnValue(retryAt)
        return result
      })

      await expect(reinvite(db)).rejects.toMatchObject({
        code: 429,
        details: { retryAt },
      })
      expect(query('select count(*) as n from invitations')).toEqual([{ n: 1 }])
      await expect(reinvite(db)).resolves.toMatchObject({ revokedTime: null })
    })

    it('reports a changed mode ahead of an active cooldown', async () => {
      const { db, query, sqlite } = resendSetup('users')
      await revoke(db)
      const multi = db.multi.bind(db)
      jest.spyOn(db, 'multi').mockImplementationOnce((...args) => {
        sqlite.exec(`
          update instance_settings set invitation_policy = 'approval';
          update invitations set last_sent_time = ${Date.now()}
        `)
        return multi(...args)
      })

      await expect(reinvite(db)).rejects.toMatchObject({
        code: 409,
        details: { invitationModeChanged: true },
      })
      expect(query('select count(*) as n from invitations')).toEqual([{ n: 1 }])
    })
  })
})
