import type { EmittersEngine } from '@tsparticles/plugin-emitters'
import { expect, it } from 'vitest'

import { loadSignInParticleEngine } from './sign-in-button-particles'

it('registers each feature used by the sign-in sparkle', async () => {
  const engine = (await loadSignInParticleEngine()) as EmittersEngine
  // Loading a canvas normally initializes the engine and runs the queued loaders.
  await engine.init()

  const { pluginManager } = engine
  expect(pluginManager.getPlugin('interactivity')).toBeDefined()
  expect(pluginManager.initializers.shapes.has('star')).toBe(true)
  expect(pluginManager.initializers.updaters.has('rotate')).toBe(true)
  expect(pluginManager.getPlugin('absorbers')).toBeDefined()
  expect(pluginManager.getPlugin('emitters')).toBeDefined()
  expect(pluginManager.emitterShapeManager?.getShapeGenerator('square')).toBeDefined()
})
