import { describe, it, test, expect } from 'vitest'

import { instanceOrigin } from 'common/instance-origin'
import { matchMarketUrl } from './market-url'

describe('matchMarketUrl', () => {
  const origin = instanceOrigin()

  it('finds the Market in a link to this instance', () => {
    expect(matchMarketUrl(`${origin}/alice/will-it-rain?ref=x#chart`)).toEqual({
      username: 'alice',
      slug: 'will-it-rain',
      origin,
    })
  })

  test.each([
    'https://example.com/alice/will-it-rain',
    `javascript:${origin}/alice/will-it-rain`,
    `${origin}/alice`,
    `${origin}/alice/not_a_market_slug`,
    `${origin}/alice/will-it-rain/extra`,
    'not a url',
  ])('finds none in %s', (input) => {
    expect(matchMarketUrl(input)).toBeNull()
  })
})
