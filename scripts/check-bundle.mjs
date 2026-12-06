// `pnpm check:bundle`, after `pnpm build`: bundles the Worker as a deploy
// would (`wrangler deploy --dry-run`) and fails when
// - the gzipped upload is over the budget, below the Workers Paid limit of
//   10 MiB, or
// - esbuild dropped a bare import. backend/shared and common are marked
//   side-effect free, so a module imported only for what it does when loaded
//   (as registering a command) silently goes missing.

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

import { runBundleProcess } from './bundle-check-process.mjs'

if (process.platform === 'win32') {
  console.error(
    'The bundle check requires POSIX process groups. Run it on Linux or macOS.'
  )
  process.exit(1)
}

const BUDGET_KIB = 8 * 1024
const TIMEOUT_MIN = 10
const MAX_BUFFER_MIB = 16
const abortFailures = {
  timeout: {
    message: `Bundle check timed out after ${TIMEOUT_MIN} minutes.`,
    exitCode: 1,
  },
  'output-limit': {
    message: `Bundle check exceeded ${MAX_BUFFER_MIB} MiB of output.`,
    exitCode: 1,
  },
  SIGINT: { message: 'Bundle check interrupted by SIGINT.', exitCode: 130 },
  SIGTERM: { message: 'Bundle check interrupted by SIGTERM.', exitCode: 143 },
}

const launcherFailure = ({ error, signal, status }) => {
  if (error)
    return {
      message: `Couldn't start bundle check launcher (pnpm): ${error.message}`,
      exitCode: 1,
    }
  if (signal)
    return {
      message: `Bundle check launcher (pnpm) terminated by ${signal}.`,
      exitCode: 1,
    }
  if (status !== 0)
    return {
      message: `Bundle check launcher (pnpm) exited with status ${status}.`,
      exitCode: status ?? 1,
    }
}

const outdir = mkdtempSync(join(tmpdir(), 'maniflare-bundle-'))
const result = await runBundleProcess(
  'pnpm',
  ['exec', 'wrangler', 'deploy', '--dry-run', '--outdir', outdir],
  {
    timeoutMs: TIMEOUT_MIN * 60 * 1000,
    maxOutputBytes: MAX_BUFFER_MIB * 1024 * 1024,
    onAbort: (reason) => console.error(abortFailures[reason].message),
  }
)
const output = stripVTControlCharacters(`${result.stdout}\n${result.stderr}`)
const failure = result.abortReason
  ? abortFailures[result.abortReason]
  : launcherFailure(result)
if (failure) {
  if (!result.abortReason) console.error(failure.message)
  if (output.trim()) console.error(output)
  process.exitCode = failure.exitCode
}

if (result.cleanupError) {
  console.error(
    `Could not confirm bundle check shutdown (${result.cleanupError.message}). Temporary output retained at ${outdir}.`
  )
} else {
  try {
    rmSync(outdir, { recursive: true, force: true })
  } catch (error) {
    console.error(
      `Could not remove temporary bundle output at ${outdir}: ${error.message}`
    )
    process.exitCode ??= 1
  }
}

if (!failure) {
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
