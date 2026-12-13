// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, vi } from 'vitest'

import type { User } from 'common/user'
import { AuthProvider } from 'web/components/auth-context'
import { CACHED_USER_KEY } from 'web/lib/auth/signed-in-user'
import { HomeQuestions } from './home-questions'

for (const cached of [false, true]) {
  test(`Home offers recovery after profile loading fails ${
    cached ? 'with' : 'without'
  } cached profiles`, async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    let finish!: (value: Response) => void
    const pending = new Promise<Response>((resolve) => (finish = resolve))
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      pending.then((res) => res.clone())
    )
    vi.spyOn(console, 'error').mockImplementation(() => {})
    if (cached) {
      localStorage.setItem(
        CACHED_USER_KEY,
        JSON.stringify({
          user: { id: 'cached' },
          privateUser: { id: 'cached' },
        })
      )
    }

    try {
      await act(async () => {
        root.render(
          <AuthProvider>
            <HomeQuestions>
              <p>Personalized Browse</p>
            </HomeQuestions>
          </AuthProvider>
        )
      })
      assert.match(container.textContent ?? '', /Loading questions/)
      assert.doesNotMatch(container.textContent ?? '', /Personalized Browse/)

      await act(async () => finish(Response.json({}, { status: 503 })))
      assert.match(container.textContent ?? '', /Could not load your questions/)
      assert.equal(container.querySelector('button')?.textContent, 'Reload')
      assert.doesNotMatch(container.textContent ?? '', /Personalized Browse/)
    } finally {
      await act(async () => root.unmount())
      localStorage.removeItem(CACHED_USER_KEY)
    }
  })
}

test('Home shows once the private User loads after the first load failed', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  const user = { id: 'member', balance: 0 } as User
  let finishProfile!: () => void
  const profile = new Promise<void>((resolve) => (finishProfile = resolve))
  // The profile load needs both calls; the realtime hook only the second.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const { pathname } = new URL(String(input), window.location.origin)
    if (!pathname.endsWith('/me/private'))
      return Response.json({}, { status: 503 })
    await profile
    return Response.json({ id: 'member' })
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})

  try {
    await act(async () => {
      root.render(
        <AuthProvider serverUser={user}>
          <HomeQuestions>
            <p>Personalized Browse</p>
          </HomeQuestions>
        </AuthProvider>
      )
    })
    assert.match(container.textContent ?? '', /Could not load your questions/)

    await act(async () => finishProfile())
    assert.match(container.textContent ?? '', /Personalized Browse/)
    assert.doesNotMatch(
      container.textContent ?? '',
      /Could not load your questions/
    )
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
})
