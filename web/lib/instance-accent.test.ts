import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { instanceAccentStyles } from 'web/lib/instance-accent'

const SOLID = ['hover', 'from', 'via', 'to'].map(
  (name) => `--color-primary-solid-${name}`
)

// The rules of each block, by selector.
function blocks(css: string) {
  return Object.fromEntries(
    [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => [
      selector.trim(),
      body,
    ])
  )
}

function declared(body: string, name: string) {
  const match = body.match(new RegExp(`${name}:\\s*([^;]+);`))
  return match?.[1].trim().split(/\s+/).map(Number)
}

function contrastWithWhite(rgb: number[]) {
  const [r, g, b] = rgb.map((channel) => {
    const srgb = channel / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)
}

test('navigation, labels and solid buttons are readable on both stock palettes', () => {
  const css = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8')
  const { ':root': light, '.dark': dark } = blocks(css)
  for (const theme of [light, dark]) {
    const onWhite = (name: string) => {
      const rgb = declared(theme, name) ?? declared(light, name)
      assert.ok(rgb, name + ' is declared')
      return contrastWithWhite(rgb)
    }
    for (const name of [...SOLID, '--color-primary-500']) {
      assert.ok(onWhite(name) >= 4.5, name + ' with white button text')
    }
    for (const [foreground, background] of [
      ['ink-600', 'canvas-0'],
      ['ink-500', 'canvas-50'],
      ['primary-700', 'primary-50'],
    ]) {
      const ratio = onWhite('--color-' + foreground) / onWhite('--color-' + background)
      assert.ok(Math.max(ratio, 1 / ratio) >= 4.5, foreground + ' on ' + background)
    }
  }
})

for (const accent of ['#006c67', '#fde047', '#1e1b4b', '#ff0000']) {
  test(`accent ${accent} gives white text solid fills in both themes`, () => {
    const { 'html:root': light, 'html:root.dark': dark } = blocks(
      instanceAccentStyles(accent)
    )
    for (const name of SOLID) {
      const rgb = declared(light, name)
      assert.ok(rgb, `${name} is declared`)
      assert.ok(
        contrastWithWhite(rgb) >= 4.5,
        `${name} keeps 4.5:1 with white text`
      )
      // Not reversed in dark mode, so white text keeps its contrast there.
      assert.equal(declared(dark, name), undefined)
    }
  })
}
