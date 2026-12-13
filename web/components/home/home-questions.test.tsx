// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, vi } from 'vitest'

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
