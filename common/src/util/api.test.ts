import { describe, it, expect, vi } from 'vitest'

import { formatApiCall, formatApiUrlWithParams, unauthedApi } from './api'

const path = 'market/:contractId/liquidity-withdrawal-preview' as const

describe('the URL of a call', () => {
  it("puts the path's params in and leaves the caller's params as they are", () => {
    const params = { contractId: 'market1', amount: 5 }
    const first = formatApiCall(path, params)
    expect(first.url).toMatch(
      /\/market\/market1\/liquidity-withdrawal-preview$/
    )
    expect(first.rest).toEqual({ amount: 5 })
    expect(params).toEqual({ contractId: 'market1', amount: 5 })
    // The same params again (a refresh) make the same URL.
    expect(formatApiCall(path, params).url).toBe(first.url)
    expect(formatApiUrlWithParams(path, params)).toBe(first.url)
  })

  it('fills only whole segments, encoded', () => {
    const { url, rest } = formatApiCall('bet/cancel/:betId', {
      betId: '../../admin/x?y',
    })
    expect(url).toMatch(/\/bet\/cancel\/\.\.%2F\.\.%2Fadmin%2Fx%3Fy$/)
    expect(rest).toEqual({})
  })

  it('carries the id on the first request and on one made again with the same params (the GPT reviewer: the modal)', async () => {
    const urls: string[] = []
    const fetch = vi.fn(async (url: string) => {
      urls.push(url)
      return { ok: true, text: async () => '{}' } as Response
    })
    const saved = global.fetch
    global.fetch = fetch as unknown as typeof global.fetch
    try {
      const params = { contractId: 'market1', amount: 5 }
      await unauthedApi(path, params)
      await unauthedApi(path, params)
    } finally {
      global.fetch = saved
    }
    expect(urls).toHaveLength(2)
    for (const url of urls) {
      expect(url).toMatch(/\/market\/market1\/liquidity-withdrawal-preview\?/)
      expect(url).not.toContain(':contractId')
      const { searchParams } = new URL(url, 'https://maniflare.test')
      expect(searchParams.get('amount')).toBe('5')
      expect(searchParams.get('contractId')).toBeNull()
    }
  })
})
