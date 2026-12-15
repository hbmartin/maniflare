import { getCloudflareContext } from '@opennextjs/cloudflare/cloudflare-context'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { readInstance } from './instance'

vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: vi.fn(),
}))

const getContext = vi.mocked(getCloudflareContext)
const TOKEN = '0123456789abcdef0123456789abcdef'

afterEach(() => {
  vi.unstubAllEnvs()
  getContext.mockReset()
})

describe('readInstance', () => {
  it('turns on Web Analytics only for a token of 32 hex digits', () => {
    const token = (value: string) => {
      vi.stubEnv('WEB_ANALYTICS_TOKEN', value)
      return readInstance().webAnalyticsToken
    }
    expect(token(' 0123456789ABCDEF0123456789abcdef ')).toBe('0123456789ABCDEF0123456789abcdef')
    expect(token('')).toBeUndefined()
    expect(token('0123456789abcdef')).toBeUndefined()
    expect(token('"><script>alert(1)</script>0123456789abcdef')).toBeUndefined()
  })

  it.each(['DE', 'NO', 'LI', 'GB', 'CH', 'XX', 'T1', undefined])(
    'withholds the beacon token for country %s when the region filter is on',
    (country) => {
      vi.stubEnv('WEB_ANALYTICS_TOKEN', TOKEN)
      vi.stubEnv('WEB_ANALYTICS_EXCLUDE_EEA_UK_CH', 'true')
      getContext.mockReturnValue({ cf: { country }, env: {}, ctx: undefined })
      expect(readInstance()).toMatchObject({
        webAnalyticsToken: undefined,
        webAnalyticsExcluded: true,
      })
    }
  )

  it('withholds the token when Cloudflare provides no request context', () => {
    vi.stubEnv('WEB_ANALYTICS_TOKEN', TOKEN)
    vi.stubEnv('WEB_ANALYTICS_EXCLUDE_EEA_UK_CH', 'true')
    getContext.mockImplementation(() => {
      throw new Error('Cloudflare request context is unavailable')
    })
    expect(readInstance().webAnalyticsToken).toBeUndefined()
  })

  it('passes the token through outside the region and when filtering is off', () => {
    vi.stubEnv('WEB_ANALYTICS_TOKEN', TOKEN)
    vi.stubEnv('WEB_ANALYTICS_EXCLUDE_EEA_UK_CH', 'true')
    getContext.mockReturnValue({ cf: { country: 'US' }, env: {}, ctx: undefined })
    expect(readInstance().webAnalyticsToken).toBe(TOKEN)
    vi.stubEnv('WEB_ANALYTICS_EXCLUDE_EEA_UK_CH', 'false')
    getContext.mockClear()
    expect(readInstance().webAnalyticsToken).toBe(TOKEN)
    expect(getContext).not.toHaveBeenCalled()
  })
})
