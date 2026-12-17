import { describe, it, expect } from 'vitest'

import {
  APIError,
  isDeactivatedError,
  isEndedSessionError,
  isOnboardingError,
} from 'common/api/utils'
import {
  afterWelcome,
  isAuthPage,
  isUntrackedPage,
  isWelcomePage,
  onboardingPath,
  safeNext,
  signInPath,
  signInPathForPage,
  welcomePath,
} from './auth-pages'

describe('where to go once signed in', () => {
  it('is a page on this site', () => {
    for (const path of ['/home', '/alice/market?tab=bets', '/onboardingfan/market', '/a#b'])
      expect(safeNext(path)).toBe(path)
  })

  it('is home instead of another site or a step of signing in', () => {
    for (const next of [
      '//evil.com',
      '/\\evil.com',
      'https://evil.com',
      '/sign-in',
      '/sign-in?next=%2Fhome',
      '/onboarding?next=%2Fhome',
      '/onboarding/#username',
      '/somewhere/../sign-in',
      '',
      undefined,
      ['/home'],
    ])
      expect(safeNext(next)).toBe('/')
  })
})

describe('the sign-in and onboarding addresses', () => {
  it('carry where to go back to', () => {
    expect(signInPath('/alice/will-it-rain?tab=bets')).toBe(
      '/sign-in?next=%2Falice%2Fwill-it-rain%3Ftab%3Dbets'
    )
    expect(onboardingPath('/alice/market')).toBe('/onboarding?next=%2Falice%2Fmarket')
  })

  it('leave out home, other sites and the sign-in steps', () => {
    for (const next of ['/', '//evil.com', '/onboarding?next=%2Fa', undefined])
      expect(signInPath(next)).toBe('/sign-in')
    expect(onboardingPath('/sign-in?next=%2Fa')).toBe('/onboarding')
  })

  it('are the sign-in steps', () => {
    expect(isAuthPage('/sign-in')).toBe(true)
    expect(isAuthPage('/onboarding?next=%2Fa')).toBe(true)
    expect(isAuthPage('/home')).toBe(false)
    expect(isAuthPage('/onboardingfan')).toBe(false)
  })

  it('continues a saved onboarding destination after signing in again', () => {
    const from = (path: string) => new URL(path, 'https://maniflare.test')
    expect(signInPathForPage(from('/onboarding/?next=%2Falice%2Fmarket%3Ftab%3Dbets'))).toBe(
      '/sign-in?next=%2Falice%2Fmarket%3Ftab%3Dbets'
    )
    expect(signInPathForPage(from('/onboardingfan?tab=bets'))).toBe(
      '/sign-in?next=%2Fonboardingfan%3Ftab%3Dbets'
    )
    for (const path of [
      '/onboarding',
      '/onboarding?next=%2Fone&next=%2Ftwo',
      '/onboarding?next=%2Fsign-in',
      '/onboarding?next=https%3A%2F%2Fother.test',
    ])
      expect(signInPathForPage(from(path))).toBe('/sign-in')
  })
})

describe("the API's answer to an invitee without a username", () => {
  it('is a 403 that says so', () => {
    expect(isOnboardingError(new APIError(403, 'Pick', { onboarding: true }))).toBe(true)
    expect(isOnboardingError(new APIError(403, 'This account is deactivated'))).toBe(false)
    expect(isOnboardingError(new APIError(401, 'Sign in'))).toBe(false)
    expect(isOnboardingError(new Error('Pick'))).toBe(false)
  })
})

describe('a session the API no longer accepts', () => {
  const deactivated = new APIError(403, 'This account is deactivated', {
    deactivated: true,
  })

  it('is a 401, or a deactivated account', () => {
    expect(isEndedSessionError(new APIError(401, 'Sign in'))).toBe(true)
    expect(isEndedSessionError(deactivated)).toBe(true)
    expect(isDeactivatedError(deactivated)).toBe(true)
  })

  it('is not an invitee, another refusal or a failure', () => {
    for (const error of [
      new APIError(403, 'Pick', { onboarding: true }),
      new APIError(403, 'This account is deactivated'),
      new APIError(404, 'User not found'),
      new APIError(500, 'Down'),
      new Error('Sign in'),
    ]) {
      expect(isEndedSessionError(error)).toBe(false)
      expect(isDeactivatedError(error)).toBe(false)
    }
  })
})

describe('pages no analytics may see', () => {
  it('are the sign-in steps, welcome and Mana Links, by address or route', () => {
    for (const path of [
      '/sign-in',
      '/sign-in/?next=%2Fhome',
      '/onboarding',
      // Welcome carries a Mana Link on in `next` when one brought the Member here.
      '/welcome',
      '/welcome?next=%2Flink%2Fsecret-slug',
      '/link/secret-slug',
      '/link/secret-slug/',
      '/link/[slug]',
    ])
      expect(isUntrackedPage(path)).toBe(true)
  })

  it('are no other page', () => {
    for (const path of [
      '/',
      '/home',
      '/links',
      '/linked',
      '/alice/link',
      '/browse?tf=link',
      '/welcomed',
      '/alice/welcome',
    ])
      expect(isUntrackedPage(path)).toBe(false)
  })
})

describe('the welcome page after onboarding', () => {
  it('carries where the new Member was going', () => {
    expect(welcomePath('/alice/market')).toBe('/welcome?next=%2Falice%2Fmarket')
    expect(welcomePath('/')).toBe('/welcome')
    expect(welcomePath(undefined)).toBe('/welcome')
  })

  it('goes on to that page, home, or anywhere but itself', () => {
    expect(afterWelcome('/alice/market')).toBe('/alice/market')
    for (const next of ['//evil.com', '/sign-in', '/welcome', '/welcome?next=%2Fa', '/welcome/'])
      expect(afterWelcome(next)).toBe('/')
    expect(welcomePath('/welcome?next=%2Fa')).toBe('/welcome')
  })

  it('is its own page, not a step of signing in', () => {
    expect(isWelcomePage('/welcome?next=%2Fa')).toBe(true)
    expect(isWelcomePage('/welcomes')).toBe(false)
    expect(isAuthPage('/welcome')).toBe(false)
  })
})
