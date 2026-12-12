import { describe, expect, it } from 'vitest'

import { workerHandlers } from 'api/worker-routes'
import { API } from 'common/api/schema'
import { call, json } from './helpers'

// The Worker serves the endpoints in api/worker-routes (one map per domain).
// An endpoint in the schema but in none of them is a 404.

describe('routes', () => {
  it('serves every endpoint in the schema', () => {
    const served = Object.keys(workerHandlers)
    expect(Object.keys(API).filter((path) => !served.includes(path))).toEqual(
      []
    )
    expect(served.filter((path) => !(path in API))).toEqual([])
  })
})

describe('health', () => {
  it('answers without a session and names the serving version', async () => {
    const body = await json<{
      ok: boolean
      version: { id: string; tag: string | null } | null
    }>(await call('/api/health'))
    expect(body.ok).toBe(true)
    // The version_metadata binding in wrangler.jsonc. A deploy tags the
    // version with its commit (scripts/deploy.mjs); a local run has no tag.
    expect(body.version).toEqual({ id: expect.any(String), tag: null })
  })
})
