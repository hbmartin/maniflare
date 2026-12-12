import assert from 'node:assert/strict'
import { test } from 'node:test'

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
