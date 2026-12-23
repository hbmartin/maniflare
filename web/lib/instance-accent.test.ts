import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { instanceAccentStyles } from 'web/lib/instance-accent'

const SOLID_HOVER = '--color-primary-solid-hover'
// The accent shades that colour text: links, selected tabs, labels.
const TEXT_SHADES = [600, 700, 800].map((shade) => `--color-primary-${shade}`)
// Filled buttons put white text on these, in both themes.
const FILLS = ['--color-primary-500', SOLID_HOVER]

// The rules of each block, by selector (the comment lines before a selector dropped).
function blocks(css: string) {
  return Object.fromEntries(
    [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => [
      selector.trim().split('\n').pop()!.trim(),
      body,
    ])
  )
}

function declared(body: string, name: string) {
  const match = body.match(new RegExp(`${name}:\\s*([^;]+);`))
  return match?.[1].trim().split(/\s+/).map(Number)
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((channel) => {
    const srgb = channel / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(first: number[], second: number[]) {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}

const WHITE = [255, 255, 255]
const css = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8')
const { ':root': stockLight, '.dark': stockDark } = blocks(css)
const themes = { light: stockLight, dark: stockDark }
// A variable as a theme resolves it: dark mode inherits what it doesn't redeclare.
const resolve = (theme: string, name: string) =>
  declared(theme, name) ?? declared(stockLight, name)

function hsl(hue: number, saturation: number, lightness: number) {
  const s = saturation / 100
  const l = lightness / 100
  const f = (n: number) => {
    const k = (n + hue / 30) % 12
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  const hex = (x: number) =>
    Math.round(x * 255)
      .toString(16)
      .padStart(2, '0')
  return '#' + [f(0), f(8), f(4)].map(hex).join('')
}

// Every hue, at strong, muted and greyish saturation, from dark to light, plus
// the extremes an Operator might pick.
const OVERRIDES = [
  ...[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].flatMap((hue) =>
    [100, 60, 20].flatMap((saturation) =>
      [15, 35, 50, 65, 85].map((lightness) => hsl(hue, saturation, lightness))
    )
  ),
  '#000000',
  '#ffffff',
  '#808080',
  '#006c67',
  '#fde047',
  '#1e1b4b',
  '#ff0000',
  '#64748b', // slate, martins.club's accent
]

test('the stock palette keeps accent text and filled buttons readable in both themes', () => {
  for (const [name, theme] of Object.entries(themes)) {
    for (const fill of FILLS) {
      const rgb = resolve(theme, fill)
      assert.ok(rgb, fill + ' is declared')
      assert.ok(contrast(rgb, WHITE) >= 4.5, `${name}: ${fill} with white button text`)
    }
    for (const canvas of ['--color-canvas-0', '--color-canvas-50']) {
      for (const shade of [...TEXT_SHADES, '--color-ink-600', '--color-error']) {
        const ratio = contrast(resolve(theme, shade)!, resolve(theme, canvas)!)
        assert.ok(ratio >= 4.5, `${name}: ${shade} on ${canvas} is ${ratio.toFixed(2)}:1`)
      }
    }
    for (const [foreground, background] of [
      ['ink-500', 'canvas-50'],
      ['primary-700', 'primary-50'],
    ]) {
      const ratio = contrast(
        resolve(theme, '--color-' + foreground)!,
        resolve(theme, '--color-' + background)!
      )
      assert.ok(ratio >= 4.5, `${name}: ${foreground} on ${background}`)
    }
  }
})

test(`any valid accent keeps text and filled buttons readable in both themes (${OVERRIDES.length} overrides)`, () => {
  for (const accent of OVERRIDES) {
    const { 'html:root': light, 'html:root.dark': dark } = blocks(instanceAccentStyles(accent))
    for (const [name, theme, stock] of [
      ['light', light, stockLight],
      ['dark', dark, stockDark],
    ] as const) {
      const value = (variable: string) =>
        declared(theme, variable) ?? declared(light, variable) ?? resolve(stock, variable)
      for (const fill of FILLS) {
        const ratio = contrast(value(fill)!, WHITE)
        assert.ok(ratio >= 4.5, `${accent} ${name}: ${fill} with white is ${ratio.toFixed(2)}:1`)
      }
      for (const canvas of ['--color-canvas-0', '--color-canvas-50']) {
        for (const shade of TEXT_SHADES) {
          const ratio = contrast(value(shade)!, resolve(stock, canvas)!)
          assert.ok(
            ratio >= 4.5,
            `${accent} ${name}: ${shade} on ${canvas} is ${ratio.toFixed(2)}:1`
          )
        }
      }
      const chip = contrast(value('--color-primary-700')!, value('--color-primary-50')!)
      assert.ok(chip >= 4.5, `${accent} ${name}: primary-700 on primary-50`)
    }
    // The outlined buttons (Resolve, Email me a code) fill with 700 in light mode.
    const outlined = contrast(declared(light, '--color-primary-700')!, WHITE)
    assert.ok(outlined >= 4.5, `${accent}: primary-700 with white is ${outlined.toFixed(2)}:1`)
    // The hover fill is not reversed in dark mode, so white text keeps its contrast there.
    assert.equal(declared(dark, SOLID_HOVER), undefined)
  }
})

test('Yes and No text have equal weight and reach 4.5:1 on both canvases in both themes', () => {
  for (const [name, theme] of Object.entries(themes)) {
    const ratios = ['yes', 'no'].map((side) =>
      ['--color-canvas-0', '--color-canvas-50'].map((canvas) => {
        const ratio = contrast(resolve(theme, `--color-${side}-700`)!, resolve(theme, canvas)!)
        assert.ok(ratio >= 4.5, `${name}: ${side}-700 on ${canvas} is ${ratio.toFixed(2)}:1`)
        return ratio
      })
    )
    // Neither side shouts over the other: their contrasts stay within a third.
    const [yes, no] = ratios.map((pair) => Math.min(...pair))
    assert.ok(Math.max(yes, no) / Math.min(yes, no) < 1.34, `${name}: yes ${yes} vs no ${no}`)
  }
  for (const side of ['yes', 'no']) {
    for (const variable of [`--color-${side}-solid`, `--color-${side}-solid-hover`]) {
      assert.ok(contrast(declared(stockLight, variable)!, WHITE) >= 4.5, variable + ' with white')
      assert.equal(declared(stockDark, variable), undefined, variable + ' is the same in dark mode')
    }
  }
})
