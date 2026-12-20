// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest'

const synth = vi.hoisted(() => ({ played: [] as string[], stopped: [] as string[] }))
vi.mock('./club-synth', () => ({
  synth: (sound: string) => {
    synth.played.push(sound)
    return () => synth.stopped.push(sound)
  },
}))

import { playClubSound, setSoundsOn } from './club-sounds'

const loaded = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  synth.played.length = 0
  synth.stopped.length = 0
  setSoundsOn(true)
})

test('a sound stopped before the synthesizer loads never plays', async () => {
  const stop = playClubSound('drumroll')
  stop()
  await loaded()
  expect(synth.played).toEqual([])
})

test('a sound stopped while it plays is silenced', async () => {
  const stop = playClubSound('drumroll')
  await loaded()
  expect(synth.played).toEqual(['drumroll'])
  stop()
  expect(synth.stopped).toEqual(['drumroll'])
})

test('with sounds off, nothing plays and stopping is harmless', async () => {
  setSoundsOn(false)
  const stop = playClubSound('win')
  await loaded()
  stop()
  expect(synth.played).toEqual([])
})
