import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'

import type { Answer } from 'common/answer'
import {
  ANSWER_GREY,
  getAnswerColor,
  getDashedAnswerIds,
  nthColor,
} from 'web/components/charts/contract/answer-colors'

const PALETTE = Array.from({ length: 8 }, (_, i) => nthColor(i))

// Machado, Oliveira & Fernandes (2009) at severity 1.0, on linear RGB.
const SIMULATIONS = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
}

const linear = (hex: string) =>
  [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })

const luminance = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b

function contrast(first: number[], second: number[]) {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

function oklab([r, g, b]: number[]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

const simulate = (rgb: number[], matrix: number[][]) =>
  matrix.map((row) => Math.min(1, Math.max(0, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2])))

// Distance in OKLab ×100: 8 and over is easy to tell apart.
function distance(first: string, second: string, matrix?: number[][]) {
  const [a, b] = [first, second].map((hex) =>
    oklab(matrix ? simulate(linear(hex), matrix) : linear(hex))
  )
  return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

// The canvases of both themes, as globals.css declares them.
function canvases() {
  const css = readFileSync(new URL('../../../styles/globals.css', import.meta.url), 'utf8')
  const bodies = [...css.matchAll(/(:root|\.dark) \{([^}]*)\}/g)].map(([, , body]) => body)
  return bodies.flatMap((body) =>
    [...body.matchAll(/--color-canvas-(0|50): (\d+) (\d+) (\d+);/g)].map(([, shade, ...rgb]) => ({
      shade,
      rgb: rgb.map((channel) => {
        const c = Number(channel) / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }),
    }))
  )
}

test('eight answer colours, round and round; Other is grey', () => {
  expect(new Set(PALETTE).size).toBe(8)
  expect(PALETTE).not.toContain(ANSWER_GREY)
  expect(nthColor(8)).toBe(PALETTE[0])
  expect(nthColor(30)).toBe(PALETTE[30 % 8])
  const answer = (index: number, extra?: Partial<Answer>) => ({ index, ...extra }) as Answer
  expect(getAnswerColor(answer(2))).toBe(PALETTE[2])
  expect(getAnswerColor(answer(9))).toBe(PALETTE[1])
  expect(getAnswerColor(answer(0, { isOther: true }))).toBe(ANSWER_GREY)
  expect(getAnswerColor(undefined)).toBe(ANSWER_GREY)
  // A stored colour doesn't override the palette.
  expect(getAnswerColor(answer(1, { color: '#adc4e3' }))).toBe(PALETTE[1])
  expect(getAnswerColor(answer(0, { text: 'Democratic Party' }))).toBe(PALETTE[0])
})

test('every answer colour reaches 3:1 on both canvases of both themes', () => {
  const surfaces = canvases()
  expect(surfaces).toHaveLength(4)
  for (const color of [...PALETTE, ANSWER_GREY]) {
    for (const { shade, rgb } of surfaces) {
      const ratio = contrast(linear(color), rgb)
      expect(ratio, `${color} on canvas-${shade} (${rgb.join(' ')})`).toBeGreaterThanOrEqual(3)
    }
  }
})

test('neighbouring answer colours stay apart with deuteranopia and protanopia', () => {
  for (let i = 0; i + 1 < PALETTE.length; i++) {
    const [first, second] = [PALETTE[i], PALETTE[i + 1]]
    expect(distance(first, second), `${first} next to ${second}`).toBeGreaterThanOrEqual(15)
    for (const [name, matrix] of Object.entries(SIMULATIONS)) {
      const apart = distance(first, second, matrix)
      expect(apart, `${first} next to ${second} with ${name}`).toBeGreaterThanOrEqual(8)
    }
  }
})

test('the later of two answers drawn in one colour is dashed', () => {
  const answer = (id: string, index: number, isOther = false) => ({ id, index, isOther })
  // Listed out of order: which is later goes by the answers' order.
  const dashed = getDashedAnswerIds([
    answer('i', 8),
    answer('a', 0),
    answer('b', 1),
    answer('q', 16),
    answer('other', 20, true),
  ])
  expect([...dashed].sort()).toEqual(['i', 'q'])
  expect(getDashedAnswerIds([answer('b', 1), answer('j', 9)])).toEqual(new Set(['j']))
  expect(getDashedAnswerIds([answer('a', 0), answer('j', 9)]).size).toBe(0)
})
