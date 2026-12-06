import { describe, expect, it } from 'vitest'

import { workerHandlers } from 'api/worker-routes'
import { API } from 'common/api/schema'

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
