import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import {
  groupHasOnlyZombies,
  INTERRUPT_SIGNALS,
  runBundleProcess,
} from './bundle-check-process.mjs'

const checkScript = new URL('./check-bundle.mjs', import.meta.url)
const processModule = new URL('./bundle-check-process.mjs', import.meta.url)
const spawnOptions = {
  encoding: 'utf8',
  timeout: 10000,
  killSignal: 'SIGKILL',
}
const listenerCounts = () =>
  [...INTERRUPT_SIGNALS, 'exit'].map((event) => process.listenerCount(event))

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-check-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function checkFixture(t, launcher, nodeArgs = []) {
  const dir = tempDir(t)
  copyFileSync(checkScript, join(dir, 'check-bundle.mjs'))
  copyFileSync(processModule, join(dir, 'bundle-check-process.mjs'))
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'bundle-check-test',
      scripts: {
        'check:bundle': ['node', ...nodeArgs, 'check-bundle.mjs'].join(' '),
      },
    })
  )
  if (launcher !== undefined) {
    const packageDir = join(dir, 'node_modules', 'wrangler')
    mkdirSync(packageDir, { recursive: true })
    writeFileSync(
      join(packageDir, 'package.json'),
      JSON.stringify({
        exports: { './package.json': './package.json' },
        bin: { wrangler: './launcher.cjs' },
      })
    )
    writeFileSync(join(packageDir, 'launcher.cjs'), launcher)
  }
  const env = { ...process.env, TMPDIR: dir }
  // Otherwise require.resolve can find a Wrangler installed elsewhere.
  delete env.NODE_PATH
  delete env.NO_COLOR
  delete env.FORCE_COLOR
  return { dir, env }
}

const bundleOutput = (dir) =>
  readdirSync(dir).filter((name) => name.startsWith('maniflare-bundle-'))

function runCheck(
  t,
  launcher,
  { preload, exhaustFiles, retainOutput, timeout } = {}
) {
  const { dir, env } = checkFixture(t, launcher)
  const args = ['check-bundle.mjs']
  if (preload) {
    writeFileSync(join(dir, 'preload.cjs'), preload)
    args.unshift('--require', './preload.cjs')
  }
  const command = exhaustFiles ? '/bin/sh' : process.execPath
  const commandArgs = exhaustFiles
    ? [
        '-c',
        'ulimit -c 0 && ulimit -n 64 && exec "$@"',
        'bundle-check-test',
        process.execPath,
        ...args,
      ]
    : args
  const result = spawnSync(command, commandArgs, {
    ...spawnOptions,
    timeout: timeout ?? spawnOptions.timeout,
    cwd: dir,
    env,
  })
  assert.ifError(result.error)
  assert.equal(bundleOutput(dir).length, retainOutput ? 1 : 0, result.stderr)
  return result
}

async function waitFor(check) {
  const end = performance.now() + 5000
  while (performance.now() < end) {
    if (check()) return
    await sleep(25)
  }
  assert.fail('The launcher did not reach the expected state.')
}

const groupGone = (groupId) => {
  try {
    process.kill(-groupId, 0)
    return false
  } catch (error) {
    return error.code === 'ESRCH'
  }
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

for (const launcherExits of [true, false]) {
  test(
    launcherExits
      ? 'gives a descendant SIGTERM after its launcher exits'
      : 'gives a descendant SIGTERM once its launcher stops',
    async () => {
      const descendant = `
        const keepAlive = setTimeout(() => {}, 10000)
        process.on('SIGTERM', () => {
          console.log('descendant stopped')
          clearTimeout(keepAlive)
        })
        console.log('descendant ready')
      `
      // A launcher still running stops on SIGTERM without passing it on.
      const launcher = `
        const { spawn } = require('node:child_process')
        process.on('SIGTERM', () => process.exit(0))
        const child = spawn(process.execPath, ['-e', ${JSON.stringify(
          descendant
        )}], { stdio: 'inherit' })
        ${launcherExits ? 'child.unref()' : ''}
      `
      const start = performance.now()
      const result = await runBundleProcess(
        process.execPath,
        ['-e', launcher],
        { timeoutMs: 1500, maxOutputBytes: 1024, graceMs: 5000 }
      )

      // SIGKILL would come only after the five-second grace period.
      assert.ok(performance.now() - start < 4500)
      assert.ifError(result.cleanupError)
      assert.equal(result.abortReason, 'timeout')
      assert.equal(result.stdout, 'descendant ready\ndescendant stopped\n')
      assert.equal(result.status, 0)
    }
  )
}

test('keeps escalation armed after the launcher and its pipes close', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-check-test-'))
  const heartbeatFile = join(dir, 'heartbeat')
  const terminationFile = join(dir, 'term')
  const pgidFile = join(dir, 'pgid')
  let stopped = false
  t.after(() => {
    try {
      if (!stopped && existsSync(pgidFile)) {
        const pgid = Number(readFileSync(pgidFile, 'utf8'))
        process.kill(-pgid, 'SIGKILL')
      }
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  const descendant = `
    const { appendFileSync, existsSync } = require('node:fs')
    process.on('SIGTERM', () => {})
    const heartbeat = setInterval(() => {
      if (existsSync(process.argv[2])) appendFileSync(process.argv[1], '.')
    }, 25)
    setTimeout(() => clearInterval(heartbeat), 6000)
  `
  const launcher = `
    const { spawn } = require('node:child_process')
    const { writeFileSync } = require('node:fs')
    process.on('SIGTERM', () => {
      writeFileSync(process.argv[2], 'launcher exiting')
      process.exit(0)
    })
    writeFileSync(process.argv[3], String(process.pid))
    spawn(process.execPath, ['-e', ${JSON.stringify(
      descendant
    )}, ...process.argv.slice(1, 3)],
      { stdio: 'ignore' }).unref()
    setTimeout(() => {}, 5000)
  `

  const result = await runBundleProcess(
    process.execPath,
    ['-e', launcher, heartbeatFile, terminationFile, pgidFile],
    { timeoutMs: 1000, maxOutputBytes: 1024, graceMs: 500 }
  )

  assert.equal(result.abortReason, 'timeout')
  assert.equal(result.status, 0)
  assert.ifError(result.error)
  assert.ifError(result.cleanupError)
  const beats = readFileSync(heartbeatFile, 'utf8')
  assert.ok(beats.length > 0, 'The descendant must be alive during grace.')
  await sleep(150)
  assert.equal(readFileSync(heartbeatFile, 'utf8'), beats)
  stopped = true
})

test('stops processes left running after the launcher finishes', async (t) => {
  const dir = tempDir(t)
  const readyFile = join(dir, 'ready')
  const stoppedFile = join(dir, 'stopped')
  const pgidFile = join(dir, 'pgid')
  let pgid
  t.after(() => {
    try {
      if (pgid) process.kill(-pgid, 'SIGKILL')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  })
  const descendant = `
    const { writeFileSync } = require('node:fs')
    const keepAlive = setTimeout(() => {}, 10000)
    process.on('SIGTERM', () => {
      writeFileSync(process.argv[2], '')
      clearTimeout(keepAlive)
    })
    writeFileSync(process.argv[1], '')
  `
  const launcher = `
    const { spawn } = require('node:child_process')
    const { existsSync, writeFileSync } = require('node:fs')
    const [readyFile, stoppedFile, pgidFile] = process.argv.slice(1)
    writeFileSync(pgidFile, String(process.pid))
    spawn(process.execPath, ['-e', ${JSON.stringify(
      descendant
    )}, readyFile, stoppedFile],
      { stdio: 'ignore' }).unref()
    const wait = setInterval(() => {
      if (existsSync(readyFile)) clearInterval(wait)
    }, 10)
  `

  const result = await runBundleProcess(
    process.execPath,
    ['-e', launcher, readyFile, stoppedFile, pgidFile],
    { timeoutMs: 5000, maxOutputBytes: 1024, graceMs: 5000 }
  )
  pgid = Number(readFileSync(pgidFile, 'utf8'))

  assert.equal(result.abortReason, undefined)
  assert.equal(result.status, 0)
  assert.ifError(result.cleanupError)
  assert.ok(existsSync(stoppedFile), 'The leftover process must get SIGTERM.')
  await waitFor(() => groupGone(pgid))
})

test('blames only the latest failure to signal the group', async (t) => {
  const dir = tempDir(t)
  const holderPidFile = join(dir, 'holder')
  let holderPid
  t.after(() => {
    try {
      if (holderPid) process.kill(holderPid, 'SIGKILL')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  })
  // The holder runs in a group of its own and keeps the output pipes open
  // after the launcher's group is gone.
  const launcher = `
    const holder = require('node:child_process').spawn(process.execPath,
      ['-e', 'setTimeout(() => {}, 6000)'], { detached: true, stdio: 'inherit' })
    require('node:fs').writeFileSync(process.argv[1], String(holder.pid))
    holder.unref()
    setTimeout(() => {}, 5000)
  `
  const kill = process.kill
  let denied = false
  process.kill = (pid, signal) => {
    if (pid < 0 && !denied) {
      denied = true
      throw Object.assign(new Error('Process group signal denied'), {
        code: 'EPERM',
      })
    }
    return kill.call(process, pid, signal)
  }
  let result
  try {
    result = await runBundleProcess(
      process.execPath,
      ['-e', launcher, holderPidFile],
      { timeoutMs: 1500, maxOutputBytes: 1024, graceMs: 200 }
    )
  } finally {
    process.kill = kill
  }
  holderPid = Number(readFileSync(holderPidFile, 'utf8'))

  assert.ok(denied)
  assert.equal(result.abortReason, 'timeout')
  assert.equal(
    result.cleanupError?.message,
    'The launcher did not exit or its output pipes did not close.'
  )
})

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

  assert.equal(result.started, false)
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
    // macOS reports EPERM until the killed process is reaped.
    alive = !groupGone(pid)
    if (alive) await sleep(50)
  }
  assert.equal(alive, false, 'The group outlived the caller.')
})

test('treats a group whose members have all exited as gone', (t) => {
  const procDir = tempDir(t)
  const addProcess = (pid, stat) => {
    mkdirSync(join(procDir, pid))
    if (stat)
      writeFileSync(join(procDir, pid, 'stat'), `${pid} ${stat} 0 0 0\n`)
  }
  addProcess('10', '(esbuild) Z 1 20')
  addProcess('11', '(a) b) Z 1 20')
  // Only the fields after the last parenthesis are real.
  addProcess('12', '(fake) S 1 20) Z 1 99')
  addProcess('13', '(node) S 1 30')
  // Reaped after its directory was listed.
  addProcess('14')
  mkdirSync(join(procDir, 'self'))
  assert.equal(groupHasOnlyZombies(20, procDir), true)

  addProcess('15', '(node) S 1 20')
  assert.equal(groupHasOnlyZombies(20, procDir), false)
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
      `const child = require('node:child_process').spawn(process.execPath,
        ['-e', ${JSON.stringify(descendant)}, String(process.ppid)],
        { stdio: 'inherit' }
      )
      process.on('SIGTERM', () => child.kill('SIGTERM'))`
    )

    assert.equal(result.status, status)
    assert.equal(
      result.stderr.trim(),
      `Bundle check interrupted by ${signal}.\n\ndescendant ready`
    )
  })
}

test('gives Wrangler time to clean up through pnpm after repeated SIGINT', async (t) => {
  const wrangler = `
    const { mkdirSync, rmdirSync, unlinkSync, writeFileSync } = require('node:fs')
    const dir = process.env.TMPDIR + '/wrangler-tmp'
    mkdirSync(dir)
    const keepAlive = setTimeout(() => {}, 4000)
    process.once('SIGTERM', () => {
      writeFileSync(dir + '/cleaning', '')
      setTimeout(() => {
        unlinkSync(dir + '/cleaning')
        rmdirSync(dir)
        console.error('Wrangler cleaned up')
        clearTimeout(keepAlive)
      }, 750)
    })
    writeFileSync(process.env.TMPDIR + '/wrangler-ready', '')
  `
  const { dir, env } = checkFixture(
    t,
    `const child = require('node:child_process').spawn(process.execPath,
      ['-e', ${JSON.stringify(wrangler)}], { stdio: 'inherit' })
    process.on('SIGTERM', () => child.kill('SIGTERM'))`,
    ['--require', './record-exit.cjs']
  )
  const exitStatus = join(dir, 'checker-exit-status')
  writeFileSync(
    join(dir, 'record-exit.cjs'),
    `process.on('exit', (status) =>
      require('node:fs').writeFileSync(${JSON.stringify(
        exitStatus
      )}, String(status))
    )`
  )
  const child = spawn('pnpm', ['run', 'check:bundle'], {
    cwd: dir,
    env,
    detached: true,
  })
  const closed = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (status, signal) => resolve({ status, signal }))
  })
  let stderr = ''
  child.stdout.resume()
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))

  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid)
      return
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
    await closed
  })

  await waitFor(() => existsSync(join(dir, 'wrangler-ready')))
  process.kill(-child.pid, 'SIGINT')
  await waitFor(() => existsSync(join(dir, 'wrangler-tmp', 'cleaning')))
  process.kill(-child.pid, 'SIGINT')
  const { status } = await closed

  // pnpm's shell can report a different status after receiving two signals.
  assert.notEqual(status, 0, stderr)
  assert.equal(readFileSync(exitStatus, 'utf8'), '130')
  assert.equal(
    stderr.match(/Bundle check interrupted by SIGINT\./g)?.length,
    1,
    stderr
  )
  assert.match(stderr, /Wrangler cleaned up/)
  assert.equal(existsSync(join(dir, 'wrangler-tmp')), false)
  assert.deepEqual(bundleOutput(dir), [])
})

test('removes temporary output when interrupted again after the run', (t) => {
  const result = runCheck(
    t,
    `setTimeout(() => process.kill(process.ppid, 'SIGINT'), 50)
    setTimeout(() => {}, 1000)`,
    {
      // The repeat arrives once runBundleProcess has stopped listening.
      preload: `
        const fs = require('node:fs')
        const rmSync = fs.rmSync
        fs.rmSync = (...args) => {
          process.kill(process.pid, 'SIGINT')
          return rmSync(...args)
        }
        require('node:module').syncBuiltinESMExports()
      `,
    }
  )

  assert.equal(result.status, 130, result.stderr)
  assert.equal(
    result.stderr.match(/Bundle check interrupted by SIGINT\./g)?.length,
    1,
    result.stderr
  )
})

test('reports a missing Wrangler package before allocating output', (t) => {
  const result = runCheck(t)

  assert.equal(result.status, 1)
  assert.match(result.stderr, /^Couldn't locate the installed Wrangler CLI: /)
  assert.match(result.stderr, /wrangler\/package\.json/)
})

test('reports descriptor exhaustion and removes the empty output directory', (t) => {
  const result = runCheck(t, '', {
    exhaustFiles: true,
    preload: `
      const fs = require('node:fs')
      const mkdtempSync = fs.mkdtempSync
      fs.mkdtempSync = (...args) => {
        const dir = mkdtempSync(...args)
        const descriptors = []
        try {
          for (;;) descriptors.push(fs.openSync('/dev/null', 'r'))
        } catch (error) {
          if (error.code !== 'EMFILE') throw error
        }
        return dir
      }
      require('node:module').syncBuiltinESMExports()
    `,
  })

  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /^Couldn't start Wrangler: .*EMFILE/)
})

for (const interrupted of [true, false]) {
  test(
    interrupted
      ? 'retains temporary output when it cannot confirm shutdown'
      : 'fails a passing check that cannot confirm shutdown',
    (t) => {
      const result = runCheck(
        t,
        interrupted
          ? `setTimeout(() => process.kill(process.ppid, 'SIGINT'), 50)
          setTimeout(() => {}, 1000)`
          : `console.log('Total Upload: 1 KiB / gzip: 1 KiB')`,
        {
          retainOutput: true,
          // It waits out the five-second grace period and the shutdown timeout.
          timeout: 20000,
          preload: `
            const kill = process.kill
            process.kill = (pid, signal) => {
              if (pid < 0) {
                throw Object.assign(new Error('Process group probe denied'), { code: 'EPERM' })
              }
              return kill(pid, signal)
            }
          `,
        }
      )

      assert.equal(result.status, interrupted ? 130 : 1, result.stderr)
      assert.match(result.stderr, /Could not confirm bundle check shutdown/)
      assert.match(result.stderr, /Temporary output retained at /)
      if (!interrupted) assert.match(result.stdout, /Upload: 1 KiB, 1 KiB/)
    }
  )
}

test("reports the command's nonzero status and keeps its output", (t) => {
  const result = runCheck(
    t,
    `console.error('Command "wrangler" not found'); process.exitCode = 254`
  )

  assert.equal(result.status, 254)
  assert.match(
    result.stderr,
    /^The command `wrangler deploy --dry-run` exited with status 254\./
  )
  assert.match(result.stderr, /Command "wrangler" not found/)
})

test('reports a signal that terminates the command', (t) => {
  const result = runCheck(t, `process.kill(process.pid, 'SIGTERM')`)

  assert.equal(result.status, 1)
  assert.match(
    result.stderr,
    /^The command `wrangler deploy --dry-run` was terminated by SIGTERM\./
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
