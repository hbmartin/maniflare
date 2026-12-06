import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { INTERRUPT_SIGNALS, runBundleProcess } from './bundle-check-process.mjs'

const checkScript = new URL('./check-bundle.mjs', import.meta.url)
const processModule = new URL('./bundle-check-process.mjs', import.meta.url)
const spawnOptions = { encoding: 'utf8', timeout: 7000, killSignal: 'SIGKILL' }
const listenerCounts = () =>
  [...INTERRUPT_SIGNALS, 'exit'].map((event) => process.listenerCount(event))

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-check-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function runCheck(t, launcher) {
  const dir = tempDir(t)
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
          graceMs: 500,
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

test('lets the group clean up after SIGTERM before killing it', async () => {
  const launcher = `
    const keepAlive = setTimeout(() => {}, 10000)
    process.on('SIGTERM', () => {
      console.log('cleaned up')
      clearTimeout(keepAlive)
    })
    console.log('launcher ready')
  `
  const start = performance.now()
  const result = await runBundleProcess(process.execPath, ['-e', launcher], {
    timeoutMs: 1000,
    maxOutputBytes: 1024,
    graceMs: 5000,
  })

  assert.ok(performance.now() - start < 5000)
  assert.ifError(result.cleanupError)
  assert.equal(result.abortReason, 'timeout')
  assert.equal(result.stdout, 'launcher ready\ncleaned up\n')
  assert.equal(result.status, 0)
  assert.equal(result.signal, null)
})

test('limits each output stream on its own', async () => {
  const result = await runBundleProcess(
    process.execPath,
    [
      '-e',
      `process.stdout.write('o'.repeat(900)); process.stderr.write('e'.repeat(900))`,
    ],
    { timeoutMs: 5000, maxOutputBytes: 1024, graceMs: 500 }
  )

  assert.equal(result.abortReason, undefined)
  assert.equal(result.status, 0)
  assert.equal(result.stdout, 'o'.repeat(900))
  assert.equal(result.stderr, 'e'.repeat(900))
})

test('stops at the output limit without splitting a character', async () => {
  const listeners = listenerCounts()
  const result = await runBundleProcess(
    process.execPath,
    ['-e', `process.stdout.write('€'.repeat(400)); setTimeout(() => {}, 5000)`],
    { timeoutMs: 5000, maxOutputBytes: 1024, graceMs: 500 }
  )

  assert.ifError(result.cleanupError)
  assert.equal(result.abortReason, 'output-limit')
  assert.equal(result.signal, 'SIGTERM')
  // 1024 bytes end one byte into the 342nd three-byte character.
  assert.equal(result.stdout, '€'.repeat(341))
  assert.deepEqual(listenerCounts(), listeners)
})

test('reports a launcher that spawn rejects outright', async () => {
  const listeners = listenerCounts()
  const result = await runBundleProcess(process.execPath, ['a\0b'], {
    timeoutMs: 1000,
    maxOutputBytes: 1024,
    graceMs: 500,
  })

  assert.equal(result.error?.code, 'ERR_INVALID_ARG_VALUE')
  assert.equal(result.stdout, '')
  assert.deepEqual(listenerCounts(), listeners)
})

test('stops the group when its caller crashes', async (t) => {
  const pidFile = join(tempDir(t), 'pid')
  let pid
  t.after(() => {
    try {
      if (pid) process.kill(-pid, 'SIGKILL')
    } catch {
      // Already gone, as it should be.
    }
  })
  const descendant = `
    const { renameSync, writeFileSync } = require('node:fs')
    writeFileSync(process.argv[1] + '.tmp', String(process.pid))
    renameSync(process.argv[1] + '.tmp', process.argv[1])
    setTimeout(() => {}, 30000)
  `
  const caller = `
    import { existsSync } from 'node:fs'
    import { runBundleProcess } from ${JSON.stringify(processModule.href)}
    runBundleProcess(
      process.execPath,
      ['-e', ${JSON.stringify(descendant)}, ${JSON.stringify(pidFile)}],
      { timeoutMs: 60000, maxOutputBytes: 1024, graceMs: 1000 }
    )
    setInterval(() => {
      if (existsSync(${JSON.stringify(
        pidFile
      )})) throw new Error('caller crashed')
    }, 10)
  `
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', caller],
    spawnOptions
  )
  assert.ifError(result.error)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /caller crashed/)

  pid = Number(readFileSync(pidFile, 'utf8'))
  let alive = true
  for (let tries = 0; alive && tries < 40; tries++) {
    try {
      process.kill(-pid, 0)
      await sleep(50)
    } catch (error) {
      assert.equal(error.code, 'ESRCH')
      alive = false
    }
  }
  assert.equal(alive, false, 'The group outlived the caller.')
})

for (const [signal, status] of [
  ['SIGHUP', 129],
  ['SIGINT', 130],
  ['SIGQUIT', 131],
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

test('kills the group at once on a second SIGINT', (t) => {
  // Both ignore SIGTERM, so only SIGKILL stops them before the 5 s grace.
  const descendant = `
    process.on('SIGTERM', () => {})
    const check = Number(process.argv[1])
    process.stderr.write('descendant ready\\n', () => {
      process.kill(check, 'SIGINT')
      setTimeout(() => process.kill(check, 'SIGINT'), 200)
    })
    setTimeout(() => {}, 10000)
  `
  const start = performance.now()
  const result = runCheck(
    t,
    `process.on('SIGTERM', () => {})
    require('node:child_process').spawn(process.execPath,
      ['-e', ${JSON.stringify(descendant)}, String(process.ppid)],
      { stdio: 'inherit' }
    )`
  )

  assert.ok(performance.now() - start < 3000)
  assert.equal(result.status, 130)
  assert.equal(
    result.stderr.trim(),
    'Bundle check interrupted by SIGINT.\n\ndescendant ready'
  )
})

test('reports a missing launcher', (t) => {
  const result = runCheck(t)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /^Couldn't start pnpm: /)
  assert.match(result.stderr, /ENOENT/)
})

test("reports the command's nonzero status and keeps its output", (t) => {
  const result = runCheck(
    t,
    `console.error('Command "wrangler" not found'); process.exitCode = 254`
  )

  assert.equal(result.status, 254)
  assert.match(
    result.stderr,
    /^The command `pnpm exec wrangler deploy --dry-run` exited with status 254\./
  )
  assert.match(result.stderr, /Command "wrangler" not found/)
})

test('reports a signal that terminates the command', (t) => {
  const result = runCheck(t, `process.kill(process.pid, 'SIGTERM')`)

  assert.equal(result.status, 1)
  assert.match(
    result.stderr,
    /^The command `pnpm exec wrangler deploy --dry-run` was terminated by SIGTERM\./
  )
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
