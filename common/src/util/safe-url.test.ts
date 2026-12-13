import { describe, it, expect } from 'vitest'

import { isLocalPath, isSafeUrl, isSameOrigin } from './safe-url'

describe('a path on this site', () => {
  it('takes paths, with their queries and anchors', () => {
    for (const path of ['/', '/home', '/alice/market?tab=bets', '/a#b'])
      expect(isLocalPath(path)).toBe(true)
  })

  it('refuses whatever would leave the site', () => {
    for (const path of [
      '//evil.com',
      '//placeholder.invalid/path',
      '/\\evil.com',
      '/\t/evil.com',
      '/\n/evil.com',
      '/%09/evil.com'.replace('%09', '\t'),
      'https://evil.com',
      'evil.com',
      'javascript:alert(1)',
      '',
      undefined,
      ['/home'],
    ])
      expect(isLocalPath(path)).toBe(false)
  })
})

describe('a safe URL', () => {
  it('takes absolute http(s) URLs', () => {
    expect(isSafeUrl('https://example.com/a.png')).toBe(true)
    expect(isSafeUrl('http://example.com')).toBe(true)
  })

  it('takes a path on this site only when allowed', () => {
    expect(isSafeUrl('/media/a.png')).toBe(false)
    expect(isSafeUrl('/media/a.png', { allowRelative: true })).toBe(true)
    expect(isSafeUrl('//evil.com/a.png', { allowRelative: true })).toBe(false)
  })

  it('refuses other schemes and control characters', () => {
    for (const url of [
      'javascript:alert(1)',
      ' javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'java\tscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox',
      'https://exa\nmple.com',
      null,
      42,
    ])
      expect(isSafeUrl(url, { allowRelative: true })).toBe(false)
  })
})

describe('the same origin', () => {
  it('compares scheme, host and port', () => {
    expect(isSameOrigin('https://a.test/x', 'https://a.test')).toBe(true)
    expect(isSameOrigin('http://a.test/x', 'https://a.test')).toBe(false)
    expect(isSameOrigin('https://b.test/x', 'https://a.test')).toBe(false)
    expect(isSameOrigin('/x', 'https://a.test')).toBe(false)
  })
})
