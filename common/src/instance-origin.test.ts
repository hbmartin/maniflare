import { afterEach, describe, expect, it, vi } from 'vitest'

describe('instanceOrigin', () => {
  afterEach(() => {
    vi.resetModules()
  })

  it('reads the backend’s origin from another copy of the module, as a page render does', async () => {
    const backend = await import('./instance-origin')
    backend.setServerOrigin(() => 'https://club.example')
    vi.resetModules()
    const web = await import('./instance-origin')
    expect(web).not.toBe(backend)
    expect(web.instanceOrigin()).toBe('https://club.example')
    expect(web.isInstanceUrl('https://club.example/club/leaderboard')).toBe(true)
    backend.setServerOrigin(() => undefined)
  })
})
