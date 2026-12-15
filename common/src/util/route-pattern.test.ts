import { describe, expect, it } from 'vitest'

import { routePattern } from './route-pattern'

describe('routePattern', () => {
  it('puts each param in place of its value', () => {
    expect(routePattern('/alice/my-market', { username: 'alice', contractSlug: 'my-market' })).toBe(
      '/[username]/[contractSlug]'
    )
  })

  it('leaves a static route as it is, without its query', () => {
    expect(routePattern('/admin/stats?tab=1', {})).toBe('/admin/stats')
    expect(routePattern('/', undefined)).toBe('/')
  })

  it('takes params in route order when two have the same value', () => {
    expect(routePattern('/alice/alice', { username: 'alice', contractSlug: 'alice' })).toBe(
      '/[username]/[contractSlug]'
    )
  })

  it('matches encoded segments against decoded params', () => {
    expect(routePattern('/topic/caf%C3%A9', { topicSlug: 'café' })).toBe('/topic/[topicSlug]')
  })

  it('folds a catch-all into one segment', () => {
    expect(routePattern('/docs/a/b', { slug: ['a', 'b'] })).toBe('/docs/[...slug]')
  })

  it('skips a param it cannot find', () => {
    expect(routePattern('/browse', { missing: 'x', empty: [] })).toBe('/browse')
  })
})
