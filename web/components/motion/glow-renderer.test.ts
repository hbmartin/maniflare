// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import { burstEnvelope, startGlow } from './glow-renderer'

test('a burst rises, holds and fades to nothing', () => {
  assert.equal(burstEnvelope(0), 0)
  assert.equal(burstEnvelope(0.1), 0.5)
  assert.equal(burstEnvelope(0.3), 1)
  assert.equal(burstEnvelope(0.75), 0.5)
  assert.equal(burstEnvelope(1), 0)
})

test('without WebGL there is no glow, and the still background stays', () => {
  const canvas = document.createElement('canvas')
  vi.spyOn(canvas, 'getContext').mockReturnValue(null)
  assert.equal(
    startGlow(canvas, {
      colours: [
        [0, 0, 0],
        [0, 0, 0],
      ],
      strength: 1,
    }),
    undefined
  )
})
