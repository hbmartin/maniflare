// @vitest-environment happy-dom

import { expect, test, vi } from 'vitest'

import { MANALINK_COPY_EVENT } from 'common/events'
import { completeQuest } from 'web/lib/api/api'
import { trackShareEvent } from './analytics'

vi.mock('web/lib/api/api', () => ({ completeQuest: vi.fn(async () => {}) }))
vi.mock('web/lib/auth/signed-in-user', () => ({ getSignedInUserId: () => 'user' }))

test('tracks a Manalink copy and sharing quest without sending the link', async () => {
  vi.useFakeTimers()
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response())
  try {
    await trackShareEvent(MANALINK_COPY_EVENT, 'https://example.test/link/test-placeholder')
    await trackShareEvent('copy market link', 'https://example.test/alice/rain')
    await vi.advanceTimersByTimeAsync(5000)
    const [url, request] = fetch.mock.calls[0]
    expect(url).toBe('/api/track-events')
    expect(JSON.parse(String(request?.body))).toEqual({
      events: [
        { name: MANALINK_COPY_EVENT, properties: { type: 'copy sharing link' } },
        {
          name: 'copy market link',
          properties: { type: 'copy sharing link', url: 'https://example.test/alice/rain' },
        },
      ],
    })
    expect(completeQuest).toHaveBeenCalledTimes(2)
    expect(completeQuest).toHaveBeenCalledWith({ questType: 'SHARES' })
  } finally {
    fetch.mockRestore()
    vi.useRealTimers()
  }
})
