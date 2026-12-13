import { describe, it, expect } from 'vitest'

import {
  invitationSignInLink,
  readInvitationSignInLink,
  readSignInLink,
  signInLink,
} from './sign-in-link'

const origin = 'https://markets.example.test'
const requestId = '0123456789abcdef0123456789abcdef'

const hashOf = (link: string) => {
  expect(link.startsWith(`${origin}/sign-in#`)).toBe(true)
  return new URL(link).hash
}

describe('sign-in links', () => {
  it('carries the email, code and next in the fragment, and reads them back', () => {
    const link = signInLink(origin, {
      email: 'a+b@example.test',
      code: '123456',
      next: '/ann/will-it-rain?tab=trades',
      requestId,
    })
    expect(new URL(link).search).toBe('')
    expect(readSignInLink(hashOf(link))).toEqual({
      email: 'a+b@example.test',
      code: '123456',
      next: '/ann/will-it-rain?tab=trades',
      requestId,
    })
  })

  it('leaves next out when it is home or not a path on this site', () => {
    for (const next of [
      undefined,
      '/',
      '//evil.test',
      '//placeholder.invalid/path',
      'https://evil.test/',
      '/\\evil.test',
      '/\t/evil.test',
      '/sign-in?next=/x',
      '/onboarding',
      42,
    ]) {
      const link = signInLink(origin, { email: 'a@b.test', code: '1', next })
      expect(link).toBe(`${origin}/sign-in#email=a%40b.test&code=1`)
      expect(readSignInLink(hashOf(link))?.next).toBe('/')
    }
  })

  it('sends a tampered next home', () => {
    expect(
      readSignInLink('#email=a%40b.test&code=1&next=%2F%2Fevil.test')
    ).toEqual({ email: 'a@b.test', code: '1', next: '/' })
  })

  it('treats missing or malformed request IDs as unbound links', () => {
    const link = signInLink(origin, {
      email: 'a@b.test',
      code: '1',
      requestId: 'invalid',
    })
    const hash = hashOf(link)
    expect(hash).toBe('#email=a%40b.test&code=1')
    expect(readSignInLink(hash)?.requestId).toBeUndefined()
    expect(
      readSignInLink(hash + '&requestId=invalid')?.requestId
    ).toBeUndefined()
  })

  it('reads nothing from a fragment without both an email and a code', () => {
    expect(readSignInLink('')).toBeUndefined()
    expect(readSignInLink('#')).toBeUndefined()
    expect(readSignInLink('#section')).toBeUndefined()
    expect(readSignInLink('#email=a%40b.test')).toBeUndefined()
    expect(readSignInLink('#code=123456')).toBeUndefined()
    expect(readSignInLink('#email=%20&code=123456')).toBeUndefined()
  })
})

describe('invitation sign-in links', () => {
  const link = { email: 'a+b@example.test', token: 'ab'.repeat(32) }

  it('keeps the invitation credential in the fragment', () => {
    const url = invitationSignInLink(origin, link)
    expect(new URL(url).search).toBe('')
    expect(readInvitationSignInLink(hashOf(url))).toEqual(link)
  })

  it('rejects malformed tokens and links carrying both types of credential', () => {
    const hash = hashOf(invitationSignInLink(origin, link))
    expect(readInvitationSignInLink(hash.slice(0, -1))).toBeUndefined()
    expect(readInvitationSignInLink(hash + '&code=123456')).toBeUndefined()
    expect(readSignInLink(hash + '&code=123456')).toBeUndefined()
  })
})
