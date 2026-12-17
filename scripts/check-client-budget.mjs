// `pnpm check:client-budget`, after `pnpm build`: the JavaScript a browser
// downloads to show each page on a first visit, gzipped, against the speed
// budgets in dev-docs/ui-style-guide.md ("Speed"). Fails when a route is
// over its ceiling.
//
// The ceilings, in scripts/client-budget.mjs, come down stage by stage until
// they reach the targets (Home 320 KiB in all; any other route 120 KiB on top
// of the app's shared code). e2e/client-budget.spec.ts checks the same
// ceilings against what a cold browser downloads, Home's warmup of the
// market page included.

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

import {
  HOME_CEILING_KIB,
  HOME_ROUTES,
  HOME_TARGET_KIB,
  ROUTE_CEILING_KIB,
  ROUTE_TARGET_KIB,
  WARMUP_CEILING_KIB,
  sharedScripts,
} from './client-budget.mjs'
import { isMain } from './is-main.mjs'

export {
  HOME_CEILING_KIB,
  HOME_ROUTES,
  HOME_TARGET_KIB,
  ROUTE_CEILING_KIB,
  ROUTE_TARGET_KIB,
  WARMUP_CEILING_KIB,
}

const NEXT_DIR = resolve(import.meta.dirname, '../web/.next')

const kib = (bytes) => bytes / 1024

/** Gzipped size of each file under .next, memoized. */
function sizer(nextDir) {
  const sizes = new Map()
  return (file) => {
    if (!sizes.has(file))
      sizes.set(file, gzipSync(readFileSync(join(nextDir, file)), { level: 9 }).length)
    return sizes.get(file)
  }
}

/**
 * Each page route's first-load JavaScript: `shared` is what every page loads
 * (the app and Next's runtime), `own` what this route adds to it.
 */
export function measureRoutes(manifest, sizeOf) {
  const js = (files) => (files ?? []).filter((f) => f.endsWith('.js'))
  const sharedFiles = sharedScripts(manifest)
  const shared = [...sharedFiles].reduce((sum, f) => sum + sizeOf(f), 0)
  return Object.entries(manifest.pages)
    .filter(([route]) => !route.startsWith('/_'))
    .map(([route, files]) => {
      const own = js(files)
        .filter((f) => !sharedFiles.has(f))
        .reduce((sum, f) => sum + sizeOf(f), 0)
      return { route, shared, own, total: shared + own }
    })
    .sort((a, b) => b.total - a.total)
}

/** The routes over their ceilings, with how far over. */
export function overBudget(routes) {
  return routes.flatMap((r) => {
    if (HOME_ROUTES.includes(r.route))
      return kib(r.total) > HOME_CEILING_KIB
        ? [`${r.route}: ${kib(r.total).toFixed(0)} KiB in all, over Home's ${HOME_CEILING_KIB} KiB`]
        : []
    return kib(r.own) > ROUTE_CEILING_KIB
      ? [
          `${r.route}: adds ${kib(r.own).toFixed(0)} KiB, over the ${ROUTE_CEILING_KIB} KiB a route may add`,
        ]
      : []
  })
}

function main() {
  const manifestPath = join(NEXT_DIR, 'build-manifest.json')
  if (!existsSync(manifestPath)) {
    console.error('No web/.next/build-manifest.json: run `pnpm build` first.')
    process.exit(1)
  }
  const routes = measureRoutes(JSON.parse(readFileSync(manifestPath, 'utf8')), sizer(NEXT_DIR))
  console.log(`Shared by every page: ${kib(routes[0]?.shared ?? 0).toFixed(0)} KiB gzipped`)
  for (const r of routes.slice(0, 12))
    console.log(
      `  ${r.route.padEnd(36)} +${kib(r.own).toFixed(0).padStart(4)} KiB = ${kib(r.total).toFixed(0)} KiB`
    )
  const home = routes.find((r) => HOME_ROUTES.includes(r.route))
  console.log(
    `Home: ${home ? kib(home.total).toFixed(0) : '?'} KiB (ceiling ${HOME_CEILING_KIB}, target ${HOME_TARGET_KIB}).` +
      ` Largest route addition: ${kib(Math.max(...routes.map((r) => r.own))).toFixed(0)} KiB (ceiling ${ROUTE_CEILING_KIB}, target ${ROUTE_TARGET_KIB}).`
  )
  const failures = overBudget(routes)
  if (failures.length) {
    console.error(
      ['Over the client JavaScript budget:', ...failures.map((f) => `- ${f}`)].join('\n')
    )
    process.exit(1)
  }
}

if (isMain(import.meta.url)) main()
