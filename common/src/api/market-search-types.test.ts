import { getMarketSearchRoute, searchProps } from './market-search-types'
import { API } from './schema'

describe('searchProps', () => {
  it('accepts a known market type filter', () => {
    const result = searchProps.parse({ contractType: 'BINARY' })

    expect(result.contractType).toBe('BINARY')
  })

  it('rejects an unknown market type filter', () => {
    expect(() => searchProps.parse({ contractType: 'NOT_A_TYPE' })).toThrow()
  })
})

describe('getMarketSearchRoute', () => {
  const defaultSearch = {
    filter: 'all' as const,
    term: '',
    groupIds: [],
    sort: 'score' as const,
    token: 'MANA' as const,
    isRecent: false,
    userId: 'user-id',
  }

  it('uses the basic query for a default no-topic search', () => {
    expect(getMarketSearchRoute(defaultSearch)).toBe('basic')
  })

  it('keeps a topic slug on the filtered search path', () => {
    expect(
      getMarketSearchRoute({
        ...defaultSearch,
        topicSlug: 'science',
      })
    ).toBe('filtered')
  })

  it('keeps resolved parent and subtopic ids on the filtered search path', () => {
    expect(
      getMarketSearchRoute({
        ...defaultSearch,
        groupIds: ['parent-id', 'subtopic-id'],
      })
    ).toBe('filtered')
  })
})

describe('market search caching', () => {
  it.each(['search-markets', 'search-markets-full'] as const)(
    'does not shared-cache auth-sensitive %s results',
    (endpoint) => {
      expect(API[endpoint].cache).toBe('private, no-store')
    }
  )
})
