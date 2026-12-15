import { describe, expect, it, vi } from 'vitest'

import { readInstance } from './instance'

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
})
