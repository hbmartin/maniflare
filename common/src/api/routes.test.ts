import { expect, test } from 'vitest'

import { API_ROUTES } from './routes'
import { API } from './schema'

test('the browser route table matches the API schema', () => {
  expect(API_ROUTES).toEqual(
    Object.fromEntries(
      Object.entries(API).map(([path, { method, visibility }]) => [
        path,
        { method, public: visibility === 'public' },
      ])
    )
  )
})
