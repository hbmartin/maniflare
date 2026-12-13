import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { afterAll, expect, it } from 'vitest'

import { isMain } from './is-main.mjs'

const directory = mkdtempSync(join(tmpdir(), 'is-main-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

it('recognizes a script started through a symlinked directory', () => {
  const real = join(directory, 'real')
  const linked = join(directory, 'linked')
  mkdirSync(real)
  symlinkSync(real, linked, 'dir')
  const helper = pathToFileURL(join(import.meta.dirname, 'is-main.mjs')).href
  writeFileSync(
    join(real, 'entry.mjs'),
    `import { isMain } from ${JSON.stringify(helper)}\nprocess.stdout.write(String(isMain(import.meta.url)))\n`
  )
  const run = (...args) => execFileSync(process.execPath, args, { encoding: 'utf8' }).trim()
  expect(run(join(real, 'entry.mjs'))).toBe('true')
  expect(run(join(linked, 'entry.mjs'))).toBe('true')
  expect(run('--preserve-symlinks-main', join(linked, 'entry.mjs'))).toBe('true')
})

it('is false for an imported module', () => {
  expect(isMain(import.meta.url)).toBe(false)
})
