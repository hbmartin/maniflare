import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { runBundleProcess } from './bundle-check-process.mjs'

const checkScript = new URL('./check-bundle.mjs', import.meta.url)
const spawnOptions = {
  encoding: 'utf8',
  timeout: 7000,
  killSignal: 'SIGKILL',
}

function runCheck(t, launcher) {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-check-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(process.execPath, join(dir, 'node'))
  if (launcher !== undefined) {
    writeFileSync(join(dir, 'pnpm'), `#!/usr/bin/env node\n${launcher}\n`, {
      mode: 0o755,
    })
  }
  const env = { ...process.env, PATH: dir, TMPDIR: dir }
  delete env.NO_COLOR
  delete env.FORCE_COLOR
  const result = spawnSync(process.execPath, [fileURLToPath(checkScript)], {
    ...spawnOptions,
    cwd: dir,
    env,
  })
  assert.ifError(result.error)
  assert.equal(
    readdirSync(dir).some((name) => name.startsWith('maniflare-bundle-')),
    false,
    result.stderr
  )
  return result
}

describe(
  'bundle check on POSIX',
  { skip: process.platform === 'win32' },
  () => {
    for (const launcherExits of [false, true]) {
      test(
        launcherExits
          ? 'times out a descendant after its launcher exits'
          : 'times out a launcher and descendant that ignore SIGTERM',
        async () => {
          const descendant = `
          process.on('SIGTERM', () => {})
          console.log('descendant ready')
          setTimeout(() => {}, 5000)
        `
          const launcher = `
          const { spawn } = require('node:child_process')
          process.on('SIGTERM', () => {})
          const child = spawn(process.execPath, ['-e', ${JSON.stringify(
            descendant
          )}], { stdio: 'inherit' })
          ${launcherExits ? 'child.unref()' : ''}
        `
          const aborts = []
          const start = performance.now()
          const result = await runBundleProcess(
            process.execPath,
            ['-e', launcher],
            {
              timeoutMs: 1500,
              maxOutputBytes: 1024,
              onAbort: (reason) => aborts.push(reason),
            }
          )

          // The descendant holds the output pipes open for five seconds if it
          // survives. A clean close before then proves the group was stopped.
          assert.ok(performance.now() - start < 4500)
          assert.ifError(result.cleanupError)
          assert.ifError(result.error)
          assert.equal(result.stdout, 'descendant ready\n')
          assert.equal(result.abortReason, 'timeout')
          assert.deepEqual(aborts, ['timeout'])
          assert.equal(result.status, launcherExits ? 0 : null)
          assert.equal(result.signal, launcherExits ? null : 'SIGKILL')
        }
      )
    }

    test('caps combined output across both streams before decoding it', async () => {
      const result = await runBundleProcess(
        process.execPath,
        [
          '--no-warnings',
          '-e',
          `process.stdout.write('é'.repeat(300), () => {
          process.stderr.write('x'.repeat(600))
        })
        setTimeout(() => {}, 5000)`,
        ],
        { timeoutMs: 5000, maxOutputBytes: 1024 }
      )

      assert.ifError(result.cleanupError)
      assert.equal(result.abortReason, 'output-limit')
      assert.equal(result.signal, 'SIGKILL')
      assert.ok(result.stdout.length > 0)
      assert.ok(result.stderr.length > 0)
      assert.equal(Buffer.byteLength(result.stdout + result.stderr), 1024)
    })

    for (const [signal, status] of [
      ['SIGINT', 130],
      ['SIGTERM', 143],
    ]) {
      test(`cleans up the running group and temporary output on ${signal}`, (t) => {
        const descendant = `
        process.stderr.write('descendant ready\\n', () => {
          process.kill(Number(process.argv[1]), ${JSON.stringify(signal)})
        })
        setTimeout(() => {}, 5000)
      `
        const result = runCheck(
          t,
          `require('node:child_process').spawn(process.execPath,
          ['-e', ${JSON.stringify(descendant)}, String(process.ppid)],
          { stdio: 'inherit' }
        )`
        )

        assert.equal(result.status, status)
        assert.equal(
          result.stderr.trim(),
          `Bundle check interrupted by ${signal}.\n\ndescendant ready`
        )
      })
    }

    test('reports a missing launcher', (t) => {
      const result = runCheck(t)

      assert.equal(result.status, 1)
      assert.match(
        result.stderr,
        /Couldn't start bundle check launcher \(pnpm\)/
      )
      assert.match(result.stderr, /ENOENT/)
    })

    test('attributes a nonzero status to pnpm and preserves its diagnostic', (t) => {
      const result = runCheck(
        t,
        `console.error('Command "wrangler" not found'); process.exitCode = 254`
      )

      assert.equal(result.status, 254)
      assert.match(
        result.stderr,
        /^Bundle check launcher \(pnpm\) exited with status 254\./
      )
      assert.match(result.stderr, /Command "wrangler" not found/)
    })

    test('reports a signal that terminates the launcher', (t) => {
      const result = runCheck(t, `process.kill(process.pid, 'SIGTERM')`)

      assert.equal(result.status, 1)
      assert.match(result.stderr, /launcher \(pnpm\) terminated by SIGTERM/)
    })

    test('accepts ANSI-colored size output at the gzip limit', (t) => {
      const result = runCheck(
        t,
        `console.log('\x1b[32mTotal Upload: 12345 KiB / gzip: 8192 KiB\x1b[0m')`
      )

      assert.equal(result.status, 0)
      assert.match(result.stdout, /8192 KiB gzipped \(budget 8192 KiB\)/)
      assert.equal(result.stderr, '')
    })

    test('reports oversize bundles and dropped imports together', (t) => {
      const result = runCheck(
        t,
        `console.log('Total Upload: 12345 KiB / gzip: 8192.01 KiB')
      console.error('fixture warning [ignored-bare-import]')`
      )

      assert.equal(result.status, 1)
      assert.match(result.stderr, /gzipped upload is over the 8192 KiB budget/)
      assert.match(result.stderr, /esbuild dropped bare imports/)
      assert.match(result.stderr, /fixture warning \[ignored-bare-import\]/)
    })

    test('rejects a successful launcher with no upload size', (t) => {
      const result = runCheck(t, '')

      assert.equal(result.status, 1)
      assert.match(result.stderr, /Couldn't read the upload size from wrangler/)
    })
  }
)

test('rejects the Windows platform before launching anything', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `Object.defineProperty(process, 'platform', { value: 'win32' })
       await import(${JSON.stringify(checkScript.href)})`,
    ],
    spawnOptions
  )

  assert.ifError(result.error)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /The bundle check requires POSIX process groups/)
})
