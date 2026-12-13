import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { GetServerSidePropsContext } from 'next'

import { signInPageProps } from 'web/lib/api/server-api'

const cases = [
  { status: 401, session: 'none', continueTo: null },
  { status: 503, session: 'unknown', continueTo: null },
  { status: 200, session: 'member', continueTo: '/home' },
]

for (const { status, session, continueTo } of cases) {
  test(`sign-in exposes session status ${session} after a ${status} lookup`, async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({}, { status })
    )
    const headers = new Map<string, string | string[]>()
    const result = await signInPageProps({
      req: { headers: { cookie: 'maniflare.session_token=test.session' } },
      res: {
        getHeader: headers.get.bind(headers),
        setHeader: headers.set.bind(headers),
      },
      query: { next: '/home' },
      resolvedUrl: '/sign-in?next=%2Fhome',
    } as unknown as GetServerSidePropsContext)

    assert.deepEqual(result, { props: { continueTo, session } })
    assert.equal(headers.get('Cache-Control'), 'private, no-store')
    assert.equal(headers.has('Set-Cookie'), status === 401)
  })
}
