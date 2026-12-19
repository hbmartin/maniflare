import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'vitest'

// The rules for the Club's motion (decision Q34), checked on each file that
// holds it: motion.css, and the livelier moments in club-motion.css.
const minify = (css: string) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};:,>])\s*/g, '$1')
    .trim()

/** The block that follows `prelude`, braces matched. */
function block(source: string, prelude: string) {
  const start = source.indexOf('{', source.indexOf(prelude))
  let depth = 0
  for (let i = start; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth === 0) return source.slice(start + 1, i)
  }
  throw new Error('No block after ' + prelude)
}

describe.each(['motion.css', 'club-motion.css'])('%s', (file) => {
  const minified = minify(readFileSync(join(import.meta.dirname, file), 'utf8'))

  test('stays under 5 KB', () => {
    assert.ok(minified.length < 5 * 1024, `${minified.length} bytes`)
  })

  test('keyframes change only transform and opacity', () => {
    const keyframes = [...minified.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1])
    assert.ok(keyframes.length >= 5)
    for (const name of keyframes) {
      const properties = [...block(minified, `@keyframes ${name}`).matchAll(/([\w-]+):/g)].map(
        (m) => m[1]
      )
      for (const property of properties)
        assert.ok(['transform', 'opacity'].includes(property), `${name} animates ${property}`)
    }
  })

  test('animations and transitions run only for motion that is welcome', () => {
    const motion = block(minified, '@media (prefers-reduced-motion:no-preference)')
    const outside = minified.replace(motion, '')
    assert.doesNotMatch(outside, /(^|[;{])(animation|transition)[\w-]*:/)
    // What moves in the no-preference block moves by transform or opacity
    // (and the existing colour fades of buttons and cards, which don't move).
    for (const [, value] of motion.matchAll(/transition(?:-property)?:([^;}]+)/g))
      for (const part of value.replace(/\([^)]*\)/g, '').split(',')) {
        const property = part.trim().split(' ')[0]
        assert.ok(
          ['transform', 'opacity', 'scale', 'color', 'background-color', 'border-color'].includes(
            property
          ),
          `transitions ${property}`
        )
      }
  })
})
