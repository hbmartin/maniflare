import type { Env } from 'shared/runtime/env'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'
import { deliverSignInCode } from './delivery'
import { resendOwnInvitation, sendInvitation } from './invitations'

// Delivery only needs the expiry setting from Better Auth's ESM setup.
jest.mock('./options', () => ({ OTP_TTL_SECONDS: 10 * 60 }))

const recipient = 'member@example.test'
const sender = 'no-reply@example.test'
const code = '123456'

afterEach(() => {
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
  it('writes the code, with a warning, while EMAIL_FROM is not set', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    await deliverSignInCode({ EMAIL_FROM: '' } as Env, recipient, code)
    expect(JSON.parse(log.mock.calls[0][0])).toEqual({
      message: 'sign-in code',
      email: recipient,
      code,
      warning: 'EMAIL_FROM is not set',
    })
  })

  it('writes the code when local log delivery is explicitly selected', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    await deliverSignInCode({ EMAIL_DELIVERY: 'log' } as Env, recipient, code)
    expect(JSON.parse(log.mock.calls[0][0])).toEqual({
      message: 'sign-in code',
      email: recipient,
      code,
    })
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
      expect.objectContaining({ to: recipient })
    )
    expect(calls.slice(beforeSend)).toEqual([
      [expect.stringContaining('set last_delivery_attempt_time')],
      [expect.stringContaining('from invitations where id =')],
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
    insert('users', { id: 'ann', name: 'Ann', username: 'ann', data: {} })
    insert('invitations', {
      id: 'invitation',
      email: recipient,
      starting_mana: 100,
      invited_by_id: 'ann',
    })
    const send = jest.fn()
    const resend = () =>
      resendOwnInvitation(
        database.db,
        { EMAIL_FROM: sender, EMAIL: { send } } as unknown as Env,
        'invitation',
        'ann',
        'https://example.test/sign-in'
      )
    return { ...database, send, resend }
  }

  it('keeps a failed resend on cooldown and records only accepted delivery as sent', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const { query, sqlite, send, resend } = resendSetup('users')
    send
      .mockRejectedValueOnce(new Error('Provider unavailable'))
      .mockResolvedValueOnce({ messageId: 'sent' })
    await expect(resend()).rejects.toMatchObject({ code: 503 })
    await expect(resend()).rejects.toMatchObject({ code: 429 })
    expect(query('select last_sent_time from invitations')).toEqual([
      { last_sent_time: null },
    ])

    sqlite.exec('update invitations set last_delivery_attempt_time = 1')
    await expect(resend()).resolves.toMatchObject({
      deliveryStatus: 'sent',
      lastSentTime: expect.any(Number),
    })
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('waits a day after an email the provider accepted', async () => {
    const day = 24 * 60 * 60_000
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
      details: { retryAt: lastSentTime! - 60_001 + day },
    })

    sqlite.exec(
      `update invitations set last_sent_time = ${Date.now() - day - 1}`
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

  it('names the inviter in the body, escaped, and never in the subject', async () => {
    const { db, insert } = testDatabase()
    insert('users', {
      id: 'ann',
      name: 'Ann <b>Smith</b>',
      username: 'ann',
      data: {},
    })
    insert('invitations', {
      id: 'invitation',
      email: recipient,
      starting_mana: 100,
      invited_by_id: 'ann',
    })
    const send = jest.fn().mockResolvedValue({ messageId: 'sent' })

    const sent = await sendInvitation(
      db,
      { EMAIL_FROM: sender, EMAIL: { send } } as unknown as Env,
      'invitation',
      'https://example.test/sign-in'
    )
    expect(sent).not.toHaveProperty('inviterName')
    const [message] = send.mock.calls[0]
    expect(message.subject).not.toContain('Ann')
    expect(message.html).toContain('Ann &lt;b&gt;Smith&lt;/b&gt; invited you')
    expect(message.html).not.toContain('<b>Smith')
  })

  it('reports a delivered invitation as sent even if its send time is lost', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {})
    const { db, insert, query } = testDatabase()
    insert('invitations', {
      id: 'invitation',
      email: recipient,
      starting_mana: 100,
    })
    const send = jest.fn().mockResolvedValue({ messageId: 'sent' })
    jest.spyOn(db, 'one').mockRejectedValueOnce(new Error('D1 is unavailable'))

    await expect(
      sendInvitation(
        db,
        { EMAIL_FROM: sender, EMAIL: { send } } as unknown as Env,
        'invitation',
        'https://example.test/sign-in'
      )
    ).resolves.toMatchObject({
      id: 'invitation',
      deliveryStatus: 'sent',
      lastSentTime: null,
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(query('select last_sent_time from invitations')).toEqual([
      { last_sent_time: null },
    ])
    expect(errors.mock.calls.join('\n')).toContain(
      'Invitation sent; could not confirm its send time was recorded'
    )
  })
})
