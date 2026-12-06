// `pnpm check:bundle`, after `pnpm build`: bundles the Worker as a deploy
// would (`wrangler deploy --dry-run`) and fails when
// - the gzipped upload is over the budget, below the Workers Paid limit of
//   10 MiB, or
// - esbuild dropped a bare import. backend/shared and common are marked
//   side-effect free, so a module imported only for what it does when loaded
//   (as registering a command) silently goes missing.

import { mkdtempSync, rmdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { constants, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

import { INTERRUPT_SIGNALS, runBundleProcess } from './bundle-check-process.mjs'

const BUDGET_KIB = 8 * 1024
const TIMEOUT_MIN = 10
const MAX_BUFFER_MIB = 16
// How long wrangler gets to run its exit hooks (removing .wrangler/tmp) after
// SIGTERM, before SIGKILL.
const GRACE_SEC = 5
const SHOWN_COMMAND = 'The command `wrangler deploy --dry-run`'
const require = createRequire(import.meta.url)

const abortFailures = {
  timeout: {
    message: `Bundle check timed out after ${TIMEOUT_MIN} minutes.`,
    exitCode: 1,
  },
  'output-limit': {
    message: `Bundle check printed more than ${MAX_BUFFER_MIB} MiB to stdout or stderr.`,
    exitCode: 1,
  },
  ...Object.fromEntries(
    INTERRUPT_SIGNALS.map((signal) => [
      signal,
      {
        message: `Bundle check interrupted by ${signal}.`,
        exitCode: 128 + constants.signals[signal],
      },
    ])
  ),
}

const commandFailure = ({ error, signal, status }) => {
  if (error)
    return {
      message: `Couldn't start Wrangler: ${error.message}`,
      exitCode: 1,
    }
  if (signal)
    return {
      message: `${SHOWN_COMMAND} was terminated by ${signal}.`,
      exitCode: 1,
    }
  if (status !== 0)
    return {
      message: `${SHOWN_COMMAND} exited with status ${status}.`,
      exitCode: status ?? 1,
    }
}

async function main() {
  let bin
  try {
    const manifest = require.resolve('wrangler/package.json')
    bin = resolve(dirname(manifest), require(manifest).bin.wrangler)
  } catch (error) {
    console.error(
      `Couldn't locate the installed Wrangler CLI: ${error.message}`
    )
    process.exitCode = 1
    return
  }

  // runBundleProcess turns the first interrupt into a graceful stop and stops
  // listening when the run ends. A repeat after that (pnpm passes the
  // terminal's signal on again) must not end this process before it removes
  // its temporary output; it exits right after anyway. The first listener
  // opens a pipe, so it starts before file descriptors can run out.
  for (const signal of INTERRUPT_SIGNALS) process.on(signal, () => {})

  const outdir = mkdtempSync(join(tmpdir(), 'maniflare-bundle-'))
  const result = await runBundleProcess(
    process.execPath,
    [bin, 'deploy', '--dry-run', '--outdir', outdir],
    {
      timeoutMs: TIMEOUT_MIN * 60 * 1000,
      maxOutputBytes: MAX_BUFFER_MIB * 1024 * 1024,
      graceMs: GRACE_SEC * 1000,
      onAbort: (reason) => console.error(abortFailures[reason].message),
    }
  )
  const output = stripVTControlCharacters(`${result.stdout}\n${result.stderr}`)
  const failure = result.abortReason
    ? abortFailures[result.abortReason]
    : commandFailure(result)
  if (failure) {
    if (!result.abortReason) console.error(failure.message)
    if (output.trim()) console.error(output)
    process.exitCode = failure.exitCode
  }

  if (result.cleanupError) {
    console.error(
      `Could not confirm bundle check shutdown (${result.cleanupError.message}). Temporary output retained at ${outdir}.`
    )
    process.exitCode ??= 1
  } else {
    try {
      if (result.started) rmSync(outdir, { recursive: true, force: true })
      // A failed spawn leaves an empty directory. rmdir needs no new file descriptor.
      else rmdirSync(outdir)
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.error(
          `Could not remove temporary bundle output at ${outdir}: ${error.message}`
        )
        process.exitCode ??= 1
      }
    }
  }

  if (!failure) checkOutput(output)
}

function checkOutput(output) {
  const failures = []
  const size = /Total Upload: ([\d.]+) KiB \/ gzip: ([\d.]+) KiB/.exec(output)
  if (!size) failures.push("Couldn't read the upload size from wrangler.")
  else {
    const gzip = Number(size[2])
    console.log(
      `Upload: ${size[1]} KiB, ${gzip} KiB gzipped (budget ${BUDGET_KIB} KiB).`
    )
    if (gzip > BUDGET_KIB)
      failures.push(`The gzipped upload is over the ${BUDGET_KIB} KiB budget.`)
  }
  const dropped = output
    .split('\n')
    .filter((line) => line.includes('ignored-bare-import'))
  if (dropped.length) {
    failures.push('esbuild dropped bare imports:')
    failures.push(...dropped)
  }

  if (failures.length) {
    console.error(failures.join('\n'))
    process.exitCode = 1
  }
}

await main()
