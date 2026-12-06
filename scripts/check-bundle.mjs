// `pnpm check:bundle`, after `pnpm build`: bundles the Worker as a deploy
// would (`wrangler deploy --dry-run`) and fails when
// - the gzipped upload is over the budget, below the Workers Paid limit of
//   10 MiB, or
// - esbuild dropped a bare import. backend/shared and common are marked
//   side-effect free, so a module imported only for what it does when loaded
//   (as registering a command) silently goes missing.

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const BUDGET_KIB = 8 * 1024

const outdir = mkdtempSync(join(tmpdir(), 'maniflare-bundle-'))
const result = spawnSync(
  'pnpm',
  ['exec', 'wrangler', 'deploy', '--dry-run', '--outdir', outdir],
  {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
    // Over the default 1 MiB, wrangler would be killed mid-run.
    maxBuffer: 16 * 1024 * 1024,
  }
)
rmSync(outdir, { recursive: true, force: true })
const output = stripVTControlCharacters(
  `${result.stdout ?? ''}\n${result.stderr ?? ''}`
)
if (result.error || result.signal || result.status !== 0) {
  if (result.error)
    console.error(`Couldn't run wrangler: ${result.error.message}`)
  else if (result.signal)
    console.error(`Bundle check launcher (pnpm) terminated by ${result.signal}`)
  if (output.trim()) console.error(output)
  process.exitCode = result.error ? 1 : result.status ?? 1
} else {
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
